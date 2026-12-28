import { describe, it, expect } from 'vitest';
import { isNetworkError, isServerFault } from '../networkStatus.js';
describe('the server broke, as opposed to said no', () => {
    const err = (status, data) => Object.assign(new Error(`Request failed with status code ${status}`), { status, data });
    it('a crash is not an answer: the sale may or may not be saved', () => { expect(isServerFault(err(500, { error: 'Order creation failed. Please try again.' }))).toBe(true); expect(isServerFault({ originalError: { response: { status: 500 } } })).toBe(true); });
    it("REGRESSION: the browser's own code for a 500 is not an answer from the server", () => { const e = Object.assign(new Error('Request failed with status code 500'), { code: 'ERR_BAD_RESPONSE', status: 500, response: { status: 500, data: { error: 'Order creation failed. Please try again.' } } }); expect(isServerFault(e)).toBe(true); expect(isServerFault({ ...e, response: { status: 500, data: { code: 'PART_SAVED' } } })).toBe(false); });
    it('a refusal is an answer', () => { for (const s of [400, 401, 403, 404, 409, 422]) expect(isServerFault(err(s, { error: 'no' })), String(s)).toBe(false); });
    it('a 500 that says what to do (part of a table bill saved) is an answer too', () => expect(isServerFault(err(500, { error: 'Only part...', code: 'PART_SAVED' }))).toBe(false));
    it('and a dead connection is still a network error', () => { expect(isNetworkError(err(503))).toBe(true); expect(isServerFault(null)).toBe(false); });
});
