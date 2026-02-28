import Database from 'better-sqlite3';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import crypto from 'node:crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '..', 'data');
mkdirSync(dataDir, { recursive: true });

const db = new Database(join(dataDir, 'betterfriends.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Schema
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    handle TEXT UNIQUE NOT NULL,
    display_name TEXT,
    auth_token_hash TEXT UNIQUE NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS friends (
    id INTEGER PRIMARY KEY,
    user_id INTEGER REFERENCES users(id),
    friend_id INTEGER REFERENCES users(id),
    status TEXT DEFAULT 'pending',
    trust_tier TEXT DEFAULT 'friend',
    agent_enabled INTEGER DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now')),
    UNIQUE(user_id, friend_id)
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY,
    from_id INTEGER REFERENCES users(id),
    to_id INTEGER REFERENCES users(id),
    type TEXT DEFAULT 'message',
    content TEXT NOT NULL,
    metadata TEXT,
    delivered INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_messages_to_delivered ON messages(to_id, delivered);
  CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at);
  CREATE INDEX IF NOT EXISTS idx_friends_user ON friends(user_id);
  CREATE INDEX IF NOT EXISTS idx_friends_friend ON friends(friend_id);
`);

// Migration: add agent_enabled column if missing
try {
  db.exec(`ALTER TABLE friends ADD COLUMN agent_enabled INTEGER DEFAULT 1`);
} catch { /* column already exists */ }

// Token helpers
export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

// User queries
export function createUser(handle, displayName, tokenHash) {
  return db.prepare(
    'INSERT INTO users (handle, display_name, auth_token_hash) VALUES (?, ?, ?)'
  ).run(handle, displayName, tokenHash);
}

export function getUserByTokenHash(tokenHash) {
  return db.prepare('SELECT * FROM users WHERE auth_token_hash = ?').get(tokenHash);
}

export function getUserByHandle(handle) {
  return db.prepare('SELECT * FROM users WHERE handle = ?').get(handle);
}

// Friend queries
export function createFriendRequest(userId, friendId) {
  return db.prepare(
    'INSERT INTO friends (user_id, friend_id, status) VALUES (?, ?, ?)'
  ).run(userId, friendId, 'pending');
}

export function getFriendship(userId, friendId) {
  return db.prepare(
    'SELECT * FROM friends WHERE user_id = ? AND friend_id = ?'
  ).get(userId, friendId);
}

export function getReverseFriendship(userId, friendId) {
  return db.prepare(
    'SELECT * FROM friends WHERE user_id = ? AND friend_id = ?'
  ).get(friendId, userId);
}

export function acceptFriendship(userId, friendId) {
  // Update the incoming request
  db.prepare(
    "UPDATE friends SET status = 'accepted' WHERE user_id = ? AND friend_id = ?"
  ).run(friendId, userId);
  // Create reciprocal entry
  db.prepare(
    "INSERT OR REPLACE INTO friends (user_id, friend_id, status, trust_tier) VALUES (?, ?, 'accepted', 'friend')"
  ).run(userId, friendId);
}

export function removeFriendship(userId, friendId) {
  db.prepare('DELETE FROM friends WHERE user_id = ? AND friend_id = ?').run(userId, friendId);
  db.prepare('DELETE FROM friends WHERE user_id = ? AND friend_id = ?').run(friendId, userId);
}

export function updateTrustTier(userId, friendId, tier) {
  return db.prepare(
    'UPDATE friends SET trust_tier = ? WHERE user_id = ? AND friend_id = ?'
  ).run(tier, userId, friendId);
}

export function listFriends(userId) {
  return db.prepare(`
    SELECT u.handle, u.display_name, f.status, f.trust_tier, f.agent_enabled
    FROM friends f
    JOIN users u ON u.id = f.friend_id
    WHERE f.user_id = ?
    ORDER BY f.created_at DESC
  `).all(userId);
}

export function updateAgentEnabled(userId, friendId, enabled) {
  return db.prepare(
    'UPDATE friends SET agent_enabled = ? WHERE user_id = ? AND friend_id = ?'
  ).run(enabled ? 1 : 0, userId, friendId);
}

export function getPendingRequests(userId) {
  return db.prepare(`
    SELECT u.handle, u.display_name, f.created_at
    FROM friends f
    JOIN users u ON u.id = f.user_id
    WHERE f.friend_id = ? AND f.status = 'pending'
    ORDER BY f.created_at DESC
  `).all(userId);
}

export function areFriends(userId, friendId) {
  const row = db.prepare(
    "SELECT id FROM friends WHERE user_id = ? AND friend_id = ? AND status = 'accepted'"
  ).get(userId, friendId);
  return !!row;
}

// Message queries
export function insertMessage(fromId, toId, type, content, metadata) {
  return db.prepare(
    'INSERT INTO messages (from_id, to_id, type, content, metadata) VALUES (?, ?, ?, ?, ?)'
  ).run(fromId, toId, type, content, metadata ? JSON.stringify(metadata) : null);
}

export function getUndeliveredMessages(userId, sinceId = 0, limit = 50) {
  return db.prepare(`
    SELECT m.*, u.handle AS from_handle, u.display_name AS from_display_name
    FROM messages m
    JOIN users u ON u.id = m.from_id
    WHERE m.to_id = ? AND m.id > ? AND m.delivered = 0
    ORDER BY m.id ASC
    LIMIT ?
  `).all(userId, sinceId, limit);
}

export function markDelivered(ids, userId) {
  if (!ids.length) return;
  const placeholders = ids.map(() => '?').join(',');
  db.prepare(
    `UPDATE messages SET delivered = 1 WHERE id IN (${placeholders}) AND to_id = ?`
  ).run(...ids, userId);
}

// Cleanup: delete delivered messages older than 7 days
export function cleanupOldMessages() {
  return db.prepare(
    "DELETE FROM messages WHERE delivered = 1 AND created_at < datetime('now', '-7 days')"
  ).run();
}

// Rate limiting check (in-memory, resets on restart — good enough for small scale)
const rateLimits = new Map();

export function checkRateLimit(userId, maxPerMinute = 60) {
  const now = Date.now();
  const window = 60_000;
  let entries = rateLimits.get(userId) || [];
  entries = entries.filter(t => now - t < window);
  if (entries.length >= maxPerMinute) return false;
  entries.push(now);
  rateLimits.set(userId, entries);
  return true;
}

export default db;
