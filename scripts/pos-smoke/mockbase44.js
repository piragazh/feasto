// A fake Base44 client: entities read from fx.data, every call is recorded in
// fx.calls, and backend functions answer from fx.fn handlers.
export const fx = { data: {}, calls: [], user: null, fn: {} };
function cmp(v, q) {
  if (q && typeof q === 'object' && !Array.isArray(q)) {
    for (const [op, x] of Object.entries(q)) {
      if (op === '$in' && !(x || []).includes(v)) return false;
      if (op === '$nin' && (x || []).includes(v)) return false;
      if (op === '$ne' && v === x) return false;
      if (op === '$gte' && !(v >= x)) return false;
      if (op === '$gt' && !(v > x)) return false;
      if (op === '$lte' && !(v <= x)) return false;
      if (op === '$lt' && !(v < x)) return false;
      if (op === '$exists' && (v !== undefined) !== !!x) return false;
    }
    return true;
  }
  return v === q;
}
const match = (r, q) => Object.entries(q || {}).every(([k, v]) => k.startsWith('$') ? true : cmp(r[k], v));
const sortBy = (rows, s) => { if (!s || typeof s !== 'string') return rows; const desc = s.startsWith('-'); const k = s.replace(/^-/, ''); return [...rows].sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (desc ? -1 : 1)); };
const makeEntity = (name) => ({
  list: async (s, limit) => sortBy(fx.data[name] || [], s).slice(0, limit || 5000),
  filter: async (q = {}, s, limit, skip = 0) => { fx.calls.push(['read', name, q]); return sortBy((fx.data[name] || []).filter(r => match(r, q)), s).slice(skip, skip + (limit || 5000)); },
  get: async (id) => (fx.data[name] || []).find(r => r.id === id) || null,
  create: async (d) => { fx.calls.push(['create', name, d]); return { id: 'new_' + Math.random().toString(36).slice(2, 8), created_date: new Date().toISOString(), ...d }; },
  bulkCreate: async (arr) => { fx.calls.push(['bulkCreate', name, arr.length]); return arr.map((d, i) => ({ id: 'nb' + i, ...d })); },
  update: async (id, d) => { fx.calls.push(['update', name, id, d]); return { id, ...d }; },
  delete: async (id) => { fx.calls.push(['delete', name, id]); return {}; },
  bulkUpdate: async () => ({}), subscribe: () => () => {}, schema: async () => ({}),
});
const entities = new Proxy({}, { get: (_, n) => (typeof n === 'string' ? makeEntity(n) : undefined) });
export const base44 = {
  entities, asServiceRole: { entities },
  auth: { me: async () => fx.user, isAuthenticated: async () => !!fx.user, redirectToLogin: () => { fx.calls.push(['redirectToLogin']); }, logout: () => { fx.calls.push(['logout']); }, updateMe: async (d) => d },
  functions: { invoke: async (name, args) => { fx.calls.push(['invoke', name, args]); const h = fx.fn[name]; return { data: h ? h(args) : { success: true } }; } },
  integrations: new Proxy({}, { get: () => new Proxy({}, { get: () => async () => ({}) }) }),
  appLogs: { logUserInApp: async () => {} }, analytics: { track: () => {} }, users: { inviteUser: async () => ({}) },
};
