import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);
// A deliberately local-only target: never run fixtures against production.
const args = ['-h', '127.0.0.1', '-p', process.env.TEST_PG_PORT || '55439', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'];
const sql = async q => (await run('psql', [...args, '-q', '-c', q])).stdout.trim();
const anon = q => sql(`begin; set local role anon; ${q}; commit;`).then(x => JSON.parse(x));
const login = (mobile, password, context = 'team') => anon(`select app_login('${mobile}','${password}','${context}')`);
const legacy = p => `encode(digest('momowala:${p}','sha256'),'hex')`;

test('the bcrypt upgrade keeps every existing password working', async () => {
  // Start from the old format, as production is before this migration.
  await sql(`
    delete from app_private.login_attempts where mobile in ('9000000011','9000000012','9452661608','9452661608:recovery');
    insert into carts(id,name,active,owner_mobile,owner_password_hash) values('pw-a','PW',true,'9000000011',${legacy('owner-pass')})
      on conflict(id) do update set owner_password_hash=excluded.owner_password_hash;
    insert into staff(id,cart_id,name,mobile,active,password_hash) values(911,'pw-a','PW Staff','9000000012',true,${legacy('staff-pass')})
      on conflict(id) do update set password_hash=excluded.password_hash;
    update platform set admin_password_hash=${legacy('admin-pass')}, admin_recovery_hash=${legacy('recover-me')} where id=1;`);
  const file = 'supabase/migrations/20261226070000_slow_password_hashes.sql';
  await run('psql', [...args, '-q', '-f', file]);
  await run('psql', [...args, '-q', '-f', file]); // running it twice must be harmless

  assert.equal(await sql(`select bool_and(h like '$2a$10$%') from (select owner_password_hash h from carts where id='pw-a' union all select password_hash from staff where id=911 union all select admin_password_hash from platform union all select admin_recovery_hash from platform) x`), 't');
  assert.equal((await login('9000000011', 'owner-pass')).role, 'owner');
  assert.equal((await login('9000000012', 'staff-pass')).role, 'staff');
  assert.equal((await login('9452661608', 'admin-pass', 'admin')).role, 'admin');
  for (const [m, c] of [['9000000011', 'team'], ['9000000012', 'team'], ['9452661608', 'admin']]) assert.equal((await login(m, 'wrong-pass', c)).status, 'wrong_password');
});

test('every password-changing action writes and accepts the new format', async () => {
  const owner = await login('9000000011', 'owner-pass');
  assert.equal((await anon(`select app_change_owner_password('${owner.token}','owner-next')`)).status, 'ok');
  assert.equal((await login('9000000011', 'owner-pass')).status, 'wrong_password');
  assert.equal((await login('9000000011', 'owner-next')).status, 'ok');
  assert.equal((await anon(`select app_set_staff_password('${owner.token}',911,'staff-next')`)).status, 'ok');
  assert.equal((await login('9000000012', 'staff-next')).status, 'ok');
  const admin = await login('9452661608', 'admin-pass', 'admin');
  assert.equal((await anon(`select app_admin_reset_owner('${admin.token}','pw-a','owner-reset')`)).status, 'ok');
  assert.equal((await login('9000000011', 'owner-reset')).status, 'ok');
  assert.equal((await anon(`select app_admin_recover('9452661608','nope-nope','admin-next')`)).status, 'bad_code');
  assert.equal((await anon(`select app_admin_recover('9452661608','recover-me','admin-next')`)).status, 'ok');
  assert.equal((await login('9452661608', 'admin-next', 'admin')).status, 'ok');
  const next = await login('9000000011', 'owner-reset');
  await sql(`delete from staff where id=912`);
  assert.equal((await anon(`select app_register_staff('${next.token}',912,'New','9000000013','fresh-pass')`)).status, 'ok');
  assert.equal((await login('9000000013', 'fresh-pass')).status, 'ok');
  assert.equal(await sql(`select count(*) from staff where cart_id='pw-a' and password_hash not like '$2a$%'`), '0');
});

test('an account without a password and the hashing helpers stay closed', async () => {
  await sql(`update carts set owner_password_hash=null where id='pw-a'`);
  assert.notEqual((await login('9000000011', 'anything')).status, 'ok');
  await assert.rejects(anon(`select to_json(app_private.password_ok('a','b'))`), /permission denied/);
});
