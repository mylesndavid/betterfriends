import { Router } from 'express';
import { createUser, getUserByHandle, getUserByTokenHash, generateToken, hashToken } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

// POST /api/register — create a new user
router.post('/register', (req, res) => {
  const { handle, display_name } = req.body;

  if (!handle || typeof handle !== 'string') {
    return res.status(400).json({ error: 'handle is required' });
  }

  const normalized = handle.startsWith('@') ? handle : `@${handle}`;

  if (!/^@[a-zA-Z0-9_]{1,32}$/.test(normalized)) {
    return res.status(400).json({ error: 'Invalid handle. Use 1-32 alphanumeric chars or underscores.' });
  }

  const existing = getUserByHandle(normalized);
  if (existing) {
    return res.status(409).json({ error: 'Handle already taken' });
  }

  const token = generateToken();
  const tokenHash = hashToken(token);

  try {
    const result = createUser(normalized, display_name || null, tokenHash);
    res.status(201).json({
      id: result.lastInsertRowid,
      handle: normalized,
      display_name: display_name || null,
      auth_token: token, // Only returned once, at registration
    });
  } catch (err) {
    res.status(500).json({ error: 'Registration failed' });
  }
});

// POST /api/login — verify token, return user info
router.post('/login', (req, res) => {
  const { handle, auth_token } = req.body;

  if (!handle || !auth_token) {
    return res.status(400).json({ error: 'handle and auth_token required' });
  }

  const normalized = handle.startsWith('@') ? handle : `@${handle}`;
  const tokenHash = hashToken(auth_token);
  const user = getUserByTokenHash(tokenHash);

  if (!user || user.handle !== normalized) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  res.json({
    id: user.id,
    handle: user.handle,
    display_name: user.display_name,
  });
});

// GET /api/me — current user profile
router.get('/me', requireAuth, (req, res) => {
  res.json({
    id: req.user.id,
    handle: req.user.handle,
    display_name: req.user.display_name,
  });
});

export default router;
