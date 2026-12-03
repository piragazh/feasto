/**
 * Loyalty identity tests.
 *
 * The rule: every way a customer writes their number must reach the SAME
 * balance. Points were awarded under one form and looked up under another, so
 * a customer typing "+44 7123 456789" was told they had no points at all.
 */
import { describe, it, expect } from 'vitest';
import { normalizeUkPhone, phoneLoyaltyKey, loyaltyIdentifier, mergeCandidate, loyaltyKeyForUser } from '../loyalty-identity.js';

describe('one customer, one balance', () => {
    const SAME_PERSON = [
        '07123456789', '07123 456789', '07123-456789', ' 07123456789 ', '(07123) 456789',
        '+447123456789', '+44 7123 456789', '447123456789', '0044 7123456789', '00447123456789',
        '7123456789',
    ];

    it('REGRESSION GUARD: every way of writing it reaches one balance', () => {
        const keys = new Set(SAME_PERSON.map(normalizeUkPhone));
        expect([...keys]).toEqual(['07123456789']);
    });

    it('REGRESSION GUARD: 0044 does not start a second balance', () => {
        expect(normalizeUkPhone('00447123456789')).toBe(normalizeUkPhone('07123456789'));
    });

    it('REGRESSION GUARD: the international form is not reported as zero points', () => {
        // Awarded under 07…, previously looked up under 447… and found nothing.
        expect(phoneLoyaltyKey('+447123456789')).toBe('phone:07123456789');
    });

    it('a landline works the same way', () => {
        expect(normalizeUkPhone('+44 20 7946 0958')).toBe('02079460958');
        expect(normalizeUkPhone('020 7946 0958')).toBe('02079460958');
    });
});

describe('the restaurant country decides how a local number is read', () => {
    it('a Sri Lankan customer is one key however they write their number', () => {
        for (const p of ['0771234567', '771234567', '94771234567', '+94 77 123 4567', '0094771234567']) {
            expect(phoneLoyaltyKey(p, 'LK')).toBe('phone:+94771234567');
        }
    });

    it('UK keys are unchanged, so existing balances keep working', () => {
        expect(phoneLoyaltyKey('+44 7123 456789', 'GB')).toBe('phone:07123456789');
        expect(phoneLoyaltyKey('07123456789')).toBe('phone:07123456789');
        expect(phoneLoyaltyKey('+44 7123 456789', 'LK')).toBe('phone:07123456789');
    });

    it('a number typed with its country code keeps it anywhere', () => {
        expect(phoneLoyaltyKey('+94 77 123 4567', 'GB')).toBe('phone:+94771234567');
        expect(phoneLoyaltyKey('+33 6 12 34 56 78', 'GB')).toBe('phone:+33612345678');
    });
});

describe('different people stay different', () => {
    it('two numbers never collide', () => {
        expect(normalizeUkPhone('07123456789')).not.toBe(normalizeUkPhone('07123456788'));
    });

    it('a non-UK number keeps its own key rather than merging with others', () => {
        const fr = normalizeUkPhone('+33 6 12 34 56 78');
        const de = normalizeUkPhone('+49 151 23456789');
        expect(fr).not.toBe(de);
        expect(fr).toBeTruthy();
    });

    it('nothing usable gives no key at all - never a shared empty one', () => {
        for (const junk of ['', null, undefined, 'n/a', '123', '  ']) {
            expect(normalizeUkPhone(junk)).toBe('');
            expect(phoneLoyaltyKey(junk)).toBeNull();
        }
    });
});

