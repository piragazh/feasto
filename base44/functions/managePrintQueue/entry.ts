import { createClientFromRequest } from 'npm:@base44/sdk@0.8.25';

// Exponential backoff delays (seconds): 30s, 2min, 5min → then give up
const RETRY_DELAYS_SECONDS = [30, 120, 300];
const MAX_RETRIES = RETRY_DELAYS_SECONDS.length;

// A ticket older than this is never printed automatically.
//
// A printer that is offline for an hour used to come back and print every queued
// ticket, OLDEST FIRST - so current customers waited behind stale tickets and the
// kitchen got a pile of paper for food already served. Past this age a job is
// failed as 'expired' instead. Staff can still reprint it deliberately with
// Retry, which gives it a fresh window.
const MAX_JOB_AGE_MINUTES = 20;

/** When a job stops being worth printing. */
function jobExpiry(job) {
    if (job?.expires_at) return new Date(job.expires_at).getTime();
    // Jobs created before expires_at existed: age from creation. created_date is
    // UTC without a zone marker on this platform, so the Z is added explicitly.
    const created = String(job?.created_date || '');
    const t = new Date(/Z|[+-]\d\d:?\d\d$/.test(created) ? created : created + 'Z').getTime();
    return Number.isFinite(t) ? t + MAX_JOB_AGE_MINUTES * 60 * 1000 : Infinity;
}

// ── Duplicate tickets ─────────────────────────────────────────────────────────
// One order produced several jobs at Tilbury (18:31:20, :22, :25): every open
// dashboard auto-prints, and each enqueued its own copy. A job for the same
// order, printer, action and ticket type that has NOT printed yet (pending or
// processing) and is under 2 minutes old IS this ticket - reuse it. A deliberate
// reprint after the first one printed is never merged: done jobs don't match.
const DUPLICATE_WINDOW_MS = 2 * 60 * 1000;
/** Platform timestamps are UTC without a zone marker. */
function toMs(ts) {
    if (!ts) return NaN;
    const s = String(ts);
    return Date.parse(/Z$|[+-]\d\d:\d\d$/.test(s) ? s : s + 'Z');
}
function findDuplicateJob(jobs, want, nowMs) {
    if (!want?.orderId) return null;                // test prints etc. are never merged
    return (jobs || []).find(j =>
        (j.status === 'pending' || j.status === 'processing')
        && j.order_data?.id === want.orderId
        && (j.action || 'print_receipt') === want.action
        && (j.printer_ip || '') === (want.printerIp || '')
        && (j.config?.role || 'receipt') === want.role
        && (j.config?.station_id || '') === (want.station || '')
        && nowMs - toMs(j.created_date) < DUPLICATE_WINDOW_MS) || null;
}

// An agent that checked in this recently is running: removing its record is
// pointless (it re-registers on its next poll) and hides a live device.
const AGENT_ONLINE_MS = 5 * 60 * 1000;

/** Staff session check: admin, or an active manager of THIS restaurant. */
async function canManageRestaurant(base44, restaurantId) {
    const user = await base44.auth.me().catch(() => null);
    if (!user) return { status: 401, error: 'Unauthorized' };
    if (user.role === 'admin') return { user };
    const managers = await base44.asServiceRole.entities.RestaurantManager.filter({ user_email: user.email, is_active: true });
    if (!managers.some(m => (m.restaurant_ids || []).includes(restaurantId))) return { status: 403, error: 'Forbidden' };
    return { user };
}

// Helper: authenticate Android agent via API key (used by agent-facing actions)
function authenticateApiKey(req, body) {
    const apiKey = req.headers.get('x-api-key') || body.api_key;
    const validApiKey = Deno.env.get('ANDROID_APP_API_KEY');
    if (!validApiKey) return { error: 'Server not configured (missing ANDROID_APP_API_KEY)' };
    if (!apiKey || apiKey !== validApiKey) return { error: 'Invalid API key' };
    return { ok: true };
}

