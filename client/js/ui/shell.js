// The app frame: sidebar, top bar, and the panels the user can rearrange and resize.
import { html, cls, useState, useEffect, useRef, clamp } from '../lib.js';
import { S, subscribe, go, changed, setLayout, setPref, DEFAULT_LAYOUT, communityBadge, dmBadge, pendingFriends, statusOf, openMenu, signOut, dmName } from '../store.js';
import { Icon, Logo, Flame, Avatar, CommunityIcon, IconBtn, Btn, ModalHost, MenuHost, ToastHost, STATUS_LABEL } from './common.js';
import { AuthScreen, Connecting } from './auth.js';
import { HomePage, DiscoverPage, DmList, MessagesMain, NotificationsPage, LibraryPage, FriendsPage, PluginPage, openSearch } from './pages.js';
import { ChannelList, CommunityMain, MemberList, communityMenu } from './community.js';
import { VoiceBar, IncomingCall } from './voiceui.js';
import { openSettings, THEMES } from './settings.js';
import { openCreateCommunity, openStatus, setStatus, openProfile } from './dialogs.js';
import { plugins } from '../plugins.js';
import { ThemeStudio, openThemeStudio } from './themestudio.js';

const NAV = [
  { page: 'home', label: 'Home', icon: 'house' },
  { page: 'discover', label: 'Discover', icon: 'compass' },
  { page: 'messages', label: 'Messages', icon: 'message-circle', badge: dmBadge },
  { page: 'notifications', label: 'Notifications', icon: 'bell' },
  { page: 'library', label: 'Library', icon: 'folder-open' },
];
const PANEL_LABEL = { nav: 'Sidebar', list: 'Channels & conversations', main: 'Main view', aside: 'Members' };
const LIMITS = { nav: [200, 380], list: [220, 480], dms: [280, 600], aside: [190, 400] };

function Sidebar({ compact }) {
  const me = S.me;
  const st = statusOf(me.id);
  const userMenu = (e) => openMenu(e, [
    { header: 'Status' },
    ...['online', 'idle', 'dnd', 'invisible'].map((s) => ({ label: STATUS_LABEL[s], icon: 'circle', checked: me.status === s, onClick: () => setStatus(s) })),
    { label: me.customStatus ? 'Edit custom status' : 'Set a custom status', icon: 'smile', onClick: openStatus },
    'sep',
    { label: 'My profile', icon: 'user', onClick: () => openProfile(me.id) },
    { label: 'Rearrange panels', icon: 'move', onClick: () => { S.layoutEdit = true; changed(); } },
    { label: 'Settings', icon: 'settings', onClick: () => openSettings() },
    'sep',
    { label: 'Sign out', icon: 'log-out', danger: true, onClick: () => signOut() },
  ]);
  return html`<aside class=${cls('sidebar', compact && 'compact')}>
    <button class="brand" onClick=${() => go({ page: 'home' })} title="Home">
      ${compact ? html`<${Flame} height=${46} />` : html`<${Logo} width=${172} /><span class="brand-tag">Connect. Chat. Belong.</span>`}
    </button>
    <nav class="nav">
      ${NAV.map((n) => {
        const badge = n.badge ? n.badge() : 0;
        return html`<button key=${n.page} class=${cls('nav-item', S.route.page === n.page && 'active')} onClick=${() => go({ page: n.page })} title=${compact ? n.label : ''}>
          <${Icon} name=${n.icon} size=${27} fill=${S.route.page === n.page} /><span class="nav-label">${n.label}</span>${badge > 0 && html`<span class="badge">${badge > 99 ? '99+' : badge}</span>`}</button>`;
      })}
      ${plugins.pages.map((p) => html`<button key=${p.id} class=${cls('nav-item', S.route.page === 'plugin' && S.route.pluginPage === p.id && 'active')} onClick=${() => go({ page: 'plugin', pluginPage: p.id })} title=${compact ? p.label : ''}>
        <${Icon} name=${p.icon} size=${27} /><span class="nav-label">${p.label}</span></button>`)}
    </nav>
    <div class="section-head"><span>Your Communities</span><button class="add-btn" title="Create or join a community" onClick=${() => openCreateCommunity('create')}><${Icon} name="plus" size=${18} /></button></div>
    <div class="community-list">
      ${[...S.communities.values()].map((c) => {
        const b = communityBadge(c);
        return html`<button key=${c.id} class=${cls('community-row', S.route.communityId === c.id && 'active', b.unread && 'unread')} title=${compact ? c.name : ''}
          onClick=${() => go({ page: 'community', communityId: c.id })} onContextMenu=${(e) => communityMenu(e, c)}>
          <${CommunityIcon} community=${c} size=${38} /><span class="community-name">${c.name}</span>
          ${b.mentions > 0 ? html`<span class="badge inline">${b.mentions}</span>` : b.unread ? html`<i class="unread-dot" />` : null}</button>`;
      })}
      ${!S.communities.size && !compact && html`<p class="sidebar-hint">Communities you create or join show up here.</p>`}
    </div>
    <${VoiceBar} />
    <div class="user-panel">
      <button class="user-panel-main" onClick=${userMenu} title="Status and account">
        <${Avatar} user=${me} size=${54} status=${st === 'offline' && me.status === 'invisible' ? 'invisible' : st} />
        <div class="user-panel-text"><b>${me.displayName}</b><span>${me.customStatus || STATUS_LABEL[S.online ? me.status : 'offline']}</span></div>
      </button>
      <${IconBtn} icon="settings" label="Settings" size=${24} class="plain" onClick=${() => openSettings()} />
    </div>
  </aside>`;
}

