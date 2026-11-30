// Pyre client state: one plain object (S), updated by gateway events and user actions.
// Anything that changes S calls changed(), which re-renders the UI once per tick.
import { api } from './api.js';
import { cmpId, debounce } from './lib.js';
import { host } from './host.js';
import { cleanTheme, themeCss } from './themes.js';

const inHost = location.hostname === 'pyre.localhost' || location.protocol === 'file:';
export const DEFAULT_SERVER = inHost ? 'http://127.0.0.1:7979' : location.origin;

export const DEFAULT_LAYOUT = {
  order: ['nav', 'list', 'main', 'aside'],
  widths: { nav: 268, list: 300, dms: 424, aside: 248 },
  hidden: {},
  compactNav: false,
  topbar: 'top',
};
const DEFAULT_PREFS = {
  theme: 'ember', layout: DEFAULT_LAYOUT, devMode: false, chatStyle: 'bubbles', sounds: true,
  desktopNotifs: true, background: '', mic: '', speaker: '', camera: '', noiseSuppression: true, echoCancellation: true,
  plugins: {}, customCss: '', customThemes: [],
};
const stored = (key, fallback) => {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
};
const store = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
};
const hadLocalPrefs = localStorage.getItem('pyre.prefs') != null;
const loadedPrefs = stored('pyre.prefs', {});

export const S = {
  phase: 'boot', // boot | auth | connecting | ready
  online: false,
  server: stored('pyre.server', DEFAULT_SERVER),
  token: stored('pyre.token', null),
  me: null,
  meta: null,
  users: new Map(),
  communities: new Map(),
  dms: new Map(),
  chanIndex: new Map(), // channelId -> communityId (null for DMs)
  relationships: new Map(), // userId -> 'friend' | 'incoming' | 'outgoing' | 'blocked'
  presences: new Map(),
  messages: new Map(), // channelId -> { list, loaded, loading, hasMore }
  readStates: new Map(),
  typing: new Map(), // channelId -> Map(userId -> expiry)
  notifications: { list: [], loaded: false, unread: 0 },
  voiceStates: new Map(), // channelId -> Map(userId -> state)
  iceServers: [],
  route: { page: 'home' },
  prefs: { ...DEFAULT_PREFS, ...loadedPrefs, layout: { ...DEFAULT_LAYOUT, ...(loadedPrefs.layout || {}), widths: { ...DEFAULT_LAYOUT.widths, ...((loadedPrefs.layout || {}).widths || {}) } } },
  modals: [],
  menu: null,
  toasts: [],
  themeDraft: null, // the theme being edited in Theme Studio (previewed live)
  themeDraftIsNew: false,
  layoutEdit: false,
  focused: true,
  connectError: '',
};
const cleanThemes = (list) => (Array.isArray(list) ? list : []).slice(0, 50).map((t) => { try { return cleanTheme(t); } catch { return null; } }).filter(Boolean);
S.prefs.customThemes = cleanThemes(S.prefs.customThemes);

// ------------------------------------------------------------------ change notification + event bus
const subs = new Set();
let scheduled = false;
export const subscribe = (fn) => (subs.add(fn), () => subs.delete(fn));
export const changed = () => {
  if (scheduled) return;
  scheduled = true;
  Promise.resolve().then(() => {
    scheduled = false;
    for (const fn of subs) fn();
  });
};
const listeners = new Map();
export const bus = {
  on(type, fn) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
    return () => listeners.get(type).delete(fn);
  },
  emit(type, data) {
    for (const fn of [...(listeners.get(type) || []), ...(listeners.get('*') || [])]) {
      try {
        fn(data, type);
      } catch (e) {
        console.error('[pyre] listener for', type, 'failed', e);
      }
    }
  },
};

