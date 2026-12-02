const { pool, app, run, init, tx, emit, startRelay, auth, ah, err, call, urls } = require('../shared'); const a = app('booking-service');
const conflict = async (db, sid, date, st, en, excl = 0) => (await db.query(`SELECT 1 FROM bookings WHERE service_id=$1 AND event_date=$2 AND status='APPROVED' AND id<>$5 AND start_time<$4::time AND end_time>$3::time LIMIT 1`, [sid, date, st, en, excl])).rowCount > 0;
const hist = (c, id, o, n, by) => c.query('INSERT INTO booking_history(booking_id,old_status,new_status,changed_by) VALUES($1,$2,$3,$4)', [id, o, n, by]);
const getB = async (db, id, lock) => { const { rows: [b] } = await db.query(`SELECT * FROM bookings WHERE id=$1 ${lock ? 'FOR UPDATE' : ''}`, [id]); if (!b) throw err(404, 'Booking not found'); return b; };
a.post('/api/bookings', auth('customer'), ah(async (q, s) => {
  const ev = await call(`${urls.event}/internal/events/${q.body.eventId}`);
  if (ev.customer_id !== q.user.id) throw err(403, 'Not your event');
  if (!['ACCEPTED', 'PLANNING', 'CONFIRMED', 'SUBMITTED', 'UNDER_REVIEW'].includes(ev.status)) throw err(409, `Event is ${ev.status}`);
  if (ev.event_date < new Date().toISOString().slice(0, 10)) throw err(400, 'Cannot book for a past date');
  const sv = await call(`${urls.catalog}/internal/services/${q.body.serviceId}`);
  if (!sv.active) throw err(409, 'Service is not active');
  if (sv.blocked.includes(ev.event_date)) throw err(409, 'Service is unavailable on the event date');
  const st = q.body.startTime || ev.start_time || '00:00', en = q.body.endTime || ev.end_time || '23:59';
  if (en <= st) throw err(400, 'End time must be after start time');
  const qty = q.body.quantity || (sv.pricing_type === 'PER_PERSON' ? ev.guests : 1), price = sv.price * qty;
  if ((await pool.query(`SELECT 1 FROM bookings WHERE event_id=$1 AND service_id=$2 AND status IN('PENDING','APPROVED')`, [ev.id, sv.id])).rowCount) throw err(409, 'Service already requested for this event');
  if (await conflict(pool, sv.id, ev.event_date, st, en)) throw err(409, 'Service already booked for that date/time');
  const b = await tx(async c => {
    const { rows: [b] } = await c.query(`INSERT INTO bookings(event_id,customer_id,customer_name,provider_id,service_id,service_name,event_date,start_time,end_time,quantity,agreed_price,status,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'PENDING',now()+interval '48 hours') RETURNING *`, [ev.id, q.user.id, q.user.name, sv.provider_id, sv.id, sv.name, ev.event_date, st, en, qty, price]);
    await c.query('UPDATE bookings SET ref=$1 WHERE id=$2', ['BKG-' + String(b.id).padStart(5, '0'), b.id]); b.ref = 'BKG-' + String(b.id).padStart(5, '0');
    await hist(c, b.id, null, 'PENDING', q.user.id);
    await emit('BookingRequested', { bookingId: b.id, ref: b.ref, providerId: sv.provider_id, serviceName: sv.name, eventId: ev.id }, c); return b;
  }); s.status(201).json({ bookingId: b.id, ref: b.ref, status: 'PENDING', message: 'Booking request submitted successfully' });
}));
a.get('/api/bookings', auth(), ah(async (q, s) => {
  const u = q.user, col = { customer: 'customer_id', provider: 'provider_id' }[u.role], p = [], w = [];
  if (col) { p.push(u.id); w.push(`${col}=$1`); } if (q.query.eventId) { p.push(q.query.eventId); w.push(`event_id=$${p.length}`); }
  s.json((await pool.query(`SELECT * FROM bookings ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY id DESC`, p)).rows);
}));
a.patch('/api/bookings/:id/approve', auth('provider', 'admin'), ah(async (q, s) => {
  const b0 = await getB(pool, q.params.id); if (q.user.role === 'provider' && b0.provider_id !== q.user.id) throw err(403, 'Not your booking');
  const ev = await call(`${urls.event}/internal/events/${b0.event_id}`).catch(() => null);
  await tx(async c => {
    await c.query('SELECT pg_advisory_xact_lock($1)', [b0.service_id]); // serialise approvals per service -> no double booking
    const b = await getB(c, b0.id, true); if (b.status !== 'PENDING') throw err(409, `Booking is ${b.status}`);
    if (await conflict(c, b.service_id, b.event_date, b.start_time, b.end_time, b.id)) throw err(409, 'Conflicts with an existing approved booking');
    await c.query(`UPDATE bookings SET status='APPROVED' WHERE id=$1`, [b.id]); await hist(c, b.id, 'PENDING', 'APPROVED', q.user.id);
    await emit('BookingApproved', { bookingId: b.id, ref: b.ref, eventId: b.event_id, customerId: b.customer_id, plannerId: ev && ev.planner_id, providerId: b.provider_id, serviceName: b.service_name }, c);
  }); s.json({ ok: true, status: 'APPROVED' });
}));
a.patch('/api/bookings/:id/reject', auth('provider', 'admin'), ah(async (q, s) => {
  const b = await getB(pool, q.params.id); if (q.user.role === 'provider' && b.provider_id !== q.user.id) throw err(403, 'Not your booking');
  if (b.status !== 'PENDING') throw err(409, `Booking is ${b.status}`);
  await tx(async c => {
    await c.query(`UPDATE bookings SET status='REJECTED',reason=$1 WHERE id=$2`, [q.body.reason || null, b.id]); await hist(c, b.id, 'PENDING', 'REJECTED', q.user.id);
    await emit('BookingRejected', { ref: b.ref, customerId: b.customer_id, serviceName: b.service_name, reason: q.body.reason }, c);
  }); s.json({ ok: true, status: 'REJECTED' });
}));
a.patch('/api/bookings/:id/cancel', auth('customer', 'planner', 'admin'), ah(async (q, s) => {
  const b = await getB(pool, q.params.id); if (q.user.role === 'customer' && b.customer_id !== q.user.id) throw err(403, 'Not your booking');
  if (!['PENDING', 'APPROVED'].includes(b.status)) throw err(409, `Booking is ${b.status}`);
  await tx(async c => {
    await c.query(`UPDATE bookings SET status='CANCELLED',reason=$1 WHERE id=$2`, [q.body.reason || null, b.id]); await hist(c, b.id, b.status, 'CANCELLED', q.user.id);
    await emit('BookingCancelled', { ref: b.ref, providerId: b.provider_id, serviceName: b.service_name }, c);
  }); s.json({ ok: true, status: 'CANCELLED' });
}));
a.get('/internal/bookings', ah(async (q, s) => s.json((await pool.query('SELECT * FROM bookings WHERE event_id=$1 AND status=$2 ORDER BY id', [q.query.eventId, q.query.status || 'APPROVED'])).rows)));
(async () => {
  await init(`CREATE TABLE IF NOT EXISTS bookings(id SERIAL PRIMARY KEY,ref TEXT,event_id INT NOT NULL,customer_id INT NOT NULL,customer_name TEXT,provider_id INT NOT NULL,service_id INT NOT NULL,service_name TEXT,event_date DATE NOT NULL,start_time TIME NOT NULL,end_time TIME NOT NULL,quantity INT DEFAULT 1,agreed_price NUMERIC(12,2) NOT NULL,status TEXT NOT NULL,reason TEXT,expires_at TIMESTAMPTZ,created_at TIMESTAMPTZ DEFAULT now());
  CREATE TABLE IF NOT EXISTS booking_history(id SERIAL PRIMARY KEY,booking_id INT,old_status TEXT,new_status TEXT,changed_by INT,changed_at TIMESTAMPTZ DEFAULT now())`);
  setInterval(() => pool.query(`UPDATE bookings SET status='EXPIRED' WHERE status='PENDING' AND expires_at<now()`).catch(() => {}), 60000);
  run(a, 3004); startRelay();
})();
