const { pool, app, run, init, emit, startRelay, auth, ah, err, sign } = require('../shared');
const bcrypt = require('bcryptjs'); const a = app('user-service');
a.post('/api/auth/register', ah(async (q, s) => {
  const { name, email, password, role = 'customer', companyName, description, phone } = q.body;
  if (!name || !/^\S+@\S+\.\S+$/.test(email || '')) throw err(400, 'Valid name and email required');
  if (!password || password.length < 8) throw err(400, 'Password must be at least 8 characters');
  if (!['customer', 'provider'].includes(role)) throw err(400, 'Role must be customer or provider');
  try {
    const { rows: [u] } = await pool.query('INSERT INTO users(name,email,password_hash,role,phone) VALUES($1,$2,$3,$4,$5) RETURNING id,name,email,role', [name, email.toLowerCase(), await bcrypt.hash(password, 10), role, phone]);
    if (role === 'provider') await pool.query('INSERT INTO provider_profiles(user_id,company_name,description) VALUES($1,$2,$3)', [u.id, companyName || name, description]);
    await emit('UserRegistered', { userId: u.id, name: u.name, role }); s.status(201).json(u);
  } catch (e) { if (e.code === '23505') throw err(409, 'Email already registered'); throw e; }
}));
a.post('/api/auth/login', ah(async (q, s) => {
  const { rows: [u] } = await pool.query('SELECT * FROM users WHERE email=$1', [(q.body.email || '').toLowerCase()]);
  if (!u || !(await bcrypt.compare(q.body.password || '', u.password_hash))) throw err(401, 'Invalid email or password');
  if (u.status !== 'ACTIVE') throw err(403, 'Account is deactivated');
  const user = { id: u.id, name: u.name, role: u.role }; s.json({ token: sign(user), user });
}));
a.get('/api/auth/verify', auth(), (q, s) => s.json({ ok: true })); // used by Nginx auth_request
a.get('/api/auth/profile', auth(), ah(async (q, s) => {
  const { rows: [u] } = await pool.query('SELECT u.id,u.name,u.email,u.role,u.phone,p.company_name,p.verification_status FROM users u LEFT JOIN provider_profiles p ON p.user_id=u.id WHERE u.id=$1', [q.user.id]); s.json(u);
}));
a.get('/api/users', auth('admin'), ah(async (q, s) => {
  s.json((await pool.query('SELECT u.id,u.name,u.email,u.role,u.status,p.company_name,p.verification_status FROM users u LEFT JOIN provider_profiles p ON p.user_id=u.id ORDER BY u.id')).rows);
}));
a.patch('/api/users/:id/status', auth('admin'), ah(async (q, s) => {
  if (!['ACTIVE', 'SUSPENDED'].includes(q.body.status)) throw err(400, 'Invalid status');
  await pool.query('UPDATE users SET status=$1 WHERE id=$2', [q.body.status, q.params.id]); s.json({ ok: true });
}));
a.patch('/api/admin/providers/:id/verify', auth('admin'), ah(async (q, s) => {
  if (!['VERIFIED', 'REJECTED'].includes(q.body.status)) throw err(400, 'Invalid status');
  const r = await pool.query('UPDATE provider_profiles SET verification_status=$1 WHERE user_id=$2', [q.body.status, q.params.id]);
  if (!r.rowCount) throw err(404, 'Provider not found');
  await emit('ProviderVerified', { userId: +q.params.id, status: q.body.status }); s.json({ ok: true });
}));
a.get('/internal/providers/:id', ah(async (q, s) => { // service-to-service only (not routed by gateway)
  const { rows: [p] } = await pool.query('SELECT u.id,u.name,p.company_name,p.verification_status FROM users u JOIN provider_profiles p ON p.user_id=u.id WHERE u.id=$1', [q.params.id]);
  if (!p) throw err(404, 'Provider not found'); s.json(p);
}));
(async () => {
  await init(`CREATE TABLE IF NOT EXISTS users(id SERIAL PRIMARY KEY,name TEXT NOT NULL,email TEXT UNIQUE NOT NULL,password_hash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN('customer','planner','provider','admin')),status TEXT DEFAULT 'ACTIVE',phone TEXT,created_at TIMESTAMPTZ DEFAULT now());
  CREATE TABLE IF NOT EXISTS provider_profiles(user_id INT PRIMARY KEY,company_name TEXT,description TEXT,verification_status TEXT DEFAULT 'PENDING')`);
  for (const [n, e, p, r] of [['Admin', 'admin@eventra.com', 'Admin@123', 'admin'], ['Priya Planner', 'planner@eventra.com', 'Planner@123', 'planner']])
    await pool.query('INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [n, e, await bcrypt.hash(p, 10), r]);
  run(a, 3001); startRelay();
})();