// ------------------------------------------------------------------ ui helpers (modals, menus, toasts)
let uid = 0;
export const openModal = (C, props = {}) => {
  const id = ++uid;
  S.modals.push({ id, C, props });
  changed();
  return id;
};
export const closeModal = (id) => {
  if (id == null) S.modals.pop();
  else S.modals = S.modals.filter((m) => m.id !== id);
  changed();
};
export const openMenu = (ev, items) => {
  ev.preventDefault();
  ev.stopPropagation();
  const r = ev.currentTarget && ev.type !== 'contextmenu' ? ev.currentTarget.getBoundingClientRect() : null;
  S.menu = { x: r ? r.left : ev.clientX, y: r ? r.bottom + 6 : ev.clientY, items: items.filter(Boolean) };
  changed();
};
export const closeMenu = () => {
  if (S.menu) {
    S.menu = null;
    changed();
  }
};
export const toast = (text, kind = 'info') => {
  const t = { id: ++uid, text, kind };
  S.toasts.push(t);
  changed();
  setTimeout(() => {
    S.toasts = S.toasts.filter((x) => x !== t);
    changed();
  }, kind === 'error' ? 6000 : 3500);
};
// Runs an async action and shows its error as a toast instead of failing silently.
export const run = async (fn, okText) => {
  try {
    const out = await fn();
    if (okText) toast(okText, 'ok');
    return out;
  } catch (e) {
    toast(e.message || 'Something went wrong', 'error');
    return undefined;
  }
};

// ------------------------------------------------------------------ preferences
const syncPrefs = debounce(() => {
  if (S.token && S.phase === 'ready') api('PATCH', '/users/@me', { settings: { prefs: { ...S.prefs, background: '' } } }).catch(() => {});
}, 1500);
const BUILTIN_THEMES = ['ember', 'onyx', 'abyss', 'daylight'];
export const customThemeById = (id) => (S.prefs.customThemes || []).find((t) => t.id === id) || null;
export const applyPrefs = () => {
  const root = document.documentElement;
  // A custom theme (or the one being edited right now) is a block of generated CSS variables.
  const custom = S.themeDraft || customThemeById(S.prefs.theme);
  let vars = document.getElementById('pyre-theme-vars');
  if (!vars) {
    vars = document.createElement('style');
    vars.id = 'pyre-theme-vars';
    document.head.appendChild(vars);
  }
  vars.textContent = custom ? themeCss(custom) : '';
  root.dataset.theme = custom ? 'custom' : BUILTIN_THEMES.includes(S.prefs.theme) ? S.prefs.theme : 'ember';
  root.dataset.chat = S.prefs.chatStyle;
  let style = document.getElementById('pyre-custom-css');
  if (!style) {
    style = document.createElement('style');
    style.id = 'pyre-custom-css';
    document.head.appendChild(style);
  }
  style.textContent = S.prefs.customCss || '';
  root.style.setProperty('--user-bg', S.prefs.background ? `url("${S.prefs.background}")` : 'none');
  root.dataset.userbg = S.prefs.background ? 'on' : 'off';
  host.send('theme', { caption: getComputedStyle(root).getPropertyValue('--titlebar').trim() || '#0a0505' });
};
export const setPref = (key, value) => {
  S.prefs[key] = value;
  // A custom background can be several MB; it stays on this device only.
  store('pyre.prefs', S.prefs);
  applyPrefs();
  syncPrefs();
  bus.emit('prefs', { key, value });
  changed();
};
export const setLayout = (patch) => setPref('layout', { ...S.prefs.layout, ...patch });
export const saveCustomTheme = (theme) => {
  const t = cleanTheme(theme);
  setPref('customThemes', [...(S.prefs.customThemes || []).filter((x) => x.id !== t.id), t]);
  return t;
};
export const deleteCustomTheme = (id) => {
  if (S.prefs.theme === id) setPref('theme', 'ember');
  setPref('customThemes', (S.prefs.customThemes || []).filter((x) => x.id !== id));
};

// ------------------------------------------------------------------ lookups
export const cacheUser = (u) => {
  if (!u) return u;
  const ex = S.users.get(u.id);
  if (ex) return Object.assign(ex, u);
  S.users.set(u.id, u);
  return u;
};
export const userOf = (u) => (u && S.users.get(u.id)) || u;
export const chan = (id) => {
  if (!id || !S.chanIndex.has(id)) return null;
  const cid = S.chanIndex.get(id);
  if (!cid) return { channel: S.dms.get(id), community: null };
  const community = S.communities.get(cid);
  return community ? { channel: community.channels.find((c) => c.id === id), community } : null;
};
export const statusOf = (userId) => (S.me && userId === S.me.id ? (S.online ? S.me.status : 'offline') : S.presences.get(userId) || 'offline');
export const dmOther = (dm) => dm.recipients.find((u) => u.id !== S.me.id) || dm.recipients[0];
export const dmName = (dm) =>
  dm.type === 'dm' ? userOf(dmOther(dm)).displayName : dm.name || dm.recipients.filter((u) => u.id !== S.me.id).map((u) => userOf(u).displayName).join(', ') || 'Empty group';
