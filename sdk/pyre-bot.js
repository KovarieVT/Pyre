// pyre-bot: a tiny library for writing Pyre bots. Needs Node 22 or newer and nothing else.
//
//   import { PyreBot } from './pyre-bot.js';
//   const bot = new PyreBot({ token: process.env.PYRE_TOKEN, server: 'http://localhost:7979' });
//   bot.on('messageCreate', (message) => { if (message.content === '!ping') bot.reply(message, 'Pong! 🔥'); });
//   await bot.login();
//
// Create the bot and its token in Pyre: Settings → Developer → New application, then add it to a community.
import { EventEmitter } from 'node:events';

// Friendly names for the gateway events most bots care about. Every raw event is also emitted under
// its original name (MESSAGE_CREATE, MEMBER_ADD, ...) with the raw payload.
const FRIENDLY = {
  MESSAGE_CREATE: ['messageCreate', (d) => d.message],
  MESSAGE_UPDATE: ['messageUpdate', (d) => d.message],
  MESSAGE_DELETE: ['messageDelete', (d) => d],
  REACTION_ADD: ['reactionAdd', (d) => d],
  REACTION_REMOVE: ['reactionRemove', (d) => d],
  MEMBER_ADD: ['memberAdd', (d) => d],
  MEMBER_REMOVE: ['memberRemove', (d) => d],
  COMMUNITY_CREATE: ['communityCreate', (d) => d.community],
  COMMUNITY_DELETE: ['communityDelete', (d) => d],
};

export class PyreBot extends EventEmitter {
  constructor({ token, server = 'http://localhost:7979' } = {}) {
    super();
    if (!token) throw new Error('PyreBot needs a token');
    this.token = token;
    this.server = server.replace(/\/+$/, '');
    this.user = null;
    this.communities = new Map();
    this._ws = null;
    this._closed = false;
    this._retry = 0;
  }

  // Calls the REST API: bot.api('GET', '/users/@me')
  async api(method, path, body) {
    const res = await fetch(this.server + '/api' + path, {
      method,
      headers: { Authorization: 'Bot ' + this.token, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error((json && json.error) || `Request failed (${res.status})`), { status: res.status });
    return json;
  }

  // Connects to the gateway and resolves once the bot is ready. Reconnects on its own afterwards.
  login() {
    this._closed = false;
    return new Promise((resolve, reject) => {
      let settled = false;
      this.once('ready', () => {
        settled = true;
        resolve(this);
      });
      this.once('invalidToken', () => !settled && reject(new Error('Pyre rejected the bot token')));
      this._connect();
    });
  }

  logout() {
    this._closed = true;
    clearInterval(this._heartbeat);
    if (this._ws) this._ws.close();
  }

  send(channelId, content, { replyTo, attachments } = {}) {
    return this.api('POST', `/channels/${channelId}/messages`, { content, replyTo, attachments });
  }
  reply(message, content) {
    return this.send(message.channelId, content, { replyTo: message.id });
  }
  react(message, emoji) {
    return this.api('PUT', `/channels/${message.channelId}/messages/${message.id}/reactions/${encodeURIComponent(emoji)}`);
  }
  edit(message, content) {
    return this.api('PATCH', `/channels/${message.channelId}/messages/${message.id}`, { content });
  }
  delete(message) {
    return this.api('DELETE', `/channels/${message.channelId}/messages/${message.id}`);
  }
  typing(channelId) {
    return this.api('POST', `/channels/${channelId}/typing`);
  }

  _connect() {
    const ws = (this._ws = new WebSocket(this.server.replace(/^http/, 'ws') + '/gateway'));
    ws.addEventListener('open', () => {
      this._retry = 0;
      ws.send(JSON.stringify({ op: 'identify', d: { token: this.token } }));
      this._heartbeat = setInterval(() => ws.readyState === 1 && ws.send('{"op":"heartbeat"}'), 25000);
    });
    ws.addEventListener('message', (e) => {
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      this._handle(m.t, m.d);
    });
    ws.addEventListener('close', () => {
      clearInterval(this._heartbeat);
      if (this._closed) return;
      this.emit('disconnect');
      this._retry = Math.min(this._retry + 1, 6);
      setTimeout(() => !this._closed && this._connect(), 500 * 2 ** this._retry);
    });
    ws.addEventListener('error', () => {});
  }

  _handle(type, data) {
    if (type === 'READY') {
      this.user = data.user;
      this.communities = new Map(data.communities.map((c) => [c.id, c]));
      this.emit('ready', this);
    } else if (type === 'INVALID_SESSION') {
      this._closed = true;
      this.emit('invalidToken');
    } else if (type === 'COMMUNITY_CREATE') this.communities.set(data.community.id, data.community);
    else if (type === 'COMMUNITY_DELETE') this.communities.delete(data.id);
    this.emit(type, data);
    const friendly = FRIENDLY[type];
    if (!friendly) return;
    const payload = friendly[1](data);
    // Bots ignore their own messages by default so they can't answer themselves in a loop.
    if (type === 'MESSAGE_CREATE' && this.user && payload.author.id === this.user.id) return;
    this.emit(friendly[0], payload);
  }
}
