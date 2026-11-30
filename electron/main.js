const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, safeStorage, dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const PRODUCT_NAME = 'QR Print Station';
const CONFIG_PATH = () => path.join(app.getPath('userData'), 'desktop-config.json');
let mainWindow;
let setupWindow;
let tray;
let service;
let storedConfig;
let isQuitting = false;
let lastServerError;
let currentPublicUrl;

if (!app.requestSingleInstanceLock()) app.quit();
else app.on('second-instance', () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } });

function readConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_PATH(), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}

function decrypt(value) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows secure storage is unavailable. Sign in to Windows normally, then reopen the app.');
  return safeStorage.decryptString(Buffer.from(value, 'base64'));
}

function encrypt(value) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows secure storage is unavailable. Sign in to Windows normally, then reopen the app.');
  return safeStorage.encryptString(value).toString('base64');
}

function detectAddress() {
  return Object.values(os.networkInterfaces()).flat().find(item => item && item.family === 'IPv4' && !item.internal)?.address || '127.0.0.1';
}

function validateConfig(input, editing = false) {
  const shopName = String(input.shopName || '').trim();
  const password = String(input.adminPassword || '');
  const port = Number(input.port || 3000);
  const publicUrl = String(input.publicUrl || '').trim().replace(/\/$/, '');
  if (!shopName || shopName.length > 100) throw new Error('Enter a shop name up to 100 characters.');
  if ((!editing && password.length < 12) || (editing && password && password.length < 12)) throw new Error('Choose an admin password with at least 12 characters.');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Port must be a number from 1024 to 65535.');
  if (publicUrl) {
    let url;
    try { url = new URL(publicUrl); } catch { throw new Error('Enter a valid customer URL, or leave it blank for automatic local address detection.'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !['', '/'].includes(url.pathname) || url.search || url.hash) throw new Error('Customer URL must contain only an http(s) origin, for example https://your-shop.ngrok-free.dev.');
  }
  return { shopName, password, port, publicUrl, launchAtLogin: Boolean(input.launchAtLogin) };
}

function setLaunchAtLogin(enabled) {
  app.setLoginItemSettings({ openAtLogin: enabled, args: enabled ? ['--hidden'] : [] });
  if (storedConfig) storedConfig.launchAtLogin = enabled;
}

function openSetup(errorMessage = '', editing = Boolean(storedConfig)) {
  if (setupWindow && !setupWindow.isDestroyed()) { setupWindow.show(); return; }
  setupWindow = new BrowserWindow({
    width: 560,
    height: 760,
    minWidth: 400,
    minHeight: 650,
    title: `${PRODUCT_NAME} Setup`,
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    autoHideMenuBar: true,
    backgroundColor: '#f2f6f7',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  setupWindow.loadFile(path.join(__dirname, 'setup.html'));
  setupWindow.webContents.once('did-finish-load', () => {
    setupWindow.webContents.send('setup:defaults', { address: detectAddress(), port: storedConfig?.port || 3000, shopName: storedConfig?.shopName || 'My Print Shop', publicUrl: storedConfig?.publicUrl || '', launchAtLogin: Boolean(storedConfig?.launchAtLogin), editing, error: errorMessage });
  });
  setupWindow.on('closed', () => { setupWindow = null; if (!service && !isQuitting) app.quit(); });
}

async function loadService(config) {
  const publicUrl = config.publicUrl || `http://${detectAddress()}:${config.port}`;
  process.env.PORT = String(config.port);
  process.env.ADMIN_PASSWORD = decrypt(config.adminPasswordCipher);
  process.env.SESSION_SECRET = decrypt(config.sessionSecretCipher);
  process.env.SHOP_NAME = config.shopName;
  process.env.PUBLIC_URL = config.publicUrl;
  process.env.COOKIE_SECURE = publicUrl.startsWith('https://') ? 'true' : 'false';
  process.env.TRUST_PROXY = publicUrl.startsWith('https://') ? 'true' : 'false';
  process.env.QRPS_DATA_DIR = app.getPath('userData');
  // Requiring the server starts it in Electron's main process so the installer needs no separate Node.js install.
  if (service) { await service.closeServer(); service = null; }
  const serverModulePath = require.resolve('../server');
  delete require.cache[serverModulePath];
  lastServerError = null;
  service = require(serverModulePath);
  service.server.on('error', error => {
    lastServerError = error;
  });
  return { publicUrl, localUrl: `http://127.0.0.1:${config.port}` };
}

async function waitForServer(port) {
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    if (lastServerError) throw new Error(lastServerError.code === 'EADDRINUSE' ? `Port ${port} is busy. Stop another Print Station server or choose a different port.` : lastServerError.message);
    if (service?.server?.listening) {
      try { const response = await fetch(`http://127.0.0.1:${port}/health`); if (response.ok) return; }
      catch { /* Give the local listener another short moment to accept requests. */ }
    }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`The local service did not become ready on port ${port}. Check whether that port is already in use.`);
}

function createDashboard(url, hidden = false) {
  if (setupWindow && !setupWindow.isDestroyed()) setupWindow.close();
  currentPublicUrl = url;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.loadURL(`${url}/admin/login`);
    if (!hidden) mainWindow.show();
    createTray(url);
    return;
  }
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 850,
    minWidth: 760,
    minHeight: 600,
    title: PRODUCT_NAME,
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    show: !hidden,
    backgroundColor: '#f2f6f7',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  mainWindow.loadURL(`${url}/admin/login`);
  mainWindow.on('close', event => {
    if (!isQuitting && tray) { event.preventDefault(); mainWindow.hide(); }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  createTray(url);
}

function createTray(url) {
  currentPublicUrl = url;
  if (!tray) {
    const iconPath = path.join(__dirname, '..', 'build', 'icon.ico');
    tray = new Tray(nativeImage.createFromPath(iconPath).resize({ width: 32, height: 32 }));
    tray.on('double-click', () => mainWindow?.show());
  }
  tray.setToolTip(PRODUCT_NAME);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open admin dashboard', click: () => mainWindow?.show() },
    { label: 'Open customer page', click: () => shell.openExternal(currentPublicUrl) },
    { label: 'Configure app', click: () => openSetup('', true) },
    { type: 'separator' },
    { label: 'Launch at Windows startup', type: 'checkbox', checked: Boolean(storedConfig.launchAtLogin), click: item => { setLaunchAtLogin(item.checked); persistLaunchSetting(); } },
    { type: 'separator' },
    { label: 'Quit QR Print Station', click: () => { isQuitting = true; app.quit(); } }
  ]));
}

