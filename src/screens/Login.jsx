import { useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { useNavigate, Link } from 'react-router-dom';
import { authLogin, authSetPassword, authAdminRecover } from '../lib/store';
import { brand, colors, PLATFORM_ADMIN_MOBILE } from '../core';
import { LoginFields, LoginShell } from '../components/shared';
import { useStore } from '../store';

function TeamLogin() {
  const { state, updateState, login } = useStore();
  const nav = useNavigate();
  const [mobile, setMobile] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState(null); // { role, cartId } once a first-time set is needed

  const m = mobile.trim();


  const submit = async () => {
    setError('');
    if (!/^\d{10}$/.test(m)) { setError('Enter a 10-digit mobile number.'); return; }
    if (pw.length < 4) { setError('Enter a password of at least 4 characters.'); return; }
    setBusy(true);
    try {
      if (setup) { // second step: confirm + set the first password
        if (pw !== pw2) { setError('The two passwords do not match.'); return; }
        const r = await authSetPassword(setup.role, m, setup.cartId, pw);
        if (r.status === 'ok') { login({ role: r.role, cartId: r.cart_id, token: r.token, expiresAt: r.expiresAt }); nav('/manage'); return; }
        setError(r.message || 'Could not set the password.'); return;
      }
      const r = await authLogin(m, pw);
      if (r.status === 'rpc_missing') { setError('Login is unavailable. Check your connection and retry.'); return; }
      if (r.status === 'ok') { login({ role: r.role, cartId: r.cart_id, name: r.name, token: r.token, expiresAt: r.expiresAt }); nav(r.role === 'owner' ? '/manage' : '/work'); return; }
      if (r.status === 'needs_setup') { setError('Ask the platform admin to set your initial password.'); return; }
      if (r.status === 'no_password') { setError('Your password has not been set yet. Ask your owner.'); return; }
      if (r.status === 'wrong_password') { setError('Wrong password.'); return; }
      setError(r.message || 'This number is not registered. Ask your cart owner or the admin.');
    } catch { setError('Could not connect. Check your internet connection and try again.'); }
    finally { setBusy(false); }
  };

  return (
    <LoginShell
      title={setup ? 'Set your owner password' : 'Cart team login'}
      subtitle={setup ? `First time — set a password for ${m}` : 'Owners and staff sign in here'}
      footer={
        <div style={{ marginTop: 22, textAlign: 'center' }}>
          {!__ANDROID_APP__ && <div style={{ marginBottom: 18 }}><a href="/install.html" style={{ color: brand.tealDark, fontWeight: 700, fontSize: 14 }}>Download Android app (Android 7+)</a></div>}
          <Link to="/" style={{ color: brand.tealDark, fontSize: 13, textDecoration: 'none', fontWeight: 600 }}>← Browse carts as a customer</Link>
          <div style={{ marginTop: 12 }}><Link to="/admin/login" style={{ color: brand.muted, fontSize: 12, textDecoration: 'none' }}>Cartlyft platform admin →</Link></div>
        </div>
      }>
      <LoginFields mobile={mobile} setMobile={setMobile} mobileLocked={!!setup} pw={pw} setPw={setPw} pw2={pw2} setPw2={setPw2}
        showConfirm={!!setup} error={error} busy={busy} onSubmit={submit}
        cta={setup ? 'Set Password & Enter' : 'Login'} />
    </LoginShell>
  );
}


function AdminLogin() {
  const { state, updateState, login } = useStore();
  const nav = useNavigate();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState(false); // first-time admin password set
  const [recover, setRecover] = useState(false); // forgot-password recovery flow
  const [code, setCode] = useState('');

  // The app boots with an empty server state, and server data cannot load
  // before sign-in, so state.platform is {} on this screen. Falling back to the
  // build-time constant keeps p_mobile defined: an undefined argument is
  // dropped by JSON.stringify, PostgREST then cannot resolve app_login's
  // three-argument signature, and the failure surfaces as "Login is
  // unavailable" rather than a wrong password.
  const adminMobile = state.platform.adminMobile || PLATFORM_ADMIN_MOBILE;

  const submitRecover = async () => {
    setError('');
    if (code.trim().length < 4) { setError('Enter your recovery code.'); return; }
    if (pw.length < 4) { setError('New password must be at least 4 characters.'); return; }
    if (pw !== pw2) { setError('The two passwords do not match.'); return; }
    setBusy(true);
    try {
      const r = await authAdminRecover(adminMobile, code.trim(), pw);
      if (r.status === 'ok') { login({ role: 'admin', token: r.token, expiresAt: r.expiresAt }); nav('/admin'); return; }
      if (r.status === 'no_recovery') { setError('No recovery code is set up on this account. Reset from the server instead.'); return; }
      if (r.status === 'bad_code') { setError('That recovery code is not correct.'); return; }
      if (r.status === 'not_registered') { setError('This mobile is not the platform admin.'); return; }
      if (r.status === 'rpc_missing') { setError('Recovery is not available yet — the server update is pending.'); return; }
      setError(r.message || 'Could not reset the password. Please try again.');
    } catch { setError('Could not connect. Check your internet connection and try again.'); }
    finally { setBusy(false); }
  };


  const submit = async () => {
    setError('');
    if (pw.length < 4) { setError('Enter a password of at least 4 characters.'); return; }
    setBusy(true);
    try {
      if (setup) {
        if (pw !== pw2) { setError('The two passwords do not match.'); return; }
        const r = await authSetPassword('admin', adminMobile, null, pw);
        if (r.status === 'ok') { login({ role: 'admin', token: r.token, expiresAt: r.expiresAt }); nav('/admin'); return; }
        setError(r.message || 'Could not set the password.'); return;
      }
      const r = await authLogin(adminMobile, pw, 'admin');
      if (r.status === 'rpc_missing') { setError('Login is unavailable. Check your connection and retry.'); return; }
      if (r.status === 'ok') { login({ role: 'admin', token: r.token, expiresAt: r.expiresAt }); nav('/admin'); return; }
      if (r.status === 'needs_setup') { setError('Contact the platform administrator to finish setup.'); return; }
      setError(r.message || 'Wrong password.');
    } catch { setError('Could not connect. Check your internet connection and try again.'); }
    finally { setBusy(false); }
  };

  if (recover) {
    const codeInputStyle = { width: '100%', padding: '13px 14px', border: `2px solid ${colors.border}`, borderRadius: 10, fontSize: 16, boxSizing: 'border-box', marginBottom: 12, background: '#fff' };
    return (
      <LoginShell
        title="Reset admin password"
        subtitle={`Enter your recovery code · ${adminMobile}`}
        footer={<div style={{ marginTop: 22, textAlign: 'center' }}><button onClick={() => { setRecover(false); setError(''); setCode(''); }} style={{ background: 'none', border: 'none', color: brand.muted, fontSize: 13, cursor: 'pointer' }}>← Back to login</button></div>}>
        <div style={{ background: '#fff', border: `1px solid ${brand.border}`, borderRadius: 16, padding: 20 }}>
          <div style={{ fontSize: 12, color: colors.muted, marginBottom: 6, fontWeight: 600 }}>RECOVERY CODE</div>
          <input type="text" autoComplete="off" value={code} onChange={e => setCode(e.target.value)}
            placeholder="Your recovery code" style={codeInputStyle} />
          <div style={{ fontSize: 12, color: colors.muted, marginBottom: 6, fontWeight: 600 }}>NEW PASSWORD</div>
          <input type="password" value={pw} onChange={e => setPw(e.target.value)} placeholder="••••" style={codeInputStyle} />
          <div style={{ fontSize: 12, color: colors.muted, marginBottom: 6, fontWeight: 600 }}>CONFIRM NEW PASSWORD</div>
          <input type="password" value={pw2} onChange={e => setPw2(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && submitRecover()} placeholder="••••" style={codeInputStyle} />
          {error && <div style={{ display: 'flex', gap: 8, alignItems: 'center', background: '#FFE7E7', color: colors.red, padding: 10, borderRadius: 8, fontSize: 13, fontWeight: 600, marginBottom: 12 }}><AlertCircle size={15} /> {error}</div>}
          <button onClick={submitRecover} disabled={busy} style={{ width: '100%', padding: 15, background: brand.navy, color: '#fff', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 15, cursor: busy ? 'wait' : 'pointer', opacity: busy ? 0.7 : 1 }}>Reset password & enter</button>
        </div>
      </LoginShell>
    );
  }

  return (
    <LoginShell
      title={setup ? 'Set admin password' : 'Cartlyft admin'}
      subtitle={`Platform super-admin · ${adminMobile}`}
      footer={<div style={{ marginTop: 22, textAlign: 'center' }}><Link to="/login" style={{ color: brand.muted, fontSize: 13, textDecoration: 'none' }}>← Cart team login</Link></div>}>
      <LoginFields mobile={adminMobile} mobileLocked pw={pw} setPw={setPw} pw2={pw2} setPw2={setPw2}
        showConfirm={setup} error={error} busy={busy} onSubmit={submit}
        cta={setup ? 'Set Password & Enter' : 'Login'} />
      {!setup && (
        <div style={{ marginTop: 14, textAlign: 'center' }}>
          <button onClick={() => { setRecover(true); setError(''); setPw(''); setPw2(''); }} style={{ background: 'none', border: 'none', color: brand.muted, fontSize: 13, cursor: 'pointer', textDecoration: 'underline' }}>Forgot password?</button>
        </div>
      )}
    </LoginShell>
  );
}

// ═══════════════════════════════════════════════
// CARTLYFT ADMIN APP — platform / multi-tenant control
// ═══════════════════════════════════════════════

export { TeamLogin, AdminLogin };
