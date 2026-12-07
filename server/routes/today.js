import express from 'express';
import { authenticateToken } from '../middleware/auth.js';
import { getTodaySummary } from '../services/todayService.js';

const router = express.Router();

export { getTodaySummary };

/**
 * GET /api/today
 * Unified view for user's day backed by shared getTodaySummary().
 */
router.get('/today', authenticateToken, async (req, res) => {
  try {
    const summary = await getTodaySummary(req.user.id, new Date());
    return res.json(summary);
  } catch (err) {
    console.error('Error fetching today summary:', err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
});

export default router;
