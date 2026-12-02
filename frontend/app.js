const { useState, useEffect, useCallback } = React; const h = htm.bind(React.createElement);
const api = async (path, method = 'GET', body) => {
  const r = await fetch('/api' + path, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (localStorage.token || '') }, body: body && JSON.stringify(body) });
  const d = await r.json().catch(() => ({})); if (r.status === 401 && path !== '/auth/login') { localStorage.clear(); location.reload(); }
  if (!r.ok) throw new Error(d.error || r.statusText); return d;
};
const ICONS={'My Events':'🎟️','Events':'🎟️','Browse Services':'🛍️','My Bookings':'📅','Bookings':'📅','Booking Requests':'📨','Quotations':'🧾','Payments':'💳','Payment Verification':'✅','Notifications':'🔔','My Services':'🎪','Users & Verification':'🛡️'}, EMO=['🎪','🎂','🍽️','🎶','💐'], hue = s => [...String(s || '')].reduce((a, c) => a + c.charCodeAt(0), 0) % 5;
const Stats = ({ items }) => h`<div class=stats>${items.map((x, i) => h`<div class="stat s${i % 4}" key=${x[0]}><b>${x[1]}</b><span>${x[0]}</span></div>`)}</div>`;
const money = n => 'LKR ' + Number(n || 0).toLocaleString(), badge = s => h`<span class="badge ${s}">${s}</span>`;
function useLoad(path, init = []) { const [d, setD] = useState(init); const load = useCallback(() => api(path).then(setD).catch(e => console.log(e.message)), [path]); useEffect(() => { load(); }, [load]); return [d, load]; }
const act = (fn, reload) => async () => { try { await fn(); reload && reload(); } catch (e) { alert(e.message); } };
const Btn = (t, fn, cls = '') => h`<button class="sm ${cls}" onClick=${fn}>${t}</button>`;
function Form({ fields, onSubmit, label = 'Submit' }) {
  const [v, setV] = useState({}); const set = (k, x) => setV({ ...v, [k]: x });
  return h`<form onSubmit=${async e => { e.preventDefault(); try { await onSubmit(v); setV({}); } catch (x) { alert(x.message); } }}>
    ${fields.map(f => h`<label key=${f.k}>${f.l}${f.options
      ? h`<select required=${f.req} value=${v[f.k] || ''} onChange=${e => set(f.k, e.target.value)}><option value="">--</option>${f.options.map(o => h`<option key=${o.v ?? o} value=${o.v ?? o}>${o.t ?? o}</option>`)}</select>`
      : h`<input required=${f.req} type=${f.t || 'text'} value=${v[f.k] || ''} onInput=${e => set(f.k, f.t === 'number' ? (e.target.value === '' ? '' : +e.target.value) : e.target.value)} />`}</label>`)}
    <button>${label}</button></form>`;
}
const Table = ({ cols, rows }) => h`<div class=tw><table><thead><tr>${cols.map(c => h`<th>${c[0]}</th>`)}</tr></thead><tbody>${rows.map(r => h`<tr key=${r.id}>${cols.map(c => h`<td>${c[1](r)}</td>`)}</tr>`)}${!rows.length && h`<tr><td colspan=${cols.length} class=muted>Nothing here yet. New items will show up here.</td></tr>`}</tbody></table></div>`;
const NEXT = { SUBMITTED: ['UNDER_REVIEW', 'ACCEPTED', 'REJECTED'], UNDER_REVIEW: ['ACCEPTED', 'REJECTED'], ACCEPTED: ['PLANNING'], PLANNING: ['CONFIRMED'], CONFIRMED: ['COMPLETED'] };
const EVENT_TYPES = ['Birthday', 'Wedding', 'Corporate', 'Anniversary', 'Other'];

