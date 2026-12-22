import { describe, it, expect } from 'vitest';
import { restaurantOpenNow } from '../restaurant-open.js';
import { sizedImage } from '../image-size.js';
import { isListedForVisitor } from '../region.js';
import { homeList } from '../home-list.js';

const day = (open, close, closed = false) => ({ open, close, closed });
const at = (iso) => new Date(iso); // 22 Dec 2026 is a Tuesday

describe('restaurantOpenNow', () => {
    const shop = { is_open: true, opening_hours: { tuesday: day('11:00', '22:00') }, delivery_hours: { tuesday: day('16:00', '22:00') } };
    it('is open when collection runs even if delivery has not started', () => {
        expect(restaurantOpenNow(shop, at('2026-12-22T12:00:00Z')).open).toBe(true);
        expect(restaurantOpenNow({ ...shop, collection_enabled: false }, at('2026-12-22T12:00:00Z'))).toEqual({ open: false, opensAt: '16:00' });
    });
    it('gives the earliest opening time today, and none after closing', () => {
        expect(restaurantOpenNow(shop, at('2026-12-22T07:45:00Z'))).toEqual({ open: false, opensAt: '11:00' });
        expect(restaurantOpenNow(shop, at('2026-12-22T22:00:00Z'))).toEqual({ open: false, opensAt: null });
    });
    it('follows the switch when no hours are saved', () => {
        expect(restaurantOpenNow({ is_open: true }).open).toBe(true);
        expect(restaurantOpenNow({ is_open: false }).open).toBe(false);
        expect(restaurantOpenNow({ is_open: true, temporary_closure: { enabled: true } }).open).toBe(false);
    });
    it('handles past-midnight hours and days off', () => {
        const late = { is_open: true, opening_hours: { monday: day('18:00', '02:00'), tuesday: day('12:00', '23:00', true) } };
        expect(restaurantOpenNow(late, at('2026-12-22T01:00:00Z')).open).toBe(true);
        expect(restaurantOpenNow(late, at('2026-12-22T13:00:00Z')).open).toBe(false);
    });
    it('uses British Summer Time and the shop country clock', () => {
        const s = { is_open: true, opening_hours: { tuesday: day('12:00', '13:00') } };
        expect(restaurantOpenNow(s, at('2026-07-07T11:30:00Z')).open).toBe(true);
        expect(restaurantOpenNow({ ...s, country: 'LK' }, at('2026-12-22T07:00:00Z')).open).toBe(true);
    });
});

describe('sizedImage', () => {
    it('resizes known hosts and leaves others alone', () => {
        expect(sizedImage('https://res.cloudinary.com/dbbjc1cre/image/upload/v1/a.webp', 480)).toContain('/f_auto,q_auto,c_limit,w_480/v1/a.webp');
        expect(sizedImage('https://x.cloudinary.com/image/upload/c_thumb,w_1537,h_480/f_auto/a', 768)).toContain('c_thumb,w_768,h_240/');
        expect(sizedImage('https://base44.app/api/apps/a1/files/mp/public/a1/p.png', 480)).toBe('https://media.base44.com/images/public/a1/p.png/v1/fit/w_480,h_480,q_80,enc_auto/p.png');
        const old = 'https://qtr.supabase.co/storage/v1/object/public/base44-prod/public/a1/x_generated_image.png';
        expect(sizedImage(old, 640)).toBe('https://media.base44.com/images/public/a1/x_generated_image.png/v1/fit/w_640,h_640,q_80/photo.jpg');
        expect(sizedImage(sizedImage(old, 640), 320)).toBe(sizedImage(old, 640));
        expect(sizedImage('https://base44.app/api/apps/a1/files/mp/public/a1/p.webp', 480)).toBe('https://media.base44.com/images/public/a1/p.webp');
        expect(sizedImage('https://example.com/a.jpg', 480)).toBe('https://example.com/a.jpg');
        expect(sizedImage(undefined, 480)).toBe(undefined);
    });
});

describe('isListedForVisitor', () => {
    it('leaves out shops an admin has hidden', () => {
        expect(isListedForVisitor({ hidden_from_list: true }, 'GB')).toBe(false);
        expect(isListedForVisitor({ hidden_from_list: false }, 'GB')).toBe(true);
        expect(isListedForVisitor({}, 'GB')).toBe(true);
    });
});

describe('homeList', () => {
    const shops = [
        { id: 'a', name: 'Closed Best', rating: 5, is_open: false, cuisine_types: ['Pizza'] },
        { id: 'b', name: 'Open Shop', rating: 4, delivery_fee: 3, is_open: true, cuisine_types: ['Burgers'], latitude: 51.5, longitude: 0.1 },
        { id: 'c', name: 'Cheap', rating: 1, delivery_fee: 1, is_open: true, cuisine_type: 'Pizza' },
    ];
    const ids = (o) => homeList(shops, o).map((r) => r.id);
    it('puts open shops first, then sorts', () => {
        expect(ids()).toEqual(['b', 'c', 'a']);
        expect(ids({ sortBy: 'delivery_fee' })).toEqual(['c', 'b', 'a']);
        expect(ids({ sortBy: 'distance', location: { lat: 51.5, lng: 0 } })).toEqual(['b', 'c', 'a']);
    });
    it('keeps a shop that opens later today in its place', () => {
        const later = { id: 'd', name: 'Later', rating: 5, is_open: true, opening_hours: { tuesday: day('11:00', '22:00') } };
        const order = (iso) => homeList([...shops, later], { now: at(iso) }).map((r) => r.id);
        expect(order('2026-12-22T07:45:00Z')[0]).toBe('d');
        expect(order('2026-12-22T22:30:00Z').slice(0, 2)).toEqual(['b', 'c']);
    });
    it('finds by name, cuisine and dish', () => {
        expect(ids({ cuisine: 'Pizza' })).toEqual(['c', 'a']);
        expect(ids({ search: 'burg' })).toEqual(['b']);
        expect(ids({ search: 'korma', menuItems: [{ name: 'Lamb Korma', restaurant_id: 'c' }] })).toEqual(['c']);
    });
});
