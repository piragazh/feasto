import { useRef, useState, useCallback } from 'react';
import { clampTablePosition } from '@/lib/pos-table-logic';

/**
 * Drag tables around a floor plan - mouse, finger and stylus alike.
 *
 * Why pointer events: the old designer used mouse events plus touch events
 * whose preventDefault() React registers as PASSIVE, so on a touchscreen till
 * or the Android app the page scrolled instead of the table moving, and a
 * mouse leaving the box dropped the drag without saving. Pointer capture keeps
 * the drag on the table until the finger lifts, and `touch-action: none` stops
 * the browser from treating the gesture as a scroll.
 *
 * The dropped position is shown at once (override) and kept until onDrop has
 * saved and refetched, so the table never jumps back while the save runs.
 */
export default function useTableDrag({ containerRef, enabled = true, onDrop, grid = 10 }) {
    const drag = useRef(null);
    const [draggingId, setDraggingId] = useState(null);
    const [overrides, setOverrides] = useState({});

    const compute = useCallback((e) => {
        const c = containerRef.current;
        const d = drag.current;
        if (!c || !d) return null;
        const cr = c.getBoundingClientRect();
        const x = e.clientX - cr.left + c.scrollLeft - d.dx;
        const y = e.clientY - cr.top + c.scrollTop - d.dy;
        return clampTablePosition(x, y, {
            width: Math.max(c.scrollWidth, c.clientWidth),
            height: Math.max(c.scrollHeight, c.clientHeight),
            tileW: d.w, tileH: d.h, grid,
        });
    }, [containerRef, grid]);

    const onPointerDown = (e, table, size) => {
        if (!enabled) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (e.target.closest('button, a, input, select, textarea')) return;
        const rect = e.currentTarget.getBoundingClientRect();
        drag.current = {
            id: table.id, pointerId: e.pointerId,
            dx: e.clientX - rect.left, dy: e.clientY - rect.top,
            startX: e.clientX, startY: e.clientY, moved: false,
            w: size?.w || rect.width, h: size?.h || rect.height,
        };
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* older webviews */ }
        setDraggingId(table.id);
    };

    const onPointerMove = (e) => {
        const d = drag.current;
        if (!d || e.pointerId !== d.pointerId) return;
        // A few pixels of slack so a tap is never mistaken for a drag.
        if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 5) return;
        d.moved = true;
        const p = compute(e);
        if (p) setOverrides(o => ({ ...o, [d.id]: p }));
    };

    const finish = async (e, cancelled) => {
        const d = drag.current;
        if (!d || (e && e.pointerId !== d.pointerId)) return;
        // Work out the drop point while the drag record still exists.
        const p = !cancelled && d.moved ? (compute(e) || overrides[d.id]) : null;
        drag.current = null;
        setDraggingId(null);
        if (cancelled || !d.moved) {
            if (cancelled) setOverrides(o => { const n = { ...o }; delete n[d.id]; return n; });
            return;
        }
        if (!p) return;
        setOverrides(o => ({ ...o, [d.id]: p }));
        try {
            await onDrop?.(d.id, p);
        } finally {
            setOverrides(o => { const n = { ...o }; delete n[d.id]; return n; });
        }
    };

    /** Spread onto each table tile. */
    const bind = (table, size) => enabled ? {
        onPointerDown: (e) => onPointerDown(e, table, size),
        onPointerMove,
        onPointerUp: (e) => finish(e, false),
        onPointerCancel: (e) => finish(e, true),
    } : {};

    const positionOf = (table, fallback) => overrides[table.id] || table.position || fallback;

    return { bind, positionOf, draggingId, dragStyle: enabled ? { touchAction: 'none', cursor: 'grab' } : undefined };
}
