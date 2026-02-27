import { Router } from 'express';
import {
  getUserByHandle, areFriends, insertMessage, getUndeliveredMessages,
  markDelivered, checkRateLimit,
} from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

// Waiters for long-polling: Map<userId, { resolve, timer }>
const waiters = new Map();

function notifyWaiter(userId) {
  const waiter = waiters.get(userId);
  if (waiter) {
    clearTimeout(waiter.timer);
    waiters.delete(userId);
    waiter.resolve();
  }
}

// POST /api/send — send message to a friend
router.post('/send', (req, res) => {
  const { to, content, type, metadata } = req.body;

  if (!to || !content) {
    return res.status(400).json({ error: 'to and content are required' });
  }

  const validTypes = ['message', 'query', 'status_request', 'status_response'];
  const msgType = type || 'message';
  if (!validTypes.includes(msgType)) {
    return res.status(400).json({ error: `type must be one of: ${validTypes.join(', ')}` });
  }

  if (!checkRateLimit(req.user.id)) {
    return res.status(429).json({ error: 'Rate limit exceeded (60 messages/minute)' });
  }

  const normalized = to.startsWith('@') ? to : `@${to}`;
  const recipient = getUserByHandle(normalized);
  if (!recipient) return res.status(404).json({ error: 'User not found' });

  if (!areFriends(req.user.id, recipient.id)) {
    return res.status(403).json({ error: 'You must be friends to send messages' });
  }

  try {
    const result = insertMessage(req.user.id, recipient.id, msgType, content, metadata);
    notifyWaiter(recipient.id);
    res.status(201).json({ message_id: result.lastInsertRowid });
  } catch (err) {
    res.status(500).json({ error: 'Failed to send message' });
  }
});

// GET /api/messages — long-poll for new messages
router.get('/messages', async (req, res) => {
  const sinceId = parseInt(req.query.since) || 0;
  const limit = Math.min(parseInt(req.query.limit) || 50, 100);
  const timeout = Math.min(parseInt(req.query.timeout) || 30000, 30000);

  // Check for existing messages first
  let messages = getUndeliveredMessages(req.user.id, sinceId, limit);
  if (messages.length > 0) {
    return res.json({ messages: formatMessages(messages) });
  }

  // Long-poll: wait for new messages or timeout
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, timeout);
      // Clean up any existing waiter for this user
      const existing = waiters.get(req.user.id);
      if (existing) {
        clearTimeout(existing.timer);
        existing.resolve();
      }
      waiters.set(req.user.id, { resolve, timer });

      // Clean up on client disconnect
      req.on('close', () => {
        const w = waiters.get(req.user.id);
        if (w && w.timer === timer) {
          clearTimeout(timer);
          waiters.delete(req.user.id);
        }
        reject(new Error('disconnected'));
      });
    });
  } catch {
    // Client disconnected
    if (!res.headersSent) res.status(499).end();
    return;
  }

  messages = getUndeliveredMessages(req.user.id, sinceId, limit);
  res.json({ messages: formatMessages(messages) });
});

// POST /api/messages/ack — acknowledge delivered messages
router.post('/messages/ack', (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: 'ids array is required' });
  }

  markDelivered(ids.map(Number), req.user.id);
  res.json({ ok: true });
});

function formatMessages(messages) {
  return messages.map(m => ({
    id: m.id,
    from: m.from_handle,
    from_display_name: m.from_display_name,
    type: m.type,
    content: m.content,
    metadata: m.metadata ? JSON.parse(m.metadata) : null,
    created_at: m.created_at,
  }));
}

export default router;
