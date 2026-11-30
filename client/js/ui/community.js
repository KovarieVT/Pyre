// Community view: channel list, the channel itself (text or voice), and the member list.
import { html, cls, useState, copyText } from '../lib.js';
import { S, go, can, nameIn, roleColor, statusOf, userOf, isUnread, mentionsIn, openMenu, openModal, toast, run, setLayout, changed } from '../store.js';
import { api } from '../api.js';
import { Icon, Avatar, IconBtn, Empty, ConfirmModal } from './common.js';
import { Chat, openPins } from './chat.js';
import { VoiceStage } from './voiceui.js';
import { voice } from '../voice.js';
import { openInvite, openChannelModal, openProfile, userMenu, moderation } from './dialogs.js';
import { plugins } from '../plugins.js';
import { openCommunitySettings } from './settings.js';

const collapsed = new Set(JSON.parse(localStorage.getItem('pyre.collapsed') || '[]'));
const toggleCollapsed = (id) => {
  if (!collapsed.delete(id)) collapsed.add(id);
  localStorage.setItem('pyre.collapsed', JSON.stringify([...collapsed]));
};

export function communityMenu(e, c) {
  const owner = c.ownerId === S.me.id;
  openMenu(e, [
    can(c, 'CREATE_INVITE') && { label: 'Invite people', icon: 'user-plus', onClick: () => openInvite(c.id) },
    (can(c, 'MANAGE_COMMUNITY') || can(c, 'MANAGE_ROLES') || can(c, 'BAN_MEMBERS')) && { label: 'Community settings', icon: 'settings', onClick: () => openCommunitySettings(c.id) },
    can(c, 'MANAGE_CHANNELS') && { label: 'Create channel', icon: 'plus', onClick: () => openChannelModal({ communityId: c.id }) },
    can(c, 'CHANGE_NICKNAME') && { label: 'Change my nickname', icon: 'pencil', onClick: () => moderation.nickname(c, S.me) },
    S.prefs.devMode && { label: 'Copy community ID', icon: 'code', onClick: () => copyText(c.id).then(() => toast('Copied community ID')) },
    !owner && 'sep',
    !owner && { label: 'Leave community', icon: 'log-out', danger: true, onClick: () => openModal(ConfirmModal, {
      title: `Leave ${c.name}?`, text: "You'll need a new invite to come back.", confirm: 'Leave', danger: true, onConfirm: () => api('DELETE', `/communities/${c.id}/members/@me`) }) },
  ]);
}

function channelMenu(e, c, ch) {
  const manage = can(c, 'MANAGE_CHANNELS');
  openMenu(e, [
    ch.type === 'text' && { label: 'Mark as read', icon: 'check-check', onClick: () => import('../store.js').then((m) => m.ackChannel(ch.id)) },
    ch.type === 'category' && manage && { label: 'Create channel here', icon: 'plus', onClick: () => openChannelModal({ communityId: c.id, parentId: ch.id }) },
    manage && { label: ch.type === 'category' ? 'Edit category' : 'Edit channel', icon: 'pencil', onClick: () => openChannelModal({ communityId: c.id, channel: ch }) },
    ...plugins.menuItems('channel', ch),
    S.prefs.devMode && { label: 'Copy channel ID', icon: 'code', onClick: () => copyText(ch.id).then(() => toast('Copied channel ID')) },
    manage && 'sep',
    manage && { label: ch.type === 'category' ? 'Delete category' : 'Delete channel', icon: 'trash-2', danger: true, onClick: () => openModal(ConfirmModal, {
      title: `Delete ${ch.type === 'category' ? ch.name : (ch.type === 'text' ? '#' : '') + ch.name}?`,
      text: ch.type === 'category' ? 'The channels inside it are kept.' : 'All of its messages are deleted too. This can\'t be undone.',
      confirm: 'Delete', danger: true, onConfirm: () => api('DELETE', `/channels/${ch.id}`) }) },
  ]);
}

