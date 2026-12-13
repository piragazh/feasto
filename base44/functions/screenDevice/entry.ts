import { createClientFromRequest } from 'npm:@base44/sdk@0.8.6';

/**
 * screenDevice — the single API for paired media-screen devices.
 *
 * Device actions (no login; authenticated by the device secret):
 *   start      → new pairing session, returns { secret, code }
 *   status     → pairing state for a secret
 *   heartbeat  → check-in: returns queued commands, server time and the
 *                screen manifest (only when it changed since known_version)
 *   time       → server time (used by media walls for clock sync)
 *   order_board → order numbers + status for an order-ready board (no customer data)
 *   kiosk_promo → read-only promo playlist for a kiosk's idle screen. Only the
 *                screen named in the restaurant's kiosk settings, only active
 *                promo content — no heartbeat, no commands.
 *
 * Legacy URL-mode screens (/MediaScreen?restaurantId=…&screenName=…, no pairing, no login):
 *   legacy_heartbeat { screen_id, device_info }  check-in (every 5 minutes)
 *   legacy_ack       { screen_id, command }      the screen took its pending command
 *   Only screens with no paired device are accepted, and only the check-in
 *   fields and the single pending-command slot can change. The Screen table is
 *   closed to browsers, so these screens can no longer write it themselves.
 *
 * Manager actions (require a logged-in admin or manager of the restaurant):
 *   claim         { code, screen_id }      pair a device to a screen
 *   list          { screen_id }            paired devices for a screen
 *   revoke        { session_id }           unpair a device
 *   send_command  { screen_ids, command }  queue a command
 *   play_report   { restaurant_id, days }   proof-of-play totals
 *   set_takeover / clear_takeover { restaurant_id, screen_ids?, title, message, style, duration_minutes }
 */

const CODE_TTL_MS = 10 * 60 * 1000;
const COMMAND_TIMEOUT_MS = 10 * 60 * 1000;
// 5 minutes: each check-in is one function run (integration credits), so keep it
// slow. Commands, takeovers and content changes reach the screen on its next
// check-in, i.e. within ~5 minutes.
const HEARTBEAT_INTERVAL_S = 300;
const ALLOWED_COMMANDS = ['refresh_content', 'reload', 'reboot', 'clear_cache', 'screenshot'];
const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024;

const json = (body, status = 200) => Response.json(body, { status });

async function sha256Hex(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function randomHex(bytes) {
    const a = new Uint8Array(bytes);
    crypto.getRandomValues(a);
    return Array.from(a).map(b => b.toString(16).padStart(2, '0')).join('');
}

function randomCode() {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return String(a[0] % 1000000).padStart(6, '0');
}

function cleanDeviceInfo(info) {
    if (!info || typeof info !== 'object') return {};
    const pick = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : undefined);
    return {
        user_agent: pick(info.user_agent, 300),
        resolution: pick(info.resolution, 30),
        platform: pick(info.platform, 60),
        app_version: pick(info.app_version, 60),
        // Real pixels the browser draws at (CSS size x pixel ratio)
        drawing: typeof info.drawing === 'string' && /^\d{2,5}x\d{2,5}$/.test(info.drawing) ? info.drawing : undefined,
        pixel_ratio: Number.isFinite(Number(info.pixel_ratio)) && Number(info.pixel_ratio) > 0 && Number(info.pixel_ratio) <= 8
            ? Math.round(Number(info.pixel_ratio) * 100) / 100 : undefined,
    };
}

function cleanNowShowing(n) {
    if (!n || typeof n !== 'object') return null;
    const str = (v, len = 200) => (typeof v === 'string' ? v.slice(0, len) : null);
    return {
        mode: str(n.mode, 20),
        content_id: str(n.content_id, 60),
        title: str(n.title, 120),
        media_type: str(n.media_type, 20),
        media_url: str(n.media_url, 500),
        widget_type: str(n.widget_type, 40),
        layout_name: str(n.layout_name, 60),
        item_count: Number.isFinite(Number(n.item_count)) ? Number(n.item_count) : null,
        failed_count: Number.isFinite(Number(n.failed_count)) ? Number(n.failed_count) : null,
        native_app: str(n.native_app, 40),
    };
}