const PAGE_HEAD = {
  notifications: { icon: 'bell', title: 'Notifications', sub: "Stay up to date with what's happening across Pyre." },
  library: { icon: 'folder-open', title: 'Library', sub: 'Your saved content, history, and collections.' },
  discover: { icon: 'compass', title: 'Discover', sub: 'Find communities on this server, or start your own.' },
  friends: { icon: 'users', title: 'Friends', sub: 'Keep your people close.' },
};
function TopBar() {
  const [term, setTerm] = useState('');
  const page = S.route.page;
  const head = PAGE_HEAD[page];
  const mine = S.prefs.customThemes || [];
  const pick = (t) => ({ label: t.name, icon: 'palette', checked: S.prefs.theme === t.id, onClick: () => setPref('theme', t.id) });
  const themeMenu = (e) => openMenu(e, [{ header: 'Theme' }, ...THEMES.map(pick), mine.length > 0 && { header: 'Your themes' }, ...mine.map(pick),
    'sep', { label: 'Create a theme…', icon: 'plus', onClick: () => openThemeStudio() }, { label: 'Appearance settings', icon: 'settings', onClick: () => openSettings('appearance') }]);
  return html`<header class=${cls('topbar', head && 'with-head')}>
    ${head ? html`<div class="page-head"><div class="page-head-icon"><${Icon} name=${head.icon} size=${64} /></div>
        <div class="page-head-text"><h1 class="page-title">${head.title}</h1><p class="page-sub">${head.sub}</p></div></div>`
      : page === 'messages' ? html`<div class="topbar-spacer" />`
      : html`<form class="search" onSubmit=${(e) => { e.preventDefault(); openSearch(term); setTerm(''); }}>
          <${Icon} name="search" size=${24} /><input placeholder="Search Pyre…" value=${term} onInput=${(e) => setTerm(e.target.value)} aria-label="Search Pyre" /></form>`}
    <div class="topbar-actions">
      ${(head || page === 'messages') && html`<${IconBtn} icon="search" label="Search Pyre" size=${24} onClick=${() => openSearch('')} />`}
      <${IconBtn} icon="sun" label="Theme" size=${24} onClick=${themeMenu} />
      <${IconBtn} icon="bell" label="Notifications" size=${24} badge=${S.notifications.unread} active=${page === 'notifications'} onClick=${() => go({ page: 'notifications' })} />
      <${IconBtn} icon="users" label="Friends" size=${24} badge=${pendingFriends()} active=${page === 'friends'} onClick=${() => go({ page: 'friends' })} />
      <${Avatar} user=${S.me} size=${52} status=${statusOf(S.me.id)} onClick=${() => openProfile(S.me.id)} />
    </div>
  </header>`;
}

