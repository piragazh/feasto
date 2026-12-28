import { describe, it, expect } from 'vitest';
import { nextStaffNumber } from '../staff-numbers.js';
describe('the number offered to a new member of staff', () => {
    const of = (...n) => n.map(staff_number => ({ staff_number }));
    it('one more than the highest', () => { expect(nextStaffNumber(of('101', '104', '102'))).toBe('105'); expect(nextStaffNumber(of('1001', '1003'))).toBe('1004'); });
    it('keeps the length they use', () => expect(nextStaffNumber(of('001', '003'))).toBe('004'));
    it('nobody yet, or none that can be typed: 1001', () => { expect(nextStaffNumber([])).toBe('1001'); expect(nextStaffNumber(of('S001', '', null))).toBe('1001'); });
});