Deno.serve(async (req) => {
    try {
        const base44 = createClientFromRequest(req);
        const body = await req.json();
        const { action, restaurant_id, job_id, agent_id, error_message } = body;

        // ── ENQUEUE: Called by the dashboard/auto-print when a new job needs printing
        if (action === 'enqueue') {
            if (!body.restaurant_id) return Response.json({ error: 'restaurant_id required' }, { status: 400 });

            // Accept either user session OR API key for enqueue
            const apiKeyAuth = authenticateApiKey(req, body);
            if (apiKeyAuth.error) {
                // No valid API key — try user session
                const user = await base44.auth.me().catch(() => null);
                if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
                if (user.role !== 'admin') {
                    const managers = await base44.asServiceRole.entities.RestaurantManager.filter({
                        user_email: user.email,
                        is_active: true,
                    });
                    const authorized = managers.some(m => (m.restaurant_ids || []).includes(body.restaurant_id));
                    if (!authorized) return Response.json({ error: 'Forbidden' }, { status: 403 });
                }
            }

            const want = {
                orderId: body.order_data?.id,
                action: body.print_action || 'print_receipt',
                printerIp: body.printer_ip,
                role: body.config?.role || 'receipt',
                station: body.config?.station_id || '',
            };
            if (want.orderId) {
                const recent = await base44.asServiceRole.entities.PrintJob.filter({
                    restaurant_id: body.restaurant_id,
                    created_date: { $gte: new Date(Date.now() - DUPLICATE_WINDOW_MS).toISOString() },
                });
                const dup = findDuplicateJob(recent, want, Date.now());
                if (dup) return Response.json({ success: true, job_id: dup.id, duplicate: true });
            }

            const job = await base44.asServiceRole.entities.PrintJob.create({
                restaurant_id: body.restaurant_id,
                action: body.print_action || 'print_receipt',
                printer_ip: body.printer_ip,
                printer_port: body.printer_port || '9100',
                command_set: body.command_set || 'esc_pos',
                printer_width: body.printer_width || '80mm',
                template: body.template || 'standard',
                order_data: body.order_data || null,
                restaurant_data: body.restaurant_data || null,
                config: body.config || {},
                status: 'pending',
                retry_count: 0,
                next_retry_at: null,
                expires_at: new Date(Date.now() + MAX_JOB_AGE_MINUTES * 60 * 1000).toISOString(),
            });
            return Response.json({ success: true, job_id: job.id });
        }

        // ── POLL: Called by the local agent every few seconds to pick up pending jobs
        if (action === 'poll') {
            const auth = authenticateApiKey(req, body);
            if (auth.error) return Response.json({ error: auth.error }, { status: 401 });
            if (!restaurant_id) return Response.json({ error: 'restaurant_id required' }, { status: 400 });
            if (!agent_id) return Response.json({ error: 'agent_id required' }, { status: 400 });

            const now = new Date();
            const stuckCutoff = new Date(now.getTime() - 2 * 60 * 1000).toISOString();
            const stuckSince = new Date(now.getTime() - 30 * 60 * 1000).toISOString();

            // Reset stuck 'processing' jobs older than 2 minutes — time-bound to last 30 min to avoid full-table scan
            const stuckJobs = await base44.asServiceRole.entities.PrintJob.filter({
                restaurant_id,
                status: 'processing',
                created_date: { $gte: stuckSince },
            });
            for (const j of stuckJobs) {
                const jobDate = j.updated_date || j.created_date;
                if (jobDate && jobDate < stuckCutoff) {
                    // A job still 'processing' after 2 minutes means the agent never
                    // reported back - typically the connection to the printer HUNG
                    // rather than failing cleanly (a changed IP does exactly this).
                    //
                    // It used to go back to 'pending' WITHOUT counting as an attempt,
                    // so it cycled processing -> pending -> processing forever and the
                    // retry limit never triggered: 300+ jobs accumulated at one site.
                    // It now counts, and gives up like any other failure.
                    const attempts = (j.retry_count || 0) + 1;
                    if (attempts > MAX_RETRIES) {
                        await base44.asServiceRole.entities.PrintJob.update(j.id, {
                            status: 'failed', agent_id: null, retry_count: attempts, next_retry_at: null,
                            completed_at: new Date().toISOString(),
                            error_message: `Printer did not respond after ${MAX_RETRIES} attempts - check the printer is on and its IP address is correct.`,
                        });
                    } else {
                        await base44.asServiceRole.entities.PrintJob.update(j.id, {
                            status: 'pending', agent_id: null, retry_count: attempts,
                            error_message: `Printer did not respond (attempt ${attempts} of ${MAX_RETRIES}).`,
                        });
                    }
                }
            }

            // Fetch ALL pending jobs — no time bound so old stuck jobs are also picked up
            const pendingJobs = await base44.asServiceRole.entities.PrintJob.filter({
                restaurant_id,
                status: 'pending',
            });

            // Expire stale jobs rather than printing them late.
            const nowMs = now.getTime();
            const live = [];
            for (const j of pendingJobs) {
                if (jobExpiry(j) < nowMs) {
                    await base44.asServiceRole.entities.PrintJob.update(j.id, {
                        status: 'failed', agent_id: null, next_retry_at: null,
                        completed_at: new Date().toISOString(),
                        error_message: `Expired - not printed because it was more than ${MAX_JOB_AGE_MINUTES} minutes old. Use Retry to print it anyway.`,
                    });
                } else {
                    live.push(j);
                }
            }

            // Filter out jobs that are waiting for retry backoff
            const nowIso = now.toISOString();
            const readyJobs = live.filter(j => !j.next_retry_at || j.next_retry_at <= nowIso);

            // NEWEST first. After an outage the current order is the one a customer
            // is standing at the counter waiting for; oldest-first made them wait
            // behind every backlogged ticket.
            readyJobs.sort((a, b) => new Date(b.created_date) - new Date(a.created_date));

            const pendingJob = readyJobs[0];
            if (!pendingJob) return Response.json({ job: null });

            // Record heartbeat — store last_seen per agent in a lightweight way
            // We return the server time so the Android app can use it too
            const serverNow = new Date().toISOString();

            // Re-fetch the job to guard against race where two agents polled simultaneously.
            // Filter by restaurant_id + id to avoid cross-tenant data exposure via service role.
            const latestJobArr = await base44.asServiceRole.entities.PrintJob.filter({ restaurant_id, id: pendingJob.id });
            const latestJob = latestJobArr[0];
            if (!latestJob || latestJob.status !== 'pending') {
                return Response.json({ job: null }); // already claimed by another agent
            }

            // Mark as processing so no other agent picks it up
            const updatedJob = await base44.asServiceRole.entities.PrintJob.update(pendingJob.id, {
                status: 'processing',
                agent_id,
            });

            // Merge carefully: keep ALL original job fields (order_data, restaurant_data etc.)
            // then apply only the known-changed fields. Do NOT spread updatedJob directly
            // because the SDK may return a partial object that clobbers order_data with undefined.
            const jobToReturn = {
                ...pendingJob,
                status: 'processing',
                agent_id,
                updated_date: updatedJob?.updated_date || new Date().toISOString(),
            };
            return Response.json({ job: jobToReturn, server_time: serverNow });
        }

        // ── COMPLETE: Local agent reports success
        if (action === 'complete') {
            const auth = authenticateApiKey(req, body);
            if (auth.error) return Response.json({ error: auth.error }, { status: 401 });
            if (!job_id) return Response.json({ error: 'job_id required' }, { status: 400 });
            if (!restaurant_id) return Response.json({ error: 'restaurant_id required' }, { status: 400 });
            // agent_id is OPTIONAL here. The setup screen documented "complete"
            // without it, so agents built from it were refused ("agent_id
            // required") on every ticket: the job never reached done, was reset
            // as stuck, and REPRINTED every 2 minutes - Tilbury, 27 Sep. The API
            // key already proves it is our agent; a DIFFERENT agent is still refused.

            // Filter by id only — multi-field AND not guaranteed; verify restaurant_id in JS
            const completeJobs = await base44.asServiceRole.entities.PrintJob.filter({ id: job_id });
            const job = completeJobs.find(j => j.restaurant_id === restaurant_id);
            if (!job) return Response.json({ error: 'Job not found' }, { status: 404 });
            if (agent_id && job.agent_id && job.agent_id !== agent_id) return Response.json({ error: 'Not your job' }, { status: 403 });
            if (job.status === 'done') return Response.json({ success: true, already: 'done' });
            // Cancelled by staff (or given up) stays that way - but a late "printed"
            // for a job reset to pending still lands, so it is not printed again.
            if (job.status === 'failed') return Response.json({ success: true, ignored: 'job was cancelled or had failed' });

            await base44.asServiceRole.entities.PrintJob.update(job_id, {
                status: 'done',
                completed_at: new Date().toISOString(),
                next_retry_at: null,
            });
            return Response.json({ success: true });
        }

        // ── FAIL: Local agent reports failure — apply exponential backoff retry
        if (action === 'fail') {
            const auth = authenticateApiKey(req, body);
            if (auth.error) return Response.json({ error: auth.error }, { status: 401 });
            if (!job_id) return Response.json({ error: 'job_id required' }, { status: 400 });
            if (!restaurant_id) return Response.json({ error: 'restaurant_id required' }, { status: 400 });
            // agent_id optional, as for complete (see there).

            // Filter by id only — multi-field AND not guaranteed; verify restaurant_id in JS
            const failJobs = await base44.asServiceRole.entities.PrintJob.filter({ id: job_id });
            const job = failJobs.find(j => j.restaurant_id === restaurant_id);
            if (!job) return Response.json({ error: 'Job not found' }, { status: 404 });
            if (agent_id && job.agent_id && job.agent_id !== agent_id) return Response.json({ error: 'Not your job' }, { status: 403 });
            // Only a job this agent is printing can fail. A late report for a job
            // already done, cancelled, or reset must not queue it to print again.
            if (job.status !== 'processing') return Response.json({ success: true, ignored: `job is ${job.status}` });

            const retryCount = (job.retry_count || 0) + 1;

            if (retryCount > MAX_RETRIES) {
                // Give up — mark as permanently failed
                await base44.asServiceRole.entities.PrintJob.update(job_id, {
                    status: 'failed',
                    error_message: `Failed after ${MAX_RETRIES} retries. Last error: ${error_message || 'Unknown error'}`,
                    completed_at: new Date().toISOString(),
                    retry_count: retryCount,
                    next_retry_at: null,
                });
                return Response.json({ success: true, retried: false, retry_count: retryCount });
            }

            // Schedule retry with backoff
            const delaySecs = RETRY_DELAYS_SECONDS[retryCount - 1] || 300;
            const nextRetryAt = new Date(Date.now() + delaySecs * 1000).toISOString();

            await base44.asServiceRole.entities.PrintJob.update(job_id, {
                status: 'pending',  // Back to pending so agent can pick it up again
                agent_id: null,
                error_message: `Attempt ${retryCount} failed: ${error_message || 'Unknown error'}. Retrying in ${delaySecs}s.`,
                retry_count: retryCount,
                next_retry_at: nextRetryAt,
            });

            return Response.json({ success: true, retried: true, retry_count: retryCount, next_retry_at: nextRetryAt });
        }

        // ── MANUAL_RETRY: Dashboard user manually retries a failed job
        if (action === 'manual_retry') {
            const user = await base44.auth.me().catch(() => null);
            if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
            if (!job_id) return Response.json({ error: 'job_id required' }, { status: 400 });
            if (!restaurant_id) return Response.json({ error: 'restaurant_id required' }, { status: 400 });

            // Filter by id only — multi-field AND not guaranteed; verify restaurant_id in JS
            const retryJobs = await base44.asServiceRole.entities.PrintJob.filter({ id: job_id });
            const job = retryJobs.find(j => j.restaurant_id === restaurant_id);
            if (!job) return Response.json({ error: 'Job not found' }, { status: 404 });
            if (job.status !== 'failed') return Response.json({ error: 'Only failed jobs can be manually retried' }, { status: 400 });

            await base44.asServiceRole.entities.PrintJob.update(job_id, {
                status: 'pending',
                agent_id: null,
                retry_count: 0,
                next_retry_at: null,
                error_message: `Manually retried by ${user.email} at ${new Date().toLocaleString()}`,
                // A fresh window: without it, retrying an old ticket would be
                // expired again on the very next poll.
                expires_at: new Date(Date.now() + MAX_JOB_AGE_MINUTES * 60 * 1000).toISOString(),
            });
            return Response.json({ success: true });
        }

        // ── CLEAR_STUCK: remove every job that is not going to print ──────────────
        //
        // After a printer outage, hundreds of jobs could pile up. The dashboard only
        // offered a per-job Cancel, and Clean up only removes 'done' and 'failed'
        // jobs - never the pending and processing ones that were actually stuck - so
        // the only way out was deleting rows in the database by hand.
        //
        // Stuck jobs are marked failed rather than deleted, so there is a record of
        // what did not print and any single ticket can still be retried.
        if (action === 'clear_stuck') {
            const user = await base44.auth.me().catch(() => null);
            if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
            if (!restaurant_id) return Response.json({ error: 'restaurant_id required' }, { status: 400 });

            const [pending, processing] = await Promise.all([
                base44.asServiceRole.entities.PrintJob.filter({ restaurant_id, status: 'pending' }),
                base44.asServiceRole.entities.PrintJob.filter({ restaurant_id, status: 'processing' }),
            ]);
            const stuck = [...(pending || []), ...(processing || [])];
            const stamp = new Date().toISOString();
            for (const j of stuck) {
                await base44.asServiceRole.entities.PrintJob.update(j.id, {
                    status: 'failed', agent_id: null, next_retry_at: null, completed_at: stamp,
                    error_message: `Cleared by ${user.email} - not printed.`,
                });
            }
            return Response.json({ success: true, cleared: stuck.length });
        }

        // ── CANCEL: Dashboard user cancels a pending or processing job
        if (action === 'cancel') {
            const user = await base44.auth.me().catch(() => null);
            if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
            if (!job_id) return Response.json({ error: 'job_id required' }, { status: 400 });
            if (!restaurant_id) return Response.json({ error: 'restaurant_id required' }, { status: 400 });

            // Filter by id only — multi-field AND not guaranteed; verify restaurant_id in JS
            const cancelJobs = await base44.asServiceRole.entities.PrintJob.filter({ id: job_id });
            const job = cancelJobs.find(j => j.restaurant_id === restaurant_id);
            if (!job) return Response.json({ error: 'Job not found' }, { status: 404 });
            if (!['pending', 'processing'].includes(job.status)) return Response.json({ error: 'Only pending or processing jobs can be cancelled' }, { status: 400 });

            await base44.asServiceRole.entities.PrintJob.update(job_id, {
                status: 'failed',
                agent_id: null,
                error_message: `Cancelled by ${user.email} at ${new Date().toLocaleString()}`,
                completed_at: new Date().toISOString(),
            });
            return Response.json({ success: true });
        }

        // ── HEARTBEAT: Android agent pings to report it is alive — persisted to DB
        if (action === 'heartbeat') {
            const auth = authenticateApiKey(req, body);
            if (auth.error) return Response.json({ error: auth.error }, { status: 401 });
            if (!restaurant_id) return Response.json({ error: 'restaurant_id required' }, { status: 400 });
            if (!agent_id) return Response.json({ error: 'agent_id required' }, { status: 400 });

            const now = new Date().toISOString();
            // Upsert: find existing heartbeat record for this agent and update it,
            // or create a new one if it doesn't exist yet.
            const existing = await base44.asServiceRole.entities.AgentHeartbeat.filter({
                restaurant_id,
                agent_id,
            });
            if (existing.length > 0) {
                await base44.asServiceRole.entities.AgentHeartbeat.update(existing[0].id, {
                    last_seen: now,
                    connection_mode: body.connection_mode || 'polling',
                    printer_address: body.printer_address || existing[0].printer_address,
                });
            } else {
                await base44.asServiceRole.entities.AgentHeartbeat.create({
                    restaurant_id,
                    agent_id,
                    last_seen: now,
                    agent_type: body.agent_type || 'android',
                    connection_mode: body.connection_mode || 'polling',
                    printer_address: body.printer_address || '',
                });
            }
            return Response.json({ success: true, server_time: now, agent_id });
        }

        // ── LIST_AGENTS: Dashboard fetches all known agents and their last-seen timestamps
        if (action === 'list_agents') {
            if (!restaurant_id) return Response.json({ error: 'restaurant_id required' }, { status: 400 });
            // Was: any logged-in user could list ANY restaurant's agents and printer IPs.
            const who = await canManageRestaurant(base44, restaurant_id);
            if (who.error) return Response.json({ error: who.error }, { status: who.status });

            const agents = await base44.asServiceRole.entities.AgentHeartbeat.filter({ restaurant_id });
            return Response.json({ agents });
        }

        // ── REMOVE_AGENT: forget a device that is no longer used (dashboard).
        // There was no way to do this: a replaced tablet stayed listed as
        // "Offline" forever (Tilbury's "pktablet", last seen May).
        if (action === 'remove_agent') {
            if (!restaurant_id) return Response.json({ error: 'restaurant_id required' }, { status: 400 });
            if (!agent_id) return Response.json({ error: 'agent_id required' }, { status: 400 });
            const who = await canManageRestaurant(base44, restaurant_id);
            if (who.error) return Response.json({ error: who.error }, { status: who.status });

            const rows = (await base44.asServiceRole.entities.AgentHeartbeat.filter({ restaurant_id, agent_id }))
                .filter(r => r.restaurant_id === restaurant_id && r.agent_id === agent_id);
            if (!rows.length) return Response.json({ error: 'Agent not found' }, { status: 404 });

            const lastSeen = Math.max(...rows.map(r => toMs(r.last_seen)).filter(Number.isFinite), 0);
            if (Date.now() - lastSeen < AGENT_ONLINE_MS) {
                return Response.json({
                    error: 'This agent checked in during the last 5 minutes, so it is still running and would reappear. Turn it off on the device first.',
                }, { status: 409 });
            }
            // Any ticket it was holding goes back to the queue for the agents still here.
            const held = (await base44.asServiceRole.entities.PrintJob.filter({ restaurant_id, status: 'processing' }))
                .filter(j => j.agent_id === agent_id);
            for (const j of held) {
                await base44.asServiceRole.entities.PrintJob.update(j.id, { status: 'pending', agent_id: null });
            }
            for (const r of rows) await base44.asServiceRole.entities.AgentHeartbeat.delete(r.id);
            return Response.json({ success: true, removed: rows.length, released_jobs: held.length });
        }

        // ── LIST: Dashboard fetches jobs — pending/processing always shown, done/failed last 24h
        if (action === 'list') {
            const user = await base44.auth.me().catch(() => null);
            if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
            if (!restaurant_id) return Response.json({ error: 'restaurant_id required' }, { status: 400 });

            // Single query for all jobs in last 24h (includes pending/processing/done/failed)
            // plus a separate safety net for any older pending/processing jobs
            const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
            const [recentJobs, activeJobs] = await Promise.all([
                base44.asServiceRole.entities.PrintJob.filter({ restaurant_id, created_date: { $gte: since } }),
                base44.asServiceRole.entities.PrintJob.filter({ restaurant_id, status: { $in: ['pending', 'processing'] } }),
            ]);
            // Merge and deduplicate — activeJobs catches old stuck jobs outside 24h window
            const allJobs = [...recentJobs, ...activeJobs];
            const unique = Object.values(Object.fromEntries(allJobs.map(j => [j.id, j])));
            unique.sort((a, b) => new Date(b.created_date) - new Date(a.created_date));
            return Response.json({ jobs: unique.slice(0, 50) });
        }

        // ── CLEANUP: Remove old done/failed jobs (called by dashboard)
        if (action === 'cleanup') {
            const user = await base44.auth.me().catch(() => null);
            if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
            if (!restaurant_id) return Response.json({ error: 'restaurant_id required' }, { status: 400 });

            const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
            const [doneOld, failedOld] = await Promise.all([
                base44.asServiceRole.entities.PrintJob.filter({ restaurant_id, status: 'done', created_date: { $lt: cutoff } }),
                base44.asServiceRole.entities.PrintJob.filter({ restaurant_id, status: 'failed', created_date: { $lt: cutoff } }),
            ]);
            const old = [...doneOld, ...failedOld];
            for (const j of old) {
                await base44.asServiceRole.entities.PrintJob.delete(j.id);
            }
            return Response.json({ success: true, deleted: old.length });
        }

        return Response.json({ error: 'Unknown action' }, { status: 400 });
    } catch (error) {
        return Response.json({ error: error.message }, { status: 500 });
    }
});