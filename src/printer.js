const os = require('os');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);

const PAPERS = ['A4', 'A3', 'Letter', 'Legal'];

async function listPrinters() {
  if (os.platform() === 'win32') {
    const mod = require('pdf-to-printer');
    const printers = await mod.getPrinters();
    return printers.map(p => typeof p === 'string' ? p : (p.name || p.printerName)).filter(Boolean);
  }
  const { stdout } = await execFileAsync('lpstat', ['-a'], { timeout: 10000, windowsHide: true });
  return stdout.split(/\r?\n/).map(x => x.trim().split(/\s+/)[0]).filter(Boolean);
}

function normalizePaper(value) {
  const key = String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (key === 'a4' || key.startsWith('isoa4')) return 'A4';
  if (key === 'a3' || key.startsWith('isoa3')) return 'A3';
  if (['letter', 'naletter', 'northamericaletter', 'usletter'].some(x => key === x || key.startsWith(`${x}8`))) return 'Letter';
  if (['legal', 'nalegal', 'northamericanlegal', 'uslegal'].some(x => key === x || key.startsWith(`${x}8`))) return 'Legal';
  return null;
}

function parseCupsCapabilities(output) {
  const entries = [...output.matchAll(/^([^:\r\n]+):\s*(.*)$/gm)];
  const find = pattern => entries.find(([_, key]) => pattern.test(key));
  const media = find(/^(PageSize|PageRegion|media)(\/|$)/i);
  const sides = find(/^(Duplex|sides)(\/|$)/i);
  const availablePapers = media ? [...new Set(media[2].split(/\s+/).map(value => normalizePaper(value.replace(/^\*/, ''))).filter(Boolean))] : [];
  const duplexValues = sides ? sides[2].split(/\s+/).map(x => x.replace(/^\*/, '').toLowerCase()) : [];
  return {
    status: media || sides ? 'known' : 'unknown',
    paperStatus: media ? 'known' : 'unknown',
    papers: availablePapers,
    duplex: sides ? duplexValues.some(x => /duplex|two-sided/.test(x)) : null,
    source: 'CUPS'
  };
}

async function windowsCapabilities(printerName) {
  // Ask the Windows print driver for its PrintCapabilities; WMI's printer defaults alone do not reliably prove support.
  const script = String.raw`$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Printing; $s=New-Object System.Printing.LocalPrintServer; $q=$s.GetPrintQueue($env:QRPS_PRINTER_NAME); $c=$q.GetPrintCapabilities(); $p=@($c.PageMediaSizeCapability | ForEach-Object { $_.PageMediaSizeName.ToString() } | Select-Object -Unique); $d=@($c.DuplexingCapability | ForEach-Object { $_.ToString() }); @{papers=$p;duplex=[bool]($d -match 'TwoSidedLongEdge|TwoSidedShortEdge');source='Windows print driver'} | ConvertTo-Json -Compress`;
  const { stdout } = await execFileAsync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
    timeout: 20000,
    windowsHide: true,
    maxBuffer: 1024 * 1024,
    env: { ...process.env, QRPS_PRINTER_NAME: printerName }
  });
  const data = JSON.parse(stdout.trim());
  return {
    status: 'known',
    papers: [...new Set((Array.isArray(data.papers) ? data.papers : [data.papers]).map(normalizePaper).filter(Boolean))],
    paperStatus: data.papers && data.papers.length ? 'known' : 'unknown',
    duplex: Boolean(data.duplex),
    source: data.source || 'Windows print driver'
  };
}

async function getPrinterCapabilities(printerName = '') {
  try {
    let name = printerName;
    if (os.platform() === 'win32') {
      const mod = require('pdf-to-printer');
      if (!name) name = (await mod.getDefaultPrinter())?.name || '';
      if (!name) return { printer: '', status: 'unknown', papers: PAPERS, duplex: null, source: 'No default printer selected' };
      return { printer: name, ...await windowsCapabilities(name) };
    }
    if (!name) {
      const { stdout } = await execFileAsync('lpstat', ['-d'], { timeout: 10000, windowsHide: true });
      name = stdout.match(/system default destination:\s*(.+)/i)?.[1]?.trim() || '';
    }
    if (!name) return { printer: '', status: 'unknown', papers: PAPERS, duplex: null, source: 'No default printer selected' };
    const { stdout } = await execFileAsync('lpoptions', ['-p', name, '-l'], { timeout: 10000, windowsHide: true, maxBuffer: 1024 * 1024 });
    return { printer: name, ...parseCupsCapabilities(stdout) };
  } catch (error) {
    return { printer: printerName, status: 'unknown', papers: PAPERS, duplex: null, source: 'Unavailable', error: String(error.message || error).slice(0, 400) };
  }
}

async function assertJobCapabilities(job, printerName) {
  const capabilities = await getPrinterCapabilities(printerName);
  if (capabilities.status !== 'known') return capabilities;
  const unsupported = [];
  if (capabilities.paperStatus === 'known' && !capabilities.papers.includes(job.paper_size)) unsupported.push(`paper size ${job.paper_size}`);
  if (job.duplex && capabilities.duplex === false) unsupported.push('double-sided printing');
  if (unsupported.length) {
    const error = new Error(`${capabilities.printer || 'The selected printer'} does not report support for ${unsupported.join(' and ')}. Choose a supported option or change the shop printer.`);
    error.code = 'UNSUPPORTED_PRINT_OPTION';
    throw error;
  }
  return capabilities;
}

async function printFile(file, job, printerName) {
  await assertJobCapabilities(job, printerName);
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

module.exports = { listPrinters, getPrinterCapabilities, parseCupsCapabilities, printFile };
