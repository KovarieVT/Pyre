// Fills a Pyre server with demo people, communities and conversations (handy for screenshots and testing).
//   node tools/seed-demo.mjs [http://localhost:7979]
// Every demo account uses the password "hunter22". Sign in as LunaNova to see the result.
const base = (process.argv[2] || 'http://localhost:7979').replace(/\/$/, '');
const call = async (token, method, path, body) => {
  const res = await fetch(base + '/api' + path, { method, headers: { ...(token ? { Authorization: token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path}: ${json.error || res.status}`);
  return json;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const U = {};
for (const name of ['LunaNova', 'PixelDream', 'CoffeeBean', 'ShadowFox', 'NovaRae', 'DreamerKai', 'Aria', 'Rex']) {
  const r = await call(null, 'POST', '/auth/register', { username: name, password: 'hunter22', displayName: name })
    .catch(() => call(null, 'POST', '/auth/login', { username: name, password: 'hunter22' }));
  U[name] = { token: r.token, id: r.user.id };
}
const L = U.LunaNova;
const say = (who, channelId, content, extra = {}) => call(U[who].token, 'POST', `/channels/${channelId}/messages`, { content, ...extra });

// friends
for (const name of ['PixelDream', 'CoffeeBean', 'ShadowFox', 'NovaRae', 'Aria', 'Rex']) {
  await call(L.token, 'POST', '/relationships', { userId: U[name].id }).catch(() => {});
  await call(U[name].token, 'PUT', `/relationships/${L.id}`, { type: 'friend' }).catch(() => {});
}
await call(U.PixelDream.token, 'PATCH', '/users/@me', { customStatus: 'Just finished a game', bio: 'Pixel artist. Night owl. Will trade sprites for snacks.' });
await call(U.ShadowFox.token, 'PATCH', '/users/@me', { status: 'dnd' });
await call(L.token, 'PATCH', '/users/@me', { bio: 'Keeper of the flame 🔥' });

// communities
const C = {};
for (const [name, description, owner] of [
  ['The Ember Circle', 'The main hangout. Pull up a seat by the fire.', 'LunaNova'], ['Game Central', 'Co-op nights, LFG and patch-note arguments.', 'Rex'],
  ['Art & Vibes', 'Share what you are making.', 'LunaNova'], ['Chill Zone', 'Low volume, good company.', 'LunaNova'], ['Movie Nights', 'Weekly watch parties.', 'LunaNova'],
  ['Music Lounge', 'Playlists, listening parties and new finds.', 'LunaNova'], ['Study Squad', 'Body doubling and focus rooms.', 'LunaNova'], ['Fitness Fuel', 'Check-ins and PRs.', 'LunaNova'],
]) {
  C[name] = await call(U[owner].token, 'POST', '/communities', { name, description, isPublic: true });
  if (owner !== 'LunaNova') await call(L.token, 'POST', `/communities/${C[name].id}/join`);
}
const ember = C['The Ember Circle'];
const general = ember.channels.find((c) => c.type === 'text');
for (const name of ['PixelDream', 'CoffeeBean', 'ShadowFox', 'NovaRae', 'Aria']) await call(U[name].token, 'POST', `/communities/${ember.id}/join`);
const keeper = await call(L.token, 'POST', `/communities/${ember.id}/roles`, { name: 'Flamekeeper', color: '#ff7a1f', hoist: true, permissions: 4 | 16 | 8192 });
const member = await call(L.token, 'POST', `/communities/${ember.id}/roles`, { name: 'Ember Member', color: '#ffc21a', permissions: 0 });
await call(L.token, 'PATCH', `/communities/${ember.id}/members/${U.Aria.id}`, { roles: [keeper.id] });
await call(L.token, 'PATCH', `/communities/${ember.id}/members/${U.PixelDream.id}`, { roles: [member.id] });
await call(L.token, 'POST', `/communities/${ember.id}/channels`, { name: 'announcements', type: 'text', parentId: general.parentId, topic: 'News from the circle' });
await call(L.token, 'POST', `/communities/${ember.id}/channels`, { name: 'screenshots', type: 'text', parentId: general.parentId });
const m1 = await say('LunaNova', general.id, 'Welcome to **The Ember Circle**! Grab a seat by the fire 🔥');
await say('Aria', general.id, 'W update! The new roles look great.');
await say('CoffeeBean', general.id, 'Sounds good! 😊', { replyTo: m1.id });
await call(U.ShadowFox.token, 'PUT', `/channels/${general.id}/messages/${m1.id}/reactions/${encodeURIComponent('❤️')}`);
await say('PixelDream', general.id, `<@${L.id}> are you joining tonight?`);
const gc = C['Game Central'];
const gcRole = await call(U.Rex.token, 'POST', `/communities/${gc.id}/roles`, { name: 'Squad Lead', color: '#4da3ff', permissions: 0 });
await call(U.Rex.token, 'PATCH', `/communities/${gc.id}/members/${L.id}`, { roles: [gcRole.id] });
await say('Rex', gc.channels.find((c) => c.type === 'text').id, "Best co-op games? Who's down tonight?");

// direct messages (oldest conversation first, so the list sorts like a real inbox)
const dm = async (a, others, name) => call(U[a].token, 'POST', '/dms', { recipients: others.map((n) => U[n].id), name });
const g1 = await dm('LunaNova', ['Aria', 'CoffeeBean'], 'Chill Zone');
await say('LunaNova', g1.id, 'Good vibes ✨');
await wait(5);
const g2 = await dm('LunaNova', ['Rex', 'ShadowFox'], 'Game Central');
await say('Rex', g2.id, "Who's down?");
const g3 = await dm('LunaNova', ['Aria', 'PixelDream'], 'The Ember Circle');
await say('Aria', g3.id, 'W update!');
await say('LunaNova', (await dm('LunaNova', ['NovaRae'])).id, 'Sent you the playlist!');
await say('NovaRae', (await dm('LunaNova', ['NovaRae'])).id, 'Thanks! ♡');
await say('LunaNova', (await dm('LunaNova', ['ShadowFox'])).id, "Let's play later?");
await say('CoffeeBean', (await dm('LunaNova', ['CoffeeBean'])).id, 'Alright, see you there!');
const px = await dm('LunaNova', ['PixelDream']);
await say('PixelDream', px.id, 'Hey! 👋');
await say('LunaNova', px.id, "Hey! How's it going? 🔥");
await say('PixelDream', px.id, 'Pretty good! Just finished a game.\nYou?');
await say('LunaNova', px.id, "Nice! I'm just chilling. Wanna play later?");
const last = await say('PixelDream', px.id, 'Sounds good!');
await call(L.token, 'PUT', `/channels/${px.id}/messages/${last.id}/reactions/${encodeURIComponent('❤️')}`);
await call(U.DreamerKai.token, 'POST', '/relationships', { userId: L.id });
console.log(`Seeded ${base}. Sign in as LunaNova / hunter22`);
