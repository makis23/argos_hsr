// apps/server/src/index.ts
import express, { Express } from 'express';
import cors from 'cors';
import session from 'express-session';
import passport from './config/passport';
import { authRoutes } from './routes/auth';
import router from './routes';
import env from './config/env';
import cookieParser from 'cookie-parser';
import { sessionService } from './services/sessionService';
import helmet from 'helmet';
import { argosPool } from './config/database';
import path from 'path';
import fs from 'fs';

import { googleAdsApiService } from './services/googleAdsService';
import { initializeLocalCronScheduler } from './jobs/utils/localCronScheduler';
import { log } from './utils/log';

const app: Express = express();

interface HealthCheck {
  uptime: number;
  timestamp: number;
  status: string;
  database: string;
}

// Ensure uploads directory exists
if (!fs.existsSync(env.UPLOADS_DIR)) {
  fs.mkdirSync(env.UPLOADS_DIR, { recursive: true });
}

// Basic security headers
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: "cross-origin" }
}));

// CORS Setup
//
// /api/shopify/* manages its own CORS in
// modules/dev-tools/test-api-calls/shopify-api/cors.ts so the Shopify routes
// can have a stricter origin allowlist than the rest of the API. Every other
// path uses the global config below — unchanged from before this carve-out.
const globalCors = cors({
  origin: env.NODE_ENV === 'development' ? 'http://localhost:3000' : env.CORS_ORIGIN,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Cookie'],
  exposedHeaders: ['Set-Cookie'],
});
app.use((req, res, next) => {
  if (req.path.startsWith('/api/shopify')) return next();
  return globalCors(req, res, next);
});

// Body parsers with increased limits
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use(cookieParser());

// Create MySQL session store
const MySQLStore = require('express-mysql-session')(session);

// In production, create a specific pool for the session store
let connection = null;
if (process.env.NODE_ENV === 'production') {
  const mysql = require('mysql2/promise');
  connection = mysql.createPool({
    socketPath: `/cloudsql/${env.ARGOS_DB_HOST.replace('/cloudsql/', '')}`,
    user: env.ARGOS_DB_USER,
    password: env.ARGOS_DB_PASSWORD,
    database: env.ARGOS_DB_NAME,
    waitForConnections: true,
    connectionLimit: 10
  });
}

// Configure session store options
const storeOptions = {
  schema: {
    tableName: 'sessions',
    columnNames: {
      session_id: 'session_id',
      expires: 'expires',
      data: 'data'
    }
  },
  clearExpired: true,
  checkExpirationInterval: 15 * 60 * 1000, // 15 minutes
  expiration: 24 * 60 * 60 * 1000, // Extended to 24 hours
  createDatabaseTable: true,
  // Increase connection limit for improved concurrency with streaming
  connectionLimit: 15
};

// Create store with or without connection
const sessionStore = connection 
  ? new MySQLStore(storeOptions, connection)
  : new MySQLStore(storeOptions, argosPool);

// Initialize server function to handle async operations
async function initializeServer() {
  try {
   
    // initializeStoreInventoryJob();
    
    // Session configuration with MySQL store
    app.use(session({
      secret: env.SESSION_SECRET,
      resave: false,
      saveUninitialized: false,
      name: 'argos.sid',
      store: sessionStore,
      cookie: {
        secure: env.NODE_ENV === 'production',
        httpOnly: true,
        sameSite: env.NODE_ENV === 'development' ? 'lax' : 'strict',
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      },
      proxy: env.NODE_ENV === 'production',
    }));

    // Passport initialization
    app.use(passport.initialize());
    app.use(passport.session());

    // Serve static files
    app.use(express.static('static'));

    // API routes
    app.use('/auth', authRoutes);
    app.use('/api', router);

    // 404 Handler
    app.use((req, res, next) => {
      log.info('server', '404 for path:', req.path);
      if (req.path.startsWith('/api') || req.path.startsWith('/auth')) {
        res.status(404).json({ success: false, error: 'Not found' });
      } else {
        res.status(404).send('Not Found');
      }
    });

    // Start server
    app.listen(env.PORT, () => {
      log.info('server', `Server running on port ${env.PORT}`);
      log.info('server', 'Environment:', env.NODE_ENV);
      log.info('server', 'Current directory:', process.cwd());
      log.info('server', 'Sessions will be stored in MySQL database');
      
      // Initialize local cron scheduler for development
      initializeLocalCronScheduler();
    }).on('error', (err) => {
      log.error('server', 'Server failed to start:', err);
    });
    
    // Pre-initialize Google Ads API service
    googleAdsApiService.initializeConnection()
      .then(() => {
        log.info('server', 'Google Ads API service pre-initialized');
      })
      .catch(error => {
        log.error('server', 'Failed to pre-initialize Google Ads API service:', error);
      });
      
  } catch (err) {
    log.error('server', 'Failed to initialize server:', err);
    process.exit(1);
  }
}

// Health check endpoints
app.get('/_ah/start', (req, res) => {
  log.info('server', 'App Engine start request received');
  res.status(200).send('App is starting');
});

app.get('/_ah/warmup', (req, res) => {
  res.status(200).send('OK');
});

app.get('/health', async (req, res) => {
  const health: HealthCheck = {
    uptime: process.uptime(),
    timestamp: Date.now(),
    status: 'OK',
    database: 'Unknown'
  };

  try {
    await argosPool.query('SELECT 1');
    health.database = 'Connected';
  } catch (error) {
    health.database = 'Disconnected';
  }

  res.status(200).json(health);
});

// Debug route to check env variables (development only)
app.get('/debug/env', (req, res) => {
  if (env.NODE_ENV === 'development') {
    res.json({
      NODE_ENV: env.NODE_ENV,
      DB_HOST: env.ARGOS_DB_HOST,
      DB_USER: Boolean(env.ARGOS_DB_USER), 
      DB_PASSWORD: Boolean(env.ARGOS_DB_PASSWORD), 
      DB_NAME: env.ARGOS_DB_NAME,
      DB_PORT: env.ARGOS_DB_PORT,
    });
  } else {
    res.status(403).send('Debug endpoints disabled in production');
  }
});

// Root route handler   
app.get('/', (req, res) => {
  res.status(200).send('Argos API Server');
});

// Global error handler
app.use((err: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
  log.error('server', 'Unhandled error:', err);
  res.status(500).json({ 
    success: false, 
    error: env.NODE_ENV === 'production' ? 'Internal server error' : err.message,
    stack: env.NODE_ENV === 'development' ? err.stack : undefined 
  });
});

// Global error handlers
process.on('unhandledRejection', (reason, promise) => {
  log.error('server', 'Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('uncaughtException', (error) => {
  log.error('server', 'Uncaught Exception:', error);
  process.exit(1);
});

// Initialize the server
initializeServer().catch(err => {
  log.error('server', 'Failed to initialize server:', err);
  process.exit(1);
});

export default app;