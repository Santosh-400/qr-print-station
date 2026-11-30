const fs = require('fs');
function createLogger(file) {
  function write(level, message) {
    const line = `${new Date().toISOString()} [${level}] ${String(message).replace(/[\r\n]+/g, ' ')}\n`;
    try { fs.appendFileSync(file, line, 'utf8'); } catch (_) { /* logging must not crash request handling */ }
    if (level === 'ERROR') console.error(line.trim());
  }
  return { info: m => write('INFO', m), warn: m => write('WARN', m), error: m => write('ERROR', m) };
}
module.exports = { createLogger };
