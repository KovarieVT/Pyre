// Dialogs: profiles, creating and joining communities, invites, channels, new conversations.
import { html, cls, useState, useEffect, copyText, fmtAgo } from '../lib.js';
import { S, userOf, statusOf, nameIn, can, myTopPosition, openModal, closeModal, openMenu, openDmWith, go, toast, run, changed } from '../store.js';
import { api, upload, fileUrl } from '../api.js';
import { Icon, Avatar, CommunityIcon, Btn, Field, Modal, Spinner, Toggle, ConfirmModal, PromptModal, STATUS_LABEL, pickFile, SettingRow } from './common.js';
import { plugins } from '../plugins.js';
import { voice } from '../voice.js';

// ------------------------------------------------------------------ friends actions
export const friendActions = {
  add: (user) => run(() => api('POST', '/relationships', { userId: user.id }), `Friend request sent to ${user.displayName}`),
  accept: (user) => run(() => api('PUT', `/relationships/${user.id}`, { type: 'friend' })),
  remove: (user) => run(() => api('DELETE', `/relationships/${user.id}`)),
  block: (user) => openModal(ConfirmModal, {
    title: `Block ${user.displayName}?`, text: "They won't be able to message you or send friend requests.", confirm: 'Block', danger: true,
    onConfirm: () => api('PUT', `/relationships/${user.id}`, { type: 'blocked' }),
  }),
};
export const moderation = {
  kick: (community, user) => openModal(ConfirmModal, {
    title: `Kick ${nameIn(community, user)}?`, text: 'They can rejoin with a new invite.', confirm: 'Kick', danger: true,
    onConfirm: () => api('DELETE', `/communities/${community.id}/members/${user.id}`),
  }),
  ban: (community, user) => openModal(PromptModal, {
    title: `Ban ${nameIn(community, user)}?`, label: 'Reason (optional)', confirm: 'Ban', maxLength: 300,
    hint: "They'll be removed and can't rejoin until unbanned.",
    onSubmit: (reason) => api('PUT', `/communities/${community.id}/bans/${user.id}`, { reason }),
  }),
  nickname: (community, user) => openModal(PromptModal, {
    title: 'Change nickname', label: 'Nickname', value: (community.members.get(user.id) || {}).nickname || '', maxLength: 32,
    hint: 'Leave empty to use their display name.',
    onSubmit: (nickname) => api('PATCH', `/communities/${community.id}/members/${user.id === S.me.id ? '@me' : user.id}`, { nickname }),
  }),
};
const outranks = (community, userId) => {
  if (!community || userId === community.ownerId || userId === S.me.id) return false;
  const m = community.members.get(userId);
  const top = Math.max(0, ...community.roles.filter((r) => m && m.roles.includes(r.id)).map((r) => r.position));
  return myTopPosition(community) > top;
};

// Right-click menu for a person.
export function userMenu(e, user, community) {
  const u = userOf(user);
  const me = u.id === S.me.id;
  const rel = S.relationships.get(u.id);
  openMenu(e, [
    { label: 'Profile', icon: 'user', onClick: () => openProfile(u.id, community) },
    !me && !u.bot && { label: 'Message', icon: 'message-circle', onClick: () => openDmWith(u.id) },
    !me && !u.bot && { label: 'Call', icon: 'phone', onClick: () => openDmWith(u.id).then(() => S.route.dmId && voice.join(S.route.dmId)) },
    !me && !u.bot && !rel && { label: 'Add friend', icon: 'user-plus', onClick: () => friendActions.add(u) },
    !me && rel === 'incoming' && { label: 'Accept friend request', icon: 'user-check', onClick: () => friendActions.accept(u) },
    !me && rel === 'friend' && { label: 'Remove friend', icon: 'user-x', onClick: () => friendActions.remove(u) },
    ...plugins.menuItems('user', u),
    community && ((me && can(community, 'CHANGE_NICKNAME')) || (can(community, 'MANAGE_NICKNAMES') && outranks(community, u.id))) && 'sep',
    community && ((me && can(community, 'CHANGE_NICKNAME')) || (can(community, 'MANAGE_NICKNAMES') && outranks(community, u.id))) && { label: 'Change nickname', icon: 'pencil', onClick: () => moderation.nickname(community, u) },
    community && can(community, 'KICK_MEMBERS') && outranks(community, u.id) && { label: 'Kick', icon: 'door-open', danger: true, onClick: () => moderation.kick(community, u) },
    community && can(community, 'BAN_MEMBERS') && outranks(community, u.id) && { label: 'Ban', icon: 'gavel', danger: true, onClick: () => moderation.ban(community, u) },
    !me && !u.bot && rel !== 'blocked' && 'sep',
    !me && !u.bot && rel !== 'blocked' && { label: 'Block', icon: 'ban', danger: true, onClick: () => friendActions.block(u) },
    !me && rel === 'blocked' && { label: 'Unblock', icon: 'ban', onClick: () => friendActions.remove(u) },
    S.prefs.devMode && 'sep',
    S.prefs.devMode && { label: 'Copy user ID', icon: 'code', onClick: () => copyText(u.id).then(() => toast('Copied user ID')) },
  ]);
}