export const memberOf = (community, userId) => community && community.members.get(userId);
export const nameIn = (community, user) => {
  const m = community && community.members.get(user.id);
  return (m && m.nickname) || userOf(user).displayName;
};
export const roleColor = (community, userId) => {
  const m = community && community.members.get(userId);
  if (!m) return null;
  const r = community.roles.find((role) => role.color && m.roles.includes(role.id)); // roles are sorted highest first
  return r ? r.color : null;
};
export const myPerms = (community) => {
  if (!community || !S.me || !S.meta) return 0;
  if (community.ownerId === S.me.id) return S.meta.allPerms;
  const m = community.members.get(S.me.id);
  let p = 0;
  for (const r of community.roles) if (r.id === community.id || (m && m.roles.includes(r.id))) p |= r.permissions;
  return p & S.meta.perms.ADMINISTRATOR ? S.meta.allPerms : p;
};
export const can = (community, key) => !community || !!(myPerms(community) & S.meta.perms[key]);
export const myTopPosition = (community) => {
  if (community.ownerId === S.me.id) return Infinity;
  const m = community.members.get(S.me.id);
  return Math.max(0, ...community.roles.filter((r) => m && m.roles.includes(r.id)).map((r) => r.position));
};
export const isUnread = (channel) => {
  if (!channel || !channel.lastMessageId || channel.type === 'voice' || channel.type === 'category') return false;
  const rs = S.readStates.get(channel.id);
  return !rs || cmpId(channel.lastMessageId, rs.lastReadId) > 0;
};
export const mentionsIn = (channelId) => (S.readStates.get(channelId) || {}).mentions || 0;
export const communityBadge = (c) => ({
  unread: c.channels.some(isUnread),
  mentions: c.channels.reduce((n, ch) => n + mentionsIn(ch.id), 0),
});
export const dmBadge = () => [...S.dms.values()].reduce((n, d) => n + mentionsIn(d.id), 0);
export const pendingFriends = () => [...S.relationships.values()].filter((t) => t === 'incoming').length;
export const activeChannelId = () => (S.route.page === 'community' ? S.route.channelId : S.route.page === 'messages' ? S.route.dmId : null);
export const sortedDms = () => [...S.dms.values()].sort((a, b) => cmpId(b.lastMessageId || b.id, a.lastMessageId || a.id));

// ------------------------------------------------------------------ state building
const addCommunity = (c) => {
  const members = new Map();
  for (const m of c.members) members.set(m.user.id, { ...m, user: cacheUser(m.user) });
  const { presences, voiceStates, ...rest } = c;
  S.communities.set(c.id, { ...rest, members });
  for (const ch of c.channels) S.chanIndex.set(ch.id, c.id);
  for (const [id, st] of Object.entries(presences || {})) S.presences.set(id, st);
  for (const v of voiceStates || []) setVoiceState(v);
};
const removeCommunity = (id) => {
  const c = S.communities.get(id);
  if (!c) return;
  for (const ch of c.channels) {
    S.chanIndex.delete(ch.id);
    S.messages.delete(ch.id);
    S.voiceStates.delete(ch.id);
  }
  S.communities.delete(id);
  if (S.route.communityId === id) go({ page: 'home' });
};
const addDm = (d) => {
  S.dms.set(d.id, { ...d, recipients: d.recipients.map(cacheUser) });
  S.chanIndex.set(d.id, null);
};
const setVoiceState = (v) => {
  for (const [cid, room] of S.voiceStates) {
    if (room.delete(v.userId) && !room.size) S.voiceStates.delete(cid);
  }
  if (!v.channelId) return;
  if (!S.voiceStates.has(v.channelId)) S.voiceStates.set(v.channelId, new Map());
  S.voiceStates.get(v.channelId).set(v.userId, v);
};
const msgState = (channelId) => {
  if (!S.messages.has(channelId)) S.messages.set(channelId, { list: [], loaded: false, loading: false, hasMore: true });
  return S.messages.get(channelId);
};

