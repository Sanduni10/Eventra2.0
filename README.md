# Eventra – Event Management System (Microservices + Cloud)

Built from the *Eventra – Complete System Development Plan*.

## Architecture
```
React frontend ─► Nginx API Gateway (:8080) ─┬─► user-service         :3001 → user_db
 (served by the gateway; rate limiting,      ├─► catalog-service      :3002 → catalog_db
  JWT check via auth_request)                ├─► event-service        :3003 → event_db
                                             ├─► booking-service      :3004 → booking_db
                                             ├─► payment-service      :3005 → payment_db (quotations + payments)
                                             └─► notification-service :3006 → notification_db
 services ──(outbox)──► RabbitMQ topic exchange "eventra" ──► notification / event consumers
```
- **Database per service** (6 logical PostgreSQL DBs, no cross-service foreign keys).
- **Sync REST** between services for immediate answers (provider verification, availability, event ownership), with a 3 s timeout and a simple circuit breaker (`backend/shared/index.js`).
- **Async events** via RabbitMQ using the **Transactional Outbox**: the event is written in the same DB transaction as the business change, then relayed to the broker. If the broker or Notification service is down, nothing is lost. Failed messages go to a dead-letter queue (`eventra.dead`); the notification consumer is duplicate-safe.
- **Double-booking protection**: approval takes a per-service `pg_advisory_xact_lock`, then re-checks time overlap against APPROVED bookings inside the transaction.
- **Security**: bcrypt, JWT, RBAC on every route, object-level checks (customers see only their own data), only VERIFIED providers can publish services, gateway rate limiting. `/internal/*` routes are not exposed by the gateway.

## Run
    docker compose up --build
Open http://localhost:8080 · RabbitMQ UI http://localhost:15672 (eventra/eventra)

Seeded accounts: `planner@eventra.com / Planner@123`, `admin@eventra.com / Admin@123`. Customers and providers self-register.

## Demo flow
1. Register a provider → log in as admin → Users & Verification → Verify.
2. Provider: My Services → add a venue.
3. Register a customer → My Events → create an event.
4. Planner: Events → Accept.
5. Customer: Browse Services → choose event → Request booking.
6. Provider: Booking Requests → Approve (event moves to PLANNING, a task is auto-added).
7. Planner: Quotations → create from approved bookings → Send. Customer accepts.
8. Customer: Pay (manual, status SUBMITTED). Planner: Payment Verification → Verify (receipt issued; event → CONFIRMED once the advance is paid).
9. Planner manages tasks and moves the event to COMPLETED.

### Failure demo
`docker compose stop notification-service` → create bookings (they still save) → `docker compose start notification-service` → queued notifications are delivered. Stopping `rabbitmq` also works: events wait in each service's `outbox` table until the broker returns.

## Status flows (enforced server-side)
Events: DRAFT→SUBMITTED→UNDER_REVIEW→ACCEPTED→PLANNING→CONFIRMED→COMPLETED (+REJECTED/CANCELLED).
Quotations: DRAFT→SENT→ACCEPTED/REJECTED/EXPIRED/REVISED (changes create a new version). Payments: SUBMITTED→VERIFIED/REJECTED.

## Not included (optional/extension items in the plan)
Booking rescheduling, reviews, complaints, email/SMS, refunds, provider employees, S3 image upload, Swagger docs, Prometheus/Grafana. `/health` exists on every service. Role-wide notifications (e.g. "all planners") share one read-state.

## AWS (Option A in the plan)
One EC2 instance with Docker + Compose: copy this folder, set `JWT_SECRET` in `.env`, change the default DB/RabbitMQ passwords in `docker-compose.yml`, `docker compose up -d --build`, expose 80/443 (map gateway `80:80`, add TLS via ALB or certbot). For Option B use ECR + ECS, RDS (create the six DBs) and Amazon MQ.