function EventDetail({ id, user }) {
  const [e, load] = useLoad(`/events/${id}`, null); const pl = user.role !== 'customer'; if (!e) return null;
  return h`<div class=card><h3>${e.name} ${badge(e.status)} <span class=muted>Progress ${e.progress}%</span></h3>
    <${Table} cols=${[['Task', t => t.title], ['Deadline', t => t.deadline || '-'], ['Status', t => pl ? h`<select value=${t.status} onChange=${ev => act(() => api('/tasks/' + t.id, 'PATCH', { status: ev.target.value }), load)()}>${['PENDING', 'IN_PROGRESS', 'COMPLETED', 'DELAYED'].map(s => h`<option>${s}</option>`)}</select>` : badge(t.status)]]} rows=${e.tasks} />
    ${pl && e.status !== 'COMPLETED' && h`<${Form} label="Add task" fields=${[{ k: 'title', l: 'Task', req: 1 }, { k: 'deadline', l: 'Deadline', t: 'date' }]} onSubmit=${async v => { await api(`/events/${id}/tasks`, 'POST', v); load(); }} />`}
    <p class=muted>History: ${e.history.map(x => x.new_status).join(' → ')}</p></div>`;
}
function Events({ user }) {
  const [ev, load] = useLoad('/events'), [open, setOpen] = useState(null), cust = user.role === 'customer';
  const n = f => ev.filter(e => f.includes(e.status)).length;
  return h`<div><${Stats} items=${[['Total events', ev.length], ['Awaiting review', n(['SUBMITTED', 'UNDER_REVIEW'])], ['In planning', n(['ACCEPTED', 'PLANNING', 'CONFIRMED'])], ['Completed', n(['COMPLETED'])]]} />${cust && h`<div class=card><h3>Create event</h3><${Form} label="Submit request" onSubmit=${async v => { await api('/events', 'POST', v); load(); }} fields=${[{ k: 'name', l: 'Name', req: 1 }, { k: 'type', l: 'Type', options: EVENT_TYPES, req: 1 }, { k: 'event_date', l: 'Date', t: 'date', req: 1 }, { k: 'start_time', l: 'Start', t: 'time' }, { k: 'end_time', l: 'End', t: 'time' }, { k: 'location', l: 'Location', req: 1 }, { k: 'guests', l: 'Guests', t: 'number', req: 1 }, { k: 'budget', l: 'Budget (LKR)', t: 'number' }, { k: 'description', l: 'Description' }]} /></div>`}
    <${Table} rows=${ev} cols=${[['Event', r => r.name], ['Customer', r => r.customer_name], ['Date', r => r.event_date], ['Guests', r => r.guests], ['Budget', r => money(r.budget)], ['Status', r => badge(r.status)], ['Progress', r => { const p = r.tasks ? Math.round(100 * r.done / r.tasks) : 0; return h`<div class=bar><i><u style=${{ width: p + '%' }}></u></i><span class=muted>${p}%</span></div>`; }],
      ['', r => h`${Btn('Details', () => setOpen(r.id), 'gray')}${cust && !['COMPLETED', 'CANCELLED', 'REJECTED'].includes(r.status) && Btn('Cancel', act(() => api(`/events/${r.id}/status`, 'PATCH', { status: 'CANCELLED' }), load), 'red')}${!cust && (NEXT[r.status] || []).map(s => Btn(s, act(() => api(`/events/${r.id}/status`, 'PATCH', { status: s }), load), s === 'REJECTED' ? 'red' : ''))}`]]} />
    ${open && h`<${EventDetail} key=${open} id=${open} user=${user} />`}</div>`;
}
function Browse() {
  const [cats] = useLoad('/categories'), [events] = useLoad('/events'), [q, setQ] = useState(''), [sv, load] = useLoad('/services' + q), [eid, setEid] = useState('');
  const open = events.filter(e => ['SUBMITTED', 'UNDER_REVIEW', 'ACCEPTED', 'PLANNING', 'CONFIRMED'].includes(e.status));
  return h`<div><div class=card><label>Book for event<select value=${eid} onChange=${e => setEid(e.target.value)}><option value="">-- choose event --</option>${open.map(e => h`<option value=${e.id}>${e.name} (${e.event_date})</option>`)}</select></label></div>
    <div class=card><${Form} label="Search" onSubmit=${async v => setQ('?' + new URLSearchParams(Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x != null))))} fields=${[{ k: 'category', l: 'Category', options: cats.map(c => ({ v: c.id, t: c.name })) }, { k: 'location', l: 'Location' }, { k: 'minPrice', l: 'Min price', t: 'number' }, { k: 'maxPrice', l: 'Max price', t: 'number' }, { k: 'date', l: 'Available on', t: 'date' }, { k: 'guests', l: 'Guests', t: 'number' }]} /></div>
    <div class=grid>${sv.map(s => h`<div class="card svc" key=${s.id}><div class="band c${hue(s.category)}">${EMO[hue(s.category)]}</div><div class=in><b>${s.name}</b> ${badge(s.category)}<p class=muted>${s.provider_name} · ${s.location || '-'}${s.capacity ? ' · up to ' + s.capacity : ''}</p><p>${s.description || ''}</p><p><span class=price>${money(s.price)}</span> <span class=muted>${s.pricing_type}</span></p>
      ${Btn('Request booking', act(async () => { if (!eid) throw new Error('Choose an event first'); const r = await api('/bookings', 'POST', { eventId: +eid, serviceId: s.id }); alert(r.message + ' (' + r.ref + ')'); }))}</div></div>`)}${!sv.length && h`<p class=muted>No services found.</p>`}</div></div>`;
}
function Bookings({ user }) {
  const [b, load] = useLoad('/bookings'), p = user.role === 'provider';
  return h`<${Table} rows=${b} cols=${[['Ref', r => r.ref], ['Service', r => r.service_name], ['Customer', r => r.customer_name], ['Date', r => r.event_date + ' ' + r.start_time.slice(0, 5)], ['Price', r => money(r.agreed_price)], ['Status', r => badge(r.status)], ['Reason', r => r.reason || ''],
    ['', r => h`${p && r.status === 'PENDING' && h`${Btn('Approve', act(() => api(`/bookings/${r.id}/approve`, 'PATCH'), load))}${Btn('Reject', act(() => api(`/bookings/${r.id}/reject`, 'PATCH', { reason: prompt('Reason?') || '' }), load), 'red')}`}${!p && ['PENDING', 'APPROVED'].includes(r.status) && Btn('Cancel', act(() => api(`/bookings/${r.id}/cancel`, 'PATCH', {}), load), 'red')}`]]} />`;
}
function Quotations({ user }) {
  const [qs, load] = useLoad('/quotations'), [ev] = useLoad('/events'), pl = user.role !== 'customer', [pay, setPay] = useState(null);
  return h`<div>${pl && h`<div class=card><h3>New quotation (from approved bookings)</h3><${Form} label="Create draft" onSubmit=${async v => { await api('/quotations', 'POST', { eventId: +v.eventId, additional: v.additional || 0, discount: v.discount || 0, advancePct: v.advancePct || 30 }); load(); }} fields=${[{ k: 'eventId', l: 'Event', req: 1, options: ev.map(e => ({ v: e.id, t: e.name })) }, { k: 'additional', l: 'Additional charges', t: 'number' }, { k: 'discount', l: 'Discount', t: 'number' }, { k: 'advancePct', l: 'Advance %', t: 'number' }]} /></div>`}
    <${Table} rows=${qs} cols=${[['Ref', r => r.ref + ' v' + r.version], ['Event', r => r.event_name], ['Items', r => r.items.map(i => i.description).join(', ')], ['Total', r => money(r.total)], ['Advance', r => money(r.advance_amount)], ['Paid', r => money(r.paid)], ['Balance', r => money(r.balance)], ['Status', r => badge(r.status)],
      ['', r => h`${pl && r.status === 'DRAFT' && Btn('Send', act(() => api(`/quotations/${r.id}/send`, 'PATCH'), load))}${!pl && r.status === 'SENT' && h`${Btn('Accept', act(() => api(`/quotations/${r.id}/accept`, 'PATCH'), load))}${Btn('Reject', act(() => api(`/quotations/${r.id}/reject`, 'PATCH'), load), 'red')}`}${!pl && r.status === 'ACCEPTED' && r.balance > 0 && Btn('Pay', () => setPay(r))}`]]} />
    ${pay && h`<div class=card><h3>Submit payment for ${pay.ref} <span class=muted>(balance ${money(pay.balance)}; the planner must verify it)</span></h3><${Form} label="Submit payment" onSubmit=${async v => { await api('/payments', 'POST', { quotationId: pay.id, amount: v.amount, method: v.method, reference: v.reference }); setPay(null); load(); }} fields=${[{ k: 'amount', l: 'Amount', t: 'number', req: 1 }, { k: 'method', l: 'Method', req: 1, options: ['BANK_TRANSFER', 'CASH', 'OTHER'] }, { k: 'reference', l: 'Receipt / reference' }]} /></div>`}</div>`;
}
function Payments({ user }) {
  const [p, load] = useLoad('/payments'), pl = user.role !== 'customer';
  return h`<${Table} rows=${p} cols=${[['Quotation', r => r.quotation_ref], ['Amount', r => money(r.amount)], ['Method', r => r.method], ['Reference', r => r.reference || '-'], ['Status', r => badge(r.status)], ['Receipt', r => r.receipt_ref || '-'],
    ['', r => pl && r.status === 'SUBMITTED' && h`${Btn('Verify', act(() => api(`/payments/${r.id}/verify`, 'PATCH'), load))}${Btn('Reject', act(() => api(`/payments/${r.id}/reject`, 'PATCH', { reason: prompt('Reason?') || '' }), load), 'red')}`]]} />`;
}
function MyServices() {
  const [sv, load] = useLoad('/provider/services'), [cats] = useLoad('/categories');
  return h`<div><div class=card><h3>Add service <span class=muted>(only verified providers can publish)</span></h3><${Form} label="Add" onSubmit=${async v => { await api('/services', 'POST', { ...v, category_id: +v.category_id }); load(); }} fields=${[{ k: 'category_id', l: 'Category', req: 1, options: cats.map(c => ({ v: c.id, t: c.name })) }, { k: 'name', l: 'Name', req: 1 }, { k: 'description', l: 'Description' }, { k: 'price', l: 'Price (LKR)', t: 'number', req: 1 }, { k: 'pricing_type', l: 'Pricing', options: ['FIXED', 'PER_PERSON', 'PER_HOUR', 'CUSTOM'] }, { k: 'location', l: 'Location' }, { k: 'capacity', l: 'Capacity', t: 'number' }]} /></div>
    <${Table} rows=${sv} cols=${[['Service', r => r.name], ['Category', r => r.category], ['Price', r => money(r.price) + ' ' + r.pricing_type], ['Active', r => badge(r.active ? 'ACTIVE' : 'SUSPENDED')], ['Blocked dates', r => r.blocked.join(', ') || '-'],
      ['', r => h`${Btn('Block date', act(() => api(`/services/${r.id}/availability`, 'POST', { date: prompt('Date (YYYY-MM-DD)') }), load), 'gray')}${Btn(r.active ? 'Deactivate' : 'Activate', act(() => api('/services/' + r.id, 'PUT', { active: !r.active }), load), 'gray')}`]]} /></div>`;
}
function Users() {
  const [u, load] = useLoad('/users');
  return h`<${Table} rows=${u} cols=${[['Name', r => r.name], ['Email', r => r.email], ['Role', r => r.role], ['Status', r => badge(r.status)], ['Provider', r => r.company_name ? r.company_name + ' ' : ''], ['Verification', r => r.verification_status ? badge(r.verification_status) : '-'],
    ['', r => h`${r.role === 'provider' && r.verification_status !== 'VERIFIED' && Btn('Verify', act(() => api(`/admin/providers/${r.id}/verify`, 'PATCH', { status: 'VERIFIED' }), load))}${r.role === 'provider' && r.verification_status === 'PENDING' && Btn('Reject', act(() => api(`/admin/providers/${r.id}/verify`, 'PATCH', { status: 'REJECTED' }), load), 'red')}${r.role !== 'admin' && Btn(r.status === 'ACTIVE' ? 'Suspend' : 'Activate', act(() => api(`/users/${r.id}/status`, 'PATCH', { status: r.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE' }), load), 'gray')}`]]} />`;
}
function Notifications() {
  const [n, load] = useLoad('/notifications'); useEffect(() => { const t = setInterval(load, 5000); return () => clearInterval(t); }, [load]);
  return h`<div>${n.map(x => h`<div class=card key=${x.id} style=${{ opacity: x.is_read ? .6 : 1 }}><span class=${x.is_read ? '' : 'unread'}>${x.title}</span> <span class=muted>${new Date(x.created_at).toLocaleString()}</span><div>${x.message}</div>${!x.is_read && Btn('Mark read', act(() => api(`/notifications/${x.id}/read`, 'PATCH'), load), 'gray')}</div>`)}${!n.length && h`<p class=muted>No notifications.</p>`}</div>`;
}
const TABS = {
  customer: [['My Events', Events], ['Browse Services', Browse], ['My Bookings', Bookings], ['Quotations', Quotations], ['Payments', Payments], ['Notifications', Notifications]],
  planner: [['Events', Events], ['Bookings', Bookings], ['Quotations', Quotations], ['Payment Verification', Payments], ['Notifications', Notifications]],
  provider: [['My Services', MyServices], ['Booking Requests', Bookings], ['Notifications', Notifications]],
  admin: [['Users & Verification', Users], ['Events', Events], ['Bookings', Bookings], ['Payments', Payments], ['Notifications', Notifications]]
};
function Auth({ onLogin }) {
  const [reg, setReg] = useState(false);
  return h`<div class=authwrap><section class=hero><span class="dot d1"></span><span class="dot d2"></span><span class="dot d3"></span><div class=brand><i>🎉</i>Eventra</div><h1>Plan the party. We'll handle the rest.</h1><p>Book venues, caterers and music, get quotes and track every task in one place.</p><div class=chips><span>🎂 Birthdays</span><span>💍 Weddings</span><span>🏢 Corporate</span></div></section>
    <div class="card auth"><h2>${reg ? 'Create your account' : 'Welcome back'}</h2>
    <${Form} label=${reg ? 'Register' : 'Login'} onSubmit=${async v => { if (reg) { await api('/auth/register', 'POST', v); alert(v.role === 'provider' ? 'Registered. An administrator must verify your provider account before you can publish services.' : 'Registered. Please log in.'); setReg(false); } else { const r = await api('/auth/login', 'POST', v); localStorage.token = r.token; localStorage.user = JSON.stringify(r.user); onLogin(r.user); } }}
      fields=${[...(reg ? [{ k: 'name', l: 'Full name', req: 1 }, { k: 'role', l: 'I am a', options: ['customer', 'provider'], req: 1 }, { k: 'companyName', l: 'Company (providers)' }] : []), { k: 'email', l: 'Email', t: 'email', req: 1 }, { k: 'password', l: 'Password (min 8)', t: 'password', req: 1 }]} />
    <p><a href="#" onClick=${e => { e.preventDefault(); setReg(!reg); }}>${reg ? 'Have an account? Login' : 'New here? Register'}</a></p>
    <p class=muted>Demo staff: planner@eventra.com / Planner@123 · admin@eventra.com / Admin@123</p></div></div>`;
}
function App() {
  const [user, setUser] = useState(() => localStorage.user ? JSON.parse(localStorage.user) : null), [tab, setTab] = useState(0);
  if (!user) return h`<${Auth} onLogin=${setUser} />`;
  const tabs = TABS[user.role], Page = tabs[tab][1];
  return h`<div class=shell><aside class=side><div class=brand><i>🎉</i>Eventra</div>${tabs.map((t, i) => h`<button class="tab ${i === tab ? 'on' : ''}" onClick=${() => setTab(i)}><span class=ic>${ICONS[t[0]] || '✨'}</span>${t[0]}</button>`)}
    <div class=me><span class=av>${(user.name || '?')[0].toUpperCase()}</span><div><b>${user.name}</b><small>${user.role}</small></div><button class="sm gray" onClick=${() => { localStorage.clear(); setUser(null); }}>Logout</button></div></aside>
    <main><div class=top><h1>${tabs[tab][0]}</h1></div><${Page} key=${tab} user=${user} /></main></div>`;
}
ReactDOM.createRoot(document.getElementById('root')).render(h`<${App} />`);
