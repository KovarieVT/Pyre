// Sign-in and account creation.
import { html, cls, useState } from '../lib.js';
import { S, signIn, signOut, isReturning, DEFAULT_SERVER } from '../store.js';
import { Icon, Logo, Btn, Field, Spinner } from './common.js';

export function AuthScreen() {
  const [mode, setMode] = useState(isReturning() ? 'login' : 'register');
  const [f, setF] = useState({ server: S.server || DEFAULT_SERVER, username: '', password: '', displayName: '' });
  const [showServer, setShowServer] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      await signIn(mode, { ...f, displayName: f.displayName.trim() || undefined });
    } catch (ex) {
      setErr(ex.message);
      setBusy(false);
    }
  };
  return html`<div class="auth">
    <img class="auth-art" src="assets/art/hero.jpg" alt="" draggable=${false} />
    <form class="auth-card" onSubmit=${submit}>
      <div class="auth-brand"><${Logo} width=${190} /><p>Connect. Chat. Belong.</p></div>
      <h1>${mode === 'login' ? 'Welcome back' : 'Create your account'}</h1>
      <${Field} label="Username"><input class="input" name="username" autocomplete="username" autofocus maxlength="32" value=${f.username} onInput=${set('username')} /><//>
      ${mode === 'register' && html`<${Field} label="Display name" hint="How your name appears to others. You can change it later.">
        <input class="input" maxlength="32" value=${f.displayName} placeholder=${f.username} onInput=${set('displayName')} /><//>`}
      <${Field} label="Password" hint=${mode === 'register' ? 'At least 6 characters.' : ''}>
        <input class="input" type="password" name="password" autocomplete=${mode === 'login' ? 'current-password' : 'new-password'} value=${f.password} onInput=${set('password')} /><//>
      <button type="button" class="link-btn" onClick=${() => setShowServer(!showServer)}><${Icon} name="server" size=${15} /> Server: ${f.server.replace(/^https?:\/\//, '')}</button>
      ${showServer && html`<${Field} label="Server address" hint="Leave this as it is to use the Pyre server on this PC, or enter the address a friend gave you.">
        <input class="input" value=${f.server} placeholder=${DEFAULT_SERVER} onInput=${set('server')} /><//>`}
      ${err && html`<div class="form-error">${err}</div>`}
      <${Btn} kind="primary" class="wide" type="submit" disabled=${busy || !f.username.trim() || !f.password} onClick=${submit}>${busy ? html`<${Spinner} size=${18} />` : mode === 'login' ? 'Sign in' : 'Create account'}<//>
      <p class="auth-switch">${mode === 'login' ? 'New to Pyre?' : 'Already have an account?'}
        <button type="button" class="link-btn" onClick=${() => { setMode(mode === 'login' ? 'register' : 'login'); setErr(''); }}>${mode === 'login' ? 'Create an account' : 'Sign in'}</button></p>
    </form>
  </div>`;
}

export function Connecting() {
  return html`<div class="auth">
    <img class="auth-art" src="assets/art/hero.jpg" alt="" draggable=${false} />
    <div class="auth-card center"><div class="auth-brand"><${Logo} width=${190} /></div>
      <${Spinner} size=${30} /><p class=${cls('muted', S.connectError && 'warn')}>${S.connectError || `Connecting to ${S.server.replace(/^https?:\/\//, '')}…`}</p>
      <button class="link-btn" onClick=${() => signOut()}>Use a different account or server</button>
    </div>
  </div>`;
}
