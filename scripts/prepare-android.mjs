import { cpSync, mkdirSync, rmSync, existsSync, readFileSync, readdirSync } from 'node:fs';
const destination = 'android/app/src/main/assets/web';
if (!existsSync('dist-android/index.html')) throw new Error('Run the Android web build first.');
// Build output must contain the native mode guard; never copy server environment files.
const html = readFileSync('dist-android/index.html', 'utf8');
if (!html.includes('legacy')) throw new Error('The Android compatibility bundle is missing.');
// The APK serves every screen from this bundled copy, so the Supabase URL and
// anon key must be compiled into it. A build without .env.local (a fresh clone
// or a git worktree) produces a bundle whose client is never constructed, and
// every sign-in then fails with "Login is unavailable". Fail the build instead.
const bundled = readdirSync('dist-android/assets')
  .filter((name) => name.endsWith('.js'))
  .map((name) => readFileSync(`dist-android/assets/${name}`, 'utf8'))
  .join('');
if (!/https:\/\/[a-z0-9]+\.supabase\.co/.test(bundled))
  throw new Error('The Android bundle has no Supabase URL. Build with .env.local present.');
if (!/eyJ[A-Za-z0-9_-]{30,}/.test(bundled))
  throw new Error('The Android bundle has no Supabase key. Build with .env.local present.');
rmSync(destination, { recursive: true, force: true });
mkdirSync(destination, { recursive: true });
for (const name of ['index.html', 'assets', 'version.json']) cpSync(`dist-android/${name}`, `${destination}/${name}`, { recursive: true });
cpSync('public/momowala-logo.png', `${destination}/momowala-logo.png`);
console.log('Bundled Android screens prepared. No API secrets or APK downloads copied.');
