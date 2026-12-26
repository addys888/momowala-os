// Shared plumbing for the serverless functions: bounded upstream calls,
// one structured log line per request, and errors that never leak internals.

// A stalled upstream must fail quickly instead of holding the function open.
export function timedFetch(url, init = {}, ms = 10000) {
  return fetch(url, { ...init, signal: init.signal || AbortSignal.timeout(ms) });
}

// One JSON object per line, so Vercel logs can be filtered by field. Never pass
// tokens, phone numbers, request bodies or full URLs (cron keys can sit in ?key=).
export function log(level, event, fields = {}) {
  const line = JSON.stringify({ level, event, at: new Date().toISOString(), ...fields });
  (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(line);
}

export function withLogging(route, handler) {
  return async function logged(req, res) {
    const started = Date.now();
    let failure;
    try { return await handler(req, res); }
    catch (e) {
      failure = e;
      const timeout = e?.name === 'TimeoutError' || e?.name === 'AbortError';
      return res.status(timeout ? 504 : 500).json({ error: timeout ? 'The server took too long. Please try again.' : 'Something went wrong. Please try again.' });
    } finally {
      const status = res.statusCode;
      log(failure || status >= 500 ? 'error' : 'info', 'request', {
        route, method: req.method, status, ms: Date.now() - started,
        requestId: req.headers?.['x-vercel-id'],
        ...(failure ? { error: failure.name, message: failure.message } : {}),
      });
    }
  };
}

// Stops calling a provider that keeps failing, then allows a trial call after
// the cooldown. State is per warm instance: it sheds load, it is not a quota.
export function createCircuit({ failures = 3, cooldownMs = 60000, now = Date.now } = {}) {
  let failed = 0, openUntil = 0;
  return {
    isOpen: () => now() < openUntil,
    success() { failed = 0; openUntil = 0; },
    failure() { if (++failed >= failures) openUntil = now() + cooldownMs; },
  };
}

// Sliding-window limiter, also per warm instance. Login throttling, which must
// be exact, lives in the database.
export function createLimiter({ max, windowMs, now = Date.now }) {
  const hits = new Map();
  return key => {
    const cutoff = now() - windowMs;
    for (const [k, times] of hits) if (times.at(-1) <= cutoff) hits.delete(k);
    const recent = (hits.get(key) || []).filter(t => t > cutoff);
    if (recent.length >= max) return false;
    hits.set(key, [...recent, now()]);
    return true;
  };
}
