import express from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import authRoutes from './routes/auth.js';
import friendRoutes from './routes/friends.js';
import messageRoutes from './routes/messages.js';
import { cleanupOldMessages } from './db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const app = express();
const PORT = process.env.PORT || 4444;

app.use(express.json());

// Static files — web UI
app.use(express.static(join(__dirname, 'public')));

// Routes
app.use('/api', authRoutes);
app.use('/api/friends', friendRoutes);
app.use('/api', messageRoutes);

// Health check
app.get('/health', (req, res) => res.json({ ok: true }));

// Cleanup cron — every hour, delete delivered messages older than 7 days
setInterval(() => {
  try {
    const result = cleanupOldMessages();
    if (result.changes > 0) console.log(`Cleaned up ${result.changes} old messages`);
  } catch {}
}, 60 * 60 * 1000);

app.listen(PORT, () => {
  console.log(`BetterFriends relay listening on port ${PORT}`);
});

export default app;
