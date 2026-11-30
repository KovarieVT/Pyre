// Pyre server: SQLite storage (node:sqlite, no native modules to install).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, display_name TEXT NOT NULL,
  pass_hash TEXT, pass_salt TEXT, avatar TEXT, banner TEXT, bio TEXT DEFAULT '',
  status TEXT DEFAULT 'online', custom_status TEXT DEFAULT '', bot INTEGER DEFAULT 0, owner_id TEXT,
  settings TEXT DEFAULT '{}', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS relationships (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  other_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (user_id, other_id)
);
CREATE TABLE IF NOT EXISTS communities (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT, banner TEXT, description TEXT DEFAULT '',
  owner_id TEXT NOT NULL, is_public INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
  community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  nickname TEXT, joined_at INTEGER NOT NULL, PRIMARY KEY (community_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_members_user ON members(user_id);
CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY, community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  name TEXT NOT NULL, color TEXT, permissions INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL DEFAULT 0,
  hoist INTEGER DEFAULT 0, mentionable INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS member_roles (
  community_id TEXT NOT NULL, user_id TEXT NOT NULL,
  role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE, PRIMARY KEY (community_id, user_id, role_id)
);
CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY, community_id TEXT REFERENCES communities(id) ON DELETE CASCADE,
  type TEXT NOT NULL, name TEXT, topic TEXT DEFAULT '', position INTEGER DEFAULT 0, parent_id TEXT,
  owner_id TEXT, icon TEXT, last_message_id TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_channels_community ON channels(community_id);
CREATE TABLE IF NOT EXISTS channel_recipients (
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (channel_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_recipients_user ON channel_recipients(user_id);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', type TEXT NOT NULL DEFAULT 'default',
  reply_to TEXT, attachments TEXT DEFAULT '[]', mentions TEXT DEFAULT '[]',
  pinned INTEGER DEFAULT 0, edited_at INTEGER, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel_id, CAST(id AS INTEGER));
CREATE TABLE IF NOT EXISTS reactions (
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL, emoji TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (message_id, user_id, emoji)
);
CREATE TABLE IF NOT EXISTS read_states (
  user_id TEXT NOT NULL, channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  last_read_id TEXT, mention_count INTEGER DEFAULT 0, PRIMARY KEY (user_id, channel_id)
);
CREATE TABLE IF NOT EXISTS invites (
  code TEXT PRIMARY KEY, community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  creator_id TEXT NOT NULL, uses INTEGER DEFAULT 0, max_uses INTEGER DEFAULT 0, expires_at INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS bans (
  community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL, reason TEXT DEFAULT '', created_at INTEGER NOT NULL, PRIMARY KEY (community_id, user_id)
);
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}', read INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at);
CREATE TABLE IF NOT EXISTS saved (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  collection TEXT DEFAULT '', created_at INTEGER NOT NULL, PRIMARY KEY (user_id, message_id)
);
CREATE TABLE IF NOT EXISTS apps (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, description TEXT DEFAULT '', bot_user_id TEXT NOT NULL, created_at INTEGER NOT NULL
);
`;

// Time-sortable ids (like Discord's snowflakes): milliseconds since 2025-01-01, then a counter.
const EPOCH = 1735689600000n;
let lastMs = 0n;
let seq = 0n;
export function newId() {
  let ms = BigInt(Date.now()) - EPOCH;
  if (ms <= lastMs) {
    ms = lastMs;
    seq = (seq + 1n) & 0xfffn;
    if (seq === 0n) ms = lastMs + 1n;
  } else {
    seq = 0n;
  }
  lastMs = ms;
  return ((ms << 22n) | seq).toString();
}

export function openDb(dataDir) {
  const memory = dataDir === ':memory:';
  if (!memory) fs.mkdirSync(dataDir, { recursive: true });
  const file = memory ? ':memory:' : path.join(dataDir, 'pyre.db');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;');
  db.exec(SCHEMA);
  const cache = new Map();
  const prep = (sql) => {
    let st = cache.get(sql);
    if (!st) {
      st = db.prepare(sql);
      cache.set(sql, st);
    }
    return st;
  };
  const q = {
    get: (sql, ...p) => prep(sql).get(...p),
    all: (sql, ...p) => prep(sql).all(...p),
    run: (sql, ...p) => prep(sql).run(...p),
  };
  const tx = (fn) => {
    db.exec('BEGIN');
    try {
      const out = fn();
      db.exec('COMMIT');
      return out;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
  return { db, q, tx };
}
