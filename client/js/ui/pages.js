// Pages: Home, Discover, Messages, Notifications, Library, Friends, plug-in pages, search.
import { html, cls, useState, useEffect, useRef, fmtListTime, fmtAgo, fmtMessageTime, fmtBytes, plainText } from '../lib.js';
import { S, go, userOf, statusOf, dmName, dmOther, sortedDms, mentionsIn, isUnread, openDmWith, openModal, closeModal, openMenu, toast, run, changed, loadNotifications, chan } from '../store.js';
import { api, fileUrl } from '../api.js';
import { Icon, Avatar, CommunityIcon, Btn, IconBtn, Tabs, Empty, Spinner, Modal, STATUS_LABEL, ConfirmModal, PromptModal } from './common.js';
import { Chat, renderText, openPins } from './chat.js';
import { openCreateCommunity, openNewDm, openProfile, userMenu, friendActions } from './dialogs.js';
import { VoiceStage } from './voiceui.js';
import { voice } from '../voice.js';
import { plugins } from '../plugins.js';

// ------------------------------------------------------------------ home
export function HomePage() {
  return html`<div class="home">
    <div class="home-actions">
      <button class="home-chip" onClick=${() => openCreateCommunity('create')}><${Icon} name="plus" size=${18} />Create a community</button>
      <button class="home-chip" onClick=${() => go({ page: 'discover' })}><${Icon} name="compass" size=${18} />Explore communities</button>
      <button class="home-chip" onClick=${() => go({ page: 'friends', tab: 'add' })}><${Icon} name="user-plus" size=${18} />Add friends</button>
    </div>
  </div>`;
}

