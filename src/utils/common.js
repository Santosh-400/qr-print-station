const fs = require('fs');
function ensureDir(p) { fs.mkdirSync(p, { recursive: true }); }
function publicConfig(db) {
  const s = Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map(x => [x.key, x.value]));
  return { shopName: s.shop_name || 'My Print Shop', currency: s.currency || 'Rs.', priceBw: Number(s.price_bw || 2), priceColor: Number(s.price_color || 10), maxFileMb: Math.max(1, Number(process.env.MAX_FILE_MB || 20)), maxFiles: Math.min(10, Math.max(1, Number(process.env.MAX_FILES_PER_ORDER || 10))) };
}
function safeName(name) { return String(name || 'upload').replace(/[\\/\0-\x1f\x7f]/g, '_').slice(0, 180); }
module.exports = { ensureDir, publicConfig, safeName };
