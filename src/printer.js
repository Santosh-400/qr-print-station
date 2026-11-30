const os = require('os');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
const path = require('path');

async function listPrinters() {
  if (os.platform() === 'win32') {
    const mod = require('pdf-to-printer');
    const printers = await mod.getPrinters();
    return printers.map(p => typeof p === 'string' ? p : (p.name || p.printerName)).filter(Boolean);
  }
  const { stdout } = await execFileAsync('lpstat', ['-a'], { timeout: 10000, windowsHide: true });
  return stdout.split(/\r?\n/).map(x => x.trim().split(/\s+/)[0]).filter(Boolean);
}

async function printFile(file, job, printerName) {
  if (os.platform() === 'win32') {
    const { print } = require('pdf-to-printer');
    const options = { copies: job.copies, paperSize: job.paper_size };
    if (printerName) options.printer = printerName;
    if (job.color === 'bw') options.monochrome = true;
    if (job.page_range) options.pages = job.page_range;
    if (job.duplex) options.side = 'duplexlong';
    await print(file, options);
    return;
  }
  const args = [];
  if (printerName) args.push('-d', printerName);
  args.push('-n', String(job.copies));
  const opts = [`media=${job.paper_size}`];
  if (job.color === 'bw') opts.push('print-color-mode=monochrome');
  if (job.duplex) opts.push('sides=two-sided-long-edge');
  if (job.page_range) opts.push(`page-ranges=${job.page_range}`);
  args.push('-o', opts.join(' '), file);
  await execFileAsync('lp', args, { timeout: 120000, windowsHide: true, maxBuffer: 1024 * 1024 });
}
module.exports = { listPrinters, printFile };
