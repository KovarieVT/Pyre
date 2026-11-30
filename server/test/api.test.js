// End-to-end test of the Pyre server: boots it in memory and drives the REST API and gateway.
//   node test/api.test.js
import assert from 'node:assert/strict';
import WebSocket from 'ws';

const emit = process.emit;
process.emit = function (name, data, ...rest) {
  if (name === 'warning' && data && data.name === 'ExperimentalWarning') return false;
  return emit.call(this, name, data, ...rest);
};
const { createPyreServer } = await import('../src/main.js');

const app = createPyreServer({ dataDir: ':memory:', quiet: true });
const port = await app.listen(0, '127.0.0.1');
const base = `http://127.0.0.1:${port}`;
let passed = 0;
const step = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log('  ok  ' + name);
  } catch (e) {
    console.log('FAIL  ' + name + '\n      ' + (e.stack || e));
    process.exitCode = 1;
  }
};

const call = async (token, method, path, body, raw) => {
  const res = await fetch(base + '/api' + path, {
    method,
    headers: { ...(token ? { Authorization: token } : {}), ...(raw ? raw.headers : body ? { 'Content-Type': 'application/json' } : {}) },
    body: raw ? raw.body : body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json };
};
const ok = async (...a) => {
  const r = await call(...a);
  assert.equal(r.status, 200, `${a[1]} ${a[2]} -> ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const fails = async (status, ...a) => {
  const r = await call(...a);
  assert.equal(r.status, status, `${a[1]} ${a[2]} expected ${status}, got ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};

// A gateway client that records events and lets tests wait for one.
function gateway(token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/gateway`);
  const events = [];
  const waiters = [];
  ws.on('open', () => ws.send(JSON.stringify({ op: 'identify', d: { token } })));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    events.push(m);
    for (const w of [...waiters]) {
      if (w.t === m.t && (!w.pred || w.pred(m.d))) {
        waiters.splice(waiters.indexOf(w), 1);
        w.resolve(m.d);
      }
    }
  });
  return {
    ws, events,
    send: (op, d) => ws.send(JSON.stringify({ op, d })),
    wait: (t, pred, ms = 2000) => {
      const hit = events.find((m) => m.t === t && (!pred || pred(m.d)));
      if (hit) return Promise.resolve(hit.d);
      return new Promise((resolve, reject) => {
        const w = { t, pred, resolve };
        waiters.push(w);
        setTimeout(() => reject(new Error(`timed out waiting for ${t}`)), ms);
      });
    },
    clear: () => (events.length = 0),
    close: () => ws.close(),
  };
}

const U = {};
let community, general, voiceCh, dm;

await step('health and meta are public', async () => {
  assert.equal((await ok(null, 'GET', '/health')).name, 'Pyre');
  const meta = await ok(null, 'GET', '/meta');
  assert.ok(meta.perms.ADMINISTRATOR && meta.permInfo.length > 10);
});

await step('register, login, validation', async () => {
  for (const name of ['luna', 'pixel', 'fox']) {
    const r = await ok(null, 'POST', '/auth/register', { username: name, password: 'hunter22', displayName: name[0].toUpperCase() + name.slice(1) });
    U[name] = { token: r.token, id: r.user.id };
  }
  await fails(409, null, 'POST', '/auth/register', { username: 'LUNA', password: 'hunter22' });
  await fails(400, null, 'POST', '/auth/register', { username: 'a b', password: 'hunter22' });
  await fails(400, null, 'POST', '/auth/register', { username: 'shorty', password: '123' });
  await fails(401, null, 'POST', '/auth/login', { username: 'luna', password: 'nope' });
  const l = await ok(null, 'POST', '/auth/login', { username: 'Luna', password: 'hunter22' });
  assert.equal(l.user.id, U.luna.id);
  await fails(401, null, 'GET', '/users/@me');
  await fails(401, 'garbage', 'GET', '/users/@me');
});

const gLuna = gateway(U.luna.token);
const gPixel = gateway(U.pixel.token);
const gFox = gateway(U.fox.token);

await step('gateway READY and invalid token', async () => {
  const ready = await gLuna.wait('READY');
  assert.equal(ready.user.username, 'luna');
  assert.deepEqual(ready.communities, []);
  await gPixel.wait('READY');
  await gFox.wait('READY');
  const badGw = gateway('nope');
  await badGw.wait('INVALID_SESSION');
});

await step('profile update reaches the user', async () => {
  const me = await ok(U.luna.token, 'PATCH', '/users/@me', { bio: 'Keeper of the flame', customStatus: 'burning bright', settings: { theme: 'ember' } });
  assert.equal(me.bio, 'Keeper of the flame');
  assert.equal(me.settings.theme, 'ember');
  await gLuna.wait('SELF_UPDATE');
  await fails(400, U.luna.token, 'PATCH', '/users/@me', { avatar: 'http://evil/x.png' });
});

await step('friend requests: send, accept, notifications, remove, block', async () => {
  assert.equal((await ok(U.luna.token, 'POST', '/relationships', { username: 'pixel' })).type, 'outgoing');
  const inc = await gPixel.wait('RELATIONSHIP_UPDATE', (d) => d.type === 'incoming');
  assert.equal(inc.user.username, 'luna');
  await gPixel.wait('NOTIFICATION_CREATE', (d) => d.type === 'friend_request');
  await fails(400, U.luna.token, 'POST', '/relationships', { username: 'luna' });
  await fails(404, U.luna.token, 'POST', '/relationships', { username: 'nobody' });
  assert.equal((await ok(U.pixel.token, 'PUT', `/relationships/${U.luna.id}`, { type: 'friend' })).type, 'friend');
  await gLuna.wait('RELATIONSHIP_UPDATE', (d) => d.type === 'friend');
  await gLuna.wait('NOTIFICATION_CREATE', (d) => d.type === 'friend_accept');
  const rels = await ok(U.luna.token, 'GET', '/relationships');
  assert.equal(rels.length, 1);
  // mutual request = instant friendship
  await ok(U.fox.token, 'POST', '/relationships', { username: 'luna' });
  assert.equal((await ok(U.luna.token, 'POST', '/relationships', { username: 'fox' })).type, 'friend');
  // block: fox blocks pixel, pixel can no longer send requests
  await ok(U.fox.token, 'PUT', `/relationships/${U.pixel.id}`, { type: 'blocked' });
  await fails(403, U.pixel.token, 'POST', '/relationships', { username: 'fox' });
  await ok(U.fox.token, 'DELETE', `/relationships/${U.pixel.id}`);
});

await step('direct messages: open, send, unread count, ack', async () => {
  dm = await ok(U.luna.token, 'POST', '/dms', { recipients: [U.pixel.id] });
  assert.equal(dm.type, 'dm');
  assert.equal(dm.recipients.length, 2);
  assert.equal((await ok(U.pixel.token, 'POST', '/dms', { recipients: [U.luna.id] })).id, dm.id, 'same DM both ways');
  const msg = await ok(U.luna.token, 'POST', `/channels/${dm.id}/messages`, { content: 'Hey! 👋', nonce: 'n1' });
  const ev = await gPixel.wait('MESSAGE_CREATE', (d) => d.message.id === msg.id);
  assert.equal(ev.message.author.username, 'luna');
  assert.equal(ev.nonce, 'n1');
  await fails(403, U.fox.token, 'GET', `/channels/${dm.id}/messages`);
  await fails(400, U.luna.token, 'POST', `/channels/${dm.id}/messages`, { content: '   ' });
  const g2 = gateway(U.pixel.token);
  const ready = await g2.wait('READY');
  assert.equal(ready.readStates[dm.id].mentions, 1);
  assert.equal(ready.dms.length, 1);
  assert.equal(ready.presences[U.luna.id], 'online');
  g2.close();
  await ok(U.pixel.token, 'POST', `/channels/${dm.id}/ack`, { messageId: msg.id });
  await gPixel.wait('MESSAGE_ACK');
});

await step('group DMs: create, add, leave', async () => {
  const group = await ok(U.luna.token, 'POST', '/dms', { recipients: [U.pixel.id, U.fox.id], name: 'Trio' });
  assert.equal(group.type, 'group');
  await gFox.wait('CHANNEL_CREATE', (d) => d.channel.id === group.id);
  await ok(U.fox.token, 'POST', `/channels/${group.id}/messages`, { content: 'hi all' });
  await ok(U.fox.token, 'DELETE', `/channels/${group.id}/recipients/@me`);
  await gFox.wait('CHANNEL_DELETE', (d) => d.id === group.id);
  await fails(403, U.fox.token, 'GET', `/channels/${group.id}/messages`);
  const upd = await gLuna.wait('CHANNEL_UPDATE', (d) => d.channel.id === group.id && d.channel.recipients.length === 2);
  assert.ok(upd);
});

await step('communities: create with defaults, discover, join, invites', async () => {
  community = await ok(U.luna.token, 'POST', '/communities', { name: 'The Ember Circle', description: 'Warm chats', isPublic: true });
  assert.equal(community.channels.length, 4);
  assert.equal(community.roles.length, 1);
  general = community.channels.find((c) => c.type === 'text');
  voiceCh = community.channels.find((c) => c.type === 'voice');
  await gLuna.wait('COMMUNITY_CREATE');
  const found = await ok(U.pixel.token, 'GET', '/discover?q=ember');
  assert.equal(found.length, 1);
  assert.equal(found[0].joined, false);
  await ok(U.pixel.token, 'POST', `/communities/${community.id}/join`);
  const add = await gLuna.wait('MEMBER_ADD', (d) => d.member.user.username === 'pixel');
  assert.equal(add.status, 'online');
  const cc = await gPixel.wait('COMMUNITY_CREATE');
  assert.equal(cc.community.presences[U.luna.id], 'online');
  await gLuna.wait('MESSAGE_CREATE', (d) => d.message.type === 'join');
  const inv = await ok(U.luna.token, 'POST', `/communities/${community.id}/invites`, { maxUses: 1 });
  const preview = await ok(U.fox.token, 'GET', `/invites/${inv.code}`);
  assert.equal(preview.community.name, 'The Ember Circle');
  assert.equal(preview.community.memberCount, 2);
  await ok(U.fox.token, 'POST', `/invites/${inv.code}`);
  await fails(404, U.fox.token, 'GET', `/invites/${inv.code}`); // used up
  await fails(404, U.fox.token, 'GET', '/invites/doesnotexist');
});

await step('permissions: members cannot manage, roles grant access, hierarchy holds', async () => {
  await fails(403, U.pixel.token, 'POST', `/communities/${community.id}/channels`, { name: 'nope' });
  await fails(403, U.pixel.token, 'PATCH', `/communities/${community.id}`, { name: 'Hijacked' });
  const mod = await ok(U.luna.token, 'POST', `/communities/${community.id}/roles`, { name: 'Flamekeeper', color: '#ff6a00', permissions: 4 | 8 | 16 | 8192, hoist: true });
  const helper = await ok(U.luna.token, 'POST', `/communities/${community.id}/roles`, { name: 'Helper', permissions: 0 });
  await gPixel.wait('ROLES_UPDATE', (d) => d.roles.length === 3);
  await ok(U.luna.token, 'PUT', `/communities/${community.id}/roles-order`, { ids: [mod.id, helper.id] });
  await ok(U.luna.token, 'PATCH', `/communities/${community.id}/members/${U.pixel.id}`, { roles: [mod.id] });
  await gPixel.wait('MEMBER_UPDATE', (d) => d.member.roles.includes(mod.id));
  await gPixel.wait('NOTIFICATION_CREATE', (d) => d.type === 'role_granted');
  const ch = await ok(U.pixel.token, 'POST', `/communities/${community.id}/channels`, { name: 'Fire Side Chat', type: 'text' });
  assert.equal(ch.name, 'fire-side-chat');
  await gFox.wait('CHANNEL_CREATE', (d) => d.channel.id === ch.id);
  // pixel (Flamekeeper) can give out Helper but not their own role, and cannot grant admin
  await ok(U.pixel.token, 'PATCH', `/communities/${community.id}/members/${U.fox.id}`, { roles: [helper.id] });
  await fails(403, U.pixel.token, 'PATCH', `/communities/${community.id}/members/${U.fox.id}`, { roles: [mod.id] });
  await fails(403, U.pixel.token, 'PATCH', `/communities/${community.id}/roles/${helper.id}`, { permissions: 1 });
  await fails(403, U.pixel.token, 'DELETE', `/communities/${community.id}/members/${U.luna.id}`); // owner
  await fails(403, U.fox.token, 'DELETE', `/communities/${community.id}/members/${U.pixel.id}`);
  await ok(U.pixel.token, 'PATCH', `/channels/${ch.id}`, { topic: 'cozy' });
  await ok(U.pixel.token, 'DELETE', `/channels/${ch.id}`);
  await gFox.wait('CHANNEL_DELETE', (d) => d.id === ch.id);
  await ok(U.fox.token, 'PATCH', `/communities/${community.id}/members/@me`, { nickname: 'Foxy' });
});

let m1;
await step('messages: send, mention, reply, edit, react, pin, save, search, delete', async () => {
  m1 = await ok(U.luna.token, 'POST', `/channels/${general.id}/messages`, { content: `Welcome <@${U.fox.id}>!` });
  assert.deepEqual(m1.mentions, [U.fox.id]);
  await gFox.wait('NOTIFICATION_CREATE', (d) => d.type === 'mention' && d.data.messageId === m1.id);
  const reply = await ok(U.pixel.token, 'POST', `/channels/${general.id}/messages`, { content: 'so warm in here', replyTo: m1.id });
  assert.equal(reply.replyTo.id, m1.id);
  await gLuna.wait('NOTIFICATION_CREATE', (d) => d.type === 'reply');
  await fails(403, U.pixel.token, 'PATCH', `/channels/${general.id}/messages/${m1.id}`, { content: 'hax' });
  const edited = await ok(U.luna.token, 'PATCH', `/channels/${general.id}/messages/${m1.id}`, { content: 'Welcome everyone!' });
  assert.ok(edited.editedAt);
  await ok(U.fox.token, 'PUT', `/channels/${general.id}/messages/${m1.id}/reactions/${encodeURIComponent('🔥')}`);
  await gLuna.wait('REACTION_ADD', (d) => d.emoji === '🔥');
  await gLuna.wait('NOTIFICATION_CREATE', (d) => d.type === 'reaction');
  await fails(403, U.fox.token, 'PUT', `/channels/${general.id}/pins/${m1.id}`);
  await ok(U.pixel.token, 'PUT', `/channels/${general.id}/pins/${m1.id}`);
  assert.equal((await ok(U.fox.token, 'GET', `/channels/${general.id}/pins`)).length, 1);
  await ok(U.fox.token, 'PUT', `/saved/${m1.id}`, { collection: 'Favorites' });
  const list = await ok(U.fox.token, 'GET', `/channels/${general.id}/messages?limit=50`);
  const got = list.find((m) => m.id === m1.id);
  assert.equal(got.saved, true);
  assert.deepEqual(got.reactions, [{ emoji: '🔥', users: [U.fox.id] }]);
  assert.ok(list.every((m, i) => i === 0 || BigInt(m.id) > BigInt(list[i - 1].id)), 'ascending order');
  const older = await ok(U.fox.token, 'GET', `/channels/${general.id}/messages?before=${reply.id}&limit=2`);
  assert.equal(older[older.length - 1].id, m1.id);
  const lib = await ok(U.fox.token, 'GET', '/library');
  assert.equal(lib.saved.length, 1);
  assert.equal(lib.saved[0].collection, 'Favorites');
  const hits = await ok(U.fox.token, 'GET', '/search?q=warm');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].channel.communityName, 'The Ember Circle');
  await ok(U.fox.token, 'DELETE', `/channels/${general.id}/messages/${m1.id}/reactions/${encodeURIComponent('🔥')}`);
  await ok(U.pixel.token, 'DELETE', `/channels/${general.id}/messages/${reply.id}`);
  await gLuna.wait('MESSAGE_DELETE', (d) => d.id === reply.id);
  await fails(403, U.fox.token, 'DELETE', `/channels/${general.id}/messages/${m1.id}`);
  await fails(400, U.luna.token, 'POST', `/channels/${voiceCh.id}/messages`, { content: 'text in voice' });
});

await step('uploads: store, attach, serve with range, block path tricks', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const up = await ok(U.luna.token, 'POST', '/upload', null, { headers: { 'Content-Type': 'image/png', 'X-Filename': encodeURIComponent('../../fl ame.png') }, body: png });
  assert.match(up.url, /^\/files\/\d+\/fl%20ame\.png$/);
  const msg = await ok(U.luna.token, 'POST', `/channels/${general.id}/messages`, { attachments: [{ ...up, width: 1, height: 1 }] });
  assert.equal(msg.attachments[0].name, 'fl ame.png');
  const file = await fetch(base + up.url);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'image/png');
  assert.equal((await file.arrayBuffer()).byteLength, png.length);
  const part = await fetch(base + up.url, { headers: { Range: 'bytes=0-3' } });
  assert.equal(part.status, 206);
  assert.equal((await part.arrayBuffer()).byteLength, 4);
  assert.equal((await fetch(base + '/files/..%2f..%2fpackage.json')).status, 403);
  await fails(400, U.luna.token, 'POST', `/channels/${general.id}/messages`, { attachments: [{ url: '/files/1/missing.png' }] });
  const html = await ok(U.luna.token, 'POST', '/upload', null, { headers: { 'Content-Type': 'text/html', 'X-Filename': 'x.html' }, body: Buffer.from('<script>1</script>') });
  const served = await fetch(base + html.url);
  assert.equal(served.headers.get('content-type'), 'application/octet-stream');
  assert.equal(served.headers.get('content-disposition'), 'attachment');
  await ok(U.luna.token, 'PATCH', '/users/@me', { avatar: up.url });
  await gPixel.wait('USER_UPDATE', (d) => d.user.avatar === up.url);
  const lib = await ok(U.pixel.token, 'GET', '/library');
  assert.equal(lib.recent.length, 1);
});

await step('typing and presence', async () => {
  await ok(U.pixel.token, 'POST', `/channels/${general.id}/typing`);
  await gLuna.wait('TYPING_START', (d) => d.userId === U.pixel.id);
  gLuna.clear();
  await ok(U.pixel.token, 'PATCH', '/users/@me', { status: 'dnd' });
  assert.equal((await gLuna.wait('PRESENCE_UPDATE', (d) => d.userId === U.pixel.id)).status, 'dnd');
  gLuna.clear();
  await ok(U.pixel.token, 'PATCH', '/users/@me', { status: 'invisible' });
  assert.equal((await gLuna.wait('PRESENCE_UPDATE', (d) => d.userId === U.pixel.id)).status, 'offline');
  await ok(U.pixel.token, 'PATCH', '/users/@me', { status: 'online' });
});

await step('voice: join, signaling relay, state, leave, DM ring', async () => {
  gLuna.send('voice.join', { channelId: voiceCh.id });
  const j1 = await gLuna.wait('VOICE_JOINED');
  assert.deepEqual(j1.peers, []);
  assert.ok(j1.iceServers.length);
  gPixel.send('voice.join', { channelId: voiceCh.id });
  const j2 = await gPixel.wait('VOICE_JOINED');
  assert.deepEqual(j2.peers, [U.luna.id]);
  await gFox.wait('VOICE_STATE_UPDATE', (d) => d.userId === U.pixel.id && d.channelId === voiceCh.id);
  gPixel.send('voice.signal', { to: U.luna.id, data: { sdp: 'offer' } });
  const sig = await gLuna.wait('VOICE_SIGNAL');
  assert.equal(sig.from, U.pixel.id);
  assert.equal(sig.data.sdp, 'offer');
  gFox.send('voice.signal', { to: U.luna.id, data: { sdp: 'intruder' } }); // not in the channel: dropped
  gLuna.send('voice.state', { mute: true, video: true });
  const st = await gPixel.wait('VOICE_STATE_UPDATE', (d) => d.userId === U.luna.id && d.mute === true);
  assert.equal(st.video, true);
  const g3 = gateway(U.fox.token);
  const ready = await g3.wait('READY');
  assert.equal(ready.voiceStates.length, 2);
  g3.close();
  gPixel.send('voice.leave');
  await gLuna.wait('VOICE_STATE_UPDATE', (d) => d.userId === U.pixel.id && d.channelId === null);
  gLuna.send('voice.join', { channelId: dm.id }); // switches channel and rings pixel
  const ring = await gPixel.wait('CALL_RING');
  assert.equal(ring.from.username, 'luna');
  gPixel.send('call.decline', { channelId: dm.id });
  await gLuna.wait('CALL_DECLINED');
  gLuna.send('voice.leave');
  gFox.send('voice.join', { channelId: dm.id });
  await gFox.wait('ERROR', (d) => d.op === 'voice.join');
  assert.ok(!gLuna.events.some((m) => m.t === 'VOICE_SIGNAL' && m.d.data.sdp === 'intruder'));
});

await step('notifications: list and mark read', async () => {
  const list = await ok(U.luna.token, 'GET', '/notifications');
  assert.ok(list.length >= 3);
  assert.ok(list.every((n) => !n.read));
  assert.equal((await ok(U.luna.token, 'POST', '/notifications/ack', { ids: [list[0].id] })).unread, list.length - 1);
  assert.equal((await ok(U.luna.token, 'POST', '/notifications/ack', { all: true })).unread, 0);
});

await step('developer portal: create a bot, add it, bot talks over REST and gateway', async () => {
  const appx = await ok(U.luna.token, 'POST', '/apps', { name: 'Ember Bot' });
  assert.ok(appx.token && appx.bot.bot);
  await ok(U.luna.token, 'POST', `/communities/${community.id}/bots`, { appId: appx.id });
  await fails(403, U.pixel.token, 'POST', `/communities/${community.id}/bots`, { appId: appx.id }); // no Manage Community
  const gBot = gateway('Bot ' + appx.token);
  const ready = await gBot.wait('READY');
  assert.equal(ready.communities.length, 1);
  const hello = await ok('Bot ' + appx.token, 'POST', `/channels/${general.id}/messages`, { content: 'beep boop' });
  assert.equal(hello.author.bot, true);
  await ok(U.fox.token, 'POST', `/channels/${general.id}/messages`, { content: '!ping' });
  const seen = await gBot.wait('MESSAGE_CREATE', (d) => d.message.content === '!ping');
  assert.equal(seen.message.author.username, 'fox');
  const { token: fresh } = await ok(U.luna.token, 'POST', `/apps/${appx.id}/token`);
  await fails(401, appx.token, 'GET', '/users/@me'); // old token revoked
  await ok(fresh, 'GET', '/users/@me');
  await fails(401, null, 'POST', '/auth/login', { username: appx.bot.username, password: '' });
  gBot.close();
  await ok(U.luna.token, 'DELETE', `/apps/${appx.id}`);
  const c = await ok(U.luna.token, 'GET', `/communities/${community.id}`);
  assert.ok(!c.members.some((m) => m.user.bot));
});

await step('moderation: kick, ban, unban; leave; delete community', async () => {
  await ok(U.pixel.token, 'DELETE', `/communities/${community.id}/members/${U.fox.id}`); // Flamekeeper kicks Helper
  await gFox.wait('COMMUNITY_DELETE', (d) => d.id === community.id);
  await fails(403, U.fox.token, 'GET', `/channels/${general.id}/messages`);
  await ok(U.fox.token, 'POST', `/communities/${community.id}/join`);
  await fails(403, U.pixel.token, 'PUT', `/communities/${community.id}/bans/${U.fox.id}`, {}); // no BAN permission
  await ok(U.luna.token, 'PUT', `/communities/${community.id}/bans/${U.fox.id}`, { reason: 'testing' });
  await fails(403, U.fox.token, 'POST', `/communities/${community.id}/join`);
  assert.equal((await ok(U.luna.token, 'GET', `/communities/${community.id}/bans`)).length, 1);
  await ok(U.luna.token, 'DELETE', `/communities/${community.id}/bans/${U.fox.id}`);
  await ok(U.fox.token, 'POST', `/communities/${community.id}/join`);
  await fails(400, U.luna.token, 'DELETE', `/communities/${community.id}/members/@me`); // owner can't leave
  await ok(U.fox.token, 'DELETE', `/communities/${community.id}/members/@me`);
  await fails(403, U.pixel.token, 'DELETE', `/communities/${community.id}`);
  await ok(U.luna.token, 'DELETE', `/communities/${community.id}`);
  await gPixel.wait('COMMUNITY_DELETE', (d) => d.id === community.id);
  await fails(404, U.luna.token, 'GET', `/communities/${community.id}`);
});

await step('logout revokes the token; going offline is broadcast', async () => {
  gLuna.clear();
  gPixel.close();
  assert.equal((await gLuna.wait('PRESENCE_UPDATE', (d) => d.userId === U.pixel.id)).status, 'offline');
  await ok(U.pixel.token, 'POST', '/auth/logout');
  await fails(401, U.pixel.token, 'GET', '/users/@me');
});

gLuna.close();
gFox.close();
await app.close();
console.log(`\n${passed} passed${process.exitCode ? ', with failures' : ''}`);
