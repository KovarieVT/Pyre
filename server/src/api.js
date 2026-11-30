// Pyre server: REST API. Every route returns JSON; realtime fan-out goes through the gateway (gw).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Router, readBody, createLimiter } from './http.js';
import { HttpError } from './core.js';
import { P, ALL_PERMS, DEFAULT_PERMS, PERM_INFO } from './perms.js';

const bad = (msg) => new HttpError(400, msg);
const str = (v, name, { min = 0, max = 200 } = {}) => {
  if (typeof v !== 'string') throw bad(`${name} is required`);
  const s = v.trim();
  if (s.length < min) throw bad(min <= 1 ? `${name} can't be empty` : `${name} must be at least ${min} characters`);
  if (s.length > max) throw bad(`${name} must be ${max} characters or fewer`);
  return s;
};
const fileUrl = (v, name) => {
  if (v == null || v === '') return null;
  if (typeof v !== 'string' || v.length > 300 || !/^\/files\/\d+\/[^/\\]+$/.test(v)) throw bad(`${name} must be an uploaded file`);
  return v;
};
const color = (v) => (v == null || v === '' ? null : /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : (() => { throw bad('Color must look like #ff6a00'); })());
const STATUSES = ['online', 'idle', 'dnd', 'invisible'];

export function createApi({ core, q, tx, gw, cfg }) {
  const r = new Router();
  const allow = createLimiter();
  const { pubUser, selfUser, getUser, newId, now } = core;

  const notify = (userId, type, data) => gw.toUser(userId, 'NOTIFICATION_CREATE', core.createNotification(userId, type, data));
  const communityRef = (c) => ({ id: c.id, name: c.name, icon: c.icon || null });
  const systemMessage = (ch, authorId, type, content = '') => {
    const id = core.insertMessage({ channelId: ch.id, authorId, type, content });
    gw.toChannel(ch, 'MESSAGE_CREATE', { message: core.messagePayload(id) });
  };
  const firstTextChannel = (cid) =>
    q.get("SELECT * FROM channels WHERE community_id = ? AND type = 'text' ORDER BY position, CAST(id AS INTEGER) LIMIT 1", cid);

  // ================================================================ meta
  r.on('GET', '/health', () => ({ ok: true, name: 'Pyre', version: cfg.version }), { public: true });
  r.on('GET', '/meta', () => ({
    name: 'Pyre', version: cfg.version, perms: P, permInfo: PERM_INFO, defaultPerms: DEFAULT_PERMS, allPerms: ALL_PERMS,
    limits: { upload: cfg.maxUpload, message: cfg.maxMessage }, iceServers: cfg.iceServers,
  }), { public: true });

  // ================================================================ auth
  r.on('POST', '/auth/register', ({ body, ip }) => {
    if (!allow('reg:' + ip, 10, 60000)) throw new HttpError(429, 'Too many attempts. Try again in a minute.');
    const username = str(body.username, 'Username', { min: 2, max: 32 });
    if (!/^[a-zA-Z0-9_.]+$/.test(username)) throw bad('Usernames can use letters, numbers, underscores and periods');
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length < 6 || password.length > 200) throw bad('Password must be at least 6 characters');
    const displayName = body.displayName ? str(body.displayName, 'Display name', { min: 1, max: 32 }) : username;
    if (core.getUserByName(username)) throw new HttpError(409, 'That username is taken');
    const { salt, hash } = core.hashPassword(password);
    const id = newId();
    q.run('INSERT INTO users (id, username, display_name, pass_hash, pass_salt, created_at) VALUES (?,?,?,?,?,?)', id, username, displayName, hash, salt, now());
    return { token: core.createSession(id), user: selfUser(getUser(id)) };
  }, { public: true });

  r.on('POST', '/auth/login', ({ body, ip }) => {
    if (!allow('login:' + ip, 15, 60000)) throw new HttpError(429, 'Too many attempts. Try again in a minute.');
    const u = core.getUserByName(String(body.username || '').trim());
    if (!u || u.bot || !core.checkPassword(String(body.password || ''), u.pass_salt, u.pass_hash)) {
      throw new HttpError(401, 'Wrong username or password');
    }
    return { token: core.createSession(u.id), user: selfUser(u) };
  }, { public: true });

  r.on('POST', '/auth/logout', ({ token }) => {
    q.run('DELETE FROM sessions WHERE token = ?', token);
    return { ok: true };
  });

  // ================================================================ users
  r.on('GET', '/users/@me', ({ user }) => selfUser(user));

  r.on('PATCH', '/users/@me', ({ user, body }) => {
    const set = {};
    if ('displayName' in body) set.display_name = str(body.displayName, 'Display name', { min: 1, max: 32 });
    if ('bio' in body) set.bio = str(body.bio, 'About me', { max: 400 });
    if ('customStatus' in body) set.custom_status = str(body.customStatus, 'Status', { max: 100 });
    if ('avatar' in body) set.avatar = fileUrl(body.avatar, 'Avatar');
    if ('banner' in body) set.banner = fileUrl(body.banner, 'Banner');
    if ('status' in body) {
      if (!STATUSES.includes(body.status)) throw bad('Unknown status');
      set.status = body.status;
    }
    if ('settings' in body && body.settings && typeof body.settings === 'object') {
      const merged = { ...JSON.parse(user.settings || '{}'), ...body.settings };
      const json = JSON.stringify(merged);
      if (json.length > 200000) throw bad('Settings are too large');
      set.settings = json;
    }
    const keys = Object.keys(set);
    if (keys.length) q.run(`UPDATE users SET ${keys.map((k) => k + ' = ?').join(', ')} WHERE id = ?`, ...keys.map((k) => set[k]), user.id);
    const u = getUser(user.id);
    gw.toUser(u.id, 'SELF_UPDATE', { user: selfUser(u) });
    if (keys.some((k) => k !== 'settings' && k !== 'status')) gw.toUsers(core.relatedUserIds(u.id), 'USER_UPDATE', { user: pubUser(u) });
    if ('status' in set) gw.broadcastPresence(u.id);
    return selfUser(u);
  });

  r.on('POST', '/users/@me/password', ({ user, body, token }) => {
    if (!core.checkPassword(String(body.current || ''), user.pass_salt, user.pass_hash)) throw new HttpError(403, 'Current password is wrong');
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length < 6 || password.length > 200) throw bad('Password must be at least 6 characters');
    const { salt, hash } = core.hashPassword(password);
    q.run('UPDATE users SET pass_hash = ?, pass_salt = ? WHERE id = ?', hash, salt, user.id);
    q.run('DELETE FROM sessions WHERE user_id = ? AND token != ?', user.id, token);
    return { ok: true };
  });

  r.on('GET', '/users/:id', ({ user, params }) => {
    const u = getUser(params.id);
    if (!u) throw new HttpError(404, 'User not found');
    const mutual = q.all(
      'SELECT c.* FROM communities c JOIN members a ON a.community_id = c.id AND a.user_id = ? JOIN members b ON b.community_id = c.id AND b.user_id = ?',
      user.id, u.id).map(communityRef);
    const mutualFriends = q.get(
      "SELECT COUNT(*) AS n FROM relationships a JOIN relationships b ON a.other_id = b.other_id WHERE a.user_id = ? AND b.user_id = ? AND a.type = 'friend' AND b.type = 'friend'",
      user.id, u.id).n;
    return { user: pubUser(u), mutualCommunities: mutual, mutualFriends, status: gw.presenceOf(u.id) };
  });

  // ================================================================ friends
  const relType = (a, b) => (q.get('SELECT type FROM relationships WHERE user_id = ? AND other_id = ?', a, b) || {}).type || null;
  const setRel = (a, b, type) =>
    q.run('INSERT INTO relationships (user_id, other_id, type, created_at) VALUES (?,?,?,?) ON CONFLICT(user_id, other_id) DO UPDATE SET type = excluded.type', a, b, type, now());
  const delRel = (a, b) => q.run('DELETE FROM relationships WHERE user_id = ? AND other_id = ?', a, b);
  const pushRel = (a, bUser, type) =>
    type ? gw.toUser(a, 'RELATIONSHIP_UPDATE', { user: pubUser(bUser), type, status: gw.presenceOf(bUser.id) }) : gw.toUser(a, 'RELATIONSHIP_REMOVE', { userId: bUser.id });
  const makeFriends = (a, b) => {
    setRel(a.id, b.id, 'friend');
    setRel(b.id, a.id, 'friend');
    pushRel(a.id, b, 'friend');
    pushRel(b.id, a, 'friend');
  };

  r.on('GET', '/relationships', ({ user }) =>
    q.all('SELECT r.type, u.* FROM relationships r JOIN users u ON u.id = r.other_id WHERE r.user_id = ?', user.id).map((x) => ({ type: x.type, user: pubUser(x) })));

  r.on('POST', '/relationships', ({ user, body }) => {
    const target = body.userId ? getUser(String(body.userId)) : core.getUserByName(String(body.username || '').trim());
    if (!target || target.bot) throw new HttpError(404, "Couldn't find anyone with that username");
    if (target.id === user.id) throw bad("You can't add yourself");
    const mine = relType(user.id, target.id);
    const theirs = relType(target.id, user.id);
    if (mine === 'friend') throw bad("You're already friends");
    if (mine === 'blocked') throw bad('Unblock them first');
    if (theirs === 'blocked') throw new HttpError(403, "This person isn't accepting friend requests");
    if (mine === 'incoming') {
      makeFriends(user, target);
      notify(target.id, 'friend_accept', { actor: pubUser(user) });
      return { type: 'friend' };
    }
    setRel(user.id, target.id, 'outgoing');
    setRel(target.id, user.id, 'incoming');
    pushRel(user.id, target, 'outgoing');
    pushRel(target.id, user, 'incoming');
    if (mine !== 'outgoing') notify(target.id, 'friend_request', { actor: pubUser(user) });
    return { type: 'outgoing' };
  });

  r.on('PUT', '/relationships/:id', ({ user, params, body }) => {
    const target = getUser(params.id);
    if (!target || target.id === user.id) throw new HttpError(404, 'User not found');
    if (body.type === 'friend') {
      if (relType(user.id, target.id) !== 'incoming') throw bad('No pending request from this person');
      makeFriends(user, target);
      notify(target.id, 'friend_accept', { actor: pubUser(user) });
      return { type: 'friend' };
    }
    if (body.type === 'blocked') {
      setRel(user.id, target.id, 'blocked');
      pushRel(user.id, target, 'blocked');
      if (relType(target.id, user.id) !== 'blocked') {
        delRel(target.id, user.id);
        pushRel(target.id, user, null);
      }
      return { type: 'blocked' };
    }
    throw bad('Unknown relationship type');
  });

  r.on('DELETE', '/relationships/:id', ({ user, params }) => {
    const target = getUser(params.id);
    if (!target) throw new HttpError(404, 'User not found');
    delRel(user.id, target.id);
    pushRel(user.id, target, null);
    if (relType(target.id, user.id) !== 'blocked') {
      delRel(target.id, user.id);
      pushRel(target.id, user, null);
    }
    return { ok: true };
  });

  // ================================================================ direct messages
  r.on('POST', '/dms', ({ user, body }) => {
    const ids = [...new Set((Array.isArray(body.recipients) ? body.recipients : []).map(String))].filter((id) => id !== user.id);
    if (!ids.length) throw bad('Pick at least one person');
    if (ids.length > 9) throw bad('Group chats can have up to 10 people');
    const users = ids.map((id) => getUser(id));
    if (users.some((u) => !u)) throw new HttpError(404, 'User not found');
    const t = now();
    if (ids.length === 1) {
      const existing = q.get(
        "SELECT c.* FROM channels c JOIN channel_recipients a ON a.channel_id = c.id AND a.user_id = ? JOIN channel_recipients b ON b.channel_id = c.id AND b.user_id = ? WHERE c.type = 'dm' LIMIT 1",
        user.id, ids[0]);
      if (existing) return core.dmPayload(existing);
      if (relType(ids[0], user.id) === 'blocked') throw new HttpError(403, "You can't message this person");
    }
    const id = newId();
    tx(() => {
      q.run('INSERT INTO channels (id, type, name, owner_id, created_at) VALUES (?,?,?,?,?)', id, ids.length === 1 ? 'dm' : 'group',
        ids.length === 1 ? null : body.name ? str(body.name, 'Group name', { max: 60 }) : null, user.id, t);
      for (const uid of [user.id, ...ids]) q.run('INSERT INTO channel_recipients (channel_id, user_id) VALUES (?,?)', id, uid);
    });
    const ch = q.get('SELECT * FROM channels WHERE id = ?', id);
    const payload = core.dmPayload(ch);
    gw.toUsers(ids.length === 1 ? [user.id] : [user.id, ...ids], 'CHANNEL_CREATE', { channel: payload });
    return payload;
  });

  r.on('GET', '/dms/:id', ({ user, params }) => {
    const { ch } = core.channelAccess(user.id, params.id);
    if (ch.community_id) throw new HttpError(404, 'Conversation not found');
    return core.dmPayload(ch);
  });

  r.on('PUT', '/channels/:id/recipients/:uid', ({ user, params }) => {
    const { ch } = core.channelAccess(user.id, params.id);
    if (ch.type !== 'group') throw bad('You can only add people to group chats');
    const target = getUser(params.uid);
    if (!target) throw new HttpError(404, 'User not found');
    if (q.get('SELECT COUNT(*) AS n FROM channel_recipients WHERE channel_id = ?', ch.id).n >= 10) throw bad('This group is full');
    q.run('INSERT OR IGNORE INTO channel_recipients (channel_id, user_id) VALUES (?,?)', ch.id, target.id);
    const payload = core.dmPayload(ch);
    gw.toChannel(ch, 'CHANNEL_UPDATE', { channel: payload });
    systemMessage(ch, target.id, 'recipient_add');
    return payload;
  });

  r.on('DELETE', '/channels/:id/recipients/:uid', ({ user, params }) => {
    const { ch } = core.channelAccess(user.id, params.id);
    if (ch.type !== 'group') throw bad('Not a group chat');
    const uid = params.uid === '@me' ? user.id : params.uid;
    if (uid !== user.id && ch.owner_id !== user.id) throw new HttpError(403, 'Only the group owner can remove people');
    q.run('DELETE FROM channel_recipients WHERE channel_id = ? AND user_id = ?', ch.id, uid);
    gw.toUser(uid, 'CHANNEL_DELETE', { id: ch.id, communityId: null });
    const left = core.recipientsOf(ch.id);
    if (!left.length) {
      q.run('DELETE FROM channels WHERE id = ?', ch.id);
      return { ok: true };
    }
    if (ch.owner_id === uid) q.run('UPDATE channels SET owner_id = ? WHERE id = ?', left[0].id, ch.id);
    const fresh = q.get('SELECT * FROM channels WHERE id = ?', ch.id);
    gw.toChannel(fresh, 'CHANNEL_UPDATE', { channel: core.dmPayload(fresh) });
    systemMessage(fresh, uid, 'recipient_remove');
    return { ok: true };
  });

  // ================================================================ communities
  r.on('POST', '/communities', ({ user, body }) => {
    if (q.get('SELECT COUNT(*) AS n FROM members WHERE user_id = ?', user.id).n >= 100) throw bad("You've reached the community limit");
    const c = core.createCommunity(user, {
      name: str(body.name, 'Community name', { min: 2, max: 60 }), icon: fileUrl(body.icon, 'Icon'),
      description: body.description ? str(body.description, 'Description', { max: 300 }) : '', isPublic: !!body.isPublic,
    });
    const payload = { ...core.communityPayload(c), presences: gw.presencesFor([user.id]), voiceStates: [] };
    gw.toUser(user.id, 'COMMUNITY_CREATE', { community: payload });
    return payload;
  });

  r.on('GET', '/communities/:id', ({ user, params }) => core.communityPayload(core.requirePerm(params.id, user.id, 0).community));

  r.on('PATCH', '/communities/:id', ({ user, params, body }) => {
    const { community: c } = core.requirePerm(params.id, user.id, P.MANAGE_COMMUNITY);
    const set = {};
    if ('name' in body) set.name = str(body.name, 'Community name', { min: 2, max: 60 });
    if ('description' in body) set.description = str(body.description, 'Description', { max: 300 });
    if ('icon' in body) set.icon = fileUrl(body.icon, 'Icon');
    if ('banner' in body) set.banner = fileUrl(body.banner, 'Banner');
    if ('isPublic' in body) set.is_public = body.isPublic ? 1 : 0;
    const keys = Object.keys(set);
    if (keys.length) q.run(`UPDATE communities SET ${keys.map((k) => k + ' = ?').join(', ')} WHERE id = ?`, ...keys.map((k) => set[k]), c.id);
    const f = core.getCommunity(c.id);
    const patch = { id: f.id, name: f.name, icon: f.icon || null, banner: f.banner || null, description: f.description || '', isPublic: !!f.is_public };
    gw.toCommunity(c.id, 'COMMUNITY_UPDATE', { community: patch });
    return patch;
  });

  r.on('DELETE', '/communities/:id', ({ user, params }) => {
    const { community: c } = core.requirePerm(params.id, user.id, 0);
    if (c.owner_id !== user.id) throw new HttpError(403, 'Only the owner can delete a community');
    const ids = [...core.memberIds(c.id)];
    for (const uid of ids) gw.dropVoiceIn(uid, c.id);
    q.run('DELETE FROM member_roles WHERE community_id = ?', c.id);
    q.run('DELETE FROM communities WHERE id = ?', c.id);
    core.invalidateMembers(c.id);
    gw.toUsers(ids, 'COMMUNITY_DELETE', { id: c.id });
    return { ok: true };
  });

  r.on('GET', '/discover', ({ user, query }) => {
    const term = `%${String(query.q || '').replace(/[%_]/g, '')}%`;
    return q.all('SELECT * FROM communities WHERE is_public = 1 AND (name LIKE ? OR description LIKE ?) LIMIT 200', term, term)
      .map((c) => ({ ...core.communitySummary(c), joined: core.isMember(c.id, user.id) }))
      .sort((a, b) => b.memberCount - a.memberCount);
  });

  const joinCommunity = (c, user) => {
    if (core.isMember(c.id, user.id)) return core.communityPayload(c);
    if (q.get('SELECT 1 AS x FROM bans WHERE community_id = ? AND user_id = ?', c.id, user.id)) throw new HttpError(403, "You're banned from this community");
    if (!user.bot && q.get('SELECT COUNT(*) AS n FROM members WHERE user_id = ?', user.id).n >= 100) throw bad("You've reached the community limit");
    q.run('INSERT INTO members (community_id, user_id, joined_at) VALUES (?,?,?)', c.id, user.id, now());
    core.invalidateMembers(c.id);
    const others = [...core.memberIds(c.id)].filter((id) => id !== user.id);
    gw.toUsers(others, 'MEMBER_ADD', { communityId: c.id, member: core.memberPayload(c.id, user.id), status: gw.presenceOf(user.id) });
    const payload = core.communityPayload(c);
    gw.toUser(user.id, 'COMMUNITY_CREATE', {
      community: { ...payload, presences: gw.presencesFor(core.memberIds(c.id)), voiceStates: gw.voiceStatesFor(payload.channels.map((ch) => ch.id)) },
    });
    const ch = firstTextChannel(c.id);
    if (ch) systemMessage(ch, user.id, 'join');
    return payload;
  };
  const removeMember = (c, uid) => {
    gw.dropVoiceIn(uid, c.id);
    q.run('DELETE FROM members WHERE community_id = ? AND user_id = ?', c.id, uid);
    q.run('DELETE FROM member_roles WHERE community_id = ? AND user_id = ?', c.id, uid);
    core.invalidateMembers(c.id);
    gw.toCommunity(c.id, 'MEMBER_REMOVE', { communityId: c.id, userId: uid });
    gw.toUser(uid, 'COMMUNITY_DELETE', { id: c.id });
  };
  // Moderation target must exist, not be the owner, and rank below the actor.
  const requireOutranks = (c, actorId, targetId) => {
    if (targetId === c.owner_id) throw new HttpError(403, "You can't do that to the owner");
    if (core.topPosition(c, actorId) <= core.topPosition(c, targetId)) throw new HttpError(403, 'That member has a role equal to or above yours');
  };

  r.on('POST', '/communities/:id/join', ({ user, params }) => {
    const c = core.getCommunity(params.id);
    if (!c || (!c.is_public && !core.isMember(c.id, user.id))) throw new HttpError(404, 'Community not found');
    return joinCommunity(c, user);
  });

  r.on('DELETE', '/communities/:id/members/:uid', ({ user, params }) => {
    const self = params.uid === '@me' || params.uid === user.id;
    const { community: c } = core.requirePerm(params.id, user.id, self ? 0 : P.KICK_MEMBERS);
    const uid = self ? user.id : params.uid;
    if (self && c.owner_id === user.id) throw bad('Owners need to delete the community or hand it over before leaving');
    if (!core.isMember(c.id, uid)) throw new HttpError(404, 'Member not found');
    if (!self) requireOutranks(c, user.id, uid);
    removeMember(c, uid);
    return { ok: true };
  });

  r.on('PATCH', '/communities/:id/members/:uid', ({ user, params, body }) => {
    const { community: c, perms } = core.requirePerm(params.id, user.id, 0);
    const uid = params.uid === '@me' ? user.id : params.uid;
    if (!core.isMember(c.id, uid)) throw new HttpError(404, 'Member not found');
    if ('nickname' in body) {
      const need = uid === user.id ? P.CHANGE_NICKNAME : P.MANAGE_NICKNAMES;
      if (!(perms & need)) throw new HttpError(403, "You don't have permission to change that nickname");
      if (uid !== user.id) requireOutranks(c, user.id, uid);
      const nick = body.nickname ? str(body.nickname, 'Nickname', { max: 32 }) : null;
      q.run('UPDATE members SET nickname = ? WHERE community_id = ? AND user_id = ?', nick || null, c.id, uid);
    }
    if (Array.isArray(body.roles)) {
      if (!(perms & P.MANAGE_ROLES)) throw new HttpError(403, "You don't have permission to manage roles");
      const top = core.topPosition(c, user.id);
      const valid = new Map(q.all('SELECT * FROM roles WHERE community_id = ? AND id != ?', c.id, c.id).map((x) => [x.id, x]));
      const want = new Set(body.roles.map(String).filter((id) => valid.has(id)));
      const have = new Set(q.all('SELECT role_id FROM member_roles WHERE community_id = ? AND user_id = ?', c.id, uid).map((x) => x.role_id));
      const changed = [...want].filter((id) => !have.has(id)).concat([...have].filter((id) => !want.has(id)));
      if (changed.some((id) => valid.get(id).position >= top)) throw new HttpError(403, 'You can only assign roles below your own highest role');
      for (const id of have) if (!want.has(id)) q.run('DELETE FROM member_roles WHERE community_id = ? AND user_id = ? AND role_id = ?', c.id, uid, id);
      for (const id of want) {
        if (have.has(id)) continue;
        q.run('INSERT INTO member_roles (community_id, user_id, role_id) VALUES (?,?,?)', c.id, uid, id);
        if (uid !== user.id) notify(uid, 'role_granted', { community: communityRef(c), role: { name: valid.get(id).name, color: valid.get(id).color } });
      }
    }
    const member = core.memberPayload(c.id, uid);
    gw.toCommunity(c.id, 'MEMBER_UPDATE', { communityId: c.id, member });
    return member;
  });

  r.on('GET', '/communities/:id/bans', ({ user, params }) => {
    core.requirePerm(params.id, user.id, P.BAN_MEMBERS);
    return q.all('SELECT b.reason, b.created_at, u.* FROM bans b JOIN users u ON u.id = b.user_id WHERE b.community_id = ?', params.id)
      .map((b) => ({ user: pubUser(b), reason: b.reason, createdAt: b.created_at }));
  });
  r.on('PUT', '/communities/:id/bans/:uid', ({ user, params, body }) => {
    const { community: c } = core.requirePerm(params.id, user.id, P.BAN_MEMBERS);
    if (!getUser(params.uid)) throw new HttpError(404, 'User not found');
    if (params.uid === user.id) throw bad("You can't ban yourself");
    if (core.isMember(c.id, params.uid)) {
      requireOutranks(c, user.id, params.uid);
      removeMember(c, params.uid);
    } else if (params.uid === c.owner_id) throw new HttpError(403, "You can't do that to the owner");
    q.run('INSERT OR REPLACE INTO bans (community_id, user_id, reason, created_at) VALUES (?,?,?,?)', c.id, params.uid, body.reason ? str(body.reason, 'Reason', { max: 300 }) : '', now());
    return { ok: true };
  });
  r.on('DELETE', '/communities/:id/bans/:uid', ({ user, params }) => {
    core.requirePerm(params.id, user.id, P.BAN_MEMBERS);
    q.run('DELETE FROM bans WHERE community_id = ? AND user_id = ?', params.id, params.uid);
    return { ok: true };
  });

  // ================================================================ roles
  const pushRoles = (cid) => {
    const roles = core.rolesOf(cid);
    gw.toCommunity(cid, 'ROLES_UPDATE', { communityId: cid, roles });
    return roles;
  };
  const roleFields = (body, perms, isEveryone) => {
    const set = {};
    if ('name' in body && !isEveryone) set.name = str(body.name, 'Role name', { min: 1, max: 40 });
    if ('color' in body) set.color = color(body.color);
    if ('hoist' in body) set.hoist = body.hoist ? 1 : 0;
    if ('mentionable' in body) set.mentionable = body.mentionable ? 1 : 0;
    if ('permissions' in body) {
      const p = Number(body.permissions) & ALL_PERMS;
      if (p & ~perms) throw new HttpError(403, "You can't grant permissions you don't have");
      set.permissions = p;
    }
    return set;
  };

  r.on('POST', '/communities/:id/roles', ({ user, params, body }) => {
    const { community: c, perms } = core.requirePerm(params.id, user.id, P.MANAGE_ROLES);
    if (q.get('SELECT COUNT(*) AS n FROM roles WHERE community_id = ?', c.id).n >= 100) throw bad('This community has the maximum number of roles');
    const f = roleFields({ name: 'new role', permissions: 0, ...body }, perms, false);
    const id = newId();
    tx(() => {
      q.run('UPDATE roles SET position = position + 1 WHERE community_id = ? AND position >= 1', c.id);
      q.run('INSERT INTO roles (id, community_id, name, color, permissions, position, hoist, mentionable) VALUES (?,?,?,?,?,1,?,?)',
        id, c.id, f.name, f.color || null, f.permissions || 0, f.hoist || 0, f.mentionable || 0);
    });
    pushRoles(c.id);
    return core.rolePayload(q.get('SELECT * FROM roles WHERE id = ?', id));
  });

  r.on('PATCH', '/communities/:id/roles/:rid', ({ user, params, body }) => {
    const { community: c, perms } = core.requirePerm(params.id, user.id, P.MANAGE_ROLES);
    const role = q.get('SELECT * FROM roles WHERE id = ? AND community_id = ?', params.rid, c.id);
    if (!role) throw new HttpError(404, 'Role not found');
    if (role.position >= core.topPosition(c, user.id) && role.id !== c.id) throw new HttpError(403, 'You can only edit roles below your own highest role');
    const set = roleFields(body, perms, role.id === c.id);
    const keys = Object.keys(set);
    if (keys.length) q.run(`UPDATE roles SET ${keys.map((k) => k + ' = ?').join(', ')} WHERE id = ?`, ...keys.map((k) => set[k]), role.id);
    pushRoles(c.id);
    return core.rolePayload(q.get('SELECT * FROM roles WHERE id = ?', role.id));
  });

  r.on('PUT', '/communities/:id/roles-order', ({ user, params, body }) => {
    const { community: c, perms } = core.requirePerm(params.id, user.id, P.MANAGE_ROLES);
    if (c.owner_id !== user.id && !(perms & P.ADMINISTRATOR)) throw new HttpError(403, 'Only administrators can reorder roles');
    const existing = q.all('SELECT id FROM roles WHERE community_id = ? AND id != ? ORDER BY position DESC', c.id, c.id).map((x) => x.id);
    const given = (Array.isArray(body.ids) ? body.ids.map(String) : []).filter((id) => existing.includes(id));
    const order = [...new Set([...given, ...existing])]; // highest first
    tx(() => order.forEach((id, i) => q.run('UPDATE roles SET position = ? WHERE id = ?', order.length - i, id)));
    return pushRoles(c.id);
  });

  r.on('DELETE', '/communities/:id/roles/:rid', ({ user, params }) => {
    const { community: c } = core.requirePerm(params.id, user.id, P.MANAGE_ROLES);
    const role = q.get('SELECT * FROM roles WHERE id = ? AND community_id = ?', params.rid, c.id);
    if (!role || role.id === c.id) throw new HttpError(404, 'Role not found');
    if (role.position >= core.topPosition(c, user.id)) throw new HttpError(403, 'You can only delete roles below your own highest role');
    const affected = q.all('SELECT user_id FROM member_roles WHERE role_id = ?', role.id).map((x) => x.user_id);
    q.run('DELETE FROM roles WHERE id = ?', role.id);
    pushRoles(c.id);
    for (const uid of affected) gw.toCommunity(c.id, 'MEMBER_UPDATE', { communityId: c.id, member: core.memberPayload(c.id, uid) });
    return { ok: true };
  });

  // ================================================================ channels
  const channelName = (type, raw) => {
    let name = str(raw, 'Channel name', { min: 1, max: 60 });
    if (type === 'text') name = name.toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '').replace(/-+/g, '-');
    if (!name) throw bad("Channel name can't be empty");
    return name;
  };

  r.on('POST', '/communities/:id/channels', ({ user, params, body }) => {
    const { community: c } = core.requirePerm(params.id, user.id, P.MANAGE_CHANNELS);
    const type = ['text', 'voice', 'category'].includes(body.type) ? body.type : 'text';
    if (q.get('SELECT COUNT(*) AS n FROM channels WHERE community_id = ?', c.id).n >= 300) throw bad('This community has the maximum number of channels');
    let parentId = null;
    if (type !== 'category' && body.parentId) {
      const parent = q.get("SELECT id FROM channels WHERE id = ? AND community_id = ? AND type = 'category'", String(body.parentId), c.id);
      if (parent) parentId = parent.id;
    }
    const pos = q.get('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM channels WHERE community_id = ? AND parent_id IS ?', c.id, parentId).p;
    const id = newId();
    q.run('INSERT INTO channels (id, community_id, type, name, topic, position, parent_id, created_at) VALUES (?,?,?,?,?,?,?,?)',
      id, c.id, type, channelName(type, body.name), body.topic ? str(body.topic, 'Topic', { max: 300 }) : '', pos, parentId, now());
    const payload = core.channelPayload(q.get('SELECT * FROM channels WHERE id = ?', id));
    gw.toCommunity(c.id, 'CHANNEL_CREATE', { channel: payload });
    return payload;
  });

  r.on('PATCH', '/channels/:id', ({ user, params, body }) => {
    const { ch, community: c, perms } = core.channelAccess(user.id, params.id);
    const set = {};
    if (!c) {
      if (ch.type !== 'group') throw bad("Direct messages can't be renamed");
      if ('name' in body) set.name = body.name ? str(body.name, 'Group name', { max: 60 }) : null;
      if ('icon' in body) set.icon = fileUrl(body.icon, 'Icon');
    } else {
      if (!(perms & P.MANAGE_CHANNELS)) throw new HttpError(403, "You don't have permission to manage channels");
      if ('name' in body) set.name = channelName(ch.type, body.name);
      if ('topic' in body) set.topic = str(body.topic, 'Topic', { max: 300 });
    }
    const keys = Object.keys(set);
    if (keys.length) q.run(`UPDATE channels SET ${keys.map((k) => k + ' = ?').join(', ')} WHERE id = ?`, ...keys.map((k) => set[k]), ch.id);
    const fresh = q.get('SELECT * FROM channels WHERE id = ?', ch.id);
    const payload = c ? core.channelPayload(fresh) : core.dmPayload(fresh);
    gw.toChannel(fresh, 'CHANNEL_UPDATE', { channel: payload });
    return payload;
  });

  // Reorder / re-parent: body.items = [{ id, position, parentId }]
  r.on('PUT', '/communities/:id/channels-order', ({ user, params, body }) => {
    const { community: c } = core.requirePerm(params.id, user.id, P.MANAGE_CHANNELS);
    const own = new Map(q.all('SELECT id, type FROM channels WHERE community_id = ?', c.id).map((x) => [x.id, x.type]));
    tx(() => {
      for (const it of Array.isArray(body.items) ? body.items : []) {
        const id = String(it.id);
        if (!own.has(id)) continue;
        const parent = it.parentId && own.get(String(it.parentId)) === 'category' && own.get(id) !== 'category' ? String(it.parentId) : null;
        q.run('UPDATE channels SET position = ?, parent_id = ? WHERE id = ?', Number(it.position) | 0, parent, id);
      }
    });
    const channels = core.channelsOf(c.id);
    gw.toCommunity(c.id, 'CHANNELS_UPDATE', { communityId: c.id, channels });
    return channels;
  });

  r.on('DELETE', '/channels/:id', ({ user, params }) => {
    const { ch, community: c, perms } = core.channelAccess(user.id, params.id);
    if (!c) throw bad("Conversations can't be deleted");
    if (!(perms & P.MANAGE_CHANNELS)) throw new HttpError(403, "You don't have permission to manage channels");
    if (ch.type === 'category') q.run('UPDATE channels SET parent_id = NULL WHERE parent_id = ?', ch.id);
    q.run('DELETE FROM channels WHERE id = ?', ch.id);
    gw.toCommunity(c.id, 'CHANNEL_DELETE', { id: ch.id, communityId: c.id });
    if (ch.type === 'category') gw.toCommunity(c.id, 'CHANNELS_UPDATE', { communityId: c.id, channels: core.channelsOf(c.id) });
    return { ok: true };
  });

  // ================================================================ invites
  const invitePayload = (i) => ({ code: i.code, communityId: i.community_id, uses: i.uses, maxUses: i.max_uses, expiresAt: i.expires_at, createdAt: i.created_at, creator: pubUser(getUser(i.creator_id)) });
  const liveInvite = (code) => {
    const i = q.get('SELECT * FROM invites WHERE code = ?', code);
    if (!i || (i.expires_at && i.expires_at < now()) || (i.max_uses && i.uses >= i.max_uses)) throw new HttpError(404, 'This invite is invalid or has expired');
    return i;
  };
  r.on('POST', '/communities/:id/invites', ({ user, params, body }) => {
    const { community: c } = core.requirePerm(params.id, user.id, P.CREATE_INVITE);
    const code = crypto.randomBytes(6).toString('base64url');
    const expiresIn = Math.max(0, Number(body.expiresIn) || 0);
    q.run('INSERT INTO invites (code, community_id, creator_id, max_uses, expires_at, created_at) VALUES (?,?,?,?,?,?)',
      code, c.id, user.id, Math.max(0, Number(body.maxUses) | 0), expiresIn ? now() + expiresIn * 1000 : null, now());
    return invitePayload(q.get('SELECT * FROM invites WHERE code = ?', code));
  });
  r.on('GET', '/communities/:id/invites', ({ user, params }) => {
    core.requirePerm(params.id, user.id, P.MANAGE_COMMUNITY);
    return q.all('SELECT * FROM invites WHERE community_id = ? ORDER BY created_at DESC', params.id).map(invitePayload);
  });
  r.on('GET', '/invites/:code', ({ user, params }) => {
    const i = liveInvite(params.code);
    const c = core.getCommunity(i.community_id);
    return { code: i.code, community: core.communitySummary(c), inviter: pubUser(getUser(i.creator_id)), joined: core.isMember(c.id, user.id) };
  });
  r.on('POST', '/invites/:code', ({ user, params }) => {
    const i = liveInvite(params.code);
    const c = core.getCommunity(i.community_id);
    const already = core.isMember(c.id, user.id);
    const payload = joinCommunity(c, user);
    if (!already) q.run('UPDATE invites SET uses = uses + 1 WHERE code = ?', i.code);
    return payload;
  });
  r.on('DELETE', '/invites/:code', ({ user, params }) => {
    const i = q.get('SELECT * FROM invites WHERE code = ?', params.code);
    if (!i) throw new HttpError(404, 'Invite not found');
    const { perms } = core.requirePerm(i.community_id, user.id, 0);
    if (i.creator_id !== user.id && !(perms & P.MANAGE_COMMUNITY)) throw new HttpError(403, "You can't delete this invite");
    q.run('DELETE FROM invites WHERE code = ?', i.code);
    return { ok: true };
  });

  // ================================================================ messages
  const snippet = (m) => (m.content || '').slice(0, 140) || (m.attachments !== '[]' ? 'sent an attachment' : '');
  const cleanAttachments = (list) => {
    if (!Array.isArray(list)) return [];
    if (list.length > 10) throw bad('Up to 10 attachments per message');
    return list.map((a) => {
      const url = fileUrl(a && a.url, 'Attachment');
      if (!url || !fs.existsSync(path.join(cfg.uploadDir, ...url.split('/').slice(2).map(decodeURIComponent)))) throw bad('Attachment not found');
      return {
        url, name: String(a.name || 'file').slice(0, 200), size: Number(a.size) || 0, contentType: String(a.contentType || '').slice(0, 100),
        width: Number(a.width) || null, height: Number(a.height) || null,
      };
    });
  };

  r.on('GET', '/channels/:id/messages', ({ user, params, query }) => {
    core.channelAccess(user.id, params.id);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
    let rows;
    if (query.after) {
      rows = q.all('SELECT * FROM messages WHERE channel_id = ? AND CAST(id AS INTEGER) > CAST(? AS INTEGER) ORDER BY CAST(id AS INTEGER) ASC LIMIT ?', params.id, String(query.after), limit);
    } else if (query.before) {
      rows = q.all('SELECT * FROM messages WHERE channel_id = ? AND CAST(id AS INTEGER) < CAST(? AS INTEGER) ORDER BY CAST(id AS INTEGER) DESC LIMIT ?', params.id, String(query.before), limit).reverse();
    } else {
      rows = q.all('SELECT * FROM messages WHERE channel_id = ? ORDER BY CAST(id AS INTEGER) DESC LIMIT ?', params.id, limit).reverse();
    }
    return core.messagePayloads(rows, user.id);
  });

  r.on('POST', '/channels/:id/messages', ({ user, params, body }) => {
    const { ch, community: c, perms } = core.channelAccess(user.id, params.id);
    if (c && ch.type !== 'text') throw bad("You can't send messages here");
    if (c && !(perms & P.SEND_MESSAGES)) throw new HttpError(403, "You don't have permission to send messages here");
    if (!allow('msg:' + user.id, user.bot ? 50 : 12, 5000)) throw new HttpError(429, "You're sending messages too quickly");
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (content.length > cfg.maxMessage) throw bad(`Messages can be up to ${cfg.maxMessage} characters`);
    const attachments = cleanAttachments(body.attachments);
    if (attachments.length && c && !(perms & P.ATTACH_FILES)) throw new HttpError(403, "You don't have permission to attach files here");
    if (!content && !attachments.length) throw bad("Message can't be empty");
    const audience = core.channelAudience(ch);
    if (ch.type === 'dm') {
      const other = audience.find((id) => id !== user.id);
      if (other && (relType(other, user.id) === 'blocked' || relType(user.id, other) === 'blocked')) throw new HttpError(403, "You can't message this person");
    }
    let replyTo = null;
    let replied = null;
    if (body.replyTo) {
      replied = q.get('SELECT * FROM messages WHERE id = ? AND channel_id = ?', String(body.replyTo), ch.id);
      if (replied) replyTo = replied.id;
    }
    const inChannel = new Set(audience);
    const mentions = new Set();
    for (const m of content.matchAll(/<@(\d+)>/g)) if (inChannel.has(m[1])) mentions.add(m[1]);
    const everyone = /(^|\s)@(everyone|here)\b/.test(content) && (!c || perms & P.MENTION_EVERYONE);
    const id = core.insertMessage({ channelId: ch.id, authorId: user.id, content, replyTo, attachments, mentions: [...mentions] });

    // Unread counters: everyone in a DM, or whoever was mentioned in a community channel.
    const pinged = new Set(c ? (everyone ? audience : mentions) : audience);
    if (replied) pinged.add(replied.author_id);
    pinged.delete(user.id);
    for (const uid of pinged) {
      if (!inChannel.has(uid)) continue;
      q.run('INSERT INTO read_states (user_id, channel_id, mention_count) VALUES (?,?,1) ON CONFLICT(user_id, channel_id) DO UPDATE SET mention_count = mention_count + 1', uid, ch.id);
    }
    q.run('INSERT INTO read_states (user_id, channel_id, last_read_id, mention_count) VALUES (?,?,?,0) ON CONFLICT(user_id, channel_id) DO UPDATE SET last_read_id = excluded.last_read_id, mention_count = 0', user.id, ch.id, id);

    const message = core.messagePayload(id, null);
    gw.toUsers(audience, 'MESSAGE_CREATE', { message, nonce: body.nonce || null, everyone: !!everyone });

    if (c) {
      const base = { actor: pubUser(user), community: communityRef(c), channel: { id: ch.id, name: ch.name }, messageId: id, preview: snippet({ content, attachments: JSON.stringify(attachments) }) };
      for (const uid of mentions) if (uid !== user.id) notify(uid, 'mention', base);
      if (replied && replied.author_id !== user.id && !mentions.has(replied.author_id) && inChannel.has(replied.author_id)) notify(replied.author_id, 'reply', base);
    }
    return message;
  });

  const ownMessage = (user, params) => {
    const access = core.channelAccess(user.id, params.id);
    const msg = q.get('SELECT * FROM messages WHERE id = ? AND channel_id = ?', params.mid, access.ch.id);
    if (!msg) throw new HttpError(404, 'Message not found');
    return { ...access, msg };
  };

  r.on('PATCH', '/channels/:id/messages/:mid', ({ user, params, body }) => {
    const { ch, msg } = ownMessage(user, params);
    if (msg.author_id !== user.id || msg.type !== 'default') throw new HttpError(403, 'You can only edit your own messages');
    const content = str(body.content, 'Message', { min: msg.attachments === '[]' ? 1 : 0, max: cfg.maxMessage });
    q.run('UPDATE messages SET content = ?, edited_at = ? WHERE id = ?', content, now(), msg.id);
    const message = core.messagePayload(msg.id, null);
    gw.toChannel(ch, 'MESSAGE_UPDATE', { message });
    return message;
  });

  r.on('DELETE', '/channels/:id/messages/:mid', ({ user, params }) => {
    const { ch, community: c, perms, msg } = ownMessage(user, params);
    if (msg.author_id !== user.id && !(c && perms & P.MANAGE_MESSAGES)) throw new HttpError(403, "You can't delete this message");
    q.run('DELETE FROM messages WHERE id = ?', msg.id);
    if (ch.last_message_id === msg.id) {
      const last = q.get('SELECT id FROM messages WHERE channel_id = ? ORDER BY CAST(id AS INTEGER) DESC LIMIT 1', ch.id);
      q.run('UPDATE channels SET last_message_id = ? WHERE id = ?', last ? last.id : null, ch.id);
    }
    gw.toChannel(ch, 'MESSAGE_DELETE', { id: msg.id, channelId: ch.id });
    return { ok: true };
  });

  r.on('PUT', '/channels/:id/messages/:mid/reactions/:emoji', ({ user, params }) => {
    const { ch, community: c, perms, msg } = ownMessage(user, params);
    if (c && !(perms & P.ADD_REACTIONS)) throw new HttpError(403, "You don't have permission to react here");
    const emoji = str(params.emoji, 'Emoji', { min: 1, max: 32 });
    if (q.get('SELECT COUNT(DISTINCT emoji) AS n FROM reactions WHERE message_id = ?', msg.id).n >= 20 &&
        !q.get('SELECT 1 AS x FROM reactions WHERE message_id = ? AND emoji = ?', msg.id, emoji)) throw bad('This message has the maximum number of reactions');
    const res = q.run('INSERT OR IGNORE INTO reactions (message_id, user_id, emoji, created_at) VALUES (?,?,?,?)', msg.id, user.id, emoji, now());
    if (res.changes) {
      gw.toChannel(ch, 'REACTION_ADD', { channelId: ch.id, messageId: msg.id, emoji, userId: user.id });
      if (msg.author_id !== user.id && c) {
        notify(msg.author_id, 'reaction', { actor: pubUser(user), community: communityRef(c), channel: { id: ch.id, name: ch.name }, messageId: msg.id, emoji, preview: snippet(msg) });
      }
    }
    return { ok: true };
  });
  r.on('DELETE', '/channels/:id/messages/:mid/reactions/:emoji', ({ user, params }) => {
    const { ch, msg } = ownMessage(user, params);
    const res = q.run('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?', msg.id, user.id, params.emoji);
    if (res.changes) gw.toChannel(ch, 'REACTION_REMOVE', { channelId: ch.id, messageId: msg.id, emoji: params.emoji, userId: user.id });
    return { ok: true };
  });

  const setPinned = (pinned) => ({ user, params }) => {
    const { ch, community: c, perms, msg } = ownMessage(user, params);
    if (c && !(perms & P.MANAGE_MESSAGES)) throw new HttpError(403, "You don't have permission to pin messages");
    q.run('UPDATE messages SET pinned = ? WHERE id = ?', pinned, msg.id);
    const message = core.messagePayload(msg.id, null);
    gw.toChannel(ch, 'MESSAGE_UPDATE', { message });
    if (pinned && !msg.pinned) systemMessage(ch, user.id, 'pin');
    return message;
  };
  r.on('PUT', '/channels/:id/pins/:mid', setPinned(1));
  r.on('DELETE', '/channels/:id/pins/:mid', setPinned(0));
  r.on('GET', '/channels/:id/pins', ({ user, params }) => {
    core.channelAccess(user.id, params.id);
    return core.messagePayloads(q.all('SELECT * FROM messages WHERE channel_id = ? AND pinned = 1 ORDER BY CAST(id AS INTEGER) DESC LIMIT 50', params.id), user.id);
  });

  r.on('POST', '/channels/:id/ack', ({ user, params, body }) => {
    const { ch } = core.channelAccess(user.id, params.id);
    const messageId = body.messageId ? String(body.messageId) : ch.last_message_id;
    q.run('INSERT INTO read_states (user_id, channel_id, last_read_id, mention_count) VALUES (?,?,?,0) ON CONFLICT(user_id, channel_id) DO UPDATE SET last_read_id = excluded.last_read_id, mention_count = 0',
      user.id, ch.id, messageId);
    gw.toUser(user.id, 'MESSAGE_ACK', { channelId: ch.id, messageId });
    return { ok: true };
  });

  r.on('POST', '/channels/:id/typing', ({ user, params }) => {
    const { ch } = core.channelAccess(user.id, params.id);
    if (allow('typing:' + user.id + ch.id, 1, 1000)) gw.toChannel(ch, 'TYPING_START', { channelId: ch.id, userId: user.id });
    return { ok: true };
  });

  // ================================================================ uploads
  r.on('POST', '/upload', async ({ user, req }) => {
    if (!allow('upload:' + user.id, 30, 60000)) throw new HttpError(429, "You're uploading too quickly");
    let name = 'file';
    try {
      name = decodeURIComponent(String(req.headers['x-filename'] || 'file'));
    } catch {}
    name = path.basename(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(-120) || 'file';
    const buf = await readBody(req, cfg.maxUpload);
    if (!buf.length) throw bad('That file is empty');
    const id = newId();
    const dir = path.join(cfg.uploadDir, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), buf);
    return { url: `/files/${id}/${encodeURIComponent(name)}`, name, size: buf.length, contentType: String(req.headers['content-type'] || 'application/octet-stream').slice(0, 100) };
  }, { raw: true });

  // ================================================================ notifications
  r.on('GET', '/notifications', ({ user, query }) =>
    q.all('SELECT * FROM notifications WHERE user_id = ? ORDER BY CAST(id AS INTEGER) DESC LIMIT ?', user.id, Math.min(200, Number(query.limit) || 100)).map(core.notificationPayload));
  r.on('POST', '/notifications/ack', ({ user, body }) => {
    if (body.all) q.run('UPDATE notifications SET read = 1 WHERE user_id = ?', user.id);
    else for (const id of Array.isArray(body.ids) ? body.ids.slice(0, 200) : []) q.run('UPDATE notifications SET read = 1 WHERE user_id = ? AND id = ?', user.id, String(id));
    const unread = q.get('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0', user.id).n;
    gw.toUser(user.id, 'NOTIFICATIONS_ACK', { unread, all: !!body.all, ids: body.all ? [] : body.ids || [] });
    return { unread };
  });
  r.on('DELETE', '/notifications/:id', ({ user, params }) => {
    q.run('DELETE FROM notifications WHERE user_id = ? AND id = ?', user.id, params.id);
    return { ok: true };
  });

  // ================================================================ library (saved messages + recent media)
  const channelRef = (ch) => {
    const c = ch.community_id ? core.getCommunity(ch.community_id) : null;
    return { id: ch.id, name: ch.name, type: ch.type, communityId: ch.community_id || null, communityName: c ? c.name : null };
  };
  const accessibleChannelSql = `(m.channel_id IN (SELECT c.id FROM channels c JOIN members mb ON mb.community_id = c.community_id WHERE mb.user_id = ?)
      OR m.channel_id IN (SELECT channel_id FROM channel_recipients WHERE user_id = ?))`;
  const withChannels = (rows, viewerId, extra = () => ({})) => {
    const msgs = core.messagePayloads(rows, viewerId);
    const chans = new Map();
    return msgs.map((m, i) => {
      if (!chans.has(m.channelId)) {
        const ch = q.get('SELECT * FROM channels WHERE id = ?', m.channelId);
        chans.set(m.channelId, ch.community_id ? channelRef(ch) : { ...channelRef(ch), recipients: core.recipientsOf(ch.id).map(pubUser) });
      }
      return { message: m, channel: chans.get(m.channelId), ...extra(rows[i]) };
    });
  };

  r.on('GET', '/library', ({ user }) => {
    const saved = q.all(`SELECT m.*, s.collection AS s_collection, s.created_at AS s_at FROM saved s JOIN messages m ON m.id = s.message_id
      WHERE s.user_id = ? AND ${accessibleChannelSql} ORDER BY s.created_at DESC LIMIT 200`, user.id, user.id, user.id);
    const recent = q.all(`SELECT m.* FROM messages m WHERE m.attachments != '[]' AND ${accessibleChannelSql} ORDER BY CAST(m.id AS INTEGER) DESC LIMIT 60`, user.id, user.id);
    return {
      saved: withChannels(saved, user.id, (row) => ({ collection: row.s_collection || '', savedAt: row.s_at })),
      recent: withChannels(recent, user.id),
    };
  });
  r.on('PUT', '/saved/:mid', ({ user, params, body }) => {
    const msg = q.get('SELECT * FROM messages WHERE id = ?', params.mid);
    if (!msg) throw new HttpError(404, 'Message not found');
    core.channelAccess(user.id, msg.channel_id);
    q.run('INSERT INTO saved (user_id, message_id, collection, created_at) VALUES (?,?,?,?) ON CONFLICT(user_id, message_id) DO UPDATE SET collection = excluded.collection',
      user.id, msg.id, body.collection ? str(body.collection, 'Collection', { max: 40 }) : '', now());
    return { ok: true };
  });
  r.on('DELETE', '/saved/:mid', ({ user, params }) => {
    q.run('DELETE FROM saved WHERE user_id = ? AND message_id = ?', user.id, params.mid);
    return { ok: true };
  });

  r.on('GET', '/search', ({ user, query }) => {
    const term = String(query.q || '').trim();
    if (term.length < 2) return [];
    const like = `%${term.replace(/[%_\\]/g, (m) => '\\' + m)}%`;
    let rows;
    if (query.channelId) {
      core.channelAccess(user.id, String(query.channelId));
      rows = q.all("SELECT m.* FROM messages m WHERE m.channel_id = ? AND m.type = 'default' AND m.content LIKE ? ESCAPE '\\' ORDER BY CAST(m.id AS INTEGER) DESC LIMIT 40", String(query.channelId), like);
    } else {
      rows = q.all(`SELECT m.* FROM messages m WHERE m.type = 'default' AND m.content LIKE ? ESCAPE '\\' AND ${accessibleChannelSql} ORDER BY CAST(m.id AS INTEGER) DESC LIMIT 40`, like, user.id, user.id);
    }
    return withChannels(rows, user.id);
  });

  // ================================================================ developer portal (apps + bots)
  const appPayload = (a) => ({ id: a.id, name: a.name, description: a.description || '', createdAt: a.created_at, bot: pubUser(getUser(a.bot_user_id)) });
  const ownApp = (user, id) => {
    const a = q.get('SELECT * FROM apps WHERE id = ? AND owner_id = ?', id, user.id);
    if (!a) throw new HttpError(404, 'Application not found');
    return a;
  };
  const botToken = (botId) => {
    q.run('DELETE FROM sessions WHERE user_id = ?', botId);
    return core.createSession(botId);
  };
  r.on('GET', '/apps', ({ user }) => q.all('SELECT * FROM apps WHERE owner_id = ? ORDER BY created_at', user.id).map(appPayload));
  r.on('POST', '/apps', ({ user, body }) => {
    if (user.bot) throw new HttpError(403, "Bots can't create applications");
    if (q.get('SELECT COUNT(*) AS n FROM apps WHERE owner_id = ?', user.id).n >= 25) throw bad("You've reached the application limit");
    const name = str(body.name, 'Name', { min: 2, max: 32 });
    let username = name.replace(/[^a-zA-Z0-9_.]/g, '') || 'bot';
    while (core.getUserByName(username)) username = `${username.slice(0, 26)}${crypto.randomInt(1000, 9999)}`;
    const botId = newId();
    const appId = newId();
    tx(() => {
      q.run('INSERT INTO users (id, username, display_name, bot, owner_id, created_at) VALUES (?,?,?,1,?,?)', botId, username, name, user.id, now());
      q.run('INSERT INTO apps (id, owner_id, name, description, bot_user_id, created_at) VALUES (?,?,?,?,?,?)', appId, user.id, name, body.description ? str(body.description, 'Description', { max: 300 }) : '', botId, now());
    });
    return { ...appPayload(q.get('SELECT * FROM apps WHERE id = ?', appId)), token: botToken(botId) };
  });
  r.on('PATCH', '/apps/:id', ({ user, params, body }) => {
    const a = ownApp(user, params.id);
    if ('name' in body) {
      const name = str(body.name, 'Name', { min: 2, max: 32 });
      q.run('UPDATE apps SET name = ? WHERE id = ?', name, a.id);
      q.run('UPDATE users SET display_name = ? WHERE id = ?', name, a.bot_user_id);
    }
    if ('description' in body) q.run('UPDATE apps SET description = ? WHERE id = ?', str(body.description, 'Description', { max: 300 }), a.id);
    if ('avatar' in body) q.run('UPDATE users SET avatar = ? WHERE id = ?', fileUrl(body.avatar, 'Avatar'), a.bot_user_id);
    gw.toUsers(core.relatedUserIds(a.bot_user_id), 'USER_UPDATE', { user: pubUser(getUser(a.bot_user_id)) });
    return appPayload(q.get('SELECT * FROM apps WHERE id = ?', a.id));
  });
  r.on('POST', '/apps/:id/token', ({ user, params }) => ({ token: botToken(ownApp(user, params.id).bot_user_id) }));
  r.on('DELETE', '/apps/:id', ({ user, params }) => {
    const a = ownApp(user, params.id);
    for (const m of q.all('SELECT community_id FROM members WHERE user_id = ?', a.bot_user_id)) {
      const c = core.getCommunity(m.community_id);
      if (c) removeMember(c, a.bot_user_id);
    }
    q.run('DELETE FROM users WHERE id = ?', a.bot_user_id);
    q.run('DELETE FROM apps WHERE id = ?', a.id);
    return { ok: true };
  });
  r.on('POST', '/communities/:id/bots', ({ user, params, body }) => {
    const { community: c } = core.requirePerm(params.id, user.id, P.MANAGE_COMMUNITY);
    const a = ownApp(user, String(body.appId || ''));
    joinCommunity(c, getUser(a.bot_user_id));
    return core.memberPayload(c.id, a.bot_user_id);
  });

  return r;
}
