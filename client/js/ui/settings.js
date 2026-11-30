// Settings: user settings (account, appearance, layout, voice, plug-ins, developer, server) and community settings.
import { html, cls, useState, useEffect, useRef, copyText, fmtAgo } from '../lib.js';
import { S, DEFAULT_LAYOUT, setPref, setLayout, signOut, openModal, closeModal, toast, run, changed, can, nameIn, myTopPosition, userOf } from '../store.js';
import { api, fileUrl } from '../api.js';
import { Icon, Avatar, Btn, Field, Modal, Toggle, SettingRow, Spinner, Empty, ConfirmModal, PromptModal, pickFile, IconBtn } from './common.js';
import { ImagePicker, moderation, openProfile } from './dialogs.js';
import { plugins } from '../plugins.js';
import { host } from '../host.js';
import { voice, micLevel } from '../voice.js';
import { themeSwatch } from '../themes.js';
import { openThemeStudio, themeMenu, importThemeFile, importThemeCode } from './themestudio.js';

export const THEMES = [
  { id: 'ember', name: 'Ember', desc: 'Black and red fire', swatch: ['#0a0404', '#ff6a1a', '#ff3b1f'] },
  { id: 'onyx', name: 'Onyx', desc: 'Onyx grey, yellow flame', swatch: ['#1b1c1f', '#ffc933', '#ff9f1a'] },
  { id: 'abyss', name: 'Abyss', desc: 'Deep violet night', swatch: ['#0b0716', '#a970ff', '#ff5fa2'] },
  { id: 'daylight', name: 'Daylight', desc: 'Light, warm paper', swatch: ['#f6efe9', '#f2551c', '#ffb347'] },
];
export const LAYOUT_PRESETS = [
  { id: 'classic', name: 'Classic', desc: 'Sidebar, list, chat, members', layout: { order: ['nav', 'list', 'main', 'aside'] } },
  { id: 'mirrored', name: 'Mirrored', desc: 'Everything flipped to the right', layout: { order: ['aside', 'main', 'list', 'nav'] } },
  { id: 'centered', name: 'Chat first', desc: 'Chat on the left, lists on the right', layout: { order: ['nav', 'main', 'list', 'aside'] } },
  { id: 'focus', name: 'Focus', desc: 'Compact sidebar, no member list', layout: { order: ['nav', 'list', 'main', 'aside'], compactNav: true, hidden: { aside: true } } },
];

// ------------------------------------------------------------------ sections
function Account() {
  const me = S.me;
  const [displayName, setDisplayName] = useState(me.displayName);
  const [bio, setBio] = useState(me.bio || '');
  const [pw, setPw] = useState({ current: '', password: '' });
  const dirty = displayName !== me.displayName || bio !== (me.bio || '');
  const save = (patch, ok = 'Profile updated') => run(() => api('PATCH', '/users/@me', patch), ok);
  return html`<div>
    <h2 class="settings-title">My Account</h2>
    <div class="account-card">
      <${ImagePicker} value=${me.avatar} onChange=${(avatar) => save({ avatar }, 'Avatar updated')} size=${96} label="Change avatar" />
      <div><b class="account-name">${me.displayName}</b><div class="muted">@${me.username}</div>${S.prefs.devMode && html`<div class="muted mono">ID ${me.id}</div>`}</div>
    </div>
    <${Field} label="Display name"><input class="input" maxlength="32" value=${displayName} onInput=${(e) => setDisplayName(e.target.value)} /><//>
    <${Field} label="About me"><textarea class="input" rows="3" maxlength="400" value=${bio} onInput=${(e) => setBio(e.target.value)} placeholder="Tell people a little about yourself" /><//>
    <${Field} label="Profile banner" hint="Shown at the top of your profile."><div class="banner-pick" style=${me.banner ? `background-image:url("${fileUrl(me.banner)}")` : ''}>
      <${ImagePicker} value=${me.banner} round=${false} size=${0} onChange=${(banner) => save({ banner }, 'Banner updated')} label="Upload banner" /></div><//>
    <div class="settings-actions"><${Btn} kind="primary" disabled=${!dirty || !displayName.trim()} onClick=${() => save({ displayName, bio })}>Save changes<//></div>
    <h3 class="settings-sub">Password</h3>
    <div class="form-row">
      <${Field} label="Current password"><input class="input" type="password" value=${pw.current} onInput=${(e) => setPw({ ...pw, current: e.target.value })} /><//>
      <${Field} label="New password"><input class="input" type="password" value=${pw.password} onInput=${(e) => setPw({ ...pw, password: e.target.value })} /><//>
    </div>
    <div class="settings-actions"><${Btn} disabled=${!pw.current || pw.password.length < 6} onClick=${() => run(async () => { await api('POST', '/users/@me/password', pw); setPw({ current: '', password: '' }); }, 'Password changed. Other devices were signed out.')}>Change password<//></div>
    <h3 class="settings-sub">Session</h3>
    <p class="muted">Connected to <b>${S.server}</b></p>
    <div class="settings-actions"><${Btn} kind="danger" icon="log-out" onClick=${() => { closeModal(); signOut(); }}>Sign out<//></div>
  </div>`;
}

