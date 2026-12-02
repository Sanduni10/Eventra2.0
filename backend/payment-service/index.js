const { pool, app, run, init, tx, emit, startRelay, auth, ah, err, call, urls } = require('../shared'); const a = app('payment-service');
const Q = `SELECT q.*,COALESCE((SELECT sum(amount) FROM payments p WHERE p.quotation_id=q.id AND p.status='VERIFIED'),0) paid FROM quotations q`;
const getQ = async (db, id) => { const { rows: [x] } = await db.query(`${Q} WHERE q.id=$1`, [id]); if (!x) throw err(404, 'Quotation not found'); return x; };
a.post('/api/quotations', auth('planner', 'admin'), ah(async (q, s) => {
  const { eventId, additional = 0, discount = 0, advancePct = 30, validDays = 14, terms } = q.body;
  const ev = await call(`${urls.event}/internal/events/${eventId}`);
  if (q.user.role === 'planner' && ev.planner_id !== q.user.id) throw err(403, 'Not the assigned planner');
  const bk = await call(`${urls.booking}/internal/bookings?eventId=${eventId}&status=APPROVED`);
  if (!bk.length) throw err(400, 'No approved bookings for this event yet');
  if ((await pool.query(`SELECT 1 FROM quotations WHERE event_id=$1 AND status='ACCEPTED'`, [eventId])).rowCount) throw err(409, 'A quotation has already been accepted for this event');
  const items = bk.map(b => ({ bookingId: b.id, description: `${b.service_name} (${b.ref})`, amount: b.agreed_price }));
  const total = items.reduce((t, i) => t + i.amount, 0) + +additional - +discount, adv = Math.round(total * advancePct) / 100;
  const r = await tx(async c => {
    const { rows: [{ n }] } = await c.query(`SELECT nextval('quotations_id_seq') n`);
    const { rows: [{ v }] } = await c.query('SELECT COALESCE(max(version),0)+1 v FROM quotations WHERE event_id=$1', [eventId]);
    await c.query(`UPDATE quotations SET status='REVISED' WHERE event_id=$1 AND status IN('DRAFT','SENT')`, [eventId]);
    return (await c.query(`INSERT INTO quotations(id,ref,event_id,event_name,customer_id,planner_id,version,items,additional,discount,total,advance_pct,advance_amount,valid_until,terms,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,now()+($14||' days')::interval,$15,'DRAFT') RETURNING *`, [n, `QT-${new Date().getFullYear()}-${String(n).padStart(3, '0')}`, eventId, ev.name, ev.customer_id, q.user.id, v, JSON.stringify(items), additional, discount, total, advancePct, adv, String(validDays), terms || 'Balance due before the event date.'])).rows[0];
  }); s.status(201).json(r);
}));
a.get('/api/quotations', auth(), ah(async (q, s) => {
  const u = q.user, p = [], w = [];
  if (u.role === 'customer') { p.push(u.id); w.push(`q.customer_id=$1 AND q.status<>'DRAFT'`); } else if (u.role === 'planner') { p.push(u.id); w.push('q.planner_id=$1'); } else if (u.role === 'provider') throw err(403, 'Forbidden');
  s.json((await pool.query(`${Q} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY q.id DESC`, p)).rows.map(x => ({ ...x, balance: x.total - x.paid })));
}));
a.get('/api/quotations/:id', auth('customer', 'planner', 'admin'), ah(async (q, s) => {
  const x = await getQ(pool, q.params.id); if ((q.user.role === 'customer' && x.customer_id !== q.user.id) || (q.user.role === 'planner' && x.planner_id !== q.user.id)) throw err(403, 'Forbidden');
  s.json({ ...x, balance: x.total - x.paid, payments: (await pool.query('SELECT * FROM payments WHERE quotation_id=$1 ORDER BY id', [x.id])).rows });
}));
a.patch('/api/quotations/:id/send', auth('planner', 'admin'), ah(async (q, s) => {
  const x = await getQ(pool, q.params.id); if (q.user.role === 'planner' && x.planner_id !== q.user.id) throw err(403, 'Forbidden');
  if (x.status !== 'DRAFT') throw err(409, `Quotation is ${x.status}`);
  await tx(async c => { await c.query(`UPDATE quotations SET status='SENT' WHERE id=$1`, [x.id]); await emit('QuotationSent', { ref: x.ref, customerId: x.customer_id, total: x.total }, c); }); s.json({ ok: true });
}));
const respond = (st, evt) => ah(async (q, s) => {
  const x = await getQ(pool, q.params.id); if (x.customer_id !== q.user.id) throw err(403, 'Forbidden');
  if (x.status !== 'SENT') throw err(409, `Quotation is ${x.status}`);
  if (new Date(x.valid_until) < new Date()) { await pool.query(`UPDATE quotations SET status='EXPIRED' WHERE id=$1`, [x.id]); throw err(409, 'Quotation has expired'); }
  await tx(async c => { await c.query('UPDATE quotations SET status=$1 WHERE id=$2', [st, x.id]); await emit(evt, { ref: x.ref, plannerId: x.planner_id, customerName: q.user.name }, c); }); s.json({ ok: true, status: st });
});
a.patch('/api/quotations/:id/accept', auth('customer'), respond('ACCEPTED', 'QuotationAccepted'));
a.patch('/api/quotations/:id/reject', auth('customer'), respond('REJECTED', 'QuotationRejected'));
a.post('/api/payments', auth('customer'), ah(async (q, s) => {
  const { quotationId, amount, method, reference } = q.body, x = await getQ(pool, quotationId);
  if (x.customer_id !== q.user.id) throw err(403, 'Forbidden');
  if (x.status !== 'ACCEPTED') throw err(409, 'Payments are only accepted for accepted quotations');
  if (!(amount > 0) || amount > x.total - x.paid) throw err(400, `Amount must be between 1 and the outstanding balance (${x.total - x.paid})`);
  if (!['BANK_TRANSFER', 'CASH', 'OTHER'].includes(method)) throw err(400, 'Invalid payment method');
  const p = await tx(async c => {
    const { rows: [p] } = await c.query(`INSERT INTO payments(quotation_id,quotation_ref,event_id,customer_id,planner_id,amount,method,reference,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'SUBMITTED') RETURNING *`, [x.id, x.ref, x.event_id, q.user.id, x.planner_id, amount, method, reference]);
    await emit('PaymentSubmitted', { paymentId: p.id, quotationRef: x.ref, plannerId: x.planner_id, amount, customerName: q.user.name }, c); return p;
  }); s.status(201).json(p);
}));
a.get('/api/payments', auth(), ah(async (q, s) => {
  const u = q.user, w = u.role === 'customer' ? 'p.customer_id=$1' : u.role === 'planner' ? 'p.planner_id=$1' : u.role === 'admin' ? '$1=$1' : null; if (!w) throw err(403, 'Forbidden');
  s.json((await pool.query(`SELECT p.*,r.receipt_ref FROM payments p LEFT JOIN receipts r ON r.payment_id=p.id WHERE ${w} ORDER BY p.id DESC`, [u.id])).rows);
}));
const decide = verify => ah(async (q, s) => {
  const { rows: [p] } = await pool.query('SELECT * FROM payments WHERE id=$1', [q.params.id]); if (!p) throw err(404, 'Payment not found');
  if (q.user.role === 'planner' && p.planner_id !== q.user.id) throw err(403, 'Forbidden');
  if (p.status !== 'SUBMITTED') throw err(409, `Payment is ${p.status}`);
  await tx(async c => {
    if (!verify) { await c.query(`UPDATE payments SET status='REJECTED',reject_reason=$1,verified_by=$2 WHERE id=$3`, [q.body.reason || null, q.user.id, p.id]); return emit('PaymentRejected', { customerId: p.customer_id, quotationRef: p.quotation_ref, reason: q.body.reason }, c); }
    await c.query(`UPDATE payments SET status='VERIFIED',verified_by=$1,verified_at=now() WHERE id=$2`, [q.user.id, p.id]);
    await c.query('INSERT INTO receipts(payment_id,receipt_ref) VALUES($1,$2)', [p.id, `RCT-${new Date().getFullYear()}-${String(p.id).padStart(4, '0')}`]);
    const x = await getQ(c, p.quotation_id);
    await emit('PaymentVerified', { customerId: p.customer_id, eventId: p.event_id, quotationRef: p.quotation_ref, amount: p.amount, balance: x.total - x.paid, advancePaid: x.paid >= x.advance_amount }, c);
  }); s.json({ ok: true });
});
a.patch('/api/payments/:id/verify', auth('planner', 'admin'), decide(true));
a.patch('/api/payments/:id/reject', auth('planner', 'admin'), decide(false));
(async () => {
  await init(`CREATE TABLE IF NOT EXISTS quotations(id INT PRIMARY KEY,ref TEXT,event_id INT NOT NULL,event_name TEXT,customer_id INT NOT NULL,planner_id INT,version INT,items JSONB,additional NUMERIC(12,2) DEFAULT 0,discount NUMERIC(12,2) DEFAULT 0,total NUMERIC(12,2),advance_pct NUMERIC(5,2),advance_amount NUMERIC(12,2),valid_until TIMESTAMPTZ,terms TEXT,status TEXT,created_at TIMESTAMPTZ DEFAULT now());
  CREATE SEQUENCE IF NOT EXISTS quotations_id_seq;
  CREATE TABLE IF NOT EXISTS payments(id SERIAL PRIMARY KEY,quotation_id INT,quotation_ref TEXT,event_id INT,customer_id INT,planner_id INT,amount NUMERIC(12,2) NOT NULL,method TEXT,reference TEXT,status TEXT,verified_by INT,verified_at TIMESTAMPTZ,reject_reason TEXT,created_at TIMESTAMPTZ DEFAULT now());
  CREATE TABLE IF NOT EXISTS receipts(id SERIAL PRIMARY KEY,payment_id INT UNIQUE,receipt_ref TEXT,issued_at TIMESTAMPTZ DEFAULT now())`);
  run(a, 3005); startRelay();
})();
