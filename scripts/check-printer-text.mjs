#!/usr/bin/env node
/**
 * check-printer-text.mjs - receipts print "£", not "┬ú".
 *
 * 1. The PRINTER TEXT block is identical in src/lib/printer-text.js and the
 *    server printing functions (networkPrint, androidPrint).
 * 2. Every printing path selects code page 437 at the start of a job and
 *    encodes text with encodePrinterText, never raw UTF-8.
 * 3. The encoding itself: £ is one byte (9C), accents map, the rest is ASCII.
 */
import fs from 'node:fs';
import { encodePrinterText, printerTextWidth, PRINTER_TEXT_INIT } from '../src/lib/printer-text.js';

const checks = []; const ck = (l, ok, d = '') => { checks.push(!!ok); console.log(`  ${ok ? '✓' : '✗ WRONG'}  ${l.padEnd(64)} ${d}`); };
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const S = '// ── PRINTER TEXT (shared', E = '// ── END PRINTER TEXT';
const blockOf = (s) => { const a = s.indexOf(S), e = s.indexOf(E); return a < 0 || e < 0 ? null : s.slice(a, s.indexOf('\n', e)); };
const lib = blockOf(read('src/lib/printer-text.js'));
for (const fn of ['networkPrint', 'androidPrint']) {
  const src = read(`base44/functions/${fn}/entry.ts`);
  ck(`${fn} has the printer-text block, character for character`, blockOf(src) === lib);
  ck(`${fn} encodes text as code page 437, not UTF-8`, /const encoder = \{ encode: \(s\) => encodePrinterText\(s\) \};/.test(src) && !/new TextEncoder\(\)/.test(src));
  ck(`${fn} selects code page 437 on every command set`, (src.match(/init: \[ESC,0x40, 0x1C,0x2E, 0x1B,0x74,0x00\]/g) || []).length === 4);
}
const esc = read('src/lib/escpos.js');
ck('escpos.js encodes text with encodePrinterText', /encodePrinterText\(a\)/.test(esc) && !/new TextEncoder\(\)/.test(esc));
ck('escpos.js selects the code page after every init', (esc.match(/add\(cmd\.init, PRINTER_TEXT_INIT/g) || []).length === (esc.match(/add\(cmd\.init/g) || []).length);

const hex = (u8) => Array.from(u8, b => b.toString(16).padStart(2, '0')).join(' ');
ck('REGRESSION GUARD: £3.70 is 9c 33 2e 37 30 (was c2 a3 ...)', hex(encodePrinterText('£3.70')) === '9c 33 2e 37 30', hex(encodePrinterText('£3.70')));
ck('£ counts as one column, so prices line up', printerTextWidth('£3.70') === 5);
ck('accents map to code page 437 (Café -> 43 61 66 82)', hex(encodePrinterText('Café')) === '43 61 66 82');
ck('characters outside the page are spelled out (€5, “x”, –)', String.fromCharCode(...encodePrinterText('€5 “x” –')) === 'EUR5 "x" -');
ck('emoji are dropped, not printed as junk', String.fromCharCode(...encodePrinterText('Hot 🌶 wings')) === 'Hot  wings');
ck('Rs prices are untouched', String.fromCharCode(...encodePrinterText('Rs 1,250.00')) === 'Rs 1,250.00');
ck('ESC/POS commands written as strings pass through unchanged', hex(encodePrinterText('\x1B@\x1DV\x41\x00')) === '1b 40 1d 56 41 00');
ck('job start: leave Chinese mode, select code page 437', hex(new Uint8Array(PRINTER_TEXT_INIT)) === '1c 2e 1b 74 00');

const good = checks.filter(Boolean).length;
console.log(`\n  ${good}/${checks.length} correct`);
process.exit(good === checks.length ? 0 : 1);