// ------------------------------------------------------------------ discover
export function DiscoverPage() {
  const [list, setList] = useState(null);
  const [term, setTerm] = useState('');
  const load = (q = term) => api('GET', `/discover?q=${encodeURIComponent(q)}`).then(setList).catch((e) => toast(e.message, 'error'));
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [term, S.communities.size]);
  const join = (c) => run(async () => {
    if (!c.joined) await api('POST', `/communities/${c.id}/join`);
    setTimeout(() => go({ page: 'community', communityId: c.id }), 80);
  });
  return html`<div class="page">
    <div class="chip-bar">
      <div class="search"><${Icon} name="search" size=${20} /><input placeholder="Search communities…" value=${term} onInput=${(e) => setTerm(e.target.value)} /></div>
      <div class="chip-bar-right"><${Btn} icon="link" onClick=${() => openCreateCommunity('join')}>Have an invite?<//>
        <${Btn} kind="primary" icon="plus" onClick=${() => openCreateCommunity('create')}>Create community<//></div>
    </div>
    ${!list ? html`<div class="center pad"><${Spinner} /></div>` : !list.length ? html`<${Empty} icon="compass" title=${term ? 'No communities match that search' : 'No public communities yet'}>
        Create one and switch on "List in Discover" so others can find it.<//>`
      : html`<div class="card-grid">${list.map((c) => html`<div class="card community-card" key=${c.id}>
          <div class="card-banner" style=${c.banner ? `background-image:url("${fileUrl(c.banner)}")` : ''}><${CommunityIcon} community=${c} size=${64} /></div>
          <div class="card-body"><h3>${c.name}</h3><p>${c.description || 'No description yet.'}</p>
            <div class="card-foot"><span class="muted"><${Icon} name="users" size=${15} /> ${c.memberCount} member${c.memberCount === 1 ? '' : 's'}</span>
              <${Btn} small kind=${c.joined ? '' : 'primary'} onClick=${() => join(c)}>${c.joined ? 'Open' : 'Join'}<//></div></div>
        </div>`)}</div>`}
  </div>`;
}

// ------------------------------------------------------------------ messages (DM list + conversation)
const previewOf = (dm) => {
  const m = dm.lastMessage;
  if (!m) return dm.type === 'group' ? `${dm.recipients.length} members` : 'No messages yet';
  const body = m.type !== 'default' ? 'Group updated' : m.content ? plain(m.content) : m.hasAttachments ? 'Sent an attachment' : '';
  if (m.authorId === S.me.id) return `You: ${body}`;
  if (dm.type === 'group') return `${(S.users.get(m.authorId) || {}).displayName || 'Someone'}: ${body}`;
  return body;
};
export function DmList() {
  const [tab, setTab] = useState('all');
  const [term, setTerm] = useState('');
  const dms = sortedDms().filter((d) => (tab === 'all' || (tab === 'direct' ? d.type === 'dm' : d.type === 'group')) && (!term || dmName(d).toLowerCase().includes(term.toLowerCase())));
  const menu = (e, d) => openMenu(e, [
    d.type === 'dm' && { label: 'Profile', icon: 'user', onClick: () => openProfile(dmOther(d).id) },
    d.type === 'group' && { label: 'Leave group', icon: 'log-out', danger: true, onClick: () => openModal(ConfirmModal, { title: 'Leave group?', text: `You'll stop getting messages from ${dmName(d)}.`, confirm: 'Leave', danger: true, onConfirm: () => api('DELETE', `/channels/${d.id}/recipients/@me`) }) },
    S.prefs.devMode && { label: 'Copy channel ID', icon: 'code', onClick: () => navigator.clipboard.writeText(d.id).then(() => toast('Copied channel ID')) },
  ]);
  return html`<div class="list-panel">
    <div class="list-head"><h2>Messages</h2><${IconBtn} icon="square-pen" label="New message" class="plain accent" size=${24} onClick=${openNewDm} /></div>
    <div class="search"><${Icon} name="search" size=${20} /><input placeholder="Search DMs…" value=${term} onInput=${(e) => setTerm(e.target.value)} /></div>
    <div class="seg">${[['all', 'All'], ['direct', 'Direct'], ['group', 'Group']].map(([id, label]) => html`<button key=${id} class=${cls(tab === id && 'active')} onClick=${() => setTab(id)}>${label}</button>`)}</div>
    <div class="list-scroll">
      ${dms.map((d) => {
        const other = d.type === 'dm' ? userOf(dmOther(d)) : null;
        const n = mentionsIn(d.id);
        return html`<button key=${d.id} class=${cls('row dm-row', S.route.dmId === d.id && 'active', (n > 0 || isUnread(d)) && 'unread')}
          onClick=${() => go({ page: 'messages', dmId: d.id })} onContextMenu=${(e) => menu(e, d)}>
          ${other ? html`<${Avatar} user=${other} size=${58} status />` : html`<span class="avatar group" style="--s:58px"><span class="avatar-fallback" style="--h:18"><${Icon} name="users" size=${26} /></span></span>`}
          <div class="row-main"><b>${dmName(d)}</b><span>${previewOf(d)}</span></div>
          <div class="row-side"><time>${d.lastMessage ? fmtListTime(d.lastMessage.createdAt) : ''}</time>${n > 0 && html`<span class="badge inline">${n}</span>`}</div>
        </button>`;
      })}
      ${!dms.length && html`<${Empty} icon="message-circle" title=${term ? 'Nothing matches' : 'No conversations yet'}>${!term && 'Start one with the pencil button above, or message a friend.'}<//>`}
    </div>
  </div>`;
}

const mutualCache = new Map();
function DmHeader({ dm }) {
  const other = dm.type === 'dm' ? userOf(dmOther(dm)) : null;
  const [, tick] = useState(0);
  useEffect(() => {
    if (other && !mutualCache.has(other.id)) api('GET', `/users/${other.id}`).then((r) => { mutualCache.set(other.id, r.mutualFriends); tick((n) => n + 1); }).catch(() => {});
  }, [other && other.id]);
  const st = other ? statusOf(other.id) : null;
  const mutual = other ? mutualCache.get(other.id) : null;
  const inCall = (S.voiceStates.get(dm.id) || new Map()).size > 0;
  const call = (video) => voice.join(dm.id, { camera: video });
  const more = (e) => openMenu(e, [
    other && { label: 'View profile', icon: 'user', onClick: () => openProfile(other.id) },
    { label: 'Pinned messages', icon: 'pin', onClick: () => openPins(dm.id, null) },
    dm.type === 'group' && { label: 'Rename group', icon: 'pencil', onClick: () => openModal(PromptModal, { title: 'Rename group', label: 'Group name', value: dm.name || '', maxLength: 60, onSubmit: (name) => api('PATCH', `/channels/${dm.id}`, { name }) }) },
    dm.type === 'group' && { label: 'Leave group', icon: 'log-out', danger: true, onClick: () => run(() => api('DELETE', `/channels/${dm.id}/recipients/@me`)) },
    S.prefs.devMode && { label: 'Copy channel ID', icon: 'code', onClick: () => navigator.clipboard.writeText(dm.id).then(() => toast('Copied channel ID')) },
  ]);
  return html`<div class="chat-head dm">
    ${other ? html`<${Avatar} user=${other} size=${72} status onClick=${() => openProfile(other.id)} />` : html`<span class="avatar group" style="--s:72px"><span class="avatar-fallback" style="--h:18"><${Icon} name="users" size=${32} /></span></span>`}
    <div class="chat-head-text"><h2>${dmName(dm)}</h2>
      <p>${other ? html`${STATUS_LABEL[st]}${other.customStatus ? ` • ${other.customStatus}` : ''}${mutual != null ? ` • ${mutual} mutual friend${mutual === 1 ? '' : 's'}` : ''}` : `${dm.recipients.length} members`}</p></div>
    <div class="chat-head-actions">
      ${voice.channelId !== dm.id && html`<${IconBtn} icon="phone" label=${inCall ? 'Join call' : 'Start voice call'} class=${cls(inCall && 'live')} onClick=${() => call(false)} />
        <${IconBtn} icon="video" label=${inCall ? 'Join with video' : 'Start video call'} onClick=${() => call(true)} />`}
      <${IconBtn} icon="ellipsis" label="More" onClick=${more} />
    </div>
  </div>`;
}
export function MessagesMain() {
  const dm = S.route.dmId && S.dms.get(S.route.dmId);
  if (!dm) return html`<div class="panel-fill"><${Empty} icon="message-circle" title="Your messages">Pick a conversation on the left, or start a new one.<//></div>`;
  const inCall = (S.voiceStates.get(dm.id) || new Map()).size > 0;
  const other = dm.type === 'dm' ? userOf(dmOther(dm)) : null;
  return html`<${Chat} channelId=${dm.id} placeholder="Type a message…"
    header=${html`<${DmHeader} dm=${dm} />${(inCall || voice.channelId === dm.id) && html`<${VoiceStage} channelId=${dm.id} compact />`}`}
    intro=${html`<div class="chat-intro">${other ? html`<${Avatar} user=${other} size=${88} />` : null}<h3>${dmName(dm)}</h3>
      <p>${other ? `This is the very beginning of your conversation with ${other.displayName}.` : 'Welcome to the beginning of this group.'}</p></div>`} />`;
}

