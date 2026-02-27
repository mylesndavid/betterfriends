import { Router } from 'express';
import {
  getUserByHandle, createFriendRequest, getFriendship, getReverseFriendship,
  acceptFriendship, removeFriendship, updateTrustTier, listFriends, getPendingRequests,
} from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

const VALID_TIERS = ['inner_circle', 'friend', 'acquaintance'];

// POST /api/friends/request — send friend request
router.post('/request', (req, res) => {
  const { handle } = req.body;
  if (!handle) return res.status(400).json({ error: 'handle is required' });

  const normalized = handle.startsWith('@') ? handle : `@${handle}`;
  const friend = getUserByHandle(normalized);
  if (!friend) return res.status(404).json({ error: 'User not found' });
  if (friend.id === req.user.id) return res.status(400).json({ error: "Can't friend yourself" });

  const existing = getFriendship(req.user.id, friend.id);
  if (existing) {
    return res.status(409).json({ error: `Already ${existing.status}` });
  }

  // Check if they already sent us a request — auto-accept
  const reverse = getReverseFriendship(req.user.id, friend.id);
  if (reverse && reverse.status === 'pending') {
    acceptFriendship(req.user.id, friend.id);
    return res.json({ handle: normalized, status: 'accepted', message: 'Mutual request — auto-accepted' });
  }

  try {
    createFriendRequest(req.user.id, friend.id);
    res.status(201).json({ handle: normalized, status: 'pending' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to send request' });
  }
});

// POST /api/friends/accept — accept incoming request
router.post('/accept', (req, res) => {
  const { handle } = req.body;
  if (!handle) return res.status(400).json({ error: 'handle is required' });

  const normalized = handle.startsWith('@') ? handle : `@${handle}`;
  const friend = getUserByHandle(normalized);
  if (!friend) return res.status(404).json({ error: 'User not found' });

  const incoming = getReverseFriendship(req.user.id, friend.id);
  if (!incoming || incoming.status !== 'pending') {
    return res.status(404).json({ error: 'No pending request from this user' });
  }

  acceptFriendship(req.user.id, friend.id);
  res.json({ handle: normalized, status: 'accepted' });
});

// POST /api/friends/remove — remove friendship
router.post('/remove', (req, res) => {
  const { handle } = req.body;
  if (!handle) return res.status(400).json({ error: 'handle is required' });

  const normalized = handle.startsWith('@') ? handle : `@${handle}`;
  const friend = getUserByHandle(normalized);
  if (!friend) return res.status(404).json({ error: 'User not found' });

  removeFriendship(req.user.id, friend.id);
  res.json({ ok: true });
});

// GET /api/friends — list friends + pending requests
router.get('/', (req, res) => {
  const friends = listFriends(req.user.id);
  const pending = getPendingRequests(req.user.id);
  res.json({ friends, pending_requests: pending });
});

// PATCH /api/friends/:handle — update trust tier
router.patch('/:handle', (req, res) => {
  const { trust_tier } = req.body;
  if (!trust_tier || !VALID_TIERS.includes(trust_tier)) {
    return res.status(400).json({ error: `trust_tier must be one of: ${VALID_TIERS.join(', ')}` });
  }

  const handle = req.params.handle.startsWith('@') ? req.params.handle : `@${req.params.handle}`;
  const friend = getUserByHandle(handle);
  if (!friend) return res.status(404).json({ error: 'User not found' });

  const friendship = getFriendship(req.user.id, friend.id);
  if (!friendship || friendship.status !== 'accepted') {
    return res.status(404).json({ error: 'Not friends with this user' });
  }

  updateTrustTier(req.user.id, friend.id, trust_tier);
  res.json({ handle, trust_tier });
});

export default router;
