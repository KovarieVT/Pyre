// Pyre server: realtime gateway (WebSocket). Pushes events to clients, tracks presence and
// voice-channel occupancy, and relays WebRTC signaling between people in the same call.
import { WebSocketServer } from 'ws';
import { P } from './perms.js';
import { HttpError } from './core.js';

export function createGateway({ core, q, cfg }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 });
  const conns = new Map(); // userId -> Set<conn>
  const voice = new Map(); // channelId -> Map<userId, state>
  const userVoice = new Map(); // userId -> channelId

  const send = (conn, t, d) => {
    if (conn.ws.readyState === 1) conn.ws.send(JSON.stringify({ t, d }));
  };
  const toUsers = (ids, t, d) => {
    const msg = JSON.stringify({ t, d });
    for (const id of ids) {
      const set = conns.get(id);
      if (set) for (const c of set) if (c.ws.readyState === 1) c.ws.send(msg);
    }
  };
  const toUser = (uid, t, d) => toUsers([uid], t, d);
  const toCommunity = (cid, t, d) => toUsers(core.memberIds(cid), t, d);
  const toChannel = (ch, t, d) => toUsers(core.channelAudience(ch), t, d);

  // ---------------------------------------------------------------- presence
  const presenceOf = (uid) => {
    if (!conns.has(uid)) return 'offline';
    const u = core.getUser(uid);
    if (!u || u.status === 'invisible') return 'offline';
    return u.status || 'online';
  };
  const presencesFor = (ids) => {
    const out = {};
    for (const id of ids) {
      const p = presenceOf(id);
      if (p !== 'offline') out[id] = p;
    }
    return out;
  };
  const broadcastPresence = (uid) =>
    toUsers([...core.relatedUserIds(uid), uid], 'PRESENCE_UPDATE', { userId: uid, status: presenceOf(uid) });

  // ---------------------------------------------------------------- voice
  const voiceStatePayload = (channelId, uid, s) => ({ channelId, userId: uid, mute: s.mute, deaf: s.deaf, video: s.video, screen: s.screen });
  const voiceAudience = (channelId) => {
    const ch = q.get('SELECT * FROM channels WHERE id = ?', channelId);
    return ch ? core.channelAudience(ch) : [];
  };
  const voiceStatesFor = (channelIds) => {
    const out = [];
    for (const id of channelIds) {
      const room = voice.get(id);
      if (room) for (const [uid, s] of room) out.push(voiceStatePayload(id, uid, s));
    }
    return out;
  };
  const leaveVoice = (uid) => {
    const channelId = userVoice.get(uid);
    if (!channelId) return;
    const room = voice.get(channelId);
    if (room) {
      room.delete(uid);
      if (!room.size) voice.delete(channelId);
    }
    userVoice.delete(uid);
    toUsers(new Set([...voiceAudience(channelId), uid]), 'VOICE_STATE_UPDATE', { channelId: null, prevChannelId: channelId, userId: uid });
  };
  const joinVoice = (conn, channelId) => {
    const uid = conn.user.id;
    const { ch, perms } = core.channelAccess(uid, String(channelId));
    if (ch.community_id) {
      if (ch.type !== 'voice') throw new HttpError(400, 'Not a voice channel');
      if (!(perms & P.CONNECT)) throw new HttpError(403, "You don't have permission to join this voice channel");
    }
    leaveVoice(uid);
    let room = voice.get(ch.id);
    if (!room) voice.set(ch.id, (room = new Map()));
    const peers = [...room.keys()];
    const state = { conn, mute: false, deaf: false, video: false, screen: false };
    room.set(uid, state);
    userVoice.set(uid, ch.id);
    send(conn, 'VOICE_JOINED', { channelId: ch.id, peers, iceServers: cfg.iceServers });
    const audience = core.channelAudience(ch);
    toUsers(audience, 'VOICE_STATE_UPDATE', voiceStatePayload(ch.id, uid, state));
    // Starting a call in a DM or group rings everyone else in it.
    if (!ch.community_id && peers.length === 0) {
      toUsers(audience.filter((id) => id !== uid), 'CALL_RING', { channelId: ch.id, from: core.pubUser(conn.user) });
    }
  };
  // Used when someone is kicked, banned or leaves: drop them from that community's voice channels.
  const dropVoiceIn = (uid, communityId) => {
    const channelId = userVoice.get(uid);
    if (!channelId) return;
    const ch = q.get('SELECT community_id FROM channels WHERE id = ?', channelId);
    if (!ch || ch.community_id === communityId) leaveVoice(uid);
  };

  // ---------------------------------------------------------------- connection handling
  const ops = {
    identify(conn, d) {
      if (conn.user) return;
      const user = core.userFromToken(d && d.token);
      if (!user) {
        send(conn, 'INVALID_SESSION', {});
        conn.ws.close(4004, 'invalid token');
        return;
      }
      conn.user = user;
      const first = !conns.has(user.id);
      if (first) conns.set(user.id, new Set());
      conns.get(user.id).add(conn);
      const ready = core.readyPayload(user);
      const channelIds = [...ready.dms.map((c) => c.id), ...ready.communities.flatMap((c) => c.channels.map((ch) => ch.id))];
      ready.presences = presencesFor(core.relatedUserIds(user.id));
      ready.voiceStates = voiceStatesFor(channelIds);
      ready.iceServers = cfg.iceServers;
      send(conn, 'READY', ready);
      if (first) broadcastPresence(user.id);
    },
    heartbeat(conn) {
      send(conn, 'HEARTBEAT_ACK', {});
    },
    'voice.join'(conn, d) {
      joinVoice(conn, d && d.channelId);
    },
    'voice.leave'(conn) {
      leaveVoice(conn.user.id);
    },
    'voice.state'(conn, d) {
      const channelId = userVoice.get(conn.user.id);
      const s = channelId && voice.get(channelId) && voice.get(channelId).get(conn.user.id);
      if (!s || s.conn !== conn) return;
      for (const k of ['mute', 'deaf', 'video', 'screen']) if (typeof (d || {})[k] === 'boolean') s[k] = d[k];
      toUsers(voiceAudience(channelId), 'VOICE_STATE_UPDATE', voiceStatePayload(channelId, conn.user.id, s));
    },
    'voice.signal'(conn, d) {
      const channelId = userVoice.get(conn.user.id);
      const room = channelId && voice.get(channelId);
      const target = room && d && room.get(String(d.to));
      if (!target || room.get(conn.user.id).conn !== conn) return;
      send(target.conn, 'VOICE_SIGNAL', { from: conn.user.id, channelId, data: d.data });
    },
    'call.decline'(conn, d) {
      const { ch } = core.channelAccess(conn.user.id, String(d && d.channelId));
      if (ch.community_id) return;
      toUsers(core.channelAudience(ch).filter((id) => id !== conn.user.id), 'CALL_DECLINED', { channelId: ch.id, userId: conn.user.id });
    },
  };

  wss.on('connection', (ws) => {
    const conn = { ws, user: null, alive: true };
    const authTimer = setTimeout(() => {
      if (!conn.user) ws.close(4001, 'identify timeout');
    }, 15000);
    ws.on('pong', () => (conn.alive = true));
    ws.on('message', (raw) => {
      let m;
      try {
        m = JSON.parse(raw.toString());
      } catch {
        return;
      }
      const fn = ops[m && m.op];
      if (!fn || (!conn.user && m.op !== 'identify')) return;
      try {
        fn(conn, m.d);
      } catch (e) {
        send(conn, 'ERROR', { op: m.op, message: e instanceof HttpError ? e.message : 'Something went wrong' });
        if (!(e instanceof HttpError)) console.error('[gateway]', e);
      }
    });
    ws.on('close', () => {
      clearTimeout(authTimer);
      if (!conn.user || closed) return;
      const uid = conn.user.id;
      const channelId = userVoice.get(uid);
      if (channelId && voice.get(channelId) && voice.get(channelId).get(uid) && voice.get(channelId).get(uid).conn === conn) leaveVoice(uid);
      const set = conns.get(uid);
      if (set) {
        set.delete(conn);
        if (!set.size) {
          conns.delete(uid);
          broadcastPresence(uid);
        }
      }
    });
    ws.on('error', () => {});
  });

  // Drop connections that stopped answering pings (closed laptops, lost Wi-Fi).
  const pinger = setInterval(() => {
    for (const set of conns.values()) {
      for (const c of set) {
        if (!c.alive) c.ws.terminate();
        else {
          c.alive = false;
          try {
            c.ws.ping();
          } catch {}
        }
      }
    }
  }, 30000);
  pinger.unref();

  const attach = (server) => {
    server.on('upgrade', (req, socket, head) => {
      const { pathname } = new URL(req.url, 'http://x');
      if (pathname !== '/gateway') return socket.destroy();
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    });
  };
  let closed = false;
  const close = () => {
    closed = true;
    clearInterval(pinger);
    for (const c of wss.clients) c.terminate();
    wss.close();
  };

  return { attach, close, toUser, toUsers, toCommunity, toChannel, presenceOf, presencesFor, broadcastPresence, voiceStatesFor, dropVoiceIn, leaveVoice };
}
