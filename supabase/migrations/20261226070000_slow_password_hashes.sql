-- Store passwords as bcrypt instead of a single fast SHA-256.
-- Argon2id is not available in the database's pgcrypto; bcrypt is.
--
-- The existing SHA-256 digest is wrapped, bcrypt(app_hash(password)), so every
-- stored password is upgraded at once and nobody has to reset or sign in again.
-- Wrapping also keeps input under bcrypt's 72-byte limit.
-- One-way: take a backup first. The app itself needs no change.
begin;

create or replace function app_private.password_new(p text) returns text
language sql volatile set search_path = public, extensions as $$
  select crypt(public.app_hash(p), gen_salt('bf', 10));
$$;

create or replace function app_private.password_ok(p text, h text) returns boolean
language sql stable set search_path = public, extensions as $$
  select coalesce(case when h like '$2%' then crypt(public.app_hash(p), h) = h
                       else h = public.app_hash(p) end, false);
$$;
revoke all on function app_private.password_new(text), app_private.password_ok(text, text) from public, anon, authenticated;

-- Swap only the hashing calls inside the deployed functions, so nothing else in
-- them can drift from what is live.
do $$
declare f record; def text;
begin
  for f in
    select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f' and p.proname <> 'app_hash' and p.prosrc like '%app_hash(%'
  loop
    def := pg_get_functiondef(f.oid);
    def := regexp_replace(def, '([a-z_.]+)\s*<>\s*app_hash\((coalesce\([a-z_]+, ''''\)|[a-z_]+)\)', 'not app_private.password_ok(\2, \1)', 'g');
    def := regexp_replace(def, '\mapp_hash\(', 'app_private.password_new(', 'g');
    execute def;
    raise notice 'updated %', f.proname;
  end loop;
end $$;

update platform set admin_password_hash = crypt(admin_password_hash, gen_salt('bf', 10)) where admin_password_hash ~ '^[0-9a-f]{64}$';
update platform set admin_recovery_hash = crypt(admin_recovery_hash, gen_salt('bf', 10)) where admin_recovery_hash ~ '^[0-9a-f]{64}$';
update carts set owner_password_hash = crypt(owner_password_hash, gen_salt('bf', 10)) where owner_password_hash ~ '^[0-9a-f]{64}$';
update staff set password_hash = crypt(password_hash, gen_salt('bf', 10)) where password_hash ~ '^[0-9a-f]{64}$';

commit;