// ------------------------------------------------------------------ navigation
const lastChannels = stored('pyre.lastChannels', {});
export function go(route) {
  const r = { ...route };
  if (r.page === 'community') {
    const c = S.communities.get(r.communityId);
    if (!c) return go({ page: 'home' });
    const valid = (id) => c.channels.some((ch) => ch.id === id && ch.type !== 'category');
    if (!valid(r.channelId)) r.channelId = valid(lastChannels[c.id]) ? lastChannels[c.id] : (c.channels.find((ch) => ch.type === 'text') || {}).id || null;
    if (r.channelId) {
      lastChannels[c.id] = r.channelId;
      store('pyre.lastChannels', lastChannels);
    }
  }
  if (r.page === 'messages' && r.dmId && !S.dms.has(r.dmId)) r.dmId = null;
  S.route = r;
  store('pyre.route', r);
  const id = activeChannelId();
  const info = chan(id);
  if (info && info.channel && info.channel.type !== 'voice') {
    if (!msgState(id).loaded) loadMessages(id);
    ackChannel(id);
  }
  if (r.page === 'notifications' && !S.notifications.loaded) loadNotifications();
  bus.emit('route', r);
  changed();
}
export async function openDmWith(userId) {
  const existing = [...S.dms.values()].find((d) => d.type === 'dm' && d.recipients.some((u) => u.id === userId));
  const dm = existing || (await run(() => api('POST', '/dms', { recipients: [userId] })));
  if (!dm) return;
  if (!S.dms.has(dm.id)) addDm(dm);
  go({ page: 'messages', dmId: dm.id });
}

// ------------------------------------------------------------------ messages
export async function loadMessages(channelId, older = false) {
  const st = msgState(channelId);
  if (st.loading || (older && !st.hasMore)) return;
  st.loading = true;
  changed();
  try {
    const before = older && st.list.length ? st.list[0].id : null;
    const batch = await api('GET', `/channels/${channelId}/messages?limit=50${before ? '&before=' + before : ''}`);
    st.list = older ? [...batch, ...st.list] : batch;
    st.hasMore = batch.length === 50;
    st.loaded = true;
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    st.loading = false;
    changed();
  }
}
const acks = new Map();
export function ackChannel(channelId) {
  const info = chan(channelId);
  if (!info || !info.channel) return;
  const last = info.channel.lastMessageId;
  const rs = S.readStates.get(channelId);
  if (!last || (rs && !rs.mentions && cmpId(last, rs.lastReadId) <= 0)) return;
  S.readStates.set(channelId, { lastReadId: last, mentions: 0 });
  changed();
  clearTimeout(acks.get(channelId));
  acks.set(channelId, setTimeout(() => api('POST', `/channels/${channelId}/ack`, { messageId: last }).catch(() => {}), 400));
}
export async function loadNotifications() {
  try {
    S.notifications.list = await api('GET', '/notifications');
    S.notifications.loaded = true;
    changed();
  } catch (e) {
    toast(e.message, 'error');
  }
}

// Sound + taskbar flash for something that wants the user's attention.
let audioCtx = null;
export function ping(title, body) {
  if (S.me && S.me.status === 'dnd') return;
  if (S.prefs.sounds) {
    try {
      audioCtx = audioCtx || new AudioContext();
      const t = audioCtx.currentTime;
      [660, 880].forEach((f, i) => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + i * 0.09);
        g.gain.exponentialRampToValueAtTime(0.12, t + i * 0.09 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.09 + 0.22);
        o.connect(g).connect(audioCtx.destination);
        o.start(t + i * 0.09);
        o.stop(t + i * 0.09 + 0.25);
      });
    } catch {}
  }
  if (S.prefs.desktopNotifs && (!S.focused || document.visibilityState !== 'visible')) host.send('notify', { title, body });
}

