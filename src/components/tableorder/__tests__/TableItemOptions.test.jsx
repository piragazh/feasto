import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import TableItemOptions from '../TableItemOptions.jsx';

const money = (n) => `£${Number(n).toFixed(2)}`;
// Real Tilbury item: base £0, priced by a required size with POS prices.
const WINGS = { id: 'w', name: 'Chicken Wings', price: 0, pos_price: null, customization_options: [
    { name: '', type: 'single', required: true, options: [{ pos_price: 1.8, price: 2.25, label: '3 Wings' }, { pos_price: 3.79, price: 4.69, label: ' 6 Wings' }] },
    { name: 'Add Fries?:', type: 'multiple', required: false, options: [{ pos_price: 1.2, price: 1.8, label: 'Fries' }] }] };
const MEAL = { id: 'm', name: 'Fish Burger', price: 4.69, customization_options: [
    { name: '', type: 'meal_upgrade', options: [{ price: 0, label: 'On its Own' }, { price: 2.5, label: 'Meal' }],
      meal_customizations: [{ name: 'Choose A Drink:', type: 'single', required: true, options: [{ price: 0, label: 'Pepsi 330ml Can' }] }] }] };

describe('QR option sheet', () => {
    it('shows the shop (POS) option prices and will not add until the size is chosen', () => {
        const html = renderToString(<TableItemOptions item={WINGS} money={money} onAdd={() => {}} onClose={() => {}} />);
        expect(html).toContain('£1.80');
        expect(html).not.toContain('£2.25');
        expect(html).toContain('Required');
        expect(html).toMatch(/Choose a choice|Choose /);
        expect(html).not.toContain('Add · £0.00');
    });
    it('a meal item starts on its own, with no drink needed', () => {
        const html = renderToString(<TableItemOptions item={MEAL} money={money} onAdd={() => {}} onClose={() => {}} />);
        expect(html).toContain('Add · £4.69');
        expect(html).not.toContain('Pepsi 330ml Can');
    });
});
