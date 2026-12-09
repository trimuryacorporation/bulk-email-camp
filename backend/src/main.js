const path = require('node:path');
const fs = require('node:fs');
const dotenv = require('dotenv');
const backendEnv = path.resolve(__dirname, '../.env');
const projectEnv = path.resolve(__dirname, '../../.env');
dotenv.config({ path: fs.existsSync(backendEnv) ? backendEnv : projectEnv });

process.env.MONGODB_URI = (
  process.env.MONGODB_URI || process.env.MONGO_URI || process.env.MONGO_URL || ''
).trim();
if (!process.env.MONGODB_URI) {
  throw new Error('MongoDB connection string is missing. Set MONGODB_URI, MONGO_URI, or MONGO_URL in backend/.env before starting the API.');
}

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { rateLimit } = require('express-rate-limit');
const mongoose = require('mongoose');
const { connectDatabase } = require('./database');
const { router: authRouter, authenticate } = require('./auth');
const usersRouter = require('./users.controller');
const contactsRouter = require('./contacts.controller');
const campaignsRouter = require('./campaigns.controller');
const dashboardRouter = require('./dashboard.controller');
const settingsRouter = require('./settings.controller');
const inboxRouter = require('./inbox.controller');
const trackingRouter = require('./tracking.controller');
const { startCampaignScheduler } = require('./campaign-scheduler');

const app = express();
app.disable('x-powered-by');
app.get('/', (_req, res) => res.status(200).json({
  name: 'Trimurya Email Platform API',
  status: 'ok',
  health: '/api/health',
  docs: '/api/docs',
}));
app.use(helmet());
const allowedOrigins = [...new Set([
  process.env.WEB_ORIGIN,
  process.env.CLIENT_URL,
  'https://bulk-email-camp-7kou-snowy.vercel.app',
  'https://bulkemail.trimuryacorporation.in',
  'http://localhost:3000',
].filter(Boolean))];
const corsOptions = {
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error(`Origin ${origin} is not allowed by CORS.`));
  },
  credentials: true,
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  optionsSuccessStatus: 204,
};
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use(express.json({ limit: '12mb' }));
app.use(express.urlencoded({ extended: false, limit: '2kb' }));
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false }));
app.use('/api/auth', authRouter);
app.use('/api/tracking', trackingRouter);
app.get('/api/health', (_req, res) => {
  const connected = mongoose.connection.readyState === 1;
  return res.status(connected ? 200 : 503).json({ status: connected ? 'ok' : 'database-disconnected' });
});

app.use('/api', authenticate);
app.use('/api/users', usersRouter);
app.use('/api/contacts/recipient-import', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
}));
app.use('/api/contacts', contactsRouter);
app.use('/api/campaigns', campaignsRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/inbox', inboxRouter);
app.get('/api/docs', (_req, res) => res.json({
  title: 'Trimurya Email Platform API',
  version: '0.1.0',
  docs: 'OpenAPI documentation is not configured in the JavaScript build.',
}));

app.use((error, _req, res, _next) => {
  console.error(error);
  if (error?.type === 'entity.too.large') return res.status(413).json({ message: 'The request payload is too large.' });
  if (error?.code === 11000) return res.status(409).json({ message: 'A record with the same unique value already exists.' });
  if (error?.name === 'ValidationError' || error?.name === 'CastError' || error?.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'The request contains invalid data.' });
  }
  return res.status(500).json({ message: 'An unexpected server error occurred.' });
});

const port = Number(process.env.PORT || 4000);
let server;
let stopCampaignScheduler;

async function shutdown() {
  stopCampaignScheduler?.();
  if (server) server.close();
  await mongoose.disconnect();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

connectDatabase()
  .then(() => {
    stopCampaignScheduler = startCampaignScheduler();
    server = app.listen(port, '0.0.0.0', () => {
      console.log(`Trimurya API listening on port ${port}`);
    });
  })
  .catch(error => {
    console.error(`MongoDB connection failed: ${error.message}`);
    process.exitCode = 1;
  });