// ------------------------------------------------------------------ profile
function ProfileModal({ id, userId, communityId }) {
  const [extra, setExtra] = useState(null);
  const community = communityId ? S.communities.get(communityId) : null;
  const u = S.users.get(userId) || (extra && extra.user);
  useEffect(() => {
    api('GET', `/users/${userId}`).then(setExtra).catch(() => {});
  }, [userId]);
  if (!u) return html`<${Modal} id=${id} title="Profile"><${Spinner} /><//>`;
  const me = u.id === S.me.id;
  const rel = S.relationships.get(u.id);
  const member = community && community.members.get(u.id);
  const st = statusOf(u.id);
  const canRoles = community && member && can(community, 'MANAGE_ROLES');
  const top = community ? myTopPosition(community) : 0;
  const toggleRole = (role) => {
    const roles = member.roles.includes(role.id) ? member.roles.filter((r) => r !== role.id) : [...member.roles, role.id];
    run(() => api('PATCH', `/communities/${community.id}/members/${u.id}`, { roles }));
  };
  return html`<${Modal} id=${id} bare title="Profile">
    <div class="profile">
      <div class="profile-banner" style=${u.banner ? `background-image:url("${fileUrl(u.banner)}")` : ''}>
        <button class="icon-btn plain close" onClick=${() => closeModal(id)} aria-label="Close"><${Icon} name="x" /></button>
      </div>
      <div class="profile-body">
        <div class="profile-top"><${Avatar} user=${u} size=${92} status=${u.bot ? false : st} />
          <div class="profile-actions">
            ${!me && !u.bot && html`<${Btn} kind="primary" icon="message-circle" onClick=${() => { closeModal(id); openDmWith(u.id); }}>Message<//>`}
            ${!me && !u.bot && !rel && html`<${Btn} icon="user-plus" onClick=${() => friendActions.add(u)}>Add friend<//>`}
            ${rel === 'outgoing' && html`<${Btn} disabled icon="clock">Request sent<//>`}
            ${rel === 'incoming' && html`<${Btn} kind="primary" icon="user-check" onClick=${() => friendActions.accept(u)}>Accept request<//>`}
            ${rel === 'friend' && html`<${Btn} icon="user-check" onClick=${() => friendActions.remove(u)} title="Remove friend">Friends<//>`}
            ${me && html`<${Btn} icon="pencil" onClick=${() => { closeModal(id); import('./settings.js').then((m) => m.openSettings('account')); }}>Edit profile<//>`}
          </div>
        </div>
        <h2 class="profile-name">${member && member.nickname ? member.nickname : u.displayName} ${u.bot && html`<span class="tag">BOT</span>`}</h2>
        <div class="profile-user">@${u.username}${member && member.nickname ? ` · ${u.displayName}` : ''}</div>
        <div class="profile-status"><i class=${'status-dot static ' + st} /> ${STATUS_LABEL[st]}${u.customStatus ? ` · ${u.customStatus}` : ''}</div>
        ${u.bio && html`<div class="profile-section"><h4>About me</h4><p>${u.bio}</p></div>`}
        ${member && html`<div class="profile-section"><h4>Roles in ${community.name}</h4>
          <div class="role-chips">
            ${community.roles.filter((r) => r.id !== community.id && (member.roles.includes(r.id) || (canRoles && r.position < top))).map((r) => html`<button key=${r.id}
              class=${cls('role-chip', member.roles.includes(r.id) && 'on')} disabled=${!canRoles || r.position >= top} onClick=${() => toggleRole(r)}>
              <i style=${`background:${r.color || 'var(--text-faint)'}`} />${r.name}${canRoles && r.position < top && html`<${Icon} name=${member.roles.includes(r.id) ? 'x' : 'plus'} size=${13} />`}</button>`)}
            ${!community.roles.some((r) => r.id !== community.id && (member.roles.includes(r.id) || canRoles)) && html`<span class="muted">No roles</span>`}
          </div></div>`}
        ${extra && !me && html`<div class="profile-section"><h4>In common</h4>
          <p class="muted">${extra.mutualFriends} mutual friend${extra.mutualFriends === 1 ? '' : 's'} · ${extra.mutualCommunities.length} mutual communit${extra.mutualCommunities.length === 1 ? 'y' : 'ies'}</p>
          <div class="mutuals">${extra.mutualCommunities.map((c) => html`<button key=${c.id} class="mutual" onClick=${() => { closeModal(id); go({ page: 'community', communityId: c.id }); }}><${CommunityIcon} community=${c} size=${26} />${c.name}</button>`)}</div></div>`}
        <div class="profile-section"><p class="muted">Joined Pyre ${new Date(u.createdAt).toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' })}${member ? ` · joined ${community.name} ${fmtAgo(member.joinedAt)}` : ''}</p>
          ${S.prefs.devMode && html`<p class="muted mono">ID ${u.id}</p>`}</div>
      </div>
    </div>
  <//>`;
}
export const openProfile = (userId, community) => openModal(ProfileModal, { userId, communityId: community ? community.id : null });

// ------------------------------------------------------------------ image upload field
export function ImagePicker({ value, onChange, round = true, size = 84, label = 'Upload image' }) {
  const [busy, setBusy] = useState(false);
  const choose = async () => {
    const f = await pickFile('image/png,image/jpeg,image/gif,image/webp');
    if (!f) return;
    setBusy(true);
    try {
      onChange((await upload(f)).url);
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy(false);
  };
  return html`<div class="image-picker">
    <button type="button" class=${cls('image-drop', round && 'round')} style=${`--s:${size}px`} onClick=${choose} title=${label}>
      ${busy ? html`<${Spinner} />` : value ? html`<img src=${fileUrl(value)} alt="" />` : html`<${Icon} name="camera" size=${26} />`}</button>
    <div class="image-picker-actions"><${Btn} small onClick=${choose}>${label}<//>${value && html`<${Btn} small kind="ghost" onClick=${() => onChange(null)}>Remove<//>`}</div>
  </div>`;
}

// ------------------------------------------------------------------ communities
function CreateCommunityModal({ id, tab: initial = 'create' }) {
  const [tab, setTab] = useState(initial);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [icon, setIcon] = useState(null);
  const [isPublic, setPublic] = useState(false);
  const [code, setCode] = useState('');
  const [preview, setPreview] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const guard = async (fn) => {
    setErr('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setErr(e.message);
    }
    setBusy(false);
  };
  const create = () => guard(async () => {
    const c = await api('POST', '/communities', { name, description, icon, isPublic });
    closeModal(id);
    setTimeout(() => go({ page: 'community', communityId: c.id }), 60);
  });
  const clean = (v) => v.trim().split('/').pop();
  const lookup = () => guard(async () => setPreview(await api('GET', `/invites/${encodeURIComponent(clean(code))}`)));
  const join = () => guard(async () => {
    const c = await api('POST', `/invites/${encodeURIComponent(clean(code))}`);
    closeModal(id);
    setTimeout(() => go({ page: 'community', communityId: c.id }), 60);
  });
  return html`<${Modal} id=${id} title=${tab === 'create' ? 'Create a community' : 'Join a community'}
    footer=${tab === 'create'
      ? html`<${Btn} kind="ghost" onClick=${() => setTab('join')}>Have an invite?<//><${Btn} kind="primary" disabled=${busy || name.trim().length < 2} onClick=${create}>Create<//>`
      : html`<${Btn} kind="ghost" onClick=${() => setTab('create')}>Create my own<//>${preview
          ? html`<${Btn} kind="primary" disabled=${busy} onClick=${join}>${preview.joined ? 'Open' : 'Join'} ${preview.community.name}<//>`
          : html`<${Btn} kind="primary" disabled=${busy || !code.trim()} onClick=${lookup}>Find<//>`}`}>
    ${tab === 'create' ? html`
      <p class="modal-text">A community is your own space with channels, roles and voice rooms.</p>
      <${ImagePicker} value=${icon} onChange=${setIcon} label="Upload icon" />
      <${Field} label="Name"><input class="input" autofocus maxlength="60" value=${name} placeholder="The Ember Circle" onInput=${(e) => setName(e.target.value)} /><//>
      <${Field} label="Description"><input class="input" maxlength="300" value=${description} placeholder="What's it about?" onInput=${(e) => setDescription(e.target.value)} /><//>
      <${SettingRow} title="List in Discover" desc="Anyone on this server can find and join it."><${Toggle} checked=${isPublic} onChange=${setPublic} /><//>`
    : html`
      <p class="modal-text">Paste an invite code someone shared with you.</p>
      <${Field} label="Invite code"><input class="input" autofocus value=${code} placeholder="e.g. hT3kq9Zx" onInput=${(e) => { setCode(e.target.value); setPreview(null); }}
        onKeyDown=${(e) => e.key === 'Enter' && (preview ? join() : lookup())} /><//>
      ${preview && html`<div class="invite-preview"><${CommunityIcon} community=${preview.community} size=${54} />
        <div><b>${preview.community.name}</b><span>${preview.community.memberCount} member${preview.community.memberCount === 1 ? '' : 's'} · invited by ${preview.inviter ? preview.inviter.displayName : 'someone'}</span>
        ${preview.community.description && html`<p>${preview.community.description}</p>`}</div></div>`}`}
    ${err && html`<div class="form-error">${err}</div>`}
  <//>`;
}
export const openCreateCommunity = (tab) => openModal(CreateCommunityModal, { tab });

function InviteModal({ id, communityId }) {
  const community = S.communities.get(communityId);
  const [invite, setInvite] = useState(null);
  const [expires, setExpires] = useState(7 * 86400);
  const [maxUses, setMaxUses] = useState(0);
  const make = () => run(async () => setInvite(await api('POST', `/communities/${communityId}/invites`, { expiresIn: expires, maxUses })));
  useEffect(() => {
    make();
  }, [expires, maxUses]);
  if (!community) return null;
  return html`<${Modal} id=${id} title=${`Invite people to ${community.name}`}>
    <p class="modal-text">Share this code. They enter it under <b>Your Communities → + → Have an invite?</b></p>
    <div class="invite-code"><code>${invite ? invite.code : '…'}</code>
      <${Btn} kind="primary" icon="copy" disabled=${!invite} onClick=${() => copyText(invite.code).then(() => toast('Invite code copied', 'ok'))}>Copy<//></div>
    <div class="form-row">
      <${Field} label="Expires after"><select class="input" value=${expires} onChange=${(e) => setExpires(Number(e.target.value))}>
        <option value="3600">1 hour</option><option value="86400">1 day</option><option value="604800">7 days</option><option value="0">Never</option></select><//>
      <${Field} label="Max uses"><select class="input" value=${maxUses} onChange=${(e) => setMaxUses(Number(e.target.value))}>
        <option value="0">No limit</option><option value="1">1 use</option><option value="5">5 uses</option><option value="25">25 uses</option><option value="100">100 uses</option></select><//>
    </div>
  <//>`;
}
export const openInvite = (communityId) => openModal(InviteModal, { communityId });

function ChannelModal({ id, communityId, parentId = null, channel = null, type: initialType = 'text' }) {
  const community = S.communities.get(communityId);
  const [type, setType] = useState(channel ? channel.type : initialType);
  const [name, setName] = useState(channel ? channel.name : '');
  const [topic, setTopic] = useState(channel ? channel.topic : '');
  const [parent, setParent] = useState(channel ? channel.parentId : parentId);
  const [err, setErr] = useState('');
  const save = async () => {
    try {
      if (channel) {
        await api('PATCH', `/channels/${channel.id}`, { name, ...(type === 'text' ? { topic } : {}) });
        if ((channel.parentId || null) !== (parent || null)) {
          await api('PUT', `/communities/${communityId}/channels-order`, { items: [{ id: channel.id, position: 999, parentId: parent }] });
        }
      } else {
        const ch = await api('POST', `/communities/${communityId}/channels`, { name, type, parentId: parent, topic });
        if (type === 'text') setTimeout(() => go({ page: 'community', communityId, channelId: ch.id }), 60);
      }
      closeModal(id);
    } catch (e) {
      setErr(e.message);
    }
  };
  if (!community) return null;
  const cats = community.channels.filter((c) => c.type === 'category');
  return html`<${Modal} id=${id} title=${channel ? `Edit ${type === 'category' ? 'category' : 'channel'}` : 'Create channel'}
    footer=${html`<${Btn} kind="ghost" onClick=${() => closeModal(id)}>Cancel<//><${Btn} kind="primary" disabled=${!name.trim()} onClick=${save}>${channel ? 'Save' : 'Create'}<//>`}>
    ${!channel && html`<div class="type-picker">
      ${[['text', 'hash', 'Text', 'Messages, images and files'], ['voice', 'volume-2', 'Voice', 'Voice, video and screen share'], ['category', 'folder', 'Category', 'A heading that groups channels']].map(([t, icon, label, desc]) =>
        html`<button key=${t} class=${cls('type-option', type === t && 'active')} onClick=${() => setType(t)}><${Icon} name=${icon} size=${22} /><div><b>${label}</b><span>${desc}</span></div></button>`)}
    </div>`}
    <${Field} label="Name"><input class="input" autofocus maxlength="60" value=${name} placeholder=${type === 'text' ? 'new-channel' : type === 'voice' ? 'Hangout' : 'Category name'}
      onInput=${(e) => setName(e.target.value)} onKeyDown=${(e) => e.key === 'Enter' && name.trim() && save()} /><//>
    ${type === 'text' && html`<${Field} label="Topic"><input class="input" maxlength="300" value=${topic} placeholder="What's this channel for?" onInput=${(e) => setTopic(e.target.value)} /><//>`}
    ${type !== 'category' && cats.length > 0 && html`<${Field} label="Category"><select class="input" value=${parent || ''} onChange=${(e) => setParent(e.target.value || null)}>
      <option value="">No category</option>${cats.map((c) => html`<option key=${c.id} value=${c.id}>${c.name}</option>`)}</select><//>`}
    ${err && html`<div class="form-error">${err}</div>`}
  <//>`;
}
export const openChannelModal = (props) => openModal(ChannelModal, props);

// ------------------------------------------------------------------ new conversation
function NewDmModal({ id }) {
  const [picked, setPicked] = useState([]);
  const [term, setTerm] = useState('');
  const [name, setName] = useState('');
  const friends = [...S.relationships].filter(([, t]) => t === 'friend').map(([uid]) => S.users.get(uid)).filter(Boolean)
    .filter((u) => !term || u.displayName.toLowerCase().includes(term.toLowerCase()) || u.username.toLowerCase().includes(term.toLowerCase()));
  const toggle = (uid) => setPicked(picked.includes(uid) ? picked.filter((x) => x !== uid) : picked.length < 9 ? [...picked, uid] : picked);
  const start = async () => {
    if (picked.length === 1) {
      closeModal(id);
      return openDmWith(picked[0]);
    }
    const dm = await run(() => api('POST', '/dms', { recipients: picked, name: name.trim() || undefined }));
    if (!dm) return;
    closeModal(id);
    setTimeout(() => go({ page: 'messages', dmId: dm.id }), 80);
  };
  return html`<${Modal} id=${id} title="New message" footer=${html`<${Btn} kind="ghost" onClick=${() => closeModal(id)}>Cancel<//>
    <${Btn} kind="primary" disabled=${!picked.length} onClick=${start}>${picked.length > 1 ? 'Create group' : 'Open chat'}<//>`}>
    <input class="input" autofocus placeholder="Search friends…" value=${term} onInput=${(e) => setTerm(e.target.value)} />
    <div class="pick-list">
      ${friends.map((u) => html`<button key=${u.id} class=${cls('row', picked.includes(u.id) && 'active')} onClick=${() => toggle(u.id)}>
        <${Avatar} user=${u} size=${38} status /><div class="row-main"><b>${u.displayName}</b><span>@${u.username}</span></div>
        <span class=${cls('check', picked.includes(u.id) && 'on')}>${picked.includes(u.id) && html`<${Icon} name="check" size=${14} />`}</span></button>`)}
      ${!friends.length && html`<p class="muted center">${term ? 'No friends match that search.' : 'Add some friends first: open Friends from the top bar.'}</p>`}
    </div>
    ${picked.length > 1 && html`<${Field} label="Group name (optional)"><input class="input" maxlength="60" value=${name} onInput=${(e) => setName(e.target.value)} /><//>`}
  <//>`;
}
export const openNewDm = () => openModal(NewDmModal);

function StatusModal({ id }) {
  const [text, setText] = useState(S.me.customStatus || '');
  const save = () => run(async () => {
    await api('PATCH', '/users/@me', { customStatus: text.trim() });
    closeModal(id);
  });
  return html`<${Modal} id=${id} title="Set a custom status" footer=${html`<${Btn} kind="ghost" onClick=${() => { setText(''); run(() => api('PATCH', '/users/@me', { customStatus: '' })).then(() => closeModal(id)); }}>Clear<//>
    <${Btn} kind="primary" onClick=${save}>Save<//>`}>
    <${Field} label="What's happening?"><input class="input" autofocus maxlength="100" value=${text} placeholder="Tending the fire" onInput=${(e) => setText(e.target.value)} onKeyDown=${(e) => e.key === 'Enter' && save()} /><//>
  <//>`;
}
export const openStatus = () => openModal(StatusModal);
export const setStatus = (status) => run(() => api('PATCH', '/users/@me', { status }));
export { changed };