function persistLaunchSetting() {
  const plain = { shopName: storedConfig.shopName, port: storedConfig.port, publicUrl: storedConfig.publicUrl, launchAtLogin: storedConfig.launchAtLogin, adminPasswordCipher: storedConfig.adminPasswordCipher, sessionSecretCipher: storedConfig.sessionSecretCipher };
  fs.writeFileSync(CONFIG_PATH(), JSON.stringify(plain, null, 2), { mode: 0o600 });
}

ipcMain.handle('setup:defaults', () => ({ address: detectAddress(), port: 3000 }));
ipcMain.handle('setup:save', async (event, input) => {
  if (!setupWindow || event.sender !== setupWindow.webContents) throw new Error('Setup window is no longer available.');
  const editing = Boolean(storedConfig);
  const previousShopName = storedConfig?.shopName;
  const valid = validateConfig(input, editing);
  const config = {
    shopName: valid.shopName,
    port: valid.port,
    publicUrl: valid.publicUrl,
    launchAtLogin: valid.launchAtLogin,
    adminPasswordCipher: valid.password ? encrypt(valid.password) : storedConfig?.adminPasswordCipher || encrypt(valid.password),
    sessionSecretCipher: storedConfig?.sessionSecretCipher || encrypt(crypto.randomBytes(48).toString('hex'))
  };
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  fs.writeFileSync(CONFIG_PATH(), JSON.stringify(config, null, 2), { mode: 0o600 });
  storedConfig = config;
  setLaunchAtLogin(config.launchAtLogin);
  const { localUrl, publicUrl } = await loadService(config);
  if (editing && previousShopName !== config.shopName) {
    service.db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('shop_name', config.shopName);
  }
  await waitForServer(config.port);
  createDashboard(localUrl);
  return { ok: true, customerUrl: `${publicUrl}/`, adminUrl: `${localUrl}/admin/login` };
});

app.whenReady().then(async () => {
  app.setAppUserModelId('com.qrprintstation.desktop');
  if (process.platform !== 'win32') dialog.showMessageBox({ message: 'The desktop installer is designed for Windows. You can still run the web app with npm start on other platforms.' });
  try {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows secure storage is unavailable.');
    storedConfig = readConfig();
    if (!storedConfig) { openSetup(); return; }
    const { localUrl } = await loadService(storedConfig);
    await waitForServer(storedConfig.port);
    createDashboard(localUrl, process.argv.includes('--hidden'));
    setLaunchAtLogin(Boolean(storedConfig.launchAtLogin));
  } catch (error) {
    if (service) await service.closeServer().catch(() => {});
    service = null;
    openSetup(error.message, Boolean(storedConfig));
  }
});

let serverStopping = false;
app.on('before-quit', event => {
  if (!service || serverStopping) return;
  event.preventDefault();
  isQuitting = true;
  serverStopping = true;
  service.closeServer().finally(() => { service = null; app.quit(); });
});

app.on('window-all-closed', event => {
  if (tray && !isQuitting) return;
  if (process.platform !== 'darwin') app.quit();
});