// ------------------------------------------------------------------ gateway events
const handlers = {
  READY(d) {
    S.me = d.user;
    cacheUser({ ...d.user });
    S.communities.clear();
    S.dms.clear();
    S.chanIndex.clear();
    S.messages.clear();
    S.voiceStates.clear();
    S.presences = new Map(Object.entries(d.presences || {}));
    for (const c of d.communities) addCommunity(c);
    for (const dm of d.dms) addDm(dm);
    S.relationships = new Map(d.relationships.map((r) => [cacheUser(r.user).id, r.type]));
    S.readStates = new Map(Object.entries(d.readStates || {}));
    for (const v of d.voiceStates || []) setVoiceState(v);
    S.iceServers = d.iceServers || [];
    S.notifications = { list: [], loaded: false, unread: d.unreadNotifications || 0 };
    S.online = true;
    S.connectError = '';
    const serverPrefs = d.user.settings && d.user.settings.prefs;
    if (!hadLocalPrefs && serverPrefs && S.phase !== 'ready') {
      S.prefs = { ...S.prefs, ...serverPrefs, layout: { ...DEFAULT_LAYOUT, ...(serverPrefs.layout || {}) }, background: S.prefs.background, customThemes: cleanThemes(serverPrefs.customThemes) };
      store('pyre.prefs', S.prefs);
      applyPrefs();
    }
    const first = S.phase !== 'ready';
    S.phase = 'ready';
    go(first ? stored('pyre.route', { page: 'home' }) : S.route);
  },
  INVALID_SESSION() {
    signOut(true);
  },
  SELF_UPDATE(d) {
    S.me = d.user;
    cacheUser({ ...d.user });
  },
  USER_UPDATE(d) {
    cacheUser(d.user);
  },
  PRESENCE_UPDATE(d) {
    if (d.status === 'offline') S.presences.delete(d.userId);
    else S.presences.set(d.userId, d.status);
  },
  RELATIONSHIP_UPDATE(d) {
    S.relationships.set(cacheUser(d.user).id, d.type);
    if (d.status && d.status !== 'offline') S.presences.set(d.user.id, d.status);
  },
  RELATIONSHIP_REMOVE(d) {
    S.relationships.delete(d.userId);
  },
  COMMUNITY_CREATE(d) {
    addCommunity(d.community);
  },
  COMMUNITY_UPDATE(d) {
    const c = S.communities.get(d.community.id);
    if (c) Object.assign(c, d.community);
  },
  COMMUNITY_DELETE(d) {
    removeCommunity(d.id);
  },
  CHANNEL_CREATE(d) {
    const ch = d.channel;
    if (!ch.communityId) return addDm(ch);
    const c = S.communities.get(ch.communityId);
    if (!c || c.channels.some((x) => x.id === ch.id)) return;
    c.channels.push(ch);
    S.chanIndex.set(ch.id, c.id);
  },
  CHANNEL_UPDATE(d) {
    const ch = d.channel;
    if (!ch.communityId) return addDm({ ...S.dms.get(ch.id), ...ch });
    const c = S.communities.get(ch.communityId);
    const i = c ? c.channels.findIndex((x) => x.id === ch.id) : -1;
    if (i >= 0) c.channels[i] = { ...c.channels[i], ...ch };
  },
  CHANNELS_UPDATE(d) {
    const c = S.communities.get(d.communityId);
    if (!c) return;
    const last = new Map(c.channels.map((ch) => [ch.id, ch.lastMessageId]));
    c.channels = d.channels.map((ch) => ({ ...ch, lastMessageId: last.get(ch.id) || ch.lastMessageId }));
  },
  CHANNEL_DELETE(d) {
    S.chanIndex.delete(d.id);
    S.messages.delete(d.id);
    S.voiceStates.delete(d.id);
    if (!d.communityId) {
      S.dms.delete(d.id);
      if (S.route.dmId === d.id) go({ page: 'messages' });
      return;
    }
    const c = S.communities.get(d.communityId);
    if (!c) return;
    c.channels = c.channels.filter((x) => x.id !== d.id);
    if (S.route.channelId === d.id) go({ page: 'community', communityId: c.id });
  },
  ROLES_UPDATE(d) {
    const c = S.communities.get(d.communityId);
    if (c) c.roles = d.roles;
  },
  MEMBER_ADD(d) {
    const c = S.communities.get(d.communityId);
    if (!c) return;
    c.members.set(d.member.user.id, { ...d.member, user: cacheUser(d.member.user) });
    if (d.status && d.status !== 'offline') S.presences.set(d.member.user.id, d.status);
  },
  MEMBER_UPDATE(d) {
    const c = S.communities.get(d.communityId);
    if (c && d.member) c.members.set(d.member.user.id, { ...d.member, user: cacheUser(d.member.user) });
  },
  MEMBER_REMOVE(d) {
    const c = S.communities.get(d.communityId);
    if (c) c.members.delete(d.userId);
  },
  MESSAGE_CREATE(d) {
    const m = d.message;
    const info = chan(m.channelId);
    if (!info || !info.channel) {
      // First message of a DM someone else opened: fetch the conversation, then count it.
      api('GET', `/dms/${m.channelId}`).then((dm) => {
        addDm(dm);
        handlers.MESSAGE_CREATE(d);
        changed();
      }).catch(() => {});
      return;
    }
    info.channel.lastMessageId = m.id;
    if (!info.community) info.channel.lastMessage = { id: m.id, authorId: m.author.id, content: m.content.slice(0, 120), type: m.type, hasAttachments: m.attachments.length > 0, createdAt: m.createdAt };
    const st = S.messages.get(m.channelId);
    if (st && st.loaded && !st.list.some((x) => x.id === m.id)) st.list.push(m);
    const typing = S.typing.get(m.channelId);
    if (typing) typing.delete(m.author.id);
    if (m.author.id === S.me.id) {
      S.readStates.set(m.channelId, { lastReadId: m.id, mentions: 0 });
      return;
    }
    const viewing = S.focused && document.visibilityState === 'visible' && activeChannelId() === m.channelId;
    if (viewing) return ackChannel(m.channelId);
    const isDm = !info.community;
    const pinged = m.type === 'default' && (isDm || d.everyone || m.mentions.includes(S.me.id) || (m.replyTo && m.replyTo.author && m.replyTo.author.id === S.me.id));
    if (pinged) {
      const rs = S.readStates.get(m.channelId) || { lastReadId: null, mentions: 0 };
      S.readStates.set(m.channelId, { ...rs, mentions: rs.mentions + 1 });
      const who = info.community ? nameIn(info.community, m.author) : m.author.displayName;
      ping(isDm ? who : `${who} in #${info.channel.name}`, m.content || 'Sent an attachment');
    }
  },
  MESSAGE_UPDATE(d) {
    const st = S.messages.get(d.message.channelId);
    const i = st ? st.list.findIndex((x) => x.id === d.message.id) : -1;
    if (i >= 0) st.list[i] = { ...d.message, saved: st.list[i].saved };
  },
  MESSAGE_DELETE(d) {
    const st = S.messages.get(d.channelId);
    if (st) st.list = st.list.filter((x) => x.id !== d.id);
  },
  REACTION_ADD(d) {
    const st = S.messages.get(d.channelId);
    const m = st && st.list.find((x) => x.id === d.messageId);
    if (!m) return;
    let r = m.reactions.find((x) => x.emoji === d.emoji);
    if (!r) m.reactions.push((r = { emoji: d.emoji, users: [] }));
    if (!r.users.includes(d.userId)) r.users.push(d.userId);
  },
  REACTION_REMOVE(d) {
    const st = S.messages.get(d.channelId);
    const m = st && st.list.find((x) => x.id === d.messageId);
    if (!m) return;
    const r = m.reactions.find((x) => x.emoji === d.emoji);
    if (r) r.users = r.users.filter((u) => u !== d.userId);
    m.reactions = m.reactions.filter((x) => x.users.length);
  },
  MESSAGE_ACK(d) {
    S.readStates.set(d.channelId, { lastReadId: d.messageId, mentions: 0 });
  },
  TYPING_START(d) {
    if (d.userId === S.me.id) return;
    if (!S.typing.has(d.channelId)) S.typing.set(d.channelId, new Map());
    S.typing.get(d.channelId).set(d.userId, Date.now() + 8000);
    setTimeout(() => {
      const t = S.typing.get(d.channelId);
      if (t && t.get(d.userId) <= Date.now()) {
        t.delete(d.userId);
        changed();
      }
    }, 8100);
  },
  NOTIFICATION_CREATE(d) {
    S.notifications.unread++;
    if (S.notifications.loaded) S.notifications.list.unshift(d);
    const who = d.data.actor ? d.data.actor.displayName : 'Pyre';
    const text = { friend_request: 'sent you a friend request', friend_accept: 'accepted your friend request', role_granted: `You were given the ${d.data.role ? d.data.role.name : ''} role` }[d.type];
    if (text) {
      toast(d.type === 'role_granted' ? text : `${who} ${text}`);
      ping(who, text);
    }
  },
  NOTIFICATIONS_ACK(d) {
    S.notifications.unread = d.unread;
    for (const n of S.notifications.list) if (d.all || d.ids.includes(n.id)) n.read = true;
  },
  VOICE_STATE_UPDATE(d) {
    setVoiceState(d);
  },
  ERROR(d) {
    toast(d.message, 'error');
  },
};

