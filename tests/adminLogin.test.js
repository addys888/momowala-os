import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Regression: admin sign-in broke because the screen read the admin mobile from
// server state, which is empty before sign-in. authLogin then sent p_mobile as
// undefined, JSON.stringify dropped the key, PostgREST could not resolve
// app_login(p_mobile, p_password, p_context), and the PGRST202 answer was
// reported to the user as "Login is unavailable".

const login = readFileSync(new URL('../src/screens/Login.jsx', import.meta.url), 'utf8');
const core = readFileSync(new URL('../src/core.jsx', import.meta.url), 'utf8');
const serverState = readFileSync(new URL('../src/lib/serverState.js', import.meta.url), 'utf8');

test('boot state carries no platform record, so the screen cannot rely on it', () => {
  assert.match(serverState, /platform:\{\}/, 'emptyServerState no longer starts with an empty platform');
});

test('the admin mobile falls back to the build-time constant', () => {
  assert.match(login, /state\.platform\.adminMobile \|\| PLATFORM_ADMIN_MOBILE/);
  assert.match(login, /PLATFORM_ADMIN_MOBILE.*from '\.\.\/core'/);
  assert.match(core, /const PLATFORM_ADMIN_MOBILE = '\d{10}'/, 'the constant must be a 10-digit number');
});

test('undefined RPC arguments are sent as null, never dropped', async () => {
  const { rpcArgs } = await import('../src/lib/rpcArgs.js');
  const sent = rpcArgs({ p_mobile: undefined, p_password: 'x', p_context: 'admin' });
  assert.deepEqual(Object.keys(sent).sort(), ['p_context', 'p_mobile', 'p_password']);
  assert.equal(sent.p_mobile, null);
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(sent))).sort(), ['p_context', 'p_mobile', 'p_password'],
    'the call must keep its shape after serialisation');
});

test('rpcArgs leaves defined values untouched', () => {
  return import('../src/lib/rpcArgs.js').then(({ rpcArgs }) => {
    assert.deepEqual(rpcArgs({ a: 0, b: '', c: false, d: null }), { a: 0, b: '', c: false, d: null });
  });
});
