import test from 'node:test';
import assert from 'node:assert/strict';
import { createCircuit, createLimiter, timedFetch, withLogging } from '../server/http.js';
const response = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
async function captured(run) {
  const lines = [], old = [console.log, console.error];
  console.log = console.error = x => lines.push(JSON.parse(x));
  try { await run(); } finally { [console.log, console.error] = old; }
  return lines;
}
test('a crash returns a plain message and logs the cause once', async () => {
  const res = response();
  const lines = await captured(() => withLogging('demo', async () => { throw new Error('secret table name'); })({ method: 'POST', headers: {}, query: { key: 'cron-secret' } }, res));
  assert.equal(res.statusCode, 500);
  assert.doesNotMatch(JSON.stringify(res.body), /secret/);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].message, 'secret table name');
  assert.doesNotMatch(JSON.stringify(lines), /cron-secret/);
});
test('a stalled upstream becomes a 504 instead of hanging', async () => {
  const real = globalThis.fetch;
  // The real fetch rejects with the signal's own reason; keep the timer alive.
  globalThis.fetch = (_, { signal }) => new Promise((_, reject) => { const t = setInterval(() => {}, 5); signal.addEventListener('abort', () => { clearInterval(t); reject(signal.reason); }); });
  const res = response();
  try { await captured(() => withLogging('demo', () => timedFetch('https://example.test', {}, 20))({ headers: {} }, res)); }
  finally { globalThis.fetch = real; }
  assert.equal(res.statusCode, 504);
});
test('the circuit opens after repeated failures and closes after a success', () => {
  let t = 0; const c = createCircuit({ failures: 2, cooldownMs: 100, now: () => t });
  c.failure(); assert.equal(c.isOpen(), false);
  c.failure(); assert.equal(c.isOpen(), true);
  t = 101; assert.equal(c.isOpen(), false);
  c.failure(); assert.equal(c.isOpen(), true);
  t = 300; c.success(); c.failure(); assert.equal(c.isOpen(), false);
});
test('the limiter is per key and recovers when the window passes', () => {
  let t = 0; const ok = createLimiter({ max: 2, windowMs: 100, now: () => t });
  assert.deepEqual([ok('a'), ok('a'), ok('a'), ok('b')], [true, true, false, true]);
  t = 101; assert.equal(ok('a'), true);
});
