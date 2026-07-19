/**
 * @fileoverview Express application entry point for the BULLZULLY backend.
 *
 * Responsibilities:
 *  - Connects to MongoDB Atlas using the URI from the .env file
 *  - Mounts the /api/game and /api/scores route handlers
 *  - Provides a /api/health ping endpoint for uptime checks
 *
 * Environment variables (set in server/.env):
 *  - MONGODB_URI  MongoDB Atlas SRV connection string (required)
 *  - PORT         TCP port to listen on (default: 3001)
 *
 * @module server
 */

require('dotenv').config();
const express   = require('express');
const mongoose  = require('mongoose');
const cors      = require('cors');
const rateLimit = require('express-rate-limit');

const app     = express();
const IS_PROD = process.env.NODE_ENV === 'production';

// =============================================================
// MIDDLEWARE
// =============================================================

/**
 * CORS — restrict to the known client origin in production.
 * Fail loudly at startup if CLIENT_URL is missing in production rather than
 * silently accepting all origins, which would expose the API to any website.
 */
if (process.env.NODE_ENV === 'production' && !process.env.CLIENT_URL) {
  console.error('ERROR: CLIENT_URL must be set in production to restrict CORS.');
  process.exit(1);
}
app.use(cors({
  origin: process.env.CLIENT_URL || '*',
  methods: ['GET', 'POST'],
  allowedHeaders: ['Content-Type'],
}));

/**
 * Rate limiting — only enforced in production.
 * In development, _saveGame() fires on every room clear (6× per zone attempt)
 * and leaderboard fetches run frequently, so the local-dev IP (127.0.0.1 via
 * the Vite proxy) would hit the 300 req/15min cap almost immediately.
 * Disabling in dev keeps testing unblocked while still protecting the live API.
 */
const NO_OP_MIDDLEWARE = (_req, _res, next) => next();

const scoreLimiter = IS_PROD
  ? rateLimit({
      windowMs: 15 * 60 * 1000,
      max:      30,
      standardHeaders: true,
      legacyHeaders:   false,
      message: { error: 'Too many score submissions — please wait before trying again.' },
    })
  : NO_OP_MIDDLEWARE;

const apiLimiter = IS_PROD
  ? rateLimit({
      windowMs: 15 * 60 * 1000,
      max:      300,
      standardHeaders: true,
      legacyHeaders:   false,
    })
  : NO_OP_MIDDLEWARE;

// Parse incoming JSON bodies so req.body is populated in route handlers.
app.use(express.json());

// =============================================================
// DATABASE CONNECTION
// =============================================================

// In production, Atlas URI is required. In development, fall back to a local
// MongoDB instance so the server can be tested without a cloud account.
const LOCAL_URI = 'mongodb://127.0.0.1:27017/bullzully';
const MONGO_URI = process.env.MONGODB_URI;

if (IS_PROD && (!MONGO_URI || MONGO_URI.includes('YOUR_USER'))) {
  console.error('ERROR: Set MONGODB_URI in server/.env before deploying to production.');
  process.exit(1);
}

const resolvedUri = (MONGO_URI && !MONGO_URI.includes('YOUR_USER'))
  ? MONGO_URI
  : LOCAL_URI;

if (resolvedUri === LOCAL_URI) {
  console.warn('⚠️  MONGODB_URI not set — connecting to local MongoDB at', LOCAL_URI);
  console.warn('   To use Atlas: add MONGODB_URI=<your_uri> to server/.env');
}

mongoose
  .connect(resolvedUri)
  .then(() => console.log('MongoDB connected:', resolvedUri === LOCAL_URI ? 'local' : 'Atlas'))
  .catch((err) => {
    console.error('MongoDB connection failed:', err.message);
    if (IS_PROD) process.exit(1);
    console.warn('Server starting without MongoDB — save/load and leaderboard will fail.');
  });

// =============================================================
// ROUTES
// =============================================================

/** Apply general rate limiter to all API routes. */
app.use('/api/', apiLimiter);

/** Save/load game state endpoints (session-keyed, upserted per player). */
app.use('/api/game', require('./routes/game'));

/** High-score submission and leaderboard retrieval. Score POST has tighter limit. */
app.use('/api/scores', scoreLimiter, require('./routes/scores'));

/**
 * Simple health-check endpoint.
 * Useful for confirming the server is reachable before the client attempts API calls.
 *
 * @route  GET /api/health
 * @returns {{ status: string, game: string }}
 */
app.get('/api/health', (_req, res) => res.json({ status: 'ok', game: 'BULLZULLY' }));

// =============================================================
// START
// =============================================================

/** Default to 3001 so it doesn't clash with the Vite dev server on 5173. */
const PORT = process.env.PORT || 3001;

app.listen(PORT, () => {
  console.log(`BULLZULLY server running on port ${PORT}`);
});
