let csrf = '';
let cachedJobs = [];
let settings = {};
const jobsEl = document.querySelector('#jobs');
const message = document.querySelector('#admin-message');
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };

async function request(url, options = {}) {
  const r = await fetch(url, { ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), 'x-csrf-token': csrf, ...options.headers } });
  const d = await r.json().catch(() => ({ error: 'Server returned an unreadable response.' }));
  if (!r.ok) throw Error(d.error || 'Request failed.');
  return d;
}
function tell(s) { message.textContent = s || ''; }
async function loadCsrf() {
  const x = await fetch('/admin/api/csrf');
  if (!x.ok) throw Error('Your session has expired. Sign in again.');
  csrf = (await x.json()).csrf;
}

async function loadPrinters(selected) {
  try {
    const d = await request('/admin/api/printers');
    const select = document.querySelector('#printer');
    select.replaceChildren();
    const def = el('option', '', 'System default'); def.value = ''; select.append(def);
    d.printers.forEach(p => { const option = el('option', '', p); option.value = p; select.append(option); });
    select.value = selected || '';
    await loadPrinterCapabilities(select.value);
  } catch (e) { tell(`Could not load printers: ${e.message}`); }
}

async function loadPrinterCapabilities(name) {
  const note = document.querySelector('#printer-capabilities');
  note.textContent = 'Checking printer capabilities…';
  try {
    const caps = await request(`/admin/api/printer-capabilities?printer=${encodeURIComponent(name || '')}`);
    if (caps.status !== 'known') {
      note.textContent = `Capabilities could not be verified${caps.printer ? ` for ${caps.printer}` : ''}. Unsupported options will be stopped with an explanation before printing.`;
      return;
    }
    const paper = caps.paperStatus === 'known' ? (caps.papers.join(', ') || 'none reported') : 'could not be verified';
    const duplex = caps.duplex === null ? 'could not be verified' : caps.duplex ? 'supported' : 'not supported';
    note.textContent = `${caps.printer || 'Selected printer'} · Paper: ${paper} · Double-sided: ${duplex} · Reported by ${caps.source}.`;
  } catch (e) { note.textContent = `Could not read printer capabilities: ${e.message}`; }
}

function actionButton(label, fn, disabled = false, cls = '') {
  const b = el('button', cls, label); b.type = 'button'; b.disabled = disabled; b.onclick = fn; return b;
}
function failureSummary(error) {
  const value = String(error || '');
  if (/does not report support for/i.test(value)) return value;
  if (/printer.*(not found|unavailable)|no printer/i.test(value)) return 'The selected printer is unavailable. Check the printer connection and selected printer, then retry.';
  if (/access is denied|permission denied/i.test(value)) return 'The print station cannot access the printer. Check the Windows printer permissions, then retry.';
  if (/timeout|timed out/i.test(value)) return 'The printer did not respond in time. Check its status and connection, then retry.';
  if (/sumatra|ENOENT|not recognized/i.test(value)) return 'The PDF printing tool or printer driver is unavailable. Repair the printer setup, then retry.';
  return 'The printer or its driver rejected the job. Check the printer, paper tray, and driver settings, then retry.';
}
function addFailure(row, job) {
  const box = el('div', 'error-box');
  box.append(el('strong', '', failureSummary(job.error)));
  if (job.attempts) box.append(el('small', 'attempt-note', `Print attempts: ${job.attempts}`));
  const details = el('details', 'technical-error');
  details.append(el('summary', '', 'Show printer error details'));
  details.append(el('pre', '', job.error));
  box.append(details); row.append(box);
}