function handle(t, d) {
  const fn = handlers[t];
  if (fn) fn(d);
  bus.emit(t, d);
  changed();
}

// ------------------------------------------------------------------ gateway connection
let ws = null;
let heartbeat = null;
let retry = 0;
let wanted = false;
function connectGateway() {
  wanted = true;
  const sock = (ws = new WebSocket(S.server.replace(/^http/, 'ws') + '/gateway'));
  sock.onopen = () => {
    retry = 0;
    sock.send(JSON.stringify({ op: 'identify', d: { token: S.token } }));
    heartbeat = setInterval(() => sock.readyState === 1 && sock.send('{"op":"heartbeat"}'), 25000);
  };
  sock.onmessage = (e) => {
    let m;
    try {
      m = JSON.parse(e.data);
    } catch {
      return;
    }
    handle(m.t, m.d);
  };
  sock.onclose = () => {
    clearInterval(heartbeat);
    if (ws !== sock) return;
    ws = null;
    if (!wanted) return;
    if (S.online) bus.emit('gateway.close');
    S.online = false;
    S.connectError = "Can't reach the server. Retrying…";
    changed();
    retry = Math.min(retry + 1, 5);
    setTimeout(() => wanted && !ws && connectGateway(), 400 * 2 ** retry);
  };
  sock.onerror = () => {};
}
export const gwSend = (op, d) => {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify({ op, d }));
};