function Splitter({ panel, side }) {
  // `panel` is the width key: nav, list, dms or aside.
  const start = (e) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = S.prefs.layout.widths[panel];
    const dir = side === 'right' ? 1 : -1;
    const move = (ev) => setLayout({ widths: { ...S.prefs.layout.widths, [panel]: clamp(w0 + (ev.clientX - x0) * dir, ...LIMITS[panel]) } });
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('resizing');
    };
    document.body.classList.add('resizing');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return html`<div class=${'splitter ' + side} onPointerDown=${start} onDblClick=${() => setLayout({ widths: { ...S.prefs.layout.widths, [panel]: DEFAULT_LAYOUT.widths[panel] } })} title="Drag to resize, double-click to reset" />`;
}

function Shell() {
  const L = S.prefs.layout;
  const page = S.route.page;
  const [drop, setDrop] = useState(null); // { key, side }
  const dropRef = useRef(null);
  const edit = S.layoutEdit;
  useEffect(() => {
    const key = (e) => e.key === 'Escape' && S.layoutEdit && !S.modals.length && ((S.layoutEdit = false), changed());
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  const community = page === 'community' ? S.communities.get(S.route.communityId) : null;
  const channel = community && community.channels.find((c) => c.id === S.route.channelId);
  const available = {
    list: (page === 'messages' || page === 'community') && (!L.hidden.list || edit),
    aside: page === 'community' && (!L.hidden.aside || edit),
  };
  const content = { list: page === 'messages' ? html`<${DmList} />` : html`<${ChannelList} />`, aside: html`<${MemberList} /> ` };
  const main = { home: HomePage, discover: DiscoverPage, messages: MessagesMain, notifications: NotificationsPage, library: LibraryPage, friends: FriendsPage, community: CommunityMain, plugin: PluginPage }[page] || HomePage;
  const navLeft = L.order.indexOf('nav') < L.order.indexOf('main');
  const inner = L.order.filter((k) => k !== 'nav');
  const mainIndex = inner.indexOf('main');

  // Drag a panel by its handle (layout edit mode).
  const startDrag = (e, key) => {
    e.preventDefault();
    const move = (ev) => {
      let d = null;
      if (key === 'nav') d = { key: 'frame', side: ev.clientX < innerWidth / 2 ? 'before' : 'after' };
      else {
        const el = document.elementFromPoint(ev.clientX, ev.clientY);
        const target = el && el.closest('[data-panel]');
        if (target && target.dataset.panel !== key && target.dataset.panel !== 'nav') {
          const r = target.getBoundingClientRect();
          d = { key: target.dataset.panel, side: ev.clientX < r.left + r.width / 2 ? 'before' : 'after' };
        }
      }
      dropRef.current = d;
      setDrop(d);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('dragging-panel');
      const d = dropRef.current;
      dropRef.current = null;
      setDrop(null);
      if (!d) return;
      const order = L.order.filter((k) => k !== key);
      if (key === 'nav') order[d.side === 'before' ? 'unshift' : 'push']('nav');
      else order.splice(order.indexOf(d.key) + (d.side === 'after' ? 1 : 0), 0, key);
      // The sidebar always stays on an outer edge.
      const nav = order.indexOf('nav') < order.indexOf('main');
      const rest = order.filter((k) => k !== 'nav');
      setLayout({ order: nav ? ['nav', ...rest] : [...rest, 'nav'] });
    };
    document.body.classList.add('dragging-panel');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const handle = (key) => edit && html`<div class="panel-handle" onPointerDown=${(e) => startDrag(e, key)}><${Icon} name="grip-vertical" size=${18} /><span>${PANEL_LABEL[key]}</span>
    ${(key === 'list' || key === 'aside') && html`<button class="handle-eye" title=${L.hidden[key] ? 'Show this panel' : 'Hide this panel'} onPointerDown=${(e) => e.stopPropagation()}
      onClick=${() => setLayout({ hidden: { ...L.hidden, [key]: !L.hidden[key] } })}><${Icon} name=${L.hidden[key] ? 'eye-off' : 'eye'} size=${16} /></button>`}</div>`;
  const dropCls = (key) => drop && drop.key === key && 'drop-' + drop.side;

  const nav = html`<div class=${cls('panel panel-nav', L.compactNav && 'compact')} data-panel="nav" style=${L.compactNav ? '' : `width:${L.widths.nav}px`}>
    ${handle('nav')}<${Sidebar} compact=${L.compactNav} />${!L.compactNav && html`<${Splitter} panel="nav" side=${navLeft ? 'right' : 'left'} />`}</div>`;
  const Main = main;
  const panels = inner.map((key, i) => {
    if (key === 'main') {
      return html`<div key="main" class="main-col">
        ${L.topbar === 'top' && html`<${TopBar} />`}
        <section class=${cls('panel panel-main', dropCls('main'))} data-panel="main">${handle('main')}<${Main} /></section>
        ${L.topbar === 'bottom' && html`<${TopBar} />`}
      </div>`;
    }
    if (!available[key]) return null;
    const wkey = key === 'list' && page === 'messages' ? 'dms' : key;
    return html`<section key=${key} class=${cls('panel', 'panel-' + key, L.hidden[key] && 'ghost', dropCls(key))} data-panel=${key} style=${`width:${L.widths[wkey]}px`}>
      ${handle(key)}${content[key]}<${Splitter} panel=${wkey} side=${i < mainIndex ? 'right' : 'left'} /></section>`;
  });
  return html`<div class=${cls('app', edit && 'editing', drop && drop.key === 'frame' && 'drop-frame-' + drop.side)} data-page=${page} data-nav=${navLeft ? 'left' : 'right'} data-topbar=${L.topbar}>
    <div class="backdrop" />
    ${navLeft && nav}
    <div class="content">
      ${page === 'home' && html`<img class="home-art" src="assets/art/hero.jpg" alt="Welcome to Pyre" draggable=${false} />`}
      ${panels}
    </div>
    ${!navLeft && nav}
    ${edit && html`<div class="edit-bar"><${Icon} name="move" size=${20} /><span>Drag a panel by its handle to move it. Drag the edges between panels to resize.</span>
      <${Btn} small onClick=${() => setPref('layout', DEFAULT_LAYOUT)}>Reset<//><${Btn} small kind="primary" onClick=${() => { S.layoutEdit = false; changed(); }}>Done<//></div>`}
    ${!S.online && html`<div class="offline-bar"><${Icon} name="wifi-off" size=${17} /> Reconnecting to the server…</div>`}
    <${IncomingCall} />
  </div>`;
}

export function App() {
  const [, tick] = useState(0);
  useEffect(() => subscribe(() => tick((n) => n + 1)), []);
  return html`<div class="root-row">
      ${S.phase === 'ready' ? html`<${Shell} />` : S.phase === 'auth' ? html`<${AuthScreen} />` : S.phase === 'connecting' ? html`<${Connecting} />` : null}
      ${S.phase === 'ready' && html`<${ThemeStudio} />`}
    </div>
    <${ModalHost} /><${MenuHost} /><${ToastHost} />`;
}
export { dmName };
