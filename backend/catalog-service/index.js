const { pool, app, run, init, auth, ah, err, call, urls } = require('../shared'); const a = app('catalog-service');
a.get('/api/categories', auth(), ah(async (q, s) => s.json((await pool.query('SELECT * FROM categories ORDER BY id')).rows)));
a.get('/api/services', auth(), ah(async (q, s) => {
  const { category, location, minPrice, maxPrice, date, guests } = q.query, w = ['sv.active'], p = [];
  const add = (c, v) => { p.push(v); w.push(c.replace('?', '$' + p.length)); };
  if (category) add('sv.category_id=?', category); if (location) add('sv.location ILIKE ?', `%${location}%`);
  if (minPrice) add('sv.price>=?', minPrice); if (maxPrice) add('sv.price<=?', maxPrice);
  if (guests) add('(sv.capacity IS NULL OR sv.capacity>=?)', guests);
  if (date) add('NOT EXISTS(SELECT 1 FROM blocked_dates b WHERE b.service_id=sv.id AND b.date=?)', date);
  s.json((await pool.query(`SELECT sv.*,c.name category FROM services sv JOIN categories c ON c.id=sv.category_id WHERE ${w.join(' AND ')} ORDER BY sv.id DESC`, p)).rows);
}));
a.get('/api/provider/services', auth('provider'), ah(async (q, s) => s.json((await pool.query('SELECT sv.*,c.name category,ARRAY(SELECT date FROM blocked_dates WHERE service_id=sv.id ORDER BY date) blocked FROM services sv JOIN categories c ON c.id=sv.category_id WHERE provider_id=$1 ORDER BY sv.id DESC', [q.user.id])).rows)));
a.post('/api/services', auth('provider'), ah(async (q, s) => {
  const p = await call(`${urls.user}/internal/providers/${q.user.id}`); // sync REST call to User service
  if (p.verification_status !== 'VERIFIED') throw err(403, 'Only verified providers can publish services');
  const { category_id, name, description, price, pricing_type = 'FIXED', location, capacity, image_url } = q.body;
  if (!category_id || !name || !(price >= 0)) throw err(400, 'category_id, name and price are required');
  if (!['FIXED', 'PER_PERSON', 'PER_HOUR', 'CUSTOM'].includes(pricing_type)) throw err(400, 'Invalid pricing_type');
  s.status(201).json((await pool.query('INSERT INTO services(provider_id,provider_name,category_id,name,description,price,pricing_type,location,capacity,image_url) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *', [q.user.id, p.company_name, category_id, name, description, price, pricing_type, location, capacity || null, image_url])).rows[0]);
}));
a.put('/api/services/:id', auth('provider', 'admin'), ah(async (q, s) => {
  const { name, description, price, location, capacity, active } = q.body;
  const r = await pool.query('UPDATE services SET name=COALESCE($1,name),description=COALESCE($2,description),price=COALESCE($3,price),location=COALESCE($4,location),capacity=COALESCE($5,capacity),active=COALESCE($6,active) WHERE id=$7 AND ($8 OR provider_id=$9) RETURNING *', [name, description, price, location, capacity, active, q.params.id, q.user.role === 'admin', q.user.id]);
  if (!r.rowCount) throw err(404, 'Service not found'); s.json(r.rows[0]);
}));
a.post('/api/services/:id/availability', auth('provider'), ah(async (q, s) => { // block / unblock a date
  const { rows: [sv] } = await pool.query('SELECT 1 FROM services WHERE id=$1 AND provider_id=$2', [q.params.id, q.user.id]); if (!sv) throw err(404, 'Service not found');
  if (q.body.blocked === false) await pool.query('DELETE FROM blocked_dates WHERE service_id=$1 AND date=$2', [q.params.id, q.body.date]);
  else await pool.query('INSERT INTO blocked_dates VALUES($1,$2) ON CONFLICT DO NOTHING', [q.params.id, q.body.date]); s.json({ ok: true });
}));
a.get('/internal/services/:id', ah(async (q, s) => {
  const { rows: [sv] } = await pool.query('SELECT sv.*,ARRAY(SELECT date FROM blocked_dates WHERE service_id=sv.id) blocked FROM services sv WHERE id=$1', [q.params.id]);
  if (!sv) throw err(404, 'Service not found'); s.json(sv);
}));
(async () => {
  await init(`CREATE TABLE IF NOT EXISTS categories(id SERIAL PRIMARY KEY,name TEXT UNIQUE NOT NULL);
  CREATE TABLE IF NOT EXISTS services(id SERIAL PRIMARY KEY,provider_id INT NOT NULL,provider_name TEXT,category_id INT REFERENCES categories(id),name TEXT NOT NULL,description TEXT,price NUMERIC(12,2) NOT NULL,pricing_type TEXT DEFAULT 'FIXED',location TEXT,capacity INT,image_url TEXT,active BOOLEAN DEFAULT true,created_at TIMESTAMPTZ DEFAULT now());
  CREATE TABLE IF NOT EXISTS blocked_dates(service_id INT REFERENCES services(id),date DATE,PRIMARY KEY(service_id,date))`);
  for (const c of ['Venue', 'Catering', 'Decorations', 'Photography', 'Entertainment', 'Lighting & Sound', 'Cakes', 'Transportation', 'Equipment Rental'])
    await pool.query('INSERT INTO categories(name) VALUES($1) ON CONFLICT DO NOTHING', [c]);
  run(a, 3002);
})();
