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
import { buildReceiptBytes } from '../src/lib/escpos.js';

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
// How it was paid: the same lines on every receipt.
const payBlock = (x) => { const a = x.indexOf('// ── RECEIPT PAYMENT (shared'), e = x.indexOf('// ── END RECEIPT PAYMENT'); return a < 0 || e < 0 ? null : x.slice(a, x.indexOf('\n', e)); };
ck('networkPrint has the receipt-payment block, character for character', payBlock(read('base44/functions/networkPrint/entry.ts')) === payBlock(read('src/lib/receipt-payment.js')));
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

// The real receipt from Tilbury's printer (C-266687, 8 Dec), rebuilt.
const receipt = buildReceiptBytes(
  { order_number: 'C-266687', order_type: 'collection', created_date: '2026-12-08T17:17:49Z', guest_name: 'Test', subtotal: 3.7, total: 3.7, payment_method: 'cash',
    items: [{ name: 'Chicken Pieces', quantity: 1, price: 3.7, customizations: { 'Chicken Pieces:': '1 Piece', 'Add Fries?:': ['Fries'] } }] },
  { name: 'Tilbury Chicken', address: '175 St. Chads Rd, Tilbury RM18 8NL', vat_number: 'GB123456789' },
  { printer_width: '80mm', command_set: 'esc_pos', template: 'detailed' });
const rh = hex(receipt);
ck('REGRESSION GUARD: the Tilbury receipt has no UTF-8 £ (c2 a3)', !rh.includes('c2 a3'));
ck('... and prints £3.70 as 9c 33 2e 37 30', rh.includes('9c 33 2e 37 30'));
const rtext = String.fromCharCode(...receipt);
ck('option names no longer print a double colon ("Chicken Pieces::")', !rtext.includes('::') && rtext.includes('+ Chicken Pieces: 1 Piece'));
ck('the VAT number prints when set', rtext.includes('VAT No: GB123456789'));
ck('the receipt starts by selecting code page 437', rh.startsWith('1b 40 1c 2e 1b 74 00'));

const good = checks.filter(Boolean).length;
console.log(`\n  ${good}/${checks.length} correct`);
process.exit(good === checks.length ? 0 : 1);