function renderJobs() {
  const collapsedOrders = new Set([...jobsEl.querySelectorAll('.order-group:not([open])')].map(group => group.dataset.orderId));
  const query = document.querySelector('#job-search').value.trim().toLowerCase();
  const status = document.querySelector('#job-status').value;
  const orders = new Map();
  for (const job of cachedJobs) {
    const searchable = `${job.original_name} ${job.customer_name || ''} ${job.customer_phone || ''} ${job.order_id}`.toLowerCase();
    if ((query && !searchable.includes(query)) || (status !== 'all' && job.status !== status)) continue;
    if (!orders.has(job.order_id)) orders.set(job.order_id, { id: job.order_id, customer: job.customer_name || 'Guest customer', phone: job.customer_phone || '', created: job.order_created_at || job.created_at, jobs: [] });
    orders.get(job.order_id).jobs.push(job);
  }
  jobsEl.replaceChildren();
  const totalVisible = [...orders.values()].reduce((count, order) => count + order.jobs.length, 0);
  document.querySelector('#job-count').textContent = `${orders.size} order${orders.size === 1 ? '' : 's'} · ${totalVisible} file${totalVisible === 1 ? '' : 's'}`;
  if (!totalVisible) { jobsEl.append(el('p', 'empty', cachedJobs.length ? 'No orders match these filters.' : 'No print jobs yet.')); return; }

  for (const order of orders.values()) {
    const group = el('details', 'order-group'); group.dataset.orderId = order.id; group.open = !collapsedOrders.has(order.id);
    const summary = el('summary', 'order-summary');
    const heading = el('div', 'order-heading');
    heading.append(el('strong', '', `${order.customer}${order.phone ? ` · ${order.phone}` : ''}`));
    heading.append(el('small', '', `${new Date(order.created).toLocaleString()} · ${order.jobs.length} file${order.jobs.length === 1 ? '' : 's'} · Order ${order.id.slice(0, 8)}`));
    const statuses = [...new Set(order.jobs.map(j => j.status))];
    summary.append(heading, el('span', `order-status ${statuses.length === 1 ? statuses[0] : 'mixed'}`, statuses.join(' · ')));
    group.append(summary);
    for (const job of order.jobs) {
      const row = el('article', 'job-row');
      const top = el('div', 'job-row-top'), left = el('div');
      left.append(el('strong', '', job.original_name));
      left.append(el('small', '', `${job.page_count} page(s) · ${job.copies} cop${job.copies === 1 ? 'y' : 'ies'} · ${job.color === 'bw' ? 'Black & white' : 'Color'} · ${job.paper_size} · ${job.duplex ? 'Double-sided' : 'Single-sided'} · ${settings.currency || 'Rs.'} ${Number(job.price).toFixed(2)}`));
      top.append(left, el('span', `badge ${job.status}`, job.status)); row.append(top);
      const controls = el('div', 'job-controls');
      controls.append(actionButton('Approve & print', () => act(job.id, 'approve'), job.status !== 'queued' || settings.auto_print !== 'false'));
      const retryLabel = job.status === 'failed' ? 'Retry print' : 'Reprint';
      controls.append(actionButton(retryLabel, () => act(job.id, 'reprint'), !['done', 'failed', 'cancelled'].includes(job.status)));
      controls.append(actionButton('Cancel', () => act(job.id, 'cancel'), job.status !== 'queued'));
      controls.append(actionButton('Download', () => { location.href = `/admin/api/jobs/${encodeURIComponent(job.id)}/file`; }));
      controls.append(actionButton('Delete', () => removeJob(job.id), job.status === 'printing', 'danger'));
      row.append(controls);
      if (job.error) addFailure(row, job);
      group.append(row);
    }
    jobsEl.append(group);
  }
}

async function load(refreshSettings = false) {
  try {
    const d = await request('/admin/api/jobs'); cachedJobs = d.jobs;
    if (refreshSettings) {
      settings = d.settings;
      for (const key of ['shop_name', 'price_bw', 'price_color', 'auto_print']) document.querySelector(`#${key}`).value = settings[key] || '';
      await loadPrinters(settings.default_printer || '');
    }
    renderJobs();
  } catch (e) { tell(e.message); }
}

async function act(id, name) {
  try { tell(''); await request(`/admin/api/jobs/${encodeURIComponent(id)}/${name}`, { method: 'POST', body: '{}' }); await load(); }
  catch (e) { tell(e.message); }
}
async function removeJob(id) {
  if (!confirm('Delete this job and its original uploaded file?')) return;
  try { await request(`/admin/api/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' }); await load(); }
  catch (e) { tell(e.message); }
}

document.querySelector('#printer').addEventListener('change', e => loadPrinterCapabilities(e.target.value));
document.querySelector('#job-search').addEventListener('input', renderJobs);
document.querySelector('#job-status').addEventListener('change', renderJobs);
document.querySelector('#save-settings').onclick = async () => {
  try {
    tell(''); await request('/admin/api/settings', { method: 'POST', body: JSON.stringify({ shop_name: document.querySelector('#shop_name').value, price_bw: document.querySelector('#price_bw').value, price_color: document.querySelector('#price_color').value, default_printer: document.querySelector('#printer').value, auto_print: document.querySelector('#auto_print').value }) });
    tell('Settings saved.'); await load(true);
  } catch (e) { tell(e.message); }
};
document.querySelector('#printers').onclick = () => loadPrinters(document.querySelector('#printer').value);
document.querySelector('#refresh').onclick = () => load(true);
document.querySelector('#logout').onclick = async () => { try { await request('/admin/logout', { method: 'POST', body: '{}' }); location.href = '/admin/login'; } catch (e) { tell(e.message); } };
document.querySelector('#test-print').onclick = async () => { try { tell(''); await request('/admin/api/test-print', { method: 'POST', body: '{}' }); tell('Test page sent to the selected printer.'); } catch (e) { tell(e.message); } };
(async () => { try { await loadCsrf(); await load(true); setInterval(() => load(false), 5000); } catch (e) { tell(e.message); } })();