// ------------------------------------------------------------------ session
// True once this device has signed in before; the sign-in screen opens on "Create account" otherwise.
export const isReturning = () => stored('pyre.returning', false);
export const normalizeServer = (s) => {
  let v = String(s || '').trim().replace(/\/+$/, '');
  if (!v) v = DEFAULT_SERVER;
  if (!/^https?:\/\//i.test(v)) v = 'http://' + v;
  return v;
};
async function start() {
  S.phase = 'connecting';
  changed();
  try {
    S.meta = await api('GET', '/meta');
  } catch {
    S.connectError = "Can't reach the server. Retrying…";
    changed();
    setTimeout(() => S.phase === 'connecting' && S.token && start(), 2000);
    return;
  }
  connectGateway();
}
export async function signIn(mode, { server, username, password, displayName }) {
  const url = normalizeServer(server);
  // The local server can take a moment to start right after Pyre opens, so give it a few tries.
  let health = null;
  for (let attempt = 0; ; attempt++) {
    try {
      health = await api('GET', '/health', undefined, { server: url, token: null });
      break;
    } catch (e) {
      if (attempt >= 5 || e.status) throw e;
      await new Promise((r) => setTimeout(r, 700));
    }
  }
  if (!health || health.name !== 'Pyre') throw new Error("That address isn't a Pyre server");
  const r = await api('POST', mode === 'register' ? '/auth/register' : '/auth/login', { username, password, displayName }, { server: url, token: null });
  S.server = url;
  S.token = r.token;
  store('pyre.server', url);
  store('pyre.token', r.token);
  store('pyre.returning', true);
  await start();
}
export function signOut(expired = false) {
  wanted = false;
  if (!expired && S.token) api('POST', '/auth/logout').catch(() => {});
  if (ws) ws.close();
  ws = null;
  bus.emit('signout');
  S.token = null;
  S.me = null;
  S.online = false;
  S.modals = [];
  S.communities.clear();
  S.dms.clear();
  S.messages.clear();
  store('pyre.token', null);
  store('pyre.route', { page: 'home' });
  S.phase = 'auth';
  if (expired) toast('Your session ended. Please sign in again.', 'error');
  changed();
}
export function boot() {
  applyPrefs();
  window.addEventListener('focus', () => {
    S.focused = true;
    const id = activeChannelId();
    if (id) ackChannel(id);
  });
  window.addEventListener('blur', () => (S.focused = false));
  if (S.token) start();
  else {
    S.phase = 'auth';
    changed();
  }
}