function Appearance() {
  const P = S.prefs;
  const pickBg = async () => {
    const f = await pickFile('image/png,image/jpeg,image/webp');
    if (!f) return;
    if (f.size > 4 * 1024 * 1024) return toast('Pick an image under 4 MB.', 'error');
    const r = new FileReader();
    r.onload = () => setPref('background', r.result);
    r.readAsDataURL(f);
  };
  const importCss = async () => {
    const f = await pickFile('.css,text/css');
    if (f) setPref('customCss', await f.text());
  };
  return html`<div>
    <h2 class="settings-title">Appearance</h2>
    <h3 class="settings-sub">Theme</h3>
    <div class="theme-grid">${THEMES.map((t) => html`<button key=${t.id} class=${cls('theme-card', P.theme === t.id && 'active')} onClick=${() => setPref('theme', t.id)}>
      <div class="theme-swatch" style=${`background:linear-gradient(135deg, ${t.swatch[0]} 55%, ${t.swatch[1]} 55%, ${t.swatch[2]})`} />
      <b>${t.name}</b><span>${t.desc}</span></button>`)}</div>
    <h3 class="settings-sub">Your themes</h3>
    <p class="muted">Build your own with color sliders, start from a color combo, or add one a friend shared. Right-click a theme to edit, share or delete it.</p>
    <div class="theme-grid">
      ${(P.customThemes || []).map((t) => html`<div key=${t.id} role="button" tabindex="0" class=${cls('theme-card custom', P.theme === t.id && 'active')}
        onClick=${() => setPref('theme', t.id)} onKeyDown=${(e) => e.key === 'Enter' && setPref('theme', t.id)} onContextMenu=${(e) => themeMenu(e, t)}>
        <div class="theme-swatch" style=${`background:${themeSwatch(t)}`}>
          <button class="theme-more" title="Edit, share or delete" onClick=${(e) => { e.stopPropagation(); themeMenu(e, t); }}><${Icon} name="ellipsis" size=${18} /></button></div>
        <b>${t.name}</b><span>Custom theme</span></div>`)}
      <button class="theme-card create" onClick=${() => openThemeStudio()}><div class="theme-swatch plus"><${Icon} name="plus" size=${30} /></div><b>Create a theme</b><span>Color sliders and combos</span></button>
    </div>
    <div class="settings-actions left"><${Btn} small icon="upload" onClick=${importThemeFile}>Import a theme file<//><${Btn} small icon="link" onClick=${importThemeCode}>Paste a share code<//></div>
    <h3 class="settings-sub">Chat</h3>
    <${SettingRow} title="Message style" desc="Bubbles puts your messages on the right. Cozy lines everything up on the left, like Discord.">
      <div class="seg small">${[['bubbles', 'Bubbles'], ['cozy', 'Cozy']].map(([id, label]) => html`<button key=${id} class=${cls(P.chatStyle === id && 'active')} onClick=${() => setPref('chatStyle', id)}>${label}</button>`)}</div><//>
    <h3 class="settings-sub">Background</h3>
    <${SettingRow} title="Custom background image" desc="Replaces the fire backdrop behind every page on this device.">
      <${Btn} small onClick=${pickBg}>Choose image<//>${P.background && html`<${Btn} small kind="ghost" onClick=${() => setPref('background', '')}>Remove<//>`}<//>
    <h3 class="settings-sub">Custom CSS</h3>
    <p class="muted">Write your own theme. Pyre's colors are CSS variables such as <code class="code-inline">--accent</code>, <code class="code-inline">--panel</code> and <code class="code-inline">--text</code>.</p>
    <textarea class="input mono" rows="7" spellcheck=${false} placeholder=${':root { --accent: #ff4fd8; }'} value=${P.customCss} onChange=${(e) => setPref('customCss', e.target.value)} />
    <div class="settings-actions"><${Btn} small icon="upload" onClick=${importCss}>Import .css file<//>${P.customCss && html`<${Btn} small kind="ghost" onClick=${() => setPref('customCss', '')}>Clear<//>`}</div>
  </div>`;
}

function Layout({ close }) {
  const L = S.prefs.layout;
  const same = (p) => JSON.stringify({ ...DEFAULT_LAYOUT, ...p.layout, widths: L.widths, topbar: L.topbar }) === JSON.stringify(L);
  return html`<div>
    <h2 class="settings-title">Layout</h2>
    <p class="muted">Move panels wherever you like. Drag the edges between panels at any time to resize them.</p>
    <div class="settings-actions left"><${Btn} kind="primary" icon="move" onClick=${() => { close(); S.layoutEdit = true; changed(); }}>Rearrange panels<//>
      <${Btn} icon="rotate-ccw" onClick=${() => setPref('layout', DEFAULT_LAYOUT)}>Reset layout<//></div>
    <h3 class="settings-sub">Presets</h3>
    <div class="theme-grid">${LAYOUT_PRESETS.map((p) => html`<button key=${p.id} class=${cls('theme-card', same(p) && 'active')} onClick=${() => setPref('layout', { ...DEFAULT_LAYOUT, widths: L.widths, topbar: L.topbar, ...p.layout })}>
      <div class="layout-thumb">${p.layout.order.filter((k) => !(p.layout.hidden || {})[k]).map((k) => html`<i key=${k} class=${cls('lt-' + k, k === 'nav' && p.layout.compactNav && 'compact')} />`)}</div>
      <b>${p.name}</b><span>${p.desc}</span></button>`)}</div>
    <h3 class="settings-sub">Options</h3>
    <${SettingRow} title="Compact sidebar" desc="Show only icons in the sidebar."><${Toggle} checked=${L.compactNav} onChange=${(v) => setLayout({ compactNav: v })} /><//>
    <${SettingRow} title="Show member list" desc="The panel listing who's in a community."><${Toggle} checked=${!L.hidden.aside} onChange=${(v) => setLayout({ hidden: { ...L.hidden, aside: !v } })} /><//>
    <${SettingRow} title="Show channel and message list" desc="The panel listing channels or conversations."><${Toggle} checked=${!L.hidden.list} onChange=${(v) => setLayout({ hidden: { ...L.hidden, list: !v } })} /><//>
    <${SettingRow} title="Top bar position" desc="Where the search bar and quick buttons sit.">
      <div class="seg small">${[['top', 'Top'], ['bottom', 'Bottom']].map(([id, label]) => html`<button key=${id} class=${cls(L.topbar === id && 'active')} onClick=${() => setLayout({ topbar: id })}>${label}</button>`)}</div><//>
  </div>`;
}

function VoiceVideo() {
  const [devices, setDevices] = useState([]);
  const [testing, setTesting] = useState(null); // MediaStream while testing the mic
  const [level, setLevel] = useState(0);
  const P = S.prefs;
  const load = async (ask) => {
    try {
      if (ask) (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop());
      setDevices(await navigator.mediaDevices.enumerateDevices());
    } catch {
      toast('Microphone access was blocked.', 'error');
    }
  };
  useEffect(() => {
    load(false);
  }, []);
  useEffect(() => {
    if (!testing && !voice.channelId) return setLevel(0);
    let ctx, an, buf, raf;
    if (testing) {
      ctx = new AudioContext();
      an = ctx.createAnalyser();
      an.fftSize = 512;
      buf = new Uint8Array(an.fftSize);
      ctx.createMediaStreamSource(testing).connect(an);
    }
    const tick = () => {
      if (an) {
        an.getByteTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += (v - 128) * (v - 128);
        setLevel(Math.sqrt(sum / buf.length) / 128);
      } else setLevel(micLevel());
      raf = setTimeout(tick, 80);
    };
    tick();
    return () => {
      clearTimeout(raf);
      if (ctx) ctx.close();
      if (testing) testing.getTracks().forEach((t) => t.stop());
    };
  }, [testing, voice.channelId]);
  const test = async () => {
    if (testing) return setTesting(null);
    try {
      setTesting(await navigator.mediaDevices.getUserMedia({ audio: { deviceId: P.mic ? { exact: P.mic } : undefined, echoCancellation: P.echoCancellation, noiseSuppression: P.noiseSuppression } }));
      load(false);
    } catch {
      toast("Couldn't open that microphone.", 'error');
    }
  };
  const named = devices.some((d) => d.label);
  const options = (kind) => [html`<option value="">System default</option>`, ...devices.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== 'default').map((d) => html`<option key=${d.deviceId} value=${d.deviceId}>${d.label || 'Unnamed device'}</option>`)];
  return html`<div>
    <h2 class="settings-title">Voice & Video</h2>
    ${!named && html`<div class="notice"><${Icon} name="info" size=${18} /><span>Device names appear after you allow microphone access.</span><${Btn} small onClick=${() => load(true)}>Allow<//></div>`}
    <${Field} label="Microphone"><select class="input" value=${P.mic} onChange=${(e) => setPref('mic', e.target.value)}>${options('audioinput')}</select><//>
    <${Field} label="Speakers / headphones"><select class="input" value=${P.speaker} onChange=${(e) => setPref('speaker', e.target.value)}>${options('audiooutput')}</select><//>
    <${Field} label="Camera"><select class="input" value=${P.camera} onChange=${(e) => setPref('camera', e.target.value)}>${options('videoinput')}</select><//>
    <${SettingRow} title="Mic test" desc=${voice.channelId ? "Showing your live level from the call you're in." : 'Speak and watch the bar move.'}>
      <div class="meter"><i style=${`width:${Math.min(100, Math.round(level * 400))}%`} /></div>
      ${!voice.channelId && html`<${Btn} small onClick=${test}>${testing ? 'Stop' : 'Test'}<//>`}<//>
    <h3 class="settings-sub">Processing</h3>
    <${SettingRow} title="Echo cancellation" desc="Stops your speakers from being picked up by your mic."><${Toggle} checked=${P.echoCancellation} onChange=${(v) => setPref('echoCancellation', v)} /><//>
    <${SettingRow} title="Noise suppression" desc="Filters out fans, keyboards and background hum."><${Toggle} checked=${P.noiseSuppression} onChange=${(v) => setPref('noiseSuppression', v)} /><//>
  </div>`;
}

function Notifications() {
  const P = S.prefs;
  return html`<div>
    <h2 class="settings-title">Notifications</h2>
    <${SettingRow} title="Sounds" desc="Play a sound for direct messages, mentions and incoming calls."><${Toggle} checked=${P.sounds} onChange=${(v) => setPref('sounds', v)} /><//>
    <${SettingRow} title="Desktop notifications" desc="Show a Windows notification and flash the taskbar when Pyre isn't focused."><${Toggle} checked=${P.desktopNotifs} onChange=${(v) => setPref('desktopNotifs', v)} /><//>
    <p class="muted">Setting your status to Do Not Disturb silences both.</p>
  </div>`;
}

function Plugins() {
  const install = async () => {
    const f = await pickFile('.js,.mjs,text/javascript');
    if (!f) return;
    const code = await f.text();
    openModal(ConfirmModal, {
      title: `Install ${f.name}?`, confirm: 'Install',
      text: 'Plug-ins run inside Pyre with full access to your account on this device. Only install plug-ins from people you trust.',
      onConfirm: async () => {
        const p = await plugins.install(code, f.name);
        toast(`Installed ${p.meta.name}`, 'ok');
      },
    });
  };
  const row = (p) => html`<div class=${cls('plugin', p.error && 'broken')} key=${p.id}>
    <div class="plugin-icon"><${Icon} name=${p.source === 'builtin' ? 'package' : 'puzzle'} size=${22} /></div>
    <div class="plugin-main"><b>${p.meta.name} ${p.meta.version && html`<span class="muted">v${p.meta.version}</span>`} ${p.source === 'builtin' && html`<span class="tag">BUILT-IN</span>`}</b>
      <span>${p.meta.description || 'No description.'}</span>${p.meta.author && html`<span class="muted">by ${p.meta.author}</span>`}
      ${p.error && html`<span class="form-error">${p.error}</span>`}</div>
    ${p.source === 'user' && html`<${IconBtn} icon="trash-2" label="Uninstall" class="plain" onClick=${() => plugins.uninstall(p.id).then(() => toast('Plug-in removed'))} />`}
    <${Toggle} checked=${!!S.prefs.plugins[p.id]} disabled=${!p.module} onChange=${(v) => plugins.setEnabled(p.id, v)} />
  </div>`;
  return html`<div>
    <h2 class="settings-title">Plug-ins</h2>
    <p class="muted">Plug-ins add commands, menu items, pages and styles to Pyre on this device. Type <code class="code-inline">/</code> in any chat to see commands from the plug-ins you've switched on.</p>
    <div class="settings-actions left"><${Btn} kind="primary" icon="upload" onClick=${install}>Install from file<//></div>
    <div class="plugin-list">${plugins.list.map(row)}</div>
    <h3 class="settings-sub">Write your own</h3>
    <p class="muted">A plug-in is one JavaScript file. This one adds a <code class="code-inline">/hello</code> command:</p>
    <pre class="code-block"><code>${`export default {
  name: 'Hello',
  version: '1.0.0',
  description: 'Adds /hello',
  start(pyre) {
    pyre.commands.register({
      name: 'hello',
      description: 'Say hello',
      run: (args) => 'Hello ' + (args || 'world') + '! 🔥',
    });
    pyre.on('MESSAGE_CREATE', ({ message }) => console.log(message));
  },
};`}</code></pre>
  </div>`;
}

function Developer() {
  const [apps, setApps] = useState(null);
  const [token, setToken] = useState(null); // { appId, token }
  const load = () => api('GET', '/apps').then(setApps).catch((e) => toast(e.message, 'error'));
  useEffect(() => {
    load();
  }, []);
  const create = () => openModal(PromptModal, {
    title: 'New application', label: 'Name', placeholder: 'Ember Bot', confirm: 'Create', maxLength: 32, hint: 'This creates a bot account you can control from code.',
    onSubmit: async (name) => {
      const a = await api('POST', '/apps', { name });
      setToken({ appId: a.id, token: a.token });
      load();
    },
  });
  const myAdminCommunities = [...S.communities.values()].filter((c) => can(c, 'MANAGE_COMMUNITY'));
  return html`<div>
    <h2 class="settings-title">Developer</h2>
    <${SettingRow} title="Developer Mode" desc='Adds "Copy ID" to the right-click menus of messages, people, channels and communities.'>
      <${Toggle} checked=${S.prefs.devMode} onChange=${(v) => setPref('devMode', v)} /><//>
    ${host.available && html`<${SettingRow} title="Inspector" desc="Open the browser developer tools for the Pyre window."><${Btn} small icon="bug" onClick=${() => host.send('devtools')}>Open DevTools<//><//>`}
    <h3 class="settings-sub">Applications and bots</h3>
    <p class="muted">Each application has a bot account. Bots use the same API as the app: REST at <code class="code-inline">${S.server}/api</code> and the realtime gateway at <code class="code-inline">${S.server.replace(/^http/, 'ws')}/gateway</code>. A small bot library and example are in the <code class="code-inline">sdk</code> folder of the Pyre repository.</p>
    <div class="settings-actions left"><${Btn} kind="primary" icon="plus" onClick=${create}>New application<//></div>
    ${!apps ? html`<${Spinner} />` : !apps.length ? html`<${Empty} icon="bot" title="No applications yet">Create one to get a bot token.<//>` : html`<div class="plugin-list">${apps.map((a) => html`<div class="plugin app" key=${a.id}>
      <${Avatar} user=${a.bot} size=${44} />
      <div class="plugin-main"><b>${a.name} <span class="tag">BOT</span></b><span class="muted">@${a.bot.username}${S.prefs.devMode ? ` · app ${a.id} · bot ${a.bot.id}` : ''}</span>
        ${token && token.appId === a.id && html`<div class="token"><code>${token.token}</code><${Btn} small icon="copy" onClick=${() => copyText(token.token).then(() => toast('Token copied', 'ok'))}>Copy<//></div>
          <span class="form-error">Copy this token now. It won't be shown again, and anyone who has it controls the bot.</span>`}
        <div class="app-actions">
          <${Btn} small icon="key-round" onClick=${() => openModal(ConfirmModal, { title: 'Reset token?', text: 'The old token stops working immediately.', confirm: 'Reset', onConfirm: async () => setToken({ appId: a.id, token: (await api('POST', `/apps/${a.id}/token`)).token }) })}>Reset token<//>
          ${myAdminCommunities.length > 0 && html`<select class="input small" value="" onChange=${(e) => { const cid = e.target.value; e.target.value = ''; if (cid) run(() => api('POST', `/communities/${cid}/bots`, { appId: a.id }), 'Bot added'); }}>
            <option value="">Add to community…</option>${myAdminCommunities.map((c) => html`<option key=${c.id} value=${c.id}>${c.name}</option>`)}</select>`}
          <${Btn} small kind="ghost" icon="trash-2" onClick=${() => openModal(ConfirmModal, { title: `Delete ${a.name}?`, text: 'The bot is removed from every community.', confirm: 'Delete', danger: true, onConfirm: async () => { await api('DELETE', `/apps/${a.id}`); load(); } })}>Delete<//>
        </div></div></div>`)}</div>`}
  </div>`;
}

function ServerSection() {
  const [, tick] = useState(0);
  useEffect(() => host.on(() => tick((n) => n + 1)), []);
  const H = host.state;
  return html`<div>
    <h2 class="settings-title">Server</h2>
    <p class="muted">You're connected to <b>${S.server}</b>.</p>
    ${!host.available ? html`<div class="notice"><${Icon} name="info" size=${18} /><span>Local server controls are available in the Pyre desktop app.</span></div>` : html`
      <h3 class="settings-sub">Server on this PC</h3>
      <${SettingRow} title="Run a Pyre server on this PC" desc="Starts with Pyre and stores everything on this computer. Leave it on while you're testing.">
        <${Toggle} checked=${H.localServer} onChange=${(v) => host.send('set', { key: 'localServer', value: v })} /><//>
      <${SettingRow} title="Let other devices on my network connect" desc="Windows Firewall will ask for permission the first time. People connect with one of the addresses below.">
        <${Toggle} checked=${H.lan} disabled=${!H.localServer} onChange=${(v) => host.send('set', { key: 'lan', value: v })} /><//>
      <div class="notice"><span class=${'live-dot ' + (H.serverRunning ? '' : 'off')} /><span>${H.serverRunning ? `Local server is running on port ${H.port}.` : 'Local server is stopped.'}</span></div>
      ${H.lan && H.serverRunning && H.addresses.length > 0 && html`<div class="address-list">${H.addresses.map((a) => html`<div class="invite-code" key=${a}><code>http://${a}:${H.port}</code>
        <${Btn} small icon="copy" onClick=${() => copyText(`http://${a}:${H.port}`).then(() => toast('Address copied', 'ok'))}>Copy<//></div>`)}</div>
        <p class="muted">Friends enter this address in the "Server" box on Pyre's sign-in screen. It only works on the same network until the server is hosted online.</p>`}
      <h3 class="settings-sub">Window</h3>
      <${SettingRow} title="Keep running in the tray" desc="Closing the window keeps Pyre running so you still get messages and calls."><${Toggle} checked=${H.closeToTray} onChange=${(v) => host.send('set', { key: 'closeToTray', value: v })} /><//>
      <${SettingRow} title="Start Pyre when Windows starts"><${Toggle} checked=${H.autoStart} onChange=${(v) => host.send('set', { key: 'autoStart', value: v })} /><//>`}
    <h3 class="settings-sub">About</h3>
    <p class="muted">Pyre ${H.version || (S.meta && S.meta.version) || ''} · server ${(S.meta && S.meta.version) || ''}</p>
  </div>`;
}

const SECTIONS = [
  { id: 'account', label: 'My Account', icon: 'user', C: Account },
  { id: 'appearance', label: 'Appearance', icon: 'palette', C: Appearance },
  { id: 'layout', label: 'Layout', icon: 'layout-dashboard', C: Layout },
  { id: 'voice', label: 'Voice & Video', icon: 'mic', C: VoiceVideo },
  { id: 'notifications', label: 'Notifications', icon: 'bell', C: Notifications },
  { id: 'plugins', label: 'Plug-ins', icon: 'puzzle', C: Plugins },
  { id: 'developer', label: 'Developer', icon: 'code', C: Developer },
  { id: 'server', label: 'Server', icon: 'server', C: ServerSection },
];
function SettingsModal({ id, section: initial = 'account' }) {
  const [section, setSection] = useState(initial);
  const Sec = SECTIONS.find((s) => s.id === section) || SECTIONS[0];
  return html`<${Modal} id=${id} bare wide title="Settings">
    <div class="settings">
      <nav class="settings-nav"><h4>Settings</h4>
        ${SECTIONS.map((s) => html`<button key=${s.id} class=${cls('nav-item small', section === s.id && 'active')} onClick=${() => setSection(s.id)}><${Icon} name=${s.icon} size=${19} /><span>${s.label}</span></button>`)}
      </nav>
      <div class="settings-body"><button class="icon-btn plain settings-close" onClick=${() => closeModal(id)} aria-label="Close"><${Icon} name="x" /></button>
        <${Sec.C} key=${Sec.id} close=${() => closeModal(id)} /></div>
    </div>
  <//>`;
}
export const openSettings = (section) => openModal(SettingsModal, { section });

// ================================================================== community settings
function Overview({ c }) {
  const [name, setName] = useState(c.name);
  const [description, setDescription] = useState(c.description || '');
  const save = (patch, ok = 'Saved') => run(() => api('PATCH', `/communities/${c.id}`, patch), ok);
  const owner = c.ownerId === S.me.id;
  const editable = can(c, 'MANAGE_COMMUNITY');
  return html`<div>
    <h2 class="settings-title">Overview</h2>
    <fieldset disabled=${!editable} class="plain-fieldset">
      <${ImagePicker} value=${c.icon} onChange=${(icon) => save({ icon }, 'Icon updated')} size=${96} label="Change icon" />
      <${Field} label="Name"><input class="input" maxlength="60" value=${name} onInput=${(e) => setName(e.target.value)} /><//>
      <${Field} label="Description"><textarea class="input" rows="3" maxlength="300" value=${description} onInput=${(e) => setDescription(e.target.value)} /><//>
      <div class="settings-actions"><${Btn} kind="primary" disabled=${name.trim().length < 2 || (name === c.name && description === (c.description || ''))} onClick=${() => save({ name, description })}>Save changes<//></div>
      <${SettingRow} title="List in Discover" desc="Anyone on this server can find and join without an invite."><${Toggle} checked=${c.isPublic} onChange=${(v) => save({ isPublic: v })} /><//>
    </fieldset>
    ${owner && html`<h3 class="settings-sub">Danger zone</h3>
      <${SettingRow} title="Delete this community" desc="Removes every channel, message and role for everyone. This can't be undone.">
        <${Btn} kind="danger" onClick=${() => openModal(PromptModal, { title: `Delete ${c.name}?`, label: `Type the community name to confirm`, placeholder: c.name, confirm: 'Delete forever',
          onSubmit: async (v) => { if (v !== c.name) throw new Error("That doesn't match the community name."); await api('DELETE', `/communities/${c.id}`); closeModal(); } })}>Delete community<//><//>`}
  </div>`;
}

function Roles({ c }) {
  const [sel, setSel] = useState(null);
  const role = c.roles.find((r) => r.id === sel) || null;
  const top = myTopPosition(c);
  const admin = c.ownerId === S.me.id || can(c, 'ADMINISTRATOR');
  const patch = (body) => run(() => api('PATCH', `/communities/${c.id}/roles/${role.id}`, body));
  const move = (r, dir) => {
    const ids = c.roles.filter((x) => x.id !== c.id).map((x) => x.id);
    const i = ids.indexOf(r.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    run(() => api('PUT', `/communities/${c.id}/roles-order`, { ids }));
  };
  const groups = S.meta.permInfo.reduce((m, p) => ((m[p.group] = m[p.group] || []).push(p), m), {});
  const editable = role && (role.id === c.id || role.position < top);
  return html`<div>
    <h2 class="settings-title">Roles</h2>
    <p class="muted">Roles group members and decide what they can do. Higher roles outrank lower ones; members can only manage roles below their own.</p>
    <div class="roles">
      <div class="role-list">
        <${Btn} small kind="primary" icon="plus" onClick=${() => run(async () => setSel((await api('POST', `/communities/${c.id}/roles`, { name: 'new role' })).id))}>Create role<//>
        ${c.roles.map((r) => html`<div key=${r.id} class=${cls('role-row', sel === r.id && 'active')} onClick=${() => setSel(r.id)}>
          <i style=${`background:${r.color || 'var(--text-faint)'}`} /><span>${r.name}</span>
          ${admin && r.id !== c.id && html`<span class="role-move"><button title="Move up" onClick=${(e) => { e.stopPropagation(); move(r, -1); }}><${Icon} name="chevron-up" size=${14} /></button>
            <button title="Move down" onClick=${(e) => { e.stopPropagation(); move(r, 1); }}><${Icon} name="chevron-down" size=${14} /></button></span>`}
        </div>`)}
      </div>
      <div class="role-edit">
        ${!role ? html`<${Empty} icon="shield" title="Pick a role to edit" />` : html`<fieldset disabled=${!editable} class="plain-fieldset" key=${role.id}>
          ${!editable && html`<div class="notice"><${Icon} name="lock" size=${18} /><span>This role is equal to or above your highest role, so you can't change it.</span></div>`}
          <div class="form-row">
            <${Field} label="Role name"><input class="input" maxlength="40" disabled=${role.id === c.id} value=${role.name} onChange=${(e) => e.target.value.trim() && patch({ name: e.target.value })} /><//>
            <${Field} label="Color"><div class="color-row"><input type="color" value=${role.color || '#99aab5'} onChange=${(e) => patch({ color: e.target.value })} />
              ${role.color && html`<${Btn} small kind="ghost" onClick=${() => patch({ color: null })}>Clear<//>`}</div><//>
          </div>
          ${role.id !== c.id && html`<${SettingRow} title="Show separately in the member list" desc="Online members with this role get their own group."><${Toggle} checked=${role.hoist} onChange=${(v) => patch({ hoist: v })} /><//>`}
          ${Object.entries(groups).map(([g, list]) => html`<h3 class="settings-sub" key=${g}>${g} permissions</h3>${list.map((p) => {
            const bit = S.meta.perms[p.key];
            return html`<${SettingRow} key=${p.key} title=${p.label} desc=${p.desc}><${Toggle} checked=${!!(role.permissions & bit)} onChange=${(v) => patch({ permissions: v ? role.permissions | bit : role.permissions & ~bit })} /><//>`;
          })}`)}
          ${role.id !== c.id && html`<div class="settings-actions"><${Btn} kind="danger" icon="trash-2" onClick=${() => openModal(ConfirmModal, { title: `Delete ${role.name}?`, text: 'Members lose this role and its permissions.', confirm: 'Delete', danger: true,
            onConfirm: async () => { await api('DELETE', `/communities/${c.id}/roles/${role.id}`); setSel(null); } })}>Delete role<//></div>`}
        </fieldset>`}
      </div>
    </div>
  </div>`;
}

function Members({ c }) {
  const [term, setTerm] = useState('');
  const list = [...c.members.values()].filter((m) => !term || nameIn(c, m.user).toLowerCase().includes(term.toLowerCase()) || m.user.username.toLowerCase().includes(term.toLowerCase()))
    .sort((a, b) => nameIn(c, a.user).localeCompare(nameIn(c, b.user)));
  const top = myTopPosition(c);
  const below = (m) => m.user.id !== c.ownerId && m.user.id !== S.me.id && Math.max(0, ...c.roles.filter((r) => m.roles.includes(r.id)).map((r) => r.position)) < top;
  return html`<div>
    <h2 class="settings-title">Members — ${c.members.size}</h2>
    <input class="input" placeholder="Search members…" value=${term} onInput=${(e) => setTerm(e.target.value)} />
    <div class="plugin-list">${list.map((m) => {
      const u = userOf(m.user);
      return html`<div class="plugin" key=${u.id}><${Avatar} user=${u} size=${40} status onClick=${() => openProfile(u.id, c)} />
        <div class="plugin-main"><b>${nameIn(c, u)} ${c.ownerId === u.id && html`<${Icon} name="crown" size=${14} class="crown" />`} ${u.bot && html`<span class="tag">BOT</span>`}</b>
          <span class="muted">@${u.username} · joined ${fmtAgo(m.joinedAt)}</span>
          <div class="role-chips">${c.roles.filter((r) => m.roles.includes(r.id)).map((r) => html`<span key=${r.id} class="role-chip on static"><i style=${`background:${r.color || 'var(--text-faint)'}`} />${r.name}</span>`)}</div></div>
        <${Btn} small onClick=${() => openProfile(u.id, c)}>Roles<//>
        ${can(c, 'KICK_MEMBERS') && below(m) && html`<${Btn} small kind="ghost" onClick=${() => moderation.kick(c, u)}>Kick<//>`}
        ${can(c, 'BAN_MEMBERS') && below(m) && html`<${Btn} small kind="danger" onClick=${() => moderation.ban(c, u)}>Ban<//>`}
      </div>`;
    })}</div>
  </div>`;
}

function Invites({ c }) {
  const [list, setList] = useState(null);
  const load = () => api('GET', `/communities/${c.id}/invites`).then(setList).catch((e) => { toast(e.message, 'error'); setList([]); });
  useEffect(() => {
    load();
  }, []);
  return html`<div>
    <h2 class="settings-title">Invites</h2>
    ${!list ? html`<${Spinner} />` : !list.length ? html`<${Empty} icon="link" title="No active invites">Create one from the community menu → Invite people.<//>` : html`<div class="plugin-list">${list.map((i) => html`<div class="plugin" key=${i.code}>
      <div class="plugin-icon"><${Icon} name="link" size=${20} /></div>
      <div class="plugin-main"><b class="mono">${i.code}</b><span class="muted">by ${i.creator ? i.creator.displayName : 'unknown'} · used ${i.uses}${i.maxUses ? ' of ' + i.maxUses : ''} time${i.uses === 1 ? '' : 's'} · ${i.expiresAt ? (i.expiresAt < Date.now() ? 'expired' : 'expires ' + new Date(i.expiresAt).toLocaleString()) : 'never expires'}</span></div>
      <${Btn} small icon="copy" onClick=${() => copyText(i.code).then(() => toast('Invite code copied', 'ok'))}>Copy<//>
      <${Btn} small kind="ghost" onClick=${() => run(async () => { await api('DELETE', `/invites/${i.code}`); load(); })}>Revoke<//></div>`)}</div>`}
  </div>`;
}

function Bans({ c }) {
  const [list, setList] = useState(null);
  const load = () => api('GET', `/communities/${c.id}/bans`).then(setList).catch((e) => { toast(e.message, 'error'); setList([]); });
  useEffect(() => {
    load();
  }, []);
  return html`<div>
    <h2 class="settings-title">Bans</h2>
    ${!list ? html`<${Spinner} />` : !list.length ? html`<${Empty} icon="gavel" title="Nobody is banned" />` : html`<div class="plugin-list">${list.map((b) => html`<div class="plugin" key=${b.user.id}>
      <${Avatar} user=${b.user} size=${40} /><div class="plugin-main"><b>${b.user.displayName}</b><span class="muted">@${b.user.username}${b.reason ? ' · ' + b.reason : ''} · banned ${fmtAgo(b.createdAt)}</span></div>
      <${Btn} small onClick=${() => run(async () => { await api('DELETE', `/communities/${c.id}/bans/${b.user.id}`); load(); }, 'Unbanned')}>Unban<//></div>`)}</div>`}
  </div>`;
}

function CommunitySettingsModal({ id, communityId }) {
  const c = S.communities.get(communityId);
  const [section, setSection] = useState('overview');
  useEffect(() => {
    if (!c) closeModal(id);
  }, [!!c]);
  if (!c) return null;
  const sections = [
    { id: 'overview', label: 'Overview', icon: 'info', C: Overview, show: true },
    { id: 'roles', label: 'Roles', icon: 'shield', C: Roles, show: can(c, 'MANAGE_ROLES') },
    { id: 'members', label: 'Members', icon: 'users', C: Members, show: true },
    { id: 'invites', label: 'Invites', icon: 'link', C: Invites, show: can(c, 'MANAGE_COMMUNITY') },
    { id: 'bans', label: 'Bans', icon: 'gavel', C: Bans, show: can(c, 'BAN_MEMBERS') },
  ].filter((s) => s.show);
  const Sec = sections.find((s) => s.id === section) || sections[0];
  return html`<${Modal} id=${id} bare wide title="Community settings">
    <div class="settings">
      <nav class="settings-nav"><h4>${c.name}</h4>
        ${sections.map((s) => html`<button key=${s.id} class=${cls('nav-item small', Sec.id === s.id && 'active')} onClick=${() => setSection(s.id)}><${Icon} name=${s.icon} size=${19} /><span>${s.label}</span></button>`)}
      </nav>
      <div class="settings-body"><button class="icon-btn plain settings-close" onClick=${() => closeModal(id)} aria-label="Close"><${Icon} name="x" /></button>
        <${Sec.C} key=${Sec.id} c=${c} /></div>
    </div>
  <//>`;
}
export const openCommunitySettings = (communityId) => openModal(CommunitySettingsModal, { communityId });
export { useRef };