function ukDate(d = new Date()) {
    // en-CA formats as YYYY-MM-DD
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

async function recordPlays(sr, screen, plays, now) {
    const list = Array.isArray(plays) ? plays.slice(0, 50) : [];
    if (!list.length) return;
    const date = ukDate(now);
    // merge duplicates from the batch
    const merged = new Map();
    for (const p of list) {
        if (!p?.content_id || typeof p.content_id !== 'string') continue;
        const cur = merged.get(p.content_id) || { content_id: p.content_id, title: '', media_type: '', plays: 0, seconds: 0 };
        cur.plays += Math.max(0, Math.min(1000, Math.round(Number(p.plays) || 0)));
        cur.seconds += Math.max(0, Math.min(86400, Math.round(Number(p.seconds) || 0)));
        if (p.title) cur.title = String(p.title).slice(0, 120);
        if (p.media_type) cur.media_type = String(p.media_type).slice(0, 20);
        merged.set(p.content_id, cur);
    }
    for (const p of merged.values()) {
        if (!p.plays && !p.seconds) continue;
        try {
            const rows = await sr.entities.ScreenPlayStat.filter({ screen_id: screen.id, content_id: p.content_id, date });
            if (rows[0]) {
                await sr.entities.ScreenPlayStat.update(rows[0].id, {
                    plays: (Number(rows[0].plays) || 0) + p.plays,
                    seconds: (Number(rows[0].seconds) || 0) + p.seconds,
                    ...(p.title ? { content_title: p.title } : {}),
                });
            } else {
                await sr.entities.ScreenPlayStat.create({
                    restaurant_id: screen.restaurant_id, screen_id: screen.id, screen_name: screen.screen_name,
                    content_id: p.content_id, content_title: p.title, media_type: p.media_type,
                    date, plays: p.plays, seconds: p.seconds,
                });
            }
        } catch (e) { console.error('play stat failed', e); }
    }
}

async function getUser(base44) {
    try { return await base44.auth.me(); } catch { return null; }
}

async function canManage(base44, user, restaurantId) {
    if (!user || !restaurantId) return false;
    if (user.role === 'admin') return true;
    const managers = await base44.asServiceRole.entities.RestaurantManager.filter({ user_email: user.email });
    return managers.some(m => m.is_active !== false && Array.isArray(m.restaurant_ids) && m.restaurant_ids.includes(restaurantId));
}

async function findSession(sr, secret) {
    if (typeof secret !== 'string' || secret.length < 32 || secret.length > 128) return null;
    const hash = await sha256Hex(secret);
    const rows = await sr.entities.ScreenDeviceSession.filter({ token_hash: hash });
    return rows[0] || null;
}

async function buildManifest(sr, screen, { includeWall = true } = {}) {
    const restaurantRows = await sr.entities.Restaurant.filter({ id: screen.restaurant_id });
    const r = restaurantRows[0] || {};
    const wall = includeWall && screen.media_wall_config?.enabled && screen.media_wall_config?.wall_name
        ? screen.media_wall_config.wall_name : null;

    const [content, widgetConfigs, playlists, wallContent] = await Promise.all([
        sr.entities.PromotionalContent.filter({ restaurant_id: screen.restaurant_id, screen_name: screen.screen_name, is_active: true }),
        sr.entities.WidgetConfiguration.filter({ restaurant_id: screen.restaurant_id }),
        wall ? sr.entities.MediaWallPlaylist.filter({ restaurant_id: screen.restaurant_id, wall_name: wall, is_active: true }) : Promise.resolve([]),
        wall ? sr.entities.MediaWallContent.filter({ restaurant_id: screen.restaurant_id, wall_name: wall }) : Promise.resolve([]),
    ]);

    // Live menu board data — only for screens that show one. Display fields only,
    // so routine stock-count changes don't force every screen to re-download.
    const zonesOf = (lt) => (Array.isArray(lt?.zones) ? lt.zones : []);
    const menuWidgetIds = new Set(widgetConfigs.filter(w => w.widget_type === 'menu_widget').map(w => w.id));
    const needsMenu =
        content.some(c => c.media_type === 'widget' && (c.widget_type === 'menu_widget' || menuWidgetIds.has(c.widget_config_id))) ||
        zonesOf(screen.layout_template).some(z => (z.type || z.content_type) === 'menu') ||
        content.some(c => zonesOf(c.layout_template).some(z => (z.type || z.content_type) === 'menu')) ||
        content.some(c => Array.isArray(c.ad_overlay?.item_ids) && c.ad_overlay.item_ids.length > 0);   // AI ads with live prices
    let menuItems;
    if (needsMenu) {
        const items = await sr.entities.MenuItem.filter({ restaurant_id: screen.restaurant_id });
        menuItems = items.map(i => ({
            id: i.id, name: i.name, description: i.description, category: i.category, subcategory: i.subcategory,
            menu_item_no: i.menu_item_no, image_url: i.image_url, price: i.price, pos_price: i.pos_price,
            price_windows: i.price_windows, availability_windows: i.availability_windows,
            availability_channel: i.availability_channel, is_available: i.is_available, auto_86ed: i.auto_86ed,
            is_popular: i.is_popular, is_vegetarian: i.is_vegetarian, is_spicy: i.is_spicy, allergens: i.allergens,
        }));
    }

    // Coupons behind promo-code ads, so a screen can drop the ad the moment the
    // code stops working. Slim copy: `used_up` instead of the live usage count,
    // so ordinary redemptions don't force every screen to re-download.
    const couponIds = [...new Set(content.map(c => c.ad_overlay?.coupon_id).filter(Boolean))];
    let coupons;
    if (couponIds.length) {
        const rows = (await Promise.all(couponIds.map(id => sr.entities.Coupon.filter({ id }).catch(() => [])))).flat();
        coupons = rows.map(c => ({
            id: c.id,
            is_active: c.is_active !== false,
            valid_from: c.valid_from || null,
            valid_until: c.valid_until || null,
            expires_at: c.expires_at || null,
            used_up: !!(c.usage_limit && (Number(c.usage_count) || 0) >= Number(c.usage_limit)),
        }));
    }

    const manifest = {
        restaurant: {
            id: r.id, name: r.name, logo_url: r.logo_url, description: r.description,
            latitude: r.latitude, longitude: r.longitude, timezone: r.timezone,
            theme_primary_color: r.theme_primary_color,
        },
        screen: {
            id: screen.id, restaurant_id: screen.restaurant_id, screen_name: screen.screen_name,
            is_active: screen.is_active, orientation: screen.orientation,
            media_wall_config: screen.media_wall_config || null,
            layout_template: screen.layout_template || null,
            heartbeat_interval: screen.heartbeat_interval,
            takeover: screen.takeover || null,
        },
        content,
        widget_configs: widgetConfigs,
        playlists,
        wall_content: wallContent,
        ...(menuItems ? { menu_items: menuItems } : {}),
        ...(coupons ? { coupons } : {}),
    };
    const version = (await sha256Hex(JSON.stringify(manifest))).slice(0, 16);
    return { ...manifest, version };
}

Deno.serve(async (req) => {
    try {
        const base44 = createClientFromRequest(req);
        const sr = base44.asServiceRole;
        let body = {};
        try { body = await req.json(); } catch { body = {}; }
        const action = body.action;
        const now = new Date();
        const nowIso = now.toISOString();

        // ── time ────────────────────────────────────────────────────────────
        if (action === 'time') {
            return json({ server_time: nowIso });
        }

        // kiosk_promo: read-only idle promo playlist for a kiosk
        if (action === 'kiosk_promo') {
            const restaurantId = typeof body.restaurant_id === 'string' ? body.restaurant_id : '';
            if (!restaurantId) return json({ error: 'restaurant_id required' }, 400);
            const rows = await sr.entities.Restaurant.filter({ id: restaurantId }).catch(() => []);
            const restaurant = rows[0];
            if (!restaurant) return json({ error: 'Restaurant not found' }, 404);

            const cfg = restaurant.kiosk_config || {};
            if (cfg.kiosk_idle_media_enabled === false) {
                return json({ enabled: false, server_time: nowIso });
            }
            // Only the promo screen this restaurant configured for its kiosks
            const screenName = cfg.idle_media_screen_name || 'Kiosk Promo';

            const screens = await sr.entities.Screen.filter({ restaurant_id: restaurantId, screen_name: screenName });
            const s = screens[0];
            const screen = {
                id: s?.id || null,
                restaurant_id: restaurantId,
                screen_name: screenName,
                is_active: s ? s.is_active !== false : true,
                orientation: 'landscape',          // the kiosk page is already the right way up
                media_wall_config: null,            // walls never run on a kiosk
                layout_template: s?.layout_template || null,
                heartbeat_interval: s?.heartbeat_interval,
            };
            const manifest = await buildManifest(sr, screen, { includeWall: false });
            return json({ enabled: true, manifest, server_time: nowIso });
        }

        // ── start ───────────────────────────────────────────────────────────
        if (action === 'start') {
            // Housekeeping: remove long-expired unpaired sessions (bounded)
            try {
                const stale = await sr.entities.ScreenDeviceSession.filter({ status: 'pending' }, 'created_date', 50);
                const cutoff = now.getTime() - 60 * 60 * 1000;
                await Promise.all(stale
                    .filter(s => s.code_expires_at && new Date(s.code_expires_at).getTime() < cutoff)
                    .map(s => sr.entities.ScreenDeviceSession.delete(s.id)));
            } catch (e) { console.error('pairing cleanup failed', e); }

            let code = randomCode();
            for (let i = 0; i < 5; i++) {
                const clash = await sr.entities.ScreenDeviceSession.filter({ pairing_code: code, status: 'pending' });
                if (!clash.some(s => new Date(s.code_expires_at) > now)) break;
                code = randomCode();
            }
            const secret = randomHex(32);
            const expires = new Date(now.getTime() + CODE_TTL_MS).toISOString();
            await sr.entities.ScreenDeviceSession.create({
                status: 'pending',
                pairing_code: code,
                code_expires_at: expires,
                token_hash: await sha256Hex(secret),
                device_info: cleanDeviceInfo(body.device_info),
                last_seen: nowIso,
            });
            return json({ secret, code, expires_at: expires, server_time: nowIso });
        }

        // ── status ──────────────────────────────────────────────────────────
        if (action === 'status') {
            const session = await findSession(sr, body.secret);
            if (!session) return json({ status: 'unknown', server_time: nowIso });
            if (session.status === 'pending') {
                const expired = !session.code_expires_at || new Date(session.code_expires_at) < now;
                return json({ status: expired ? 'expired' : 'pending', code: session.pairing_code, expires_at: session.code_expires_at, server_time: nowIso });
            }
            return json({ status: session.status, screen_id: session.screen_id, restaurant_id: session.restaurant_id, server_time: nowIso });
        }

        // ── heartbeat ───────────────────────────────────────────────────────
        if (action === 'heartbeat') {
            const session = await findSession(sr, body.secret);
            if (!session) return json({ status: 'unknown', server_time: nowIso });
            if (session.status !== 'paired') return json({ status: session.status, server_time: nowIso });

            const screenRows = await sr.entities.Screen.filter({ id: session.screen_id });
            const screen = screenRows[0];
            if (!screen) return json({ status: 'screen_deleted', server_time: nowIso });

            const info = cleanDeviceInfo(body.device_info);
            await Promise.all([
                sr.entities.Screen.update(screen.id, {
                    last_heartbeat: nowIso,
                    health_status: 'online',
                    // Health checks judge online/offline against this value
                    heartbeat_interval: HEARTBEAT_INTERVAL_S,
                    screen_info: { browser: info.user_agent, resolution: info.resolution, drawing: info.drawing, pixel_ratio: info.pixel_ratio, os: info.platform, app_version: info.app_version, paired: true },
                    ...(body.now_showing ? { now_showing: { ...cleanNowShowing(body.now_showing), reported_at: nowIso } } : {}),
                }),
                sr.entities.ScreenDeviceSession.update(session.id, { last_seen: nowIso, device_info: info }),
            ]);

            // Acknowledgements from the device (possibly sent after a reload)
            const acks = Array.isArray(body.acks) ? body.acks.slice(0, 20) : [];
            for (const ack of acks) {
                if (!ack?.id) continue;
                try {
                    const logRows = await sr.entities.ScreenCommandLog.filter({ id: ack.id });
                    const log = logRows[0];
                    if (!log || log.screen_id !== screen.id) continue;
                    await sr.entities.ScreenCommandLog.update(log.id, {
                        status: ack.status === 'failed' ? 'failed' : 'executed',
                        executed_at: nowIso,
                        ...(ack.error_message ? { error_message: String(ack.error_message).slice(0, 300) } : {}),
                    });
                } catch (e) { console.error('ack failed', e); }
            }

            // Proof of play reported since the last check-in
            await recordPlays(sr, screen, body.plays, now);

            // Time out commands a device picked up but never confirmed
            const delivered = await sr.entities.ScreenCommandLog.filter({ screen_id: screen.id, status: 'delivered' }, 'created_date', 20);
            await Promise.all(delivered
                .filter(l => new Date(l.delivered_at || l.created_date).getTime() < now.getTime() - COMMAND_TIMEOUT_MS)
                .map(l => sr.entities.ScreenCommandLog.update(l.id, { status: 'timeout' })));

            // Queued commands (oldest first), marked delivered
            const pending = await sr.entities.ScreenCommandLog.filter({ screen_id: screen.id, status: 'pending' }, 'created_date', 10);
            const commands = [];
            for (const log of pending) {
                const age = now.getTime() - new Date(log.created_date).getTime();
                if (age > COMMAND_TIMEOUT_MS) {
                    await sr.entities.ScreenCommandLog.update(log.id, { status: 'timeout' });
                    continue;
                }
                await sr.entities.ScreenCommandLog.update(log.id, { status: 'delivered', delivered_at: nowIso });
                commands.push({ id: log.id, command: log.command });
            }

            // Legacy single-slot command (set by older admin screens) — deliver once, no duplicates
            if (screen.pending_command) {
                if (!commands.some(c => c.command === screen.pending_command) && ALLOWED_COMMANDS.includes(screen.pending_command)) {
                    commands.push({ id: null, command: screen.pending_command });
                }
                await sr.entities.Screen.update(screen.id, { pending_command: null, command_timestamp: null });
            }

            const manifest = await buildManifest(sr, screen);
            const changed = manifest.version !== body.known_version;

            return json({
                status: 'paired',
                server_time: nowIso,
                heartbeat_interval: HEARTBEAT_INTERVAL_S,
                commands,
                manifest_version: manifest.version,
                ...(changed ? { manifest } : {}),
            });
        }

        // ── legacy URL-mode screens ─────────────────────────────────────────
        if (action === 'legacy_heartbeat' || action === 'legacy_ack') {
            const screenId = typeof body.screen_id === 'string' ? body.screen_id.slice(0, 64) : '';
            const screen = screenId ? (await sr.entities.Screen.filter({ id: screenId }))?.[0] : null;
            if (!screen) return json({ status: 'unknown' }, 404);
            // A paired screen checks in with its device secret, never here.
            const paired = await sr.entities.ScreenDeviceSession.filter({ screen_id: screen.id, status: 'paired' });
            if (paired?.length) return json({ status: 'paired_device' }, 409);

            if (action === 'legacy_heartbeat') {
                const info = cleanDeviceInfo(body.device_info);
                await sr.entities.Screen.update(screen.id, {
                    last_heartbeat: nowIso,
                    // Health checks judge online/offline against this value
                    heartbeat_interval: HEARTBEAT_INTERVAL_S,
                    screen_info: { browser: info.user_agent, resolution: info.resolution, drawing: info.drawing, pixel_ratio: info.pixel_ratio, os: info.platform, app_version: info.app_version, paired: false, mode: 'url' },
                });
                return json({ status: 'ok', server_time: nowIso, heartbeat_interval: HEARTBEAT_INTERVAL_S });
            }

            // legacy_ack: clear the one command slot, so the command runs once
            const command = typeof body.command === 'string' ? body.command.slice(0, 40) : '';
            if (!command || screen.pending_command !== command) return json({ status: 'nothing_pending' });
            await sr.entities.Screen.update(screen.id, { pending_command: null, command_timestamp: null });
            try {
                const logs = await sr.entities.ScreenCommandLog.filter({ screen_id: screen.id, command, status: 'pending' }, '-created_date', 1);
                if (logs?.[0]) await sr.entities.ScreenCommandLog.update(logs[0].id, { status: 'executed', executed_at: nowIso });
            } catch (e) { console.error('legacy ack log failed', e); }
            return json({ status: 'ok' });
        }

        // ── Manager actions ─────────────────────────────────────────────────
        // screenshot: a paired device uploads a capture of what it is showing
        if (action === 'screenshot') {
            const session = await findSession(sr, body.secret);
            if (!session || session.status !== 'paired') return json({ status: session?.status || 'unknown' }, 401);
            const b64 = typeof body.image_base64 === 'string' ? body.image_base64.replace(/^data:image\/\w+;base64,/, '') : '';
            let bytes;
            try {
                const bin = atob(b64);
                bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            } catch { return json({ error: 'Invalid image' }, 400); }
            if (!bytes.length || bytes.length > MAX_SCREENSHOT_BYTES) return json({ error: 'Image too large or empty' }, 400);
            const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
            const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
            if (!isJpeg && !isPng) return json({ error: 'Only JPEG or PNG' }, 400);

            const file = new File([bytes], `screen-${session.screen_id}-${now.getTime()}.${isJpeg ? 'jpg' : 'png'}`, { type: isJpeg ? 'image/jpeg' : 'image/png' });
            const uploaded = await sr.integrations.Core.UploadFile({ file });
            const url = uploaded?.file_url;
            if (!url) return json({ error: 'Upload failed' }, 500);
            await sr.entities.Screen.update(session.screen_id, { last_screenshot_url: url, last_screenshot_at: nowIso });
            if (body.command_id) {
                try {
                    const logRows = await sr.entities.ScreenCommandLog.filter({ id: body.command_id });
                    if (logRows[0]?.screen_id === session.screen_id) {
                        await sr.entities.ScreenCommandLog.update(body.command_id, { status: 'executed', executed_at: nowIso });
                    }
                } catch (e) { console.error('screenshot ack failed', e); }
            }
            return json({ ok: true, url });
        }

        // order_board: ready/preparing order numbers for a paired screen
        if (action === 'order_board') {
            const session = await findSession(sr, body.secret);
            if (!session || session.status !== 'paired') return json({ status: session?.status || 'unknown' }, 401);
            const types = Array.isArray(body.order_types) && body.order_types.length
                ? body.order_types.filter(t => ['collection', 'takeaway', 'dine_in', 'delivery'].includes(t))
                : ['collection', 'takeaway', 'dine_in'];
            const rows = await sr.entities.Order.filter(
                { restaurant_id: session.restaurant_id, status: { $in: ['confirmed', 'preparing', 'ready_for_collection'] } },
                '-created_date',
                80
            );
            const cutoff = now.getTime() - 12 * 60 * 60 * 1000;
            const orders = rows
                .filter(o => types.includes(o.order_type || 'delivery'))
                .filter(o => !o.created_date || new Date(o.created_date).getTime() >= cutoff)
                .map(o => ({
                    id: o.id,
                    order_number: o.order_number || null,
                    status: o.status,
                    order_type: o.order_type,
                    created_date: o.created_date,
                    updated_date: o.updated_date,
                }));
            return json({ orders, server_time: nowIso });
        }

        const user = await getUser(base44);
        if (!user) return json({ error: 'Login required' }, 401);

        if (action === 'claim') {
            const code = String(body.code || '').replace(/\D/g, '');
            if (code.length !== 6) return json({ error: 'Enter the 6-digit code shown on the screen' }, 400);
            const screenRows = await sr.entities.Screen.filter({ id: body.screen_id });
            const screen = screenRows[0];
            if (!screen) return json({ error: 'Screen not found' }, 404);
            if (!(await canManage(base44, user, screen.restaurant_id))) return json({ error: 'Not allowed' }, 403);

            const sessions = await sr.entities.ScreenDeviceSession.filter({ pairing_code: code, status: 'pending' });
            const session = sessions.find(s => s.code_expires_at && new Date(s.code_expires_at) > now);
            if (!session) return json({ error: 'Code not found or expired. Check the screen for the current code.' }, 404);

            await sr.entities.ScreenDeviceSession.update(session.id, {
                status: 'paired',
                pairing_code: null,
                screen_id: screen.id,
                restaurant_id: screen.restaurant_id,
                paired_by: user.email,
                paired_at: nowIso,
            });
            return json({ ok: true, screen_name: screen.screen_name });
        }

        if (action === 'list') {
            const screenRows = await sr.entities.Screen.filter({ id: body.screen_id });
            const screen = screenRows[0];
            if (!screen) return json({ error: 'Screen not found' }, 404);
            if (!(await canManage(base44, user, screen.restaurant_id))) return json({ error: 'Not allowed' }, 403);
            const sessions = await sr.entities.ScreenDeviceSession.filter({ screen_id: screen.id, status: 'paired' });
            return json({
                devices: sessions.map(s => ({
                    id: s.id, paired_at: s.paired_at, paired_by: s.paired_by,
                    last_seen: s.last_seen, device_info: s.device_info || {},
                })),
            });
        }

        if (action === 'revoke') {
            const rows = await sr.entities.ScreenDeviceSession.filter({ id: body.session_id });
            const session = rows[0];
            if (!session) return json({ error: 'Device not found' }, 404);
            if (!(await canManage(base44, user, session.restaurant_id))) return json({ error: 'Not allowed' }, 403);
            await sr.entities.ScreenDeviceSession.update(session.id, { status: 'revoked', revoked_at: nowIso });
            return json({ ok: true });
        }

        if (action === 'set_takeover' || action === 'clear_takeover') {
            const restaurantId = body.restaurant_id;
            if (!(await canManage(base44, user, restaurantId))) return json({ error: 'Not allowed' }, 403);
            let screens = await sr.entities.Screen.filter({ restaurant_id: restaurantId });
            if (Array.isArray(body.screen_ids) && body.screen_ids.length) {
                const wanted = new Set(body.screen_ids);
                screens = screens.filter(sc => wanted.has(sc.id));
            }
            if (!screens.length) return json({ error: 'No screens found' }, 404);

            let takeover = null;
            if (action === 'set_takeover') {
                const message = String(body.message || '').trim().slice(0, 300);
                const title = String(body.title || '').trim().slice(0, 80);
                if (!message && !title) return json({ error: 'Enter a message' }, 400);
                const minutes = Number(body.duration_minutes) || 0;
                takeover = {
                    active: true,
                    title,
                    message,
                    style: ['info', 'warning', 'emergency'].includes(body.style) ? body.style : 'warning',
                    expires_at: minutes > 0 ? new Date(now.getTime() + Math.min(minutes, 7 * 24 * 60) * 60000).toISOString() : null,
                    set_by: user.email,
                    set_at: nowIso,
                };
            }
            await Promise.all(screens.map(sc => sr.entities.Screen.update(sc.id, { takeover })));
            return json({ ok: true, screens: screens.length, takeover });
        }

        if (action === 'play_report') {
            const restaurantId = body.restaurant_id;
            if (!(await canManage(base44, user, restaurantId))) return json({ error: 'Not allowed' }, 403);
            const days = Math.min(90, Math.max(1, Number(body.days) || 7));
            const from = ukDate(new Date(now.getTime() - (days - 1) * 86400000));
            const rows = await sr.entities.ScreenPlayStat.filter({ restaurant_id: restaurantId }, '-date', 2000);
            const inRange = rows.filter(r => String(r.date) >= from);
            const byContent = new Map();
            const byScreen = new Map();
            for (const r of inRange) {
                const c = byContent.get(r.content_id) || { content_id: r.content_id, title: r.content_title, media_type: r.media_type, plays: 0, seconds: 0, screens: new Set() };
                c.plays += Number(r.plays) || 0; c.seconds += Number(r.seconds) || 0; c.screens.add(r.screen_name || r.screen_id);
                if (r.content_title) c.title = r.content_title;
                byContent.set(r.content_id, c);
                const sc = byScreen.get(r.screen_id) || { screen_id: r.screen_id, screen_name: r.screen_name, plays: 0, seconds: 0 };
                sc.plays += Number(r.plays) || 0; sc.seconds += Number(r.seconds) || 0;
                byScreen.set(r.screen_id, sc);
            }
            return json({
                from, days,
                content: [...byContent.values()].map(c => ({ ...c, screens: [...c.screens] })).sort((a, b) => b.seconds - a.seconds),
                screens: [...byScreen.values()].sort((a, b) => b.seconds - a.seconds),
            });
        }

        if (action === 'send_command') {
            const command = body.command;
            if (!ALLOWED_COMMANDS.includes(command)) return json({ error: 'Unknown command' }, 400);
            const ids = Array.isArray(body.screen_ids) ? body.screen_ids.slice(0, 100) : [];
            if (!ids.length) return json({ error: 'No screens selected' }, 400);

            const results = [];
            for (const id of ids) {
                const screenRows = await sr.entities.Screen.filter({ id });
                const screen = screenRows[0];
                if (!screen || !(await canManage(base44, user, screen.restaurant_id))) {
                    results.push({ screen_id: id, ok: false });
                    continue;
                }
                const paired = await sr.entities.ScreenDeviceSession.filter({ screen_id: screen.id, status: 'paired' });
                // Screenshots need the paired player (the old URL player can't upload)
                if (command === 'screenshot' && !paired.length) {
                    results.push({ screen_id: id, ok: false, reason: 'not_paired' });
                    continue;
                }
                await sr.entities.ScreenCommandLog.create({
                    screen_id: screen.id,
                    restaurant_id: screen.restaurant_id,
                    screen_name: screen.screen_name,
                    command,
                    issued_by: user.email,
                    status: 'pending',
                });
                // Screens still running the old URL-based player only watch this field
                if (!paired.length) {
                    await sr.entities.Screen.update(screen.id, { pending_command: command, command_timestamp: nowIso });
                }
                results.push({ screen_id: id, ok: true });
            }
            return json({ ok: results.every(r => r.ok), results });
        }

        return json({ error: 'Unknown action' }, 400);
    } catch (error) {
        console.error('screenDevice error:', error);
        return json({ error: 'Screen service error' }, 500);
    }
});
