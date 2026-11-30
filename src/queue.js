const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { PDFDocument } = require('pdf-lib');
const { printFile } = require('./printer');
const PAPER = { A4: [595.28,841.89], A3: [841.89,1190.55], Letter: [612,792], Legal: [612,1008] };
function createQueue({ db, logger, uploadsDir }) {
  let running = false, started = false;
  const setting = k => db.prepare('SELECT value FROM settings WHERE key=?').get(k)?.value;
  function updateOrder(orderId) {
    const rows = db.prepare('SELECT status FROM jobs WHERE order_id=?').all(orderId);
    const status = rows.some(x => x.status === 'printing') ? 'printing' : rows.every(x => x.status === 'done') ? 'done' : rows.some(x => x.status === 'queued') ? 'queued' : rows.some(x => x.status === 'failed') ? 'failed' : 'cancelled';
    db.prepare('UPDATE orders SET status=? WHERE id=?').run(status, orderId);
  }
  async function asPdf(job, inputPath) {
    if (job.mime === 'application/pdf') return { file: inputPath, temporary: false };
    const dims = PAPER[job.paper_size] || PAPER.A4;
    const pdf = await PDFDocument.create();
    const imageBytes = await sharp(inputPath).rotate().resize({ width: 3500, height: 5000, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
    const image = await pdf.embedPng(imageBytes);
    const page = pdf.addPage(dims);
    const margin = 28, scale = Math.min((dims[0]-2*margin)/image.width, (dims[1]-2*margin)/image.height);
    const w = image.width*scale, h=image.height*scale;
    page.drawImage(image,{x:(dims[0]-w)/2,y:(dims[1]-h)/2,width:w,height:h});
    const out = path.join(uploadsDir, `${job.id}.print.pdf`);
    await fs.promises.writeFile(out, await pdf.save());
    return { file: out, temporary: true };
  }
  async function pump() {
    if (running || !started) return;
    running = true;
    try {
      while (true) {
        const auto = setting('auto_print') !== 'false';
        const job = db.prepare("SELECT jobs.*, orders.id AS oid FROM jobs JOIN orders ON orders.id=jobs.order_id WHERE jobs.status='queued' AND (? OR jobs.approved=1) ORDER BY jobs.created_at, jobs.rowid LIMIT 1").get(auto ? 1 : 0);
        if (!job) break;
        const now = new Date().toISOString();
        db.prepare("UPDATE jobs SET status='printing',updated_at=?,error=NULL WHERE id=?").run(now, job.id);
        updateOrder(job.oid);
        logger.info(`Printing job ${job.id} (${job.original_name})`);
        let converted;
        try {
          const src = path.join(uploadsDir, job.stored_name);
          converted = await asPdf(job, src);
          const printer = setting('default_printer') || process.env.DEFAULT_PRINTER || '';
          await printFile(converted.file, job, printer);
          db.prepare("UPDATE jobs SET status='done',updated_at=?,error=NULL WHERE id=?").run(new Date().toISOString(), job.id);
          logger.info(`Job ${job.id} submitted to printer successfully`);
        } catch (e) {
          const attempts = job.attempts + 1;
          const state = e.code !== 'UNSUPPORTED_PRINT_OPTION' && attempts <= 2 ? 'queued' : 'failed';
          db.prepare('UPDATE jobs SET status=?,attempts=?,updated_at=?,error=? WHERE id=?').run(state, attempts, new Date().toISOString(), String(e.message || e).slice(0,1000), job.id);
          logger.error(`Job ${job.id} attempt ${attempts} failed: ${e.stack || e}`);
          if (state === 'queued') await new Promise(r => setTimeout(r, 1500));
        } finally { if (converted?.temporary) fs.promises.unlink(converted.file).catch(() => {}); }
        updateOrder(job.oid);
      }
    } catch (e) { logger.error(`Queue error: ${e.stack || e}`); }
    finally { running = false; }
  }
  return {
    start() { if (!started) { started = true; pump(); setInterval(pump, 1000).unref(); } },
    wake: pump,
    updateOrder,
    approve(id) { db.prepare("UPDATE jobs SET approved=1,updated_at=?,error=NULL WHERE id=? AND status='queued'").run(new Date().toISOString(),id); pump(); },
    async printOne(job) {
      if (running) throw new Error('The print queue is busy. Try again shortly.');
      running = true;
      let converted;
      try { converted = await asPdf(job,path.join(uploadsDir,job.stored_name)); await printFile(converted.file,job,setting('default_printer')||''); }
      finally { if(converted?.temporary) fs.promises.unlink(converted.file).catch(()=>{}); running=false; pump(); }
    },
    async runExclusive(fn) { if (running) throw new Error('The print queue is busy. Try again shortly.'); running=true; try { return await fn(); } finally { running=false; pump(); } }
  };
}
module.exports = { createQueue, PAPER };