export function ChannelList() {
  const c = S.communities.get(S.route.communityId);
  if (!c) return null;
  const manage = can(c, 'MANAGE_CHANNELS');
  const cats = c.channels.filter((ch) => ch.type === 'category').sort((a, b) => a.position - b.position);
  const inCat = (id) => c.channels.filter((ch) => ch.type !== 'category' && (ch.parentId || null) === id).sort((a, b) => (a.type === b.type ? a.position - b.position : a.type === 'text' ? -1 : 1));
  const row = (ch) => {
    const voiceUsers = ch.type === 'voice' ? [...(S.voiceStates.get(ch.id) || new Map()).values()] : [];
    const n = mentionsIn(ch.id);
    return html`<div key=${ch.id}>
      <button class=${cls('row channel-row', S.route.channelId === ch.id && 'active', isUnread(ch) && 'unread', voice.channelId === ch.id && 'live')}
        onClick=${() => { go({ page: 'community', communityId: c.id, channelId: ch.id }); if (ch.type === 'voice' && voice.channelId !== ch.id && can(c, 'CONNECT')) voice.join(ch.id); }}
        onContextMenu=${(e) => channelMenu(e, c, ch)}>
        <${Icon} name=${ch.type === 'voice' ? 'volume-2' : 'hash'} size=${19} /><span class="channel-name">${ch.name}</span>
        ${n > 0 && html`<span class="badge inline">${n}</span>`}
      </button>
      ${voiceUsers.map((st) => {
        const u = S.users.get(st.userId);
        return u && html`<button key=${st.userId} class=${cls('voice-user', voice.speaking.has(st.userId) && voice.channelId === ch.id && 'speaking')} onClick=${() => openProfile(u.id, c)} onContextMenu=${(e) => userMenu(e, u, c)}>
          <${Avatar} user=${u} size=${24} /><span class="voice-user-name">${nameIn(c, u)}</span>
          ${st.screen && html`<span class="live-tag">LIVE</span>`}${st.video && html`<${Icon} name="video" size=${14} />`}
          ${st.mute && html`<${Icon} name="mic-off" size=${14} />`}${st.deaf && html`<${Icon} name="headphone-off" size=${14} />`}</button>`;
      })}
    </div>`;
  };
  return html`<div class="list-panel">
    <button class="community-head" onClick=${(e) => communityMenu(e, c)}><h2>${c.name}</h2><${Icon} name="chevron-down" size=${20} /></button>
    ${c.description && html`<p class="community-desc">${c.description}</p>`}
    <div class="list-scroll">
      ${inCat(null).map(row)}
      ${cats.map((cat) => html`<div class="category" key=${cat.id}>
        <div class="category-head" onContextMenu=${(e) => channelMenu(e, c, cat)}>
          <button onClick=${() => { toggleCollapsed(cat.id); changed(); }}><${Icon} name=${collapsed.has(cat.id) ? 'chevron-right' : 'chevron-down'} size=${14} /><span>${cat.name}</span></button>
          ${manage && html`<button class="category-add" title="Create channel" onClick=${() => openChannelModal({ communityId: c.id, parentId: cat.id, type: /voice/i.test(cat.name) ? 'voice' : 'text' })}><${Icon} name="plus" size=${16} /></button>`}
        </div>
        ${inCat(cat.id).filter((ch) => !collapsed.has(cat.id) || ch.id === S.route.channelId || isUnread(ch) || (S.voiceStates.get(ch.id) || new Map()).size > 0).map(row)}
      </div>`)}
      ${!c.channels.some((ch) => ch.type !== 'category') && html`<${Empty} icon="hash" title="No channels yet">${manage ? 'Create one from the menu above.' : ''}<//>`}
    </div>
  </div>`;
}

export function CommunityMain() {
  const c = S.communities.get(S.route.communityId);
  const ch = c && c.channels.find((x) => x.id === S.route.channelId);
  if (!c) return html`<${Empty} title="This community isn't available" />`;
  if (!ch) return html`<div class="panel-fill"><${Empty} icon="hash" title="No channel selected">Pick a channel on the left.<//></div>`;
  if (ch.type === 'voice') return html`<${VoiceStage} channelId=${ch.id} />`;
  const hidden = !!S.prefs.layout.hidden.aside;
  return html`<${Chat} channelId=${ch.id} placeholder=${`Message #${ch.name}`}
    header=${html`<div class="chat-head channel">
      <span class="chat-head-hash"><${Icon} name="hash" size=${26} /></span>
      <div class="chat-head-text"><h2>${ch.name}</h2>${ch.topic && html`<p>${ch.topic}</p>`}</div>
      <div class="chat-head-actions">
        <${IconBtn} icon="pin" label="Pinned messages" onClick=${() => openPins(ch.id, c)} />
        ${can(c, 'CREATE_INVITE') && html`<${IconBtn} icon="user-plus" label="Invite people" onClick=${() => openInvite(c.id)} />`}
        <${IconBtn} icon="users" label=${hidden ? 'Show member list' : 'Hide member list'} active=${!hidden} onClick=${() => setLayout({ hidden: { ...S.prefs.layout.hidden, aside: !hidden } })} />
      </div>
    </div>`}
    intro=${html`<div class="chat-intro"><span class="intro-hash"><${Icon} name="hash" size=${40} /></span><h3>Welcome to #${ch.name}</h3><p>This is the start of the #${ch.name} channel.${ch.topic ? ' ' + ch.topic : ''}</p></div>`} />`;
}

export function MemberList() {
  const c = S.communities.get(S.route.communityId);
  if (!c) return null;
  const members = [...c.members.values()];
  const online = members.filter((m) => statusOf(m.user.id) !== 'offline');
  const offline = members.filter((m) => statusOf(m.user.id) === 'offline');
  const hoisted = c.roles.filter((r) => r.hoist && r.id !== c.id);
  const groups = [];
  const placed = new Set();
  for (const r of hoisted) {
    const list = online.filter((m) => !placed.has(m.user.id) && m.roles.includes(r.id));
    list.forEach((m) => placed.add(m.user.id));
    if (list.length) groups.push({ id: r.id, name: r.name, list });
  }
  const rest = online.filter((m) => !placed.has(m.user.id));
  if (rest.length) groups.push({ id: 'online', name: 'Online', list: rest });
  if (offline.length) groups.push({ id: 'offline', name: 'Offline', list: offline });
  const byName = (a, b) => nameIn(c, a.user).localeCompare(nameIn(c, b.user));
  return html`<div class="list-panel members">
    <div class="list-head"><h2>Members</h2><span class="muted">${members.length}</span></div>
    <div class="list-scroll">
      ${groups.map((g) => html`<div key=${g.id}><div class="member-group">${g.name} — ${g.list.length}</div>
        ${g.list.sort(byName).map((m) => {
          const u = userOf(m.user);
          return html`<button key=${u.id} class=${cls('row member-row', g.id === 'offline' && 'offline')} onClick=${() => openProfile(u.id, c)} onContextMenu=${(e) => userMenu(e, u, c)}>
            <${Avatar} user=${u} size=${38} status=${!u.bot || statusOf(u.id) !== 'offline' ? true : false} />
            <div class="row-main"><b style=${roleColor(c, u.id) ? `color:${roleColor(c, u.id)}` : ''}>${nameIn(c, u)}${c.ownerId === u.id ? html` <${Icon} name="crown" size=${14} class="crown" />` : ''}${u.bot ? html` <span class="tag">BOT</span>` : ''}</b>
              ${u.customStatus && html`<span>${u.customStatus}</span>`}</div></button>`;
        })}</div>`)}
    </div>
  </div>`;
}
export { run };