// ------------------------------------------------------------------ notifications
const NOTIF = {
  mention: { group: 'mentions', icon: 'at-sign', color: 'violet', text: (d) => html`<b>${d.actor.displayName}</b> mentioned you`, sub: (d) => `“${plain(d.preview)}”` },
  reply: { group: 'mentions', icon: 'reply', color: 'pink', text: (d) => html`<b>${d.actor.displayName}</b> replied to your message`, sub: (d) => plain(d.preview) },
  reaction: { group: 'community', icon: 'heart', color: 'pink', text: (d) => html`<b>${d.actor.displayName}</b> reacted to your message`, sub: (d) => d.emoji },
  friend_request: { group: 'friends', icon: 'users', color: 'plain', text: (d) => html`<b>${d.actor.displayName}</b> sent you a friend request` },
  friend_accept: { group: 'friends', icon: 'user-check', color: 'plain', text: (d) => html`<b>${d.actor.displayName}</b> accepted your friend request` },
  role_granted: { group: 'community', icon: 'star', color: 'gold', text: (d) => html`<b>${d.community.name}</b>`, sub: (d) => `You've been granted a new role: ${d.role.name}` },
};
const plain = (s) => plainText(s, (id) => (S.users.get(id) || {}).displayName || 'someone');
export function NotificationsPage() {
  const [tab, setTab] = useState('all');
  useEffect(() => {
    loadNotifications();
  }, []);
  const N = S.notifications;
  const list = N.list.filter((n) => NOTIF[n.type] && (tab === 'all' || NOTIF[n.type].group === tab));
  const open = (n) => {
    if (!n.read) api('POST', '/notifications/ack', { ids: [n.id] }).catch(() => {});
    const d = n.data;
    if (d.channel && d.community && S.communities.has(d.community.id)) go({ page: 'community', communityId: d.community.id, channelId: d.channel.id });
    else if (n.type === 'role_granted' && S.communities.has(d.community.id)) go({ page: 'community', communityId: d.community.id });
    else if (d.actor) openProfile(d.actor.id);
  };
  const row = (n) => {
    const def = NOTIF[n.type];
    const d = n.data;
    const rel = d.actor && S.relationships.get(d.actor.id);
    return html`<div key=${n.id} class=${cls('notif', !n.read && 'new')} onClick=${() => open(n)}>
      ${!n.read ? html`<i class="notif-dot" />` : null}
      ${n.type === 'role_granted' ? html`<${CommunityIcon} community=${d.community} size=${62} />` : html`<${Avatar} user=${d.actor} size=${62} />`}
      <div class="notif-main"><div class="notif-title">${def.text(d)}${d.channel ? html` <span class="muted">in #${d.channel.name}</span>` : ''}</div>
        ${def.sub && html`<div class="notif-sub">${def.sub(d)}</div>`}</div>
      ${n.type === 'friend_request' && rel === 'incoming' && html`<div class="notif-actions" onClick=${(e) => e.stopPropagation()}>
        <${Btn} small onClick=${() => friendActions.remove(d.actor)}>Ignore<//><${Btn} small kind="primary" onClick=${() => friendActions.accept(d.actor)}>Accept<//></div>`}
      ${(n.type === 'mention' || n.type === 'reply') && html`<div class="notif-actions"><${Btn} small>View<//></div>`}
      <time>${fmtAgo(n.createdAt)}</time>
      <span class=${'notif-kind ' + def.color}><${Icon} name=${def.icon} size=${22} /></span>
    </div>`;
  };
  const fresh = list.filter((n) => !n.read);
  const earlier = list.filter((n) => n.read);
  return html`<div class="page">
    <div class="chip-bar">
      <${Tabs} value=${tab} onChange=${setTab} tabs=${[{ id: 'all', label: 'All', icon: 'layers' }, { id: 'mentions', label: 'Mentions', icon: 'at-sign' }, { id: 'community', label: 'Community', icon: 'users' }, { id: 'friends', label: 'Friends', icon: 'user-plus' }]} />
      <div class="chip-bar-right"><button class="chip" disabled=${!N.unread} onClick=${() => run(() => api('POST', '/notifications/ack', { all: true }))}><${Icon} name="check" size=${18} class="accent" />Mark All as Read</button></div>
    </div>
    ${!N.loaded ? html`<div class="center pad"><${Spinner} /></div>` : !list.length ? html`<${Empty} icon="bell" title="You're all caught up">Mentions, replies, friend requests and role changes show up here.<//>` : html`
      ${fresh.length > 0 && html`<h3 class="group-title">New <i class="dot accent" /></h3><div class="notif-list">${fresh.map(row)}</div>`}
      ${earlier.length > 0 && html`<h3 class="group-title">Earlier <i class="dot violet" /></h3><div class="notif-list">${earlier.map(row)}</div>`}`}
  </div>`;
}

// ------------------------------------------------------------------ library
const jump = (item) => {
  const ch = item.channel;
  if (ch.communityId && S.communities.has(ch.communityId)) go({ page: 'community', communityId: ch.communityId, channelId: ch.id });
  else if (S.dms.has(ch.id)) go({ page: 'messages', dmId: ch.id });
};
const whereOf = (item) => (item.channel.communityId ? `#${item.channel.name} · ${item.channel.communityName}` : item.channel.type === 'group' ? item.channel.name || 'Group chat' : 'Direct message');
function MediaCard({ item, a, onUnsave }) {
  const type = a ? a.contentType || '' : '';
  const src = a ? fileUrl(a.url) : null;
  const m = item.message;
  return html`<div class="card media-card" onClick=${() => jump(item)} title="Jump to message">
    <div class="media-thumb">
      ${a && type.startsWith('image/') ? html`<img src=${src} alt=${a.name} loading="lazy" />`
        : a && type.startsWith('video/') ? html`<video src=${src} preload="metadata" muted /><span class="play"><${Icon} name="play" size=${20} fill /></span>`
        : a ? html`<div class="media-file"><${Icon} name=${type.startsWith('audio/') ? 'music' : 'file'} size=${40} /></div>`
        : html`<div class="media-quote">${m.content ? renderText(m.content.slice(0, 220), null) : 'Message'}</div>`}
      ${onUnsave && html`<button class="media-save" title="Remove from Library" onClick=${(e) => { e.stopPropagation(); onUnsave(item); }}><${Icon} name="bookmark" size=${20} fill /></button>`}
    </div>
    <div class="media-meta"><b>${a ? a.name : userOf(m.author).displayName}</b><span>${whereOf(item)} · ${onUnsave ? 'Saved ' + fmtAgo(item.savedAt) : fmtAgo(m.createdAt)}${a ? ' · ' + fmtBytes(a.size) : ''}</span></div>
  </div>`;
}
export function LibraryPage() {
  const [tab, setTab] = useState('recent');
  const [data, setData] = useState(null);
  const load = () => api('GET', '/library').then(setData).catch((e) => toast(e.message, 'error'));
  useEffect(() => {
    load();
  }, []);
  const unsave = (item) => run(async () => {
    await api('DELETE', `/saved/${item.message.id}`);
    const st = S.messages.get(item.message.channelId);
    const m = st && st.list.find((x) => x.id === item.message.id);
    if (m) m.saved = false;
    load();
  });
  const cards = (items, saved) => items.flatMap((it) => (it.message.attachments.length && !saved ? it.message.attachments.map((a) => ({ it, a })) : [{ it, a: it.message.attachments[0] || null }]))
    .map(({ it, a }, i) => html`<${MediaCard} key=${it.message.id + i} item=${it} a=${a} onUnsave=${saved ? unsave : null} />`);
  const collections = data ? [...new Set(data.saved.map((s) => s.collection).filter(Boolean))].sort() : [];
  return html`<div class="page">
    <div class="chip-bar"><${Tabs} value=${tab} onChange=${setTab} tabs=${[{ id: 'recent', label: 'Recent', icon: 'clock' }, { id: 'saved', label: 'Saved', icon: 'bookmark' }, { id: 'collections', label: 'Collections', icon: 'library' }]} /></div>
    ${!data ? html`<div class="center pad"><${Spinner} /></div>`
      : tab === 'recent' ? html`<h3 class="group-title">Recently Shared</h3>
          ${data.recent.length ? html`<div class="card-grid media">${cards(data.recent, false)}</div>` : html`<${Empty} icon="image" title="Nothing shared yet">Images, videos and files from your chats show up here.<//>`}`
      : tab === 'saved' ? html`<h3 class="group-title">Saved Items</h3>
          ${data.saved.length ? html`<div class="card-grid media">${cards(data.saved, true)}</div>` : html`<${Empty} icon="bookmark" title="No saved items">Right-click any message and choose "Save to Library".<//>`}`
      : html`${collections.length ? collections.map((name) => html`<h3 class="group-title" key=${name}>${name}</h3><div class="card-grid media">${cards(data.saved.filter((s) => s.collection === name), true)}</div>`)
          : html`<${Empty} icon="library" title="No collections yet">When you save a message, give it a collection name to group it here.<//>`}`}
  </div>`;
}

// ------------------------------------------------------------------ friends
export function FriendsPage() {
  const [tab, setTab] = useState(S.route.tab || 'online');
  const [name, setName] = useState('');
  const [msg, setMsg] = useState(null);
  useEffect(() => {
    if (S.route.tab) setTab(S.route.tab);
  }, [S.route.tab]);
  const rels = [...S.relationships].map(([id, type]) => ({ user: S.users.get(id), type })).filter((r) => r.user);
  const friends = rels.filter((r) => r.type === 'friend').sort((a, b) => a.user.displayName.localeCompare(b.user.displayName));
  const online = friends.filter((r) => statusOf(r.user.id) !== 'offline');
  const pending = rels.filter((r) => r.type === 'incoming' || r.type === 'outgoing');
  const blocked = rels.filter((r) => r.type === 'blocked');
  const add = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      const r = await api('POST', '/relationships', { username: name.trim().replace(/^@/, '') });
      setMsg({ ok: true, text: r.type === 'friend' ? `You and ${name.trim()} are now friends.` : `Friend request sent to ${name.trim()}.` });
      setName('');
    } catch (ex) {
      setMsg({ ok: false, text: ex.message });
    }
  };
  const row = ({ user, type }) => html`<div class="row friend-row" key=${user.id} onContextMenu=${(e) => userMenu(e, user)}>
    <${Avatar} user=${user} size=${48} status onClick=${() => openProfile(user.id)} />
    <div class="row-main"><b>${user.displayName}</b><span>${type === 'incoming' ? 'Incoming friend request' : type === 'outgoing' ? 'Outgoing friend request' : type === 'blocked' ? 'Blocked' : user.customStatus || STATUS_LABEL[statusOf(user.id)]}</span></div>
    <div class="row-actions">
      ${type === 'friend' && html`<${IconBtn} icon="message-circle" label="Message" onClick=${() => openDmWith(user.id)} /><${IconBtn} icon="phone" label="Call" onClick=${() => openDmWith(user.id).then(() => S.route.dmId && voice.join(S.route.dmId))} />
        <${IconBtn} icon="ellipsis" label="More" onClick=${(e) => userMenu(e, user)} />`}
      ${type === 'incoming' && html`<${IconBtn} icon="check" label="Accept" class="ok" onClick=${() => friendActions.accept(user)} /><${IconBtn} icon="x" label="Ignore" onClick=${() => friendActions.remove(user)} />`}
      ${type === 'outgoing' && html`<${IconBtn} icon="x" label="Cancel request" onClick=${() => friendActions.remove(user)} />`}
      ${type === 'blocked' && html`<${Btn} small onClick=${() => friendActions.remove(user)}>Unblock<//>`}
    </div>
  </div>`;
  const lists = { online, all: friends, pending, blocked };
  const emptyText = { online: ['No friends online right now', 'When friends come online they show up here.'], all: ['No friends yet', 'Add someone by their username to get started.'], pending: ['No pending requests', ''], blocked: ['Nobody is blocked', ''] };
  return html`<div class="page">
    <div class="chip-bar"><${Tabs} value=${tab} onChange=${setTab} tabs=${[{ id: 'online', label: 'Online', icon: 'signal' }, { id: 'all', label: 'All', icon: 'users' },
      { id: 'pending', label: 'Pending', icon: 'clock', count: pending.filter((p) => p.type === 'incoming').length }, { id: 'blocked', label: 'Blocked', icon: 'ban' }, { id: 'add', label: 'Add Friend', icon: 'user-plus' }]} /></div>
    ${tab === 'add' ? html`<form class="add-friend" onSubmit=${add}>
        <h3 class="group-title">Add a friend</h3><p class="muted">Enter their Pyre username. It isn't case sensitive.</p>
        <div class="add-friend-row"><input class="input" autofocus placeholder="username" maxlength="32" value=${name} onInput=${(e) => { setName(e.target.value); setMsg(null); }} />
          <${Btn} kind="primary" disabled=${!name.trim()} onClick=${add}>Send friend request<//></div>
        ${msg && html`<div class=${msg.ok ? 'form-ok' : 'form-error'}>${msg.text}</div>`}
      </form>`
      : lists[tab].length ? html`<h3 class="group-title">${{ online: 'Online', all: 'All friends', pending: 'Pending', blocked: 'Blocked' }[tab]} — ${lists[tab].length}</h3><div class="friend-list">${lists[tab].map(row)}</div>`
      : html`<${Empty} icon="users" title=${emptyText[tab][0]}>${emptyText[tab][1]}<//>`}
  </div>`;
}

// ------------------------------------------------------------------ plug-in pages
export function PluginPage() {
  const ref = useRef(null);
  const page = plugins.pages.find((p) => p.id === S.route.pluginPage);
  useEffect(() => {
    if (!page || !ref.current) return;
    ref.current.textContent = '';
    let cleanup;
    try {
      cleanup = page.render(ref.current);
    } catch (e) {
      ref.current.textContent = `This plug-in page failed to load: ${e.message}`;
    }
    return () => typeof cleanup === 'function' && cleanup();
  }, [page && page.id]);
  if (!page) return html`<${Empty} icon="puzzle" title="This plug-in page isn't available" />`;
  return html`<div class="page plugin-page" ref=${ref} />`;
}

// ------------------------------------------------------------------ search
function SearchModal({ id, term: initial }) {
  const [term, setTerm] = useState(initial || '');
  const [results, setResults] = useState(null);
  useEffect(() => {
    if (term.trim().length < 2) return setResults(null);
    const t = setTimeout(() => api('GET', `/search?q=${encodeURIComponent(term.trim())}`).then(setResults).catch(() => setResults([])), 250);
    return () => clearTimeout(t);
  }, [term]);
  const q = term.trim().toLowerCase();
  const people = q ? [...S.users.values()].filter((u) => u.id !== S.me.id && (u.displayName.toLowerCase().includes(q) || u.username.toLowerCase().includes(q))).slice(0, 5) : [];
  const places = q ? [...S.communities.values()].flatMap((c) => [{ c }, ...c.channels.filter((ch) => ch.type !== 'category').map((ch) => ({ c, ch }))])
    .filter((x) => (x.ch ? x.ch.name : x.c.name).toLowerCase().includes(q)).slice(0, 6) : [];
  const pick = (fn) => {
    closeModal(id);
    fn();
  };
  return html`<${Modal} id=${id} title="Search Pyre" wide>
    <div class="search wide"><${Icon} name="search" size=${20} /><input autofocus placeholder="Search messages, people, communities and channels…" value=${term} onInput=${(e) => setTerm(e.target.value)} /></div>
    <div class="search-results">
      ${places.length > 0 && html`<h4>Communities and channels</h4>${places.map((x) => html`<button class="row" key=${x.c.id + (x.ch ? x.ch.id : '')}
        onClick=${() => pick(() => go({ page: 'community', communityId: x.c.id, channelId: x.ch ? x.ch.id : undefined }))}>
        <${CommunityIcon} community=${x.c} size=${34} /><div class="row-main"><b>${x.ch ? (x.ch.type === 'voice' ? '🔊 ' : '# ') + x.ch.name : x.c.name}</b><span>${x.ch ? x.c.name : 'Community'}</span></div></button>`)}`}
      ${people.length > 0 && html`<h4>People</h4>${people.map((u) => html`<button class="row" key=${u.id} onClick=${() => pick(() => openProfile(u.id))}>
        <${Avatar} user=${u} size=${34} status /><div class="row-main"><b>${u.displayName}</b><span>@${u.username}</span></div></button>`)}`}
      ${results && results.length > 0 && html`<h4>Messages</h4>${results.map((r) => html`<button class="row" key=${r.message.id} onClick=${() => pick(() => jump(r))}>
        <${Avatar} user=${r.message.author} size=${34} /><div class="row-main"><b>${userOf(r.message.author).displayName} <span class="muted">${whereOf(r)} · ${fmtMessageTime(r.message.createdAt)}</span></b>
        <span>${plain(r.message.content)}</span></div></button>`)}`}
      ${q.length >= 2 && results && !results.length && !people.length && !places.length && html`<${Empty} icon="search" title="No results">Try a different word.<//>`}
      ${q.length < 2 && html`<p class="muted center pad">Type at least two characters.</p>`}
    </div>
  <//>`;
}
export const openSearch = (term) => openModal(SearchModal, { term });
export { chan, changed };
