const Database = require('better-sqlite3');
function initDb(file) {
  const db = new Database(file);
  db.pragma('journal_mode = WAL'); db.pragma('foreign_keys = ON');
  db.exec(`CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, customer_name TEXT, customer_phone TEXT, status TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE, original_name TEXT NOT NULL, stored_name TEXT NOT NULL, mime TEXT NOT NULL, status TEXT NOT NULL, copies INTEGER NOT NULL, color TEXT NOT NULL, duplex INTEGER NOT NULL, paper_size TEXT NOT NULL, page_range TEXT, page_count INTEGER NOT NULL, price REAL NOT NULL, error TEXT, attempts INTEGER NOT NULL DEFAULT 0, approved INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS jobs_status_created ON jobs(status,created_at); CREATE INDEX IF NOT EXISTS jobs_order ON jobs(order_id);`);
  if (!db.prepare('PRAGMA table_info(jobs)').all().some(c => c.name === 'approved')) db.exec('ALTER TABLE jobs ADD COLUMN approved INTEGER NOT NULL DEFAULT 0');
  // A process restart cannot know whether the OS accepted an in-flight print. Require owner review to avoid accidental duplicate printing.
  db.prepare("UPDATE jobs SET status='failed', error='The server restarted while this job was printing. Check the printer before using Reprint.', updated_at=? WHERE status='printing'").run(new Date().toISOString());
  const defaults = { shop_name: process.env.SHOP_NAME || 'My Print Shop', price_bw: process.env.PRICE_BW || '2', price_color: process.env.PRICE_COLOR || '10', currency: process.env.CURRENCY || 'Rs.', default_printer: process.env.DEFAULT_PRINTER || '', auto_print: process.env.AUTO_PRINT === 'false' ? 'false' : 'true' };
  const put = db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)');
  for (const [k,v] of Object.entries(defaults)) put.run(k,v);
  return db;
}
module.exports = { initDb };
