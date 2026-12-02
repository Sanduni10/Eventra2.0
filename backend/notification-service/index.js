const { pool, app, run, init, subscribe, auth, ah, err } = require('../shared'); const a = app('notification-service');
const N = (user_id, title, message, role = null) => ({ user_id, role, title, message });
const toPlanner = (p, t, m) => p.plannerId ? N(p.plannerId, t, m) : N(null, t, m, 'planner');
const R = { // event type -> recipients
  UserRegistered: p => p.role === 'provider' ? [N(null, 'New provider registered', `${p.name} is awaiting verification`, 'admin')] : [],
  ProviderVerified: p => [N(p.userId, `Provider account ${p.status.toLowerCase()}`, `Your provider account has been ${p.status.toLowerCase()}.`)],
  EventCreated: p => [N(null, 'New event request', `${p.customerName} submitted "${p.name}"`, 'planner'), N(p.customerId, 'Event submitted', `"${p.name}" was submitted for review.`)],
  EventStatusChanged: p => [N(p.customerId, 'Event update', `"${p.name}" is now ${p.status}`)],
  BookingRequested: p => [N(p.providerId, 'New booking request', `${p.ref}: ${p.serviceName}`)],
  BookingApproved: p => [N(p.customerId, 'Booking approved', `${p.ref} (${p.serviceName}) was approved`), toPlanner(p, 'Booking approved', `${p.ref} (${p.serviceName}) was approved`)],
  BookingRejected: p => [N(p.customerId, 'Booking rejected', `${p.ref} (${p.serviceName}) was rejected${p.reason ? ': ' + p.reason : ''}`)],
  BookingCancelled: p => [N(p.providerId, 'Booking cancelled', `${p.ref} (${p.serviceName}) was cancelled`)],
  QuotationSent: p => [N(p.customerId, 'New quotation', `${p.ref} total LKR ${p.total.toLocaleString()} awaits your decision`)],
  QuotationAccepted: p => [toPlanner(p, 'Quotation accepted', `${p.ref} accepted by ${p.customerName}`)],
  QuotationRejected: p => [toPlanner(p, 'Quotation rejected', `${p.ref} rejected by ${p.customerName}`)],
  PaymentSubmitted: p => [toPlanner(p, 'Payment submitted', `${p.customerName} submitted LKR ${p.amount.toLocaleString()} for ${p.quotationRef}`)],
  PaymentVerified: p => [N(p.customerId, 'Payment verified', `LKR ${p.amount.toLocaleString()} for ${p.quotationRef} verified. Balance: LKR ${p.balance.toLocaleString()}`)],
  PaymentRejected: p => [N(p.customerId, 'Payment rejected', `Payment for ${p.quotationRef} was rejected${p.reason ? ': ' + p.reason : ''}`)],
  TaskUpdated: p => [N(p.customerId, 'Event task updated', `"${p.title}" for "${p.name}" is ${p.status}`)]
};
a.get('/api/notifications', auth(), ah(async (q, s) => s.json((await pool.query('SELECT * FROM notifications WHERE user_id=$1 OR (user_id IS NULL AND role=$2) ORDER BY id DESC LIMIT 100', [q.user.id, q.user.role])).rows)));
a.patch('/api/notifications/:id/read', auth(), ah(async (q, s) => {
  const r = await pool.query('UPDATE notifications SET is_read=true WHERE id=$1 AND (user_id=$2 OR (user_id IS NULL AND role=$3))', [q.params.id, q.user.id, q.user.role]);
  if (!r.rowCount) throw err(404, 'Notification not found'); s.json({ ok: true });
}));
(async () => {
  await init(`CREATE TABLE IF NOT EXISTS notifications(id SERIAL PRIMARY KEY,event_key TEXT UNIQUE,user_id INT,role TEXT,title TEXT,message TEXT,is_read BOOLEAN DEFAULT false,created_at TIMESTAMPTZ DEFAULT now())`);
  run(a, 3006);
  subscribe('notification-service.q', ['#'], async m => { // duplicate-safe via unique event_key
    for (const [i, n] of (R[m.type] ? R[m.type](m.payload) : []).entries())
      await pool.query('INSERT INTO notifications(event_key,user_id,role,title,message) VALUES($1,$2,$3,$4,$5) ON CONFLICT(event_key) DO NOTHING', [`${m.id}:${i}`, n.user_id, n.role, n.title, n.message]);
  });
})();
