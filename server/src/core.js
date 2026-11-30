// Pyre server: shared domain logic (users, permissions, payload shapes) used by the API and the gateway.
import crypto from 'node:crypto';
import { newId } from './db.js';
import { P, ALL_PERMS, DEFAULT_PERMS } from './perms.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const parse = (s, fallback) => {
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
};

export function createCore({ q, tx }) {
  const now = () => Date.now();

  // ---------------------------------------------------------------- users
  const pubUser = (u) =>
    u && {
      id: u.id, username: u.username, displayName: u.display_name, avatar: u.avatar || null,
      banner: u.banner || null, bio: u.bio || '', customStatus: u.custom_status || '',
      bot: !!u.bot, createdAt: u.created_at,
    };
  const selfUser = (u) => ({ ...pubUser(u), status: u.status, settings: parse(u.settings, {}) });
  const getUser = (id) => q.get('SELECT * FROM users WHERE id = ?', id);
  const getUserByName = (name) => q.get('SELECT * FROM users WHERE username = ?', name);

  const hashPassword = (pw, salt = crypto.randomBytes(16).toString('hex')) => ({
    salt, hash: crypto.scryptSync(pw, salt, 64).toString('hex'),
  });
  const checkPassword = (pw, salt, hash) => {
    if (!salt || !hash) return false;
    const a = Buffer.from(hashPassword(pw, salt).hash, 'hex');
    const b = Buffer.from(hash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const newToken = () => crypto.randomBytes(32).toString('base64url');
  const createSession = (userId) => {
    const token = newToken();
    q.run('INSERT INTO sessions (token, user_id, created_at, last_seen) VALUES (?,?,?,?)', token, userId, now(), now());
    return token;
  };
  const userFromToken = (raw) => {
    if (!raw) return null;
    const token = String(raw).replace(/^(Bot|Bearer)\s+/i, '').trim();
    const s = q.get('SELECT user_id FROM sessions WHERE token = ?', token);
    return s ? getUser(s.user_id) : null;
  };

  // ---------------------------------------------------------------- membership + permissions
  const memberCache = new Map();
  const memberIds = (cid) => {
    let s = memberCache.get(cid);
    if (!s) {
      s = new Set(q.all('SELECT user_id FROM members WHERE community_id = ?', cid).map((r) => r.user_id));
      memberCache.set(cid, s);
    }
    return s;
  };
  const invalidateMembers = (cid) => memberCache.delete(cid);
  const isMember = (cid, uid) => memberIds(cid).has(uid);
  const getCommunity = (id) => q.get('SELECT * FROM communities WHERE id = ?', id);

  const computePerms = (community, uid) => {
    if (community.owner_id === uid) return ALL_PERMS;
    const everyone = q.get('SELECT permissions FROM roles WHERE id = ?', community.id);
    let p = everyone ? everyone.permissions : 0;
    const rows = q.all(
      'SELECT r.permissions FROM member_roles mr JOIN roles r ON r.id = mr.role_id WHERE mr.community_id = ? AND mr.user_id = ?',
      community.id, uid);
    for (const r of rows) p |= r.permissions;
    return p & P.ADMINISTRATOR ? ALL_PERMS : p;
  };
  // Highest role position a member holds; the owner outranks everyone.
  const topPosition = (community, uid) => {
    if (community.owner_id === uid) return Number.MAX_SAFE_INTEGER;
    const r = q.get(
      'SELECT MAX(r.position) AS pos FROM member_roles mr JOIN roles r ON r.id = mr.role_id WHERE mr.community_id = ? AND mr.user_id = ?',
      community.id, uid);
    return r && r.pos != null ? r.pos : 0;
  };
  // Throws unless the user is a member holding `perm`; returns { community, perms }.
  const requirePerm = (cid, uid, perm) => {
    const community = getCommunity(cid);
    if (!community || !isMember(cid, uid)) throw new HttpError(404, 'Community not found');
    const perms = computePerms(community, uid);
    if (perm && !(perms & perm)) throw new HttpError(403, "You don't have permission to do that");
    return { community, perms };
  };

  // ---------------------------------------------------------------- payload shapes
  const rolePayload = (r) => ({
    id: r.id, name: r.name, color: r.color || null, permissions: r.permissions, position: r.position,
    hoist: !!r.hoist, mentionable: !!r.mentionable,
  });
  const channelPayload = (c) => ({
    id: c.id, communityId: c.community_id || null, type: c.type, name: c.name, topic: c.topic || '',
    position: c.position, parentId: c.parent_id || null, ownerId: c.owner_id || null, icon: c.icon || null,
    lastMessageId: c.last_message_id || null,
  });
  const rolesOf = (cid) => q.all('SELECT * FROM roles WHERE community_id = ? ORDER BY position DESC', cid).map(rolePayload);
  const channelsOf = (cid) =>
    q.all('SELECT * FROM channels WHERE community_id = ? ORDER BY position, CAST(id AS INTEGER)', cid).map(channelPayload);
  const memberPayload = (cid, uid) => {
    const row = q.get('SELECT m.nickname, m.joined_at, u.* FROM members m JOIN users u ON u.id = m.user_id WHERE m.community_id = ? AND m.user_id = ?', cid, uid);
    if (!row) return null;
    const roles = q.all('SELECT role_id FROM member_roles WHERE community_id = ? AND user_id = ?', cid, uid).map((r) => r.role_id);
    return { user: pubUser(row), nickname: row.nickname || null, joinedAt: row.joined_at, roles };
  };
  const communityPayload = (c) => {
    const byUser = new Map();
    for (const r of q.all('SELECT user_id, role_id FROM member_roles WHERE community_id = ?', c.id)) {
      if (!byUser.has(r.user_id)) byUser.set(r.user_id, []);
      byUser.get(r.user_id).push(r.role_id);
    }
    const members = q
      .all('SELECT m.nickname, m.joined_at, u.* FROM members m JOIN users u ON u.id = m.user_id WHERE m.community_id = ?', c.id)
      .map((row) => ({ user: pubUser(row), nickname: row.nickname || null, joinedAt: row.joined_at, roles: byUser.get(row.id) || [] }));
    return {
      id: c.id, name: c.name, icon: c.icon || null, banner: c.banner || null, description: c.description || '',
      ownerId: c.owner_id, isPublic: !!c.is_public, createdAt: c.created_at,
      roles: rolesOf(c.id), channels: channelsOf(c.id), members,
    };
  };
  const communitySummary = (c) => ({
    id: c.id, name: c.name, icon: c.icon || null, banner: c.banner || null, description: c.description || '',
    isPublic: !!c.is_public, memberCount: memberIds(c.id).size,
  });
  const recipientsOf = (channelId) =>
    q.all('SELECT u.* FROM channel_recipients cr JOIN users u ON u.id = cr.user_id WHERE cr.channel_id = ?', channelId);
  const lastMessageOf = (c) => {
    const m = c.last_message_id && q.get('SELECT id, author_id, content, attachments, type, created_at FROM messages WHERE id = ?', c.last_message_id);
    return m ? { id: m.id, authorId: m.author_id, content: (m.content || '').slice(0, 120), type: m.type, hasAttachments: m.attachments !== '[]', createdAt: m.created_at } : null;
  };
  const dmPayload = (c) => ({ ...channelPayload(c), recipients: recipientsOf(c.id).map(pubUser), lastMessage: lastMessageOf(c) });

  const inList = (n) => Array(n).fill('?').join(',');
  // Full message objects for a list of message rows, as seen by `viewerId`.
  const messagePayloads = (rows, viewerId) => {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const reactions = new Map();
    for (const r of q.all(`SELECT message_id, emoji, user_id FROM reactions WHERE message_id IN (${inList(ids.length)}) ORDER BY created_at`, ...ids)) {
      if (!reactions.has(r.message_id)) reactions.set(r.message_id, new Map());
      const m = reactions.get(r.message_id);
      if (!m.has(r.emoji)) m.set(r.emoji, []);
      m.get(r.emoji).push(r.user_id);
    }
    const authorIds = [...new Set(rows.map((r) => r.author_id))];
    const authors = new Map(q.all(`SELECT * FROM users WHERE id IN (${inList(authorIds.length)})`, ...authorIds).map((u) => [u.id, pubUser(u)]));
    const replyIds = [...new Set(rows.map((r) => r.reply_to).filter(Boolean))];
    const replies = new Map();
    if (replyIds.length) {
      for (const m of q.all(`SELECT m.id, m.content, m.attachments, m.author_id FROM messages m WHERE m.id IN (${inList(replyIds.length)})`, ...replyIds)) {
        const a = authors.get(m.author_id) || pubUser(getUser(m.author_id));
        replies.set(m.id, { id: m.id, author: a, content: (m.content || '').slice(0, 200), hasAttachments: m.attachments !== '[]' });
      }
    }
    const saved = new Set(
      viewerId ? q.all(`SELECT message_id FROM saved WHERE user_id = ? AND message_id IN (${inList(ids.length)})`, viewerId, ...ids).map((r) => r.message_id) : []);
    return rows.map((m) => ({
      id: m.id, channelId: m.channel_id, type: m.type,
      author: authors.get(m.author_id) || { id: m.author_id, username: 'deleted', displayName: 'Deleted user', avatar: null, bot: false },
      content: m.content, replyTo: m.reply_to ? replies.get(m.reply_to) || { id: m.reply_to, deleted: true } : null,
      attachments: parse(m.attachments, []), mentions: parse(m.mentions, []),
      reactions: [...(reactions.get(m.id) || new Map())].map(([emoji, users]) => ({ emoji, users })),
      pinned: !!m.pinned, saved: saved.has(m.id), editedAt: m.edited_at || null, createdAt: m.created_at,
    }));
  };
  const messagePayload = (id, viewerId) => {
    const row = q.get('SELECT * FROM messages WHERE id = ?', id);
    return row ? messagePayloads([row], viewerId)[0] : null;
  };

  // ---------------------------------------------------------------- channel access
  const channelAccess = (uid, channelId) => {
    const ch = q.get('SELECT * FROM channels WHERE id = ?', channelId);
    if (!ch) throw new HttpError(404, 'Channel not found');
    if (ch.community_id) {
      const community = getCommunity(ch.community_id);
      if (!community || !isMember(community.id, uid)) throw new HttpError(403, "You're not a member of this community");
      const perms = computePerms(community, uid);
      if (!(perms & P.VIEW_CHANNELS)) throw new HttpError(403, "You can't view this channel");
      return { ch, community, perms };
    }
    if (!q.get('SELECT 1 AS ok FROM channel_recipients WHERE channel_id = ? AND user_id = ?', channelId, uid)) {
      throw new HttpError(403, "You're not part of this conversation");
    }
    return { ch, community: null, perms: ALL_PERMS };
  };
  const channelAudience = (ch) =>
    ch.community_id
      ? [...memberIds(ch.community_id)]
      : q.all('SELECT user_id FROM channel_recipients WHERE channel_id = ?', ch.id).map((r) => r.user_id);

  // Everyone who should hear about this user's presence/profile changes.
  const relatedUserIds = (uid) => {
    const s = new Set();
    for (const r of q.all('SELECT DISTINCT m2.user_id FROM members m1 JOIN members m2 ON m1.community_id = m2.community_id WHERE m1.user_id = ?', uid)) s.add(r.user_id);
    for (const r of q.all('SELECT other_id FROM relationships WHERE user_id = ?', uid)) s.add(r.other_id);
    for (const r of q.all('SELECT cr2.user_id FROM channel_recipients cr1 JOIN channel_recipients cr2 ON cr1.channel_id = cr2.channel_id WHERE cr1.user_id = ?', uid)) s.add(r.user_id);
    s.delete(uid);
    return s;
  };

  // ---------------------------------------------------------------- creation helpers
  const createCommunity = (owner, { name, icon = null, description = '', isPublic = false }) =>
    tx(() => {
      const id = newId();
      const t = now();
      q.run('INSERT INTO communities (id, name, icon, description, owner_id, is_public, created_at) VALUES (?,?,?,?,?,?,?)',
        id, name, icon, description, owner.id, isPublic ? 1 : 0, t);
      q.run('INSERT INTO roles (id, community_id, name, permissions, position) VALUES (?,?,?,?,0)', id, id, '@everyone', DEFAULT_PERMS);
      q.run('INSERT INTO members (community_id, user_id, joined_at) VALUES (?,?,?)', id, owner.id, t);
      const textCat = newId();
      q.run("INSERT INTO channels (id, community_id, type, name, position, created_at) VALUES (?,?,'category','Text Channels',0,?)", textCat, id, t);
      q.run("INSERT INTO channels (id, community_id, type, name, topic, position, parent_id, created_at) VALUES (?,?,'text','general','Say hi and get the fire going.',0,?,?)", newId(), id, textCat, t);
      const voiceCat = newId();
      q.run("INSERT INTO channels (id, community_id, type, name, position, created_at) VALUES (?,?,'category','Voice Channels',1,?)", voiceCat, id, t);
      q.run("INSERT INTO channels (id, community_id, type, name, position, parent_id, created_at) VALUES (?,?,'voice','Lounge',0,?,?)", newId(), id, voiceCat, t);
      invalidateMembers(id);
      return getCommunity(id);
    });

  const insertMessage = ({ channelId, authorId, content = '', type = 'default', replyTo = null, attachments = [], mentions = [] }) => {
    const id = newId();
    q.run('INSERT INTO messages (id, channel_id, author_id, content, type, reply_to, attachments, mentions, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      id, channelId, authorId, content, type, replyTo, JSON.stringify(attachments), JSON.stringify(mentions), now());
    q.run('UPDATE channels SET last_message_id = ? WHERE id = ?', id, channelId);
    return id;
  };

  const createNotification = (userId, type, data) => {
    const id = newId();
    const t = now();
    q.run('INSERT INTO notifications (id, user_id, type, data, created_at) VALUES (?,?,?,?,?)', id, userId, type, JSON.stringify(data), t);
    return { id, type, data, read: false, createdAt: t };
  };
  const notificationPayload = (n) => ({ id: n.id, type: n.type, data: parse(n.data, {}), read: !!n.read, createdAt: n.created_at });

  // Initial state for a freshly connected client.
  const readyPayload = (user) => {
    const communities = q
      .all('SELECT c.* FROM communities c JOIN members m ON m.community_id = c.id WHERE m.user_id = ? ORDER BY m.joined_at', user.id)
      .map(communityPayload);
    const dms = q
      .all(`SELECT c.* FROM channels c JOIN channel_recipients cr ON cr.channel_id = c.id
            WHERE cr.user_id = ? AND c.community_id IS NULL AND (c.last_message_id IS NOT NULL OR c.owner_id = ? OR c.type = 'group')`, user.id, user.id)
      .map(dmPayload);
    const relationships = q
      .all('SELECT r.type, u.* FROM relationships r JOIN users u ON u.id = r.other_id WHERE r.user_id = ?', user.id)
      .map((r) => ({ type: r.type, user: pubUser(r) }));
    const readStates = {};
    for (const r of q.all('SELECT channel_id, last_read_id, mention_count FROM read_states WHERE user_id = ?', user.id)) {
      readStates[r.channel_id] = { lastReadId: r.last_read_id, mentions: r.mention_count };
    }
    const unread = q.get('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0', user.id).n;
    return { user: selfUser(user), communities, dms, relationships, readStates, unreadNotifications: unread };
  };

  return {
    now, newId, pubUser, selfUser, getUser, getUserByName, hashPassword, checkPassword, createSession, newToken, userFromToken,
    memberIds, invalidateMembers, isMember, getCommunity, computePerms, topPosition, requirePerm,
    rolePayload, channelPayload, rolesOf, channelsOf, memberPayload, communityPayload, communitySummary, dmPayload, recipientsOf,
    messagePayloads, messagePayload, channelAccess, channelAudience, relatedUserIds,
    createCommunity, insertMessage, createNotification, notificationPayload, readyPayload, inList,
  };
}