describe('which balance an order belongs to', () => {
    it('a signed-in customer is keyed by their PHONE, like everyone else', () => {
        // One person, one balance: online, in store and over the phone.
        expect(loyaltyIdentifier({ created_by: 'sam@example.com', phone: '07123456789' }))
            .toEqual({ type: 'phone', key: 'phone:07123456789' });
    });

    it('the account email is only a fallback when there is no phone', () => {
        expect(loyaltyIdentifier({ created_by: 'sam@example.com' }))
            .toEqual({ type: 'email', key: 'sam@example.com' });
        expect(loyaltyIdentifier({ created_by: 'anonymous', customer_email: 'sam@example.com' }))
            .toEqual({ type: 'email', key: 'sam@example.com' });
    });

    it('a service account is never a customer', () => {
        expect(loyaltyIdentifier({ created_by: 'service+1@no-reply.base44.com', phone: '07123456789' }).key)
            .toBe('phone:07123456789');
        expect(loyaltyIdentifier({ created_by: 'service+1@no-reply.base44.com' })).toBeNull();
    });

    it('a guest is keyed by phone, however they typed it', () => {
        expect(loyaltyIdentifier({ created_by: 'anonymous', phone: '+44 7123 456789' }))
            .toEqual({ type: 'phone', key: 'phone:07123456789' });
    });

    it('reads the phone from whichever field the order used', () => {
        expect(loyaltyIdentifier({ customer_phone: '07123456789' }).key).toBe('phone:07123456789');
        expect(loyaltyIdentifier({ guest_phone: '07123456789' }).key).toBe('phone:07123456789');
    });

    it('an order with no usable identity earns nothing rather than guessing', () => {
        expect(loyaltyIdentifier({ created_by: 'anonymous' })).toBeNull();
        expect(loyaltyIdentifier({})).toBeNull();
    });
});

describe('spotting a split balance', () => {
    it('flags an account order that also carries a phone', () => {
        // The account balance is merged INTO this phone balance.
        expect(mergeCandidate({ created_by: 'sam@example.com', phone: '07123456789' }))
            .toEqual({ accountKey: 'sam@example.com', phoneKey: 'phone:07123456789' });
    });

    it('a guest order is not a merge candidate', () => {
        expect(mergeCandidate({ created_by: 'anonymous', phone: '07123456789' })).toBeNull();
    });
});

describe('which balance a signed-in customer sees', () => {
    it('their profile phone', () => {
        expect(loyaltyKeyForUser({ email: 'sam@x.com', phone: '+44 7123 456789' }))
            .toEqual({ type: 'phone', key: 'phone:07123456789' });
    });
    it('their account only when they have no usable phone', () => {
        expect(loyaltyKeyForUser({ email: 'sam@x.com', phone: '' }))
            .toEqual({ type: 'email', key: 'sam@x.com' });
    });
});

import { validateCoupon, couponOwner, couponRestaurantScope } from '../order-logic.js';

describe('loyalty reward coupons', () => {
    const legacy = { code: 'RW-1', is_active: true, discount_type: 'fixed', discount_value: 5, restaurant_id: 'loyalty_user_sam@x.com' };
    const guestReward = { code: 'RW-2', is_active: true, discount_type: 'fixed', discount_value: 5, loyalty_owner: 'phone:07123456789' };
    const ordinary = { code: 'SAVE10', is_active: true, discount_type: 'percentage', discount_value: 10, restaurant_id: 'r1' };

    it('REGRESSION GUARD: a redeemed reward is no longer "wrong restaurant"', () => {
        // redeemReward wrote "loyalty_user_<email>" into restaurant_id, so both
        // the checkout and the server refused it - points could be spent nowhere.
        expect(couponRestaurantScope(legacy)).toBeNull();
        expect(validateCoupon(legacy, 20, 'r1').valid).toBe(true);
    });

    it('reads the legacy tag as ownership', () => {
        expect(couponOwner(legacy)).toBe('email:sam@x.com');
    });

    it('only the person who earned it can spend it', () => {
        expect(validateCoupon(legacy, 20, 'r1', new Date(), ['email:sam@x.com']).valid).toBe(true);
        expect(validateCoupon(legacy, 20, 'r1', new Date(), ['email:eve@x.com']).reason).toBe('not_yours');
    });

    it('a guest reward is bound to the phone that earned it', () => {
        expect(validateCoupon(guestReward, 20, 'r1', new Date(), ['phone:07123456789']).valid).toBe(true);
        expect(validateCoupon(guestReward, 20, 'r1', new Date(), ['phone:07999999999']).reason).toBe('not_yours');
    });

    it('an ordinary coupon is unaffected and still scoped to its restaurant', () => {
        expect(validateCoupon(ordinary, 20, 'r1', new Date(), ['phone:07123456789']).valid).toBe(true);
        expect(validateCoupon(ordinary, 20, 'r2', new Date(), []).reason).toBe('wrong_restaurant');
    });

    it('callers that supply no identity behave exactly as before', () => {
        // Nothing that already worked starts failing because of this change.
        expect(validateCoupon(guestReward, 20, 'r1').valid).toBe(true);
    });
});
