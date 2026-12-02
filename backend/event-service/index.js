const { pool, app, run, init, tx, emit, startRelay, subscribe, auth, ah, err } = require('../shared'); const a = app('event-service');
const T = { DRAFT: ['SUBMITTED', 'CANCELLED'], SUBMITTED: ['UNDER_REVIEW', 'ACCEPTED', 'REJECTED', 'CANCELLED'], UNDER_REVIEW: ['ACCEPTED', 'REJECTED', 'CANCELLED'], ACCEPTED: ['PLANNING', 'CANCELLED'], PLANNING: ['CONFIRMED', 'CANCELLED'], CONFIRMED: ['COMPLETED', 'CANCELLED'], COMPLETED: [], REJECTED: [], CANCELLED: [] };
const canSee = (u, e) => u.role === 'admin' || (u.role === 'customer' && e.customer_id === u.id) || (u.role === 'planner' && (e.planner_id === u.id || (!e.planner_id && ['SUBMITTED', 'UNDER_REVIEW'].includes(e.status))));
const canManage = (u, e) => u.role === 'admin' || (u.role === 'planner' && (!e.planner_id || e.planner_id === u.id));
const getEvent = async id => { const { rows: [e] } = await pool.query('SELECT * FROM events WHERE id=$1', [id]); if (!e) throw err(404, 'Event not found'); return e; };
a.post('/api/events', auth('customer'), ah(async (q, s) => {
  const { name, type, event_date, start_time, end_time, location, guests, budget, description } = q.body;
  if (!name || !type || !event_date || !location) throw err(400, 'name, type, event_date and location are required');
  if (event_date < new Date().toISOString().slice(0, 10)) throw err(400, 'Event date cannot be in the past');
  if (!(guests > 0)) throw err(400, 'Guest count must be positive');
  const e = await tx(async c => {
    const { rows: [e] } = await c.query(`INSERT INTO events(customer_id,customer_name,name,type,event_date,start_time,end_time,location,guests,budget,description,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'SUBMITTED') RETURNING *`, [q.user.id, q.user.name, name, type, event_date, start_time || null, end_time || null, location, guests, budget || null, description]);
    await c.query('INSERT INTO event_status_history(event_id,old_status,new_status) VALUES($1,NULL,$2)', [e.id, 'SUBMITTED']);
    await emit('EventCreated', { eventId: e.id, name, customerId: q.user.id, customerName: q.user.name }, c); return e;
  }); s.status(201).json(e);
}));
a.get('/api/events', auth('customer', 'planner', 'admin'), ah(async (q, s) => {
  const u = q.user, w = u.role === 'customer' ? 'e.customer_id=$1' : u.role === 'planner' ? "(e.planner_id=$1 OR (e.planner_id IS NULL AND e.status IN('SUBMITTED','UNDER_REVIEW')))" : '$1=$1';
  s.json((await pool.query(`SELECT e.*,(SELECT count(*) FROM tasks t WHERE t.event_id=e.id) tasks,(SELECT count(*) FROM tasks t WHERE t.event_id=e.id AND t.status='COMPLETED') done FROM events e WHERE ${w} ORDER BY e.event_date`, [u.id])).rows);
}));
a.get('/api/events/:id', auth('customer', 'planner', 'admin'), ah(async (q, s) => {
  const e = await getEvent(q.params.id); if (!canSee(q.user, e)) throw err(403, 'Forbidden');
  const tasks = (await pool.query('SELECT * FROM tasks WHERE event_id=$1 ORDER BY id', [e.id])).rows;
  const history = (await pool.query('SELECT * FROM event_status_history WHERE event_id=$1 ORDER BY id', [e.id])).rows;
  s.json({ ...e, tasks, history, progress: tasks.length ? Math.round(100 * tasks.filter(t => t.status === 'COMPLETED').length / tasks.length) : 0 });
}));
a.patch('/api/events/:id/status', auth('customer', 'planner', 'admin'), ah(async (q, s) => {
  const { status } = q.body, e = await getEvent(q.params.id), u = q.user;
  if (!(T[e.status] || []).includes(status)) throw err(409, `Cannot move event from ${e.status} to ${status}`);
  if (u.role === 'customer' ? (e.customer_id !== u.id || status !== 'CANCELLED') : !canManage(u, e)) throw err(403, 'Forbidden');
  const planner = e.planner_id || (u.role === 'planner' ? u.id : null);
  await tx(async c => {
    await c.query('UPDATE events SET status=$1,planner_id=$2,updated_at=now() WHERE id=$3', [status, planner, e.id]);
    await c.query('INSERT INTO event_status_history(event_id,old_status,new_status,changed_by) VALUES($1,$2,$3,$4)', [e.id, e.status, status, u.id]);
    await emit('EventStatusChanged', { eventId: e.id, name: e.name, customerId: e.customer_id, plannerId: planner, status }, c);
  }); s.json({ ok: true, status });
}));
a.post('/api/events/:id/tasks', auth('planner', 'admin'), ah(async (q, s) => {
  const e = await getEvent(q.params.id); if (!canManage(q.user, e) || e.status === 'COMPLETED') throw err(403, 'Cannot modify this event');
  if (!q.body.title) throw err(400, 'title required');
  s.status(201).json((await pool.query('INSERT INTO tasks(event_id,title,provider_id,deadline) VALUES($1,$2,$3,$4) RETURNING *', [e.id, q.body.title, q.body.provider_id || null, q.body.deadline || null])).rows[0]);
}));
a.patch('/api/tasks/:id', auth('planner', 'admin'), ah(async (q, s) => {
  const { status, notes } = q.body; if (status && !['PENDING', 'IN_PROGRESS', 'COMPLETED', 'DELAYED'].includes(status)) throw err(400, 'Invalid status');
  const { rows: [t] } = await pool.query('SELECT * FROM tasks WHERE id=$1', [q.params.id]); if (!t) throw err(404, 'Task not found');
  const e = await getEvent(t.event_id); if (!canManage(q.user, e) || e.status === 'COMPLETED') throw err(403, 'Cannot modify this event');
  await tx(async c => {
    await c.query('UPDATE tasks SET status=COALESCE($1,status),notes=COALESCE($2,notes) WHERE id=$3', [status, notes, t.id]);
    if (status) await emit('TaskUpdated', { eventId: e.id, name: e.name, customerId: e.customer_id, title: t.title, status }, c);
  }); s.json({ ok: true });
}));
a.get('/internal/events/:id', ah(async (q, s) => s.json(await getEvent(q.params.id))));
(async () => {
  await init(`CREATE TABLE IF NOT EXISTS events(id SERIAL PRIMARY KEY,customer_id INT NOT NULL,customer_name TEXT,planner_id INT,name TEXT NOT NULL,type TEXT,event_date DATE NOT NULL,start_time TIME,end_time TIME,location TEXT,guests INT,budget NUMERIC(12,2),description TEXT,status TEXT NOT NULL,created_at TIMESTAMPTZ DEFAULT now(),updated_at TIMESTAMPTZ DEFAULT now());
  CREATE TABLE IF NOT EXISTS event_status_history(id SERIAL PRIMARY KEY,event_id INT,old_status TEXT,new_status TEXT,changed_by INT,changed_at TIMESTAMPTZ DEFAULT now());
  CREATE TABLE IF NOT EXISTS tasks(id SERIAL PRIMARY KEY,event_id INT REFERENCES events(id),title TEXT NOT NULL,provider_id INT,deadline DATE,status TEXT DEFAULT 'PENDING',notes TEXT,source TEXT UNIQUE)`);
  run(a, 3003); startRelay();
  subscribe('event-service.q', ['BookingApproved', 'PaymentVerified'], async m => { // idempotent consumers
    const p = m.payload;
    if (m.type === 'BookingApproved') await tx(async c => {
      await c.query(`INSERT INTO tasks(event_id,title,provider_id,status,source) VALUES($1,$2,$3,'COMPLETED',$4) ON CONFLICT(source) DO NOTHING`, [p.eventId, `Booking confirmed: ${p.serviceName}`, p.providerId, m.id]);
      const r = await c.query(`UPDATE events SET status='PLANNING' WHERE id=$1 AND status='ACCEPTED'`, [p.eventId]);
      if (r.rowCount) await c.query(`INSERT INTO event_status_history(event_id,old_status,new_status) VALUES($1,'ACCEPTED','PLANNING')`, [p.eventId]);
    });
    if (m.type === 'PaymentVerified' && p.advancePaid) await tx(async c => {
      const r = await c.query(`UPDATE events SET status='CONFIRMED' WHERE id=$1 AND status='PLANNING'`, [p.eventId]);
      if (r.rowCount) await c.query(`INSERT INTO event_status_history(event_id,old_status,new_status) VALUES($1,'PLANNING','CONFIRMED')`, [p.eventId]);
    });
  });
})();
