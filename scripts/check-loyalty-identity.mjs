#!/usr/bin/env node
/**
 * check-loyalty-identity.mjs - a phone number is the customer's identity, so every
 * place that touches it must agree EXACTLY. Points were once awarded under one
 * normalisation and looked up under another: a customer who typed "+44 7123..."
 * was told they had no points, and "0044..." started a second balance.
 *
 * 1. Every server copy between the loyalty-phone markers must be byte-identical
 *    to scripts/loyalty-phone.snippet.js.
 * 2. The snippet must give the same answer as src/lib/loyalty-identity.js for UK,
 *    Sri Lankan and foreign numbers, with and without a restaurant country.
 * 3. The awarding key must equal the look-up key.
 */
import fs from 'node:fs';
import * as lib from '../src/lib/loyalty-identity.js';

const root = new URL('..', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, root), 'utf8');
const block = (s) => { const a = s.indexOf('// loyalty-phone:start'), b = s.indexOf('// loyalty-phone:end'); return a < 0 || b < 0 ? null : s.slice(a, b); };

const want = block(read('scripts/loyalty-phone.snippet.js'));
const COPIES = [
  'base44/functions/awardLoyaltyPoints/entry.ts',
  'base44/functions/getGuestLoyaltyPoints/entry.ts',
  'base44/functions/getMyLoyalty/entry.ts',
  'base44/functions/redeemReward/entry.ts',
  'base44/functions/redeemGuestReward/entry.ts',
  'base44/functions/loyaltyMergeAccounts/entry.ts',
  'base44/functions/loyaltyBackfill/entry.ts',
  'base44/functions/verifyAndCreateOrder/entry.ts',
  'base44/functions/posCreateOrder/entry.ts',
  'base44/functions/posLoyalty/entry.ts',
];
let checks = 0, bad = 0;
for (const f of COPIES) {
  checks++;
  const got = block(read(f));
  if (got !== want) { bad++; console.log(`  ✗ ${f}: ${got ? 'differs from the snippet' : 'has no loyalty-phone block'}`); }
}

const snippet = new Function(want + '\nreturn { normalizeUkPhone, phoneLoyaltyKey };')();
const inputs = ['07123456789', '07123 456789', '+447123456789', '+44 7123 456789', '447123456789',
  '00447123456789', '0044 7123456789', '(07123) 456-789', '7123456789', '020 7946 0958', '+44 20 7946 0958',
  '+33 6 12 34 56 78', '0033612345678', '0771234567', '771234567', '94771234567', '+94 77 123 4567', '0094771234567',
  '', null, undefined, '123', 'n/a'];
const countries = [undefined, 'GB', 'gb', 'LK', ' lk ', 'FR', '', null];
for (const c of countries) for (const p of inputs) {
  checks += 2;
  if (lib.normalizeUkPhone(p, c) !== snippet.normalizeUkPhone(p, c)) { bad++; console.log('  MISMATCH', JSON.stringify(p), c, lib.normalizeUkPhone(p, c), snippet.normalizeUkPhone(p, c)); }
  if (lib.phoneLoyaltyKey(p, c) !== snippet.phoneLoyaltyKey(p, c)) { bad++; console.log('  MISMATCH key', JSON.stringify(p), c); }
}

// The rule itself, spelled out.
const expect = (p, c, want) => { checks++; const got = lib.phoneLoyaltyKey(p, c); if (got !== want) { bad++; console.log(`  ✗ ${JSON.stringify(p)} (${c}) -> ${got}, expected ${want}`); } };
// UK: unchanged from before - existing balances keep their keys.
for (const p of ['07123456789', '+44 7123 456789', '0044 7123456789', '7123456789', '447123456789']) expect(p, 'GB', 'phone:07123456789');
expect('07123456789', undefined, 'phone:07123456789');
expect('+44 7123 456789', 'LK', 'phone:07123456789');          // a UK visitor in Sri Lanka is still the UK customer
// Sri Lanka: every way of writing it is ONE customer.
for (const p of ['0771234567', '771234567', '94771234567', '+94 77 123 4567', '0094771234567']) expect(p, 'LK', 'phone:+94771234567');
expect('+94 77 123 4567', 'GB', 'phone:+94771234567');          // typed with its code: same key at a UK shop
// Foreign numbers typed with their code keep it.
expect('+33 6 12 34 56 78', 'GB', 'phone:+33612345678');
expect('123', 'LK', null);

console.log(`${checks} comparisons across ${COPIES.length} copies: ${bad} mismatches`);
process.exit(bad ? 1 : 0);
