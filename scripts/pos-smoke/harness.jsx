import React from 'react';
import { render, act, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MoneyProvider } from '@/lib/MoneyContext';
import { PosDesignProvider } from '@/lib/PosDesignContext';
import { PosStaffProvider } from '@/lib/PosStaffContext';
export const problems = [];
let current = 'setup';
export const setCase = (n) => { current = n; };
const IGNORE = /not wrapped in act|wrap-tests-with-act|ReactDOMTestUtils|Could not parse CSS stylesheet|Not implemented: (HTMLCanvasElement|navigation|window\.scrollTo)|\[base44Client\]|Missing `Description` or `aria-describedby|POS-PRINT|Receipt auto-print/;
export function installConsole() {
  console.error = (...a) => {
    const s = a.map(x => (x && x.stack) ? x.stack.split('\n').slice(0, 4).join(' | ') : (typeof x === 'object' ? safe(x) : String(x))).join(' ');
    if (IGNORE.test(s)) return;
    problems.push({ case: current, kind: 'console.error', msg: s.slice(0, 700) });
  };
  console.warn = () => {}; console.log = () => {}; console.info = () => {}; console.debug = () => {};
  process.on('unhandledRejection', (e) => problems.push({ case: current, kind: 'unhandledRejection', msg: String(e?.stack || e).slice(0, 700) }));
  window.addEventListener('error', (e) => problems.push({ case: current, kind: 'window.error', msg: String(e?.error?.stack || e.message).slice(0, 700) }));
}
function safe(o) { try { return JSON.stringify(o).slice(0, 300); } catch { return String(o); } }
class Boundary extends React.Component {
  constructor(p) { super(p); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err) { problems.push({ case: current, kind: 'RENDER CRASH', msg: String(err?.stack || err).split('\n').slice(0, 6).join(' | ').slice(0, 900) }); }
  render() { return this.state.err ? <div data-crashed="1">crashed</div> : this.props.children; }
}
export function mount(node, { restaurant, v2 = false, staff, staffList } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false }, mutations: { retry: false } } });
  const inner = staff !== undefined ? <PosStaffProvider activeStaffMember={staff} staffList={staffList} restaurant={restaurant} terminal={1}>{node}</PosStaffProvider> : node;
  return render(<QueryClientProvider client={qc}><MoneyProvider restaurant={restaurant}><PosDesignProvider v2={v2}><Boundary>{inner}</Boundary></PosDesignProvider></MoneyProvider></QueryClientProvider>);
}
export async function flush(ms = 120, rounds = 2) { for (let i = 0; i < rounds; i++) await act(async () => { await new Promise(r => setTimeout(r, ms)); }); }
export function crashed(container) { return !!container.querySelector('[data-crashed]'); }
export function buttonByText(container, text, exact = false) {
  const all = [...container.ownerDocument.querySelectorAll('button, [role="button"], [role="tab"], [role="menuitem"]')];
  return all.find(b => { const t = (b.textContent || '').replace(/\s+/g, ' ').trim(); return exact ? t === text : t.startsWith(text); });
}
export { cleanup, act };
