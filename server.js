require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');
const helmet = require('helmet');
const session = require('express-session');
const { rateLimit } = require('express-rate-limit');
const QRCode = require('qrcode');
const { createLogger } = require('./src/utils/logger');
const { initDb } = require('./src/db');
const { createQueue } = require('./src/queue');
const { createUploadRouter } = require('./src/routes/upload');
const { createAdminRouter } = require('./src/routes/admin');
const { ensureDir, publicConfig } = require('./src/utils/common');
const { getPrinterCapabilities } = require('./src/printer');

const ROOT = __dirname;
const DATA_DIR = process.env.QRPS_DATA_DIR || ROOT;
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const LOGS_DIR = path.join(DATA_DIR, 'logs');
const DATABASE_DIR = path.join(DATA_DIR, 'data');
for (const dir of [UPLOADS_DIR, LOGS_DIR, DATABASE_DIR]) ensureDir(dir);
const logger = createLogger(path.join(LOGS_DIR, 'app.log'));
const db = initDb(path.join(DATABASE_DIR, 'station.sqlite'));
const app = express();
const port = Number(process.env.PORT || 3000);
const sessionSecret = process.env.SESSION_SECRET || '';
const adminPassword = process.env.ADMIN_PASSWORD || '';
const maxMb = Math.max(1, Number(process.env.MAX_FILE_MB || 20));
const maxFiles = Math.min(10, Math.max(1, Number(process.env.MAX_FILES_PER_ORDER || 10)));

if (sessionSecret.length < 32 || adminPassword === 'change-me' || adminPassword === 'change-this-password' || !adminPassword) {
  const error = new Error('Set a unique ADMIN_PASSWORD and SESSION_SECRET (32+ characters) before starting.');
  logger.error(error.message);
  console.error(`Configuration error: ${error.message}`);
  db.close();
  if (require.main === module) process.exit(1);
  throw error;
}

app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : false);
const securePublicUrl = String(process.env.PUBLIC_URL || '').toLowerCase().startsWith('https://');
app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], scriptSrc: ["'self'"], imgSrc: ["'self'", 'data:'], connectSrc: ["'self'"], upgradeInsecureRequests: securePublicUrl ? [] : null } } }));
app.use(express.urlencoded({ extended: false, limit: '32kb' }));
app.use(express.json({ limit: '32kb' }));
app.use(session({ name: 'qrps.sid', secret: sessionSecret, resave: false, saveUninitialized: false, cookie: { httpOnly: true, sameSite: 'strict', secure: process.env.COOKIE_SECURE === 'true' ? 'auto' : false, maxAge: 8 * 60 * 60 * 1000 } }));
const queue = createQueue({ db, logger, uploadsDir: UPLOADS_DIR });
app.use(createUploadRouter({ db, logger, queue, uploadsDir: UPLOADS_DIR, maxMb, maxFiles }));
app.use('/admin', createAdminRouter({ db, logger, queue, uploadsDir: UPLOADS_DIR, logger, publicUrl: () => getPublicUrl(port), app, root: ROOT }));
app.use(express.static(path.join(ROOT, 'public'), { index: 'index.html', maxAge: '1h', setHeaders(res, filePath) { if (path.extname(filePath) === '.html') res.setHeader('Cache-Control', 'no-store'); } }));

app.get('/api/config', (req, res) => res.json(publicConfig(db)));
app.get('/api/printer-capabilities', async (req, res) => {
  const printer = db.prepare("SELECT value FROM settings WHERE key='default_printer'").get()?.value || '';
  res.set('Cache-Control', 'no-store').json(await getPrinterCapabilities(printer));
});
app.get('/api/orders/:id', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const order = db.prepare('SELECT id, customer_name, created_at, status FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found or expired.' });
  const jobs = db.prepare('SELECT id, original_name, status, copies, color, duplex, paper_size, page_count, price, error FROM jobs WHERE order_id = ? ORDER BY created_at').all(order.id);
  res.json({ order, jobs, config: publicConfig(db) });
});
app.get('/status/:id', (req, res) => res.sendFile(path.join(ROOT, 'public', 'status.html')));
app.get('/qr.png', async (req, res, next) => { try { res.type('png').send(await QRCode.toBuffer(getPublicUrl(port), { width: 800, margin: 2 })); } catch (e) { next(e); } });
app.get('/health', (req, res) => res.json({ ok: true }));
app.use((err, req, res, next) => {
  logger.error(`${req.method} ${req.path}: ${err.stack || err}`);
  if (res.headersSent) return next(err);
  const code = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
  res.status(code).json({ error: code === 500 ? 'The server could not complete that request. Please try again or contact the shop.' : (err.message || 'Request rejected.') });
});

function getPublicUrl(p) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  const ip = Object.values(os.networkInterfaces()).flat().find(x => x && x.family === 'IPv4' && !x.internal)?.address || '127.0.0.1';
  return `http://${ip}:${p}`;
}
const server = app.listen(port, '0.0.0.0', async () => {
  const url = getPublicUrl(port);
  try {
    await QRCode.toFile(path.join(DATABASE_DIR, 'customer-qr.png'), url, { width: 800, margin: 2 });
    logger.info(`Server started at ${url}`);
    console.log(`QR Print Station ready: ${url}\nQR image: ${path.join(DATABASE_DIR, 'customer-qr.png')}`);
  } catch (e) { logger.error(`QR initialization failed: ${e.stack || e}`); }
  queue.start();
});

const retentionMs = Math.max(1, Number(process.env.FILE_RETENTION_HOURS || 24)) * 3600000;
const cleanup = () => {
  try {
    const cutoff = Date.now() - retentionMs;
    const rows = db.prepare("SELECT id, stored_name, status FROM jobs WHERE created_at < ? AND status != 'printing'").all(new Date(cutoff).toISOString());
    const remove = db.transaction(items => { for (const item of items) { try { fs.unlinkSync(path.join(UPLOADS_DIR, item.stored_name)); } catch (e) { if (e.code !== 'ENOENT') throw e; } if (item.status === 'queued') db.prepare("UPDATE jobs SET status='failed', error='Upload expired before printing.', updated_at=? WHERE id=?").run(new Date().toISOString(), item.id); else db.prepare('DELETE FROM jobs WHERE id=?').run(item.id); } });
    remove(rows);
    db.prepare("DELETE FROM orders WHERE NOT EXISTS (SELECT 1 FROM jobs WHERE jobs.order_id=orders.id)").run();
  } catch (e) { logger.error(`Retention cleanup failed: ${e.stack || e}`); }
};
const cleanupTimer = setInterval(cleanup, 60 * 60 * 1000).unref();
function closeServer() {
  clearInterval(cleanupTimer);
  logger.info('Server shutting down');
  return new Promise(resolve => server.close(() => { db.close(); resolve(); }));
}
if (require.main === module) {
  process.on('uncaughtException', e => { logger.error(`Uncaught exception; shutting down: ${e.stack || e}`); closeServer().finally(() => process.exit(1)); });
  process.on('unhandledRejection', e => { logger.error(`Unhandled rejection; shutting down: ${e && e.stack || e}`); closeServer().finally(() => process.exit(1)); });
  process.on('SIGINT', () => closeServer().finally(() => process.exit(0)));
  process.on('SIGTERM', () => closeServer().finally(() => process.exit(0)));
}
module.exports = { app, server, db, logger, closeServer };
