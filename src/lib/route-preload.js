/**
 * The menu and checkout pages are separate downloads so the home page doesn't carry them.
 * They are fetched ahead of time: the menu while someone browses the home page, checkout
 * while they browse a menu.
 */
export const loadRestaurantPage = () => import('../pages/Restaurant');
export const loadCheckoutPage = () => import('../pages/Checkout');

export const preloadRestaurantPage = () => { loadRestaurantPage().catch(() => {}); };
export const preloadCheckoutPage = () => { loadCheckoutPage().catch(() => {}); };

/** Run once the browser is free. Returns a cancel function. */
export function whenIdle(fn) {
    if (typeof window.requestIdleCallback === 'function') {
        const id = window.requestIdleCallback(fn, { timeout: 4000 });
        return () => window.cancelIdleCallback(id);
    }
    const id = setTimeout(fn, 1500);
    return () => clearTimeout(id);
}
