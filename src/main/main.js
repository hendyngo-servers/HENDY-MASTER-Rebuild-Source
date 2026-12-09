'use strict';

const path = require('node:path');
const { app, BrowserWindow, WebContentsView, ipcMain, session, safeStorage, clipboard, dialog, shell } = require('electron');
const { SecureStore } = require('./persistence');
const { RemoteBridge } = require('./remote-bridge');
const { cleanText, safeWebUrl, safeOrigin, validateProxy, validateRemoteUrl, validateRemoteAction, makeId } = require('./validation');

let mainWindow;
let store;
let remoteBridge;
let activeTabId = null;
let browserLayout = { x: 248, y: 176, width: 100, height: 100, visible: false };
const tabs = new Map();
const accountForWebContents = new Map();
const sessionsByAccount = new Map();

function assertTrustedRenderer(event) {
  if (!mainWindow || event.sender.id !== mainWindow.webContents.id) throw new Error('Nguồn IPC không được phép.');
  const frameUrl = event.senderFrame?.url || '';
  if (!frameUrl.startsWith('file:') || !frameUrl.endsWith('/src/renderer/index.html')) {
    throw new Error('Khung giao diện không hợp lệ.');
  }
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    assertTrustedRenderer(event);
    return fn(...args);
  });
}

function publish(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

function currentPublicState() {
  const tabList = [...tabs.values()].map((tab) => ({
    id: tab.id,
    accountId: tab.accountId,
    label: tab.label,
    url: tab.url,
    title: tab.title,
    loading: tab.loading,
    active: tab.id === activeTabId
  }));
  return store.publicState({ tabs: tabList, activeTabId, remoteDevices: remoteBridge ? [...remoteBridge.devices.values()] : [] });
}

function broadcastState() {
  publish('app:state', currentPublicState());
}

function getAccount(accountId) {
  const account = store.state.accounts.find((item) => item.id === accountId);
  if (!account) throw new Error('Không tìm thấy tài khoản đã chọn.');
  return account;
}

function getSessionForAccount(accountId) {
  const account = getAccount(accountId);
  let accountSession = sessionsByAccount.get(accountId);
  if (!accountSession) {
    accountSession = session.fromPartition(`persist:hendy-account-${accountId}`);
    accountSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    accountSession.setPermissionCheckHandler(() => false);
    sessionsByAccount.set(accountId, accountSession);
  }
  return accountSession;
}

async function applyProxyForAccount(accountId) {
  const account = getAccount(accountId);
  const accountSession = getSessionForAccount(accountId);
  const proxy = store.state.proxies.find((item) => item.id === account.proxyId);
  if (!proxy) {
    await accountSession.setProxy({ mode: 'direct' });
    await accountSession.forceReloadProxyConfig();
    return { enabled: false };
  }
  const scheme = proxy.protocol === 'socks5' ? 'socks5' : proxy.protocol;
  await accountSession.setProxy({ proxyRules: `${scheme}://${proxy.host}:${proxy.port}`, proxyBypassRules: 'localhost;127.0.0.1;::1' });
  await accountSession.forceReloadProxyConfig();
  return { enabled: true, proxyId: proxy.id };
}

function placeBrowserViews() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  for (const tab of tabs.values()) {
    if (tab.id === activeTabId && browserLayout.visible) {
      tab.view.setBounds({
        x: Math.max(0, Math.floor(browserLayout.x)),
        y: Math.max(0, Math.floor(browserLayout.y)),
        width: Math.max(0, Math.floor(browserLayout.width)),
        height: Math.max(0, Math.floor(browserLayout.height))
      });
      tab.view.setVisible(true);
    } else {
      tab.view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
      tab.view.setVisible(false);
    }
  }
}

function tabPayload(tab) {
  return { id: tab.id, accountId: tab.accountId, label: tab.label, url: tab.url, title: tab.title, loading: tab.loading, active: tab.id === activeTabId };
}

function publishTabs() {
  publish('browser:tabs', [...tabs.values()].map(tabPayload));
  broadcastState();
}

async function createBrowserTab({ accountId, url, label = '' }) {
  const account = getAccount(accountId);
  const targetUrl = safeWebUrl(url);
  const accountSession = getSessionForAccount(accountId);
  await applyProxyForAccount(accountId);
  const id = makeId('tab');
  const view = new WebContentsView({
    webPreferences: {
      session: accountSession,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: true
    }
  });
  const tab = {
    id,
    accountId,
    label: cleanText(label || account.name, 'Tên tab', 80),
    url: targetUrl,
    title: targetUrl,
    loading: true,
    view
  };
  tabs.set(id, tab);
  accountForWebContents.set(view.webContents.id, accountId);
  mainWindow.contentView.addChildView(view);

  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  view.webContents.on('will-navigate', (event, nextUrl) => {
    try { safeWebUrl(nextUrl); }
    catch { event.preventDefault(); }
  });
  view.webContents.on('will-redirect', (event, nextUrl) => {
    try { safeWebUrl(nextUrl); }
    catch { event.preventDefault(); }
  });
  view.webContents.on('page-title-updated', (_event, title) => {
    tab.title = String(title || tab.url).slice(0, 160);
    publishTabs();
  });
  view.webContents.on('did-navigate', (_event, nextUrl) => {
    tab.url = nextUrl;
    tab.loading = false;
    publishTabs();
  });
  view.webContents.on('did-start-loading', () => { tab.loading = true; publishTabs(); });
  view.webContents.on('did-stop-loading', () => { tab.loading = false; publishTabs(); });
  view.webContents.on('render-process-gone', () => {
    tab.loading = false;
    tab.title = 'Trang gặp lỗi — hãy tải lại';
    publishTabs();
  });
  view.webContents.on('destroyed', () => {
    accountForWebContents.delete(view.webContents.id);
  });

  activeTabId = id;
  placeBrowserViews();
  try {
    await view.webContents.loadURL(targetUrl);
  } catch (error) {
    tab.loading = false;
    tab.title = 'Không thể tải trang';
    publishTabs();
    throw new Error(`Không mở được website: ${error.message}`);
  }
  publishTabs();
  return tabPayload(tab);
}

function findTab(tabId) {
  const tab = tabs.get(tabId);
  if (!tab) throw new Error('Không tìm thấy tab.');
  return tab;
}

function activateTab(tabId) {
  findTab(tabId);
  activeTabId = tabId;
  placeBrowserViews();
  publishTabs();
  return true;
}

function closeTab(tabId) {
  const tab = findTab(tabId);
  try { mainWindow.contentView.removeChildView(tab.view); } catch { /* window may be closing */ }
  accountForWebContents.delete(tab.view.webContents.id);
  try { tab.view.webContents.close(); } catch { /* already destroyed */ }
  tabs.delete(tabId);
  if (activeTabId === tabId) activeTabId = tabs.keys().next().value || null;
  placeBrowserViews();
  publishTabs();
  return true;
}

async function navigateTab(tabId, url) {
  const tab = findTab(tabId);
  const targetUrl = safeWebUrl(url);
  await tab.view.webContents.loadURL(targetUrl);
  tab.url = targetUrl;
  publishTabs();
  return true;
}

function ensureRemoteOrigin(url) {
  const origin = safeOrigin(url);
  const allowed = store.state.settings.remoteAllowedOrigins || [];
  if (!allowed.includes(origin)) throw new Error(`Tên miền ${origin} chưa được phê duyệt cho điều khiển từ xa.`);
  return origin;
}

async function handleRemoteCommand(action, payload) {
  if (!store.state.settings.remoteControlEnabled) throw new Error('Thiết bị đang tắt quyền điều khiển từ xa.');
  switch (action) {
    case 'GET_STATE': return currentPublicState();
    case 'ACTIVATE_TAB': return activateTab(String(payload.tabId || ''));
    case 'RELOAD_TAB': {
      const tab = findTab(String(payload.tabId || ''));
      tab.view.webContents.reload();
      return true;
    }
    case 'CLOSE_TAB': return closeTab(String(payload.tabId || ''));
    case 'NAVIGATE_TAB': {
      const tab = findTab(String(payload.tabId || ''));
      const url = safeWebUrl(String(payload.url || ''));
      ensureRemoteOrigin(url);
      return navigateTab(tab.id, url);
    }
    case 'OPEN_TAB': {
      const url = safeWebUrl(String(payload.url || ''));
      ensureRemoteOrigin(url);
      const account = getAccount(String(payload.accountId || ''));
      return createBrowserTab({ accountId: account.id, url, label: 'Remote: ' + account.name });
    }
    default: validateRemoteAction(action);
  }
}

async function homeProxyRequest(pathname) {
  const token = await store.getSecret('homeproxy:token');
  const merchant = await store.getSecret('homeproxy:merchant');
  if (!token) throw new Error('Chưa cấu hình HomeProxy API token.');
  const url = new URL(pathname, 'https://app.homeproxy.vn');
  if (url.hostname !== 'app.homeproxy.vn' || url.protocol !== 'https:') throw new Error('Đích API không hợp lệ.');
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json' };
  if (merchant) headers['x-merchant-id'] = merchant;
  const response = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`HomeProxy API trả về HTTP ${response.status}.`);
  return response.json();
}

function unwrapProxyList(data) {
  if (data?.data && Array.isArray(data.data.data)) return data.data.data;
  if (data?.data && Array.isArray(data.data)) return data.data;
  if (Array.isArray(data)) return data;
  return [];
}

async function relayApiRequest(pathname, options = {}) {
  const token = await store.getSecret('remote:token');
  const configured = store.state.settings.remoteUrl;
  if (!token || !configured) throw new Error('Hãy kết nối Relay WSS trước khi truy cập Device Registry.');
  const relayUrl = new URL(validateRemoteUrl(configured));
  relayUrl.protocol = 'https:';
  relayUrl.pathname = pathname;
  relayUrl.search = '';
  relayUrl.hash = '';
  const response = await fetch(relayUrl, {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {})
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error(`Relay API trả về HTTP ${response.status}.`);
  return response.json();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1080,
    minHeight: 700,
    title: 'HENDY MASTER',
    backgroundColor: '#080a12',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false
    }
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const localFile = url.startsWith('file:') && url.endsWith('/src/renderer/index.html');
    if (!localFile) event.preventDefault();
  });
  mainWindow.on('resize', placeBrowserViews);
  mainWindow.on('maximize', placeBrowserViews);
  mainWindow.on('unmaximize', placeBrowserViews);
  mainWindow.on('closed', () => {
    mainWindow = null;
    for (const tabId of [...tabs.keys()]) {
      try { closeTab(tabId); } catch { /* shutting down */ }
    }
  });
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

function registerIpc() {
  handle('app:get-state', async () => currentPublicState());

  handle('registry:overview', async () => {
    const [slaves, registeredBots] = await Promise.all([
      relayApiRequest('/api/slaves'),
      relayApiRequest('/api/bots')
    ]);
    return {
      slaves: Array.isArray(slaves) ? slaves : [],
      bots: Array.isArray(registeredBots) ? registeredBots : []
    };
  });

  handle('accounts:add', async (input) => {
    const name = cleanText(String(input?.name || ''), 'Tên tài khoản', 80);
    const siteUrl = safeWebUrl(String(input?.siteUrl || ''));
    const username = String(input?.username || '').trim();
    const password = String(input?.password || '');
    if (!username || username.length > 256) throw new Error('Username không hợp lệ.');
    if (!password || password.length > 1024) throw new Error('Password không hợp lệ.');
    const id = makeId('acc');
    const account = { id, name, siteUrl, createdAt: new Date().toISOString(), proxyId: '', credentialConfigured: true };
    await store.setSecret(`account:${id}:username`, username);
    await store.setSecret(`account:${id}:password`, password);
    store.state.accounts.push(account);
    await store.save();
    broadcastState();
    return { id };
  });

  handle('accounts:copy-secret', async (accountId, field) => {
    const account = getAccount(accountId);
    if (!['username', 'password'].includes(field)) throw new Error('Trường dữ liệu không hợp lệ.');
    const value = await store.getSecret(`account:${account.id}:${field}`);
    if (!value) throw new Error('Không tìm thấy thông tin đã lưu.');
    clipboard.writeText(value);
    return true;
  });

  handle('accounts:remove', async (accountId) => {
    const account = getAccount(accountId);
    const associatedTabs = [...tabs.values()].filter((tab) => tab.accountId === accountId).map((tab) => tab.id);
    for (const tabId of associatedTabs) closeTab(tabId);
    await store.deleteSecret(`account:${accountId}:username`);
    await store.deleteSecret(`account:${accountId}:password`);
    store.state.accounts = store.state.accounts.filter((item) => item.id !== accountId);
    if (account.proxyId) {
      const proxy = store.state.proxies.find((item) => item.id === account.proxyId);
      if (proxy) proxy.accountId = '';
    }
    const accountSession = sessionsByAccount.get(accountId);
    if (accountSession) {
      await accountSession.clearStorageData();
      await accountSession.clearCache();
    }
    sessionsByAccount.delete(accountId);
    await store.save();
    broadcastState();
    return true;
  });

  handle('browser:open', async (input) => createBrowserTab(input));
  handle('browser:activate', async (tabId) => activateTab(String(tabId)));
  handle('browser:close', async (tabId) => closeTab(String(tabId)));
  handle('browser:navigate', async (tabId, url) => navigateTab(String(tabId), String(url)));
  handle('browser:reload', async (tabId) => { findTab(String(tabId)).view.webContents.reload(); return true; });
  handle('browser:set-layout', async (layout) => {
    if (!layout || typeof layout !== 'object') throw new Error('Kích thước vùng trình duyệt không hợp lệ.');
    const nums = ['x', 'y', 'width', 'height'].map((key) => Number(layout[key]));
    if (nums.some((value) => !Number.isFinite(value) || Math.abs(value) > 10000)) throw new Error('Kích thước vùng trình duyệt vượt giới hạn.');
    browserLayout = { x: nums[0], y: nums[1], width: Math.max(0, nums[2]), height: Math.max(0, nums[3]), visible: Boolean(layout.visible) };
    placeBrowserViews();
    return true;
  });

  handle('proxy:save', async (input) => {
    const proxyInput = validateProxy(input);
    const account = getAccount(String(input.accountId || ''));
    const id = makeId('proxy');
    const proxy = {
      id,
      label: cleanText(String(input.label || `${proxyInput.host}:${proxyInput.port}`), 'Tên proxy', 80),
      protocol: proxyInput.protocol,
      host: proxyInput.host,
      port: proxyInput.port,
      accountId: account.id,
      authConfigured: Boolean(proxyInput.username),
      provider: 'manual'
    };
    if (proxyInput.username) {
      await store.setSecret(`proxy:${id}:username`, proxyInput.username);
      await store.setSecret(`proxy:${id}:password`, proxyInput.password);
    }
    const previousId = account.proxyId;
    account.proxyId = id;
    store.state.proxies.push(proxy);
    await store.save();
    await applyProxyForAccount(account.id);
    if (previousId) {
      const old = store.state.proxies.find((item) => item.id === previousId);
      if (old) old.accountId = '';
      await store.save();
    }
    broadcastState();
    return { id };
  });


  handle('proxy:assign', async (proxyId, accountId) => {
    const proxy = store.state.proxies.find((item) => item.id === String(proxyId));
    if (!proxy) throw new Error('Không tìm thấy proxy.');
    const newAccountId = String(accountId || '');
    const previousAccountId = proxy.accountId || '';
    if (previousAccountId) {
      const previous = store.state.accounts.find((item) => item.id === previousAccountId);
      if (previous?.proxyId === proxy.id) previous.proxyId = '';
      if (previousAccountId !== newAccountId && previous) await applyProxyForAccount(previousAccountId);
    }
    if (newAccountId) {
      const account = getAccount(newAccountId);
      const replacedProxy = store.state.proxies.find((item) => item.id === account.proxyId);
      if (replacedProxy && replacedProxy.id !== proxy.id) replacedProxy.accountId = '';
      account.proxyId = proxy.id;
      proxy.accountId = account.id;
      await applyProxyForAccount(account.id);
    } else {
      proxy.accountId = '';
      if (previousAccountId && store.state.accounts.some((item) => item.id === previousAccountId)) {
        await applyProxyForAccount(previousAccountId);
      }
    }
    await store.save();
    broadcastState();
    return true;
  });

  handle('proxy:remove', async (proxyId) => {
    const proxy = store.state.proxies.find((item) => item.id === proxyId);
    if (!proxy) throw new Error('Không tìm thấy proxy.');
    if (proxy.accountId) {
      const account = store.state.accounts.find((item) => item.id === proxy.accountId);
      if (account) { account.proxyId = ''; await applyProxyForAccount(account.id); }
    }
    await store.deleteSecret(`proxy:${proxyId}:username`);
    await store.deleteSecret(`proxy:${proxyId}:password`);
    store.state.proxies = store.state.proxies.filter((item) => item.id !== proxyId);
    await store.save();
    broadcastState();
    return true;
  });

  handle('proxy:test', async (accountId) => {
    await applyProxyForAccount(String(accountId));
    const accountSession = getSessionForAccount(String(accountId));
    const response = await accountSession.fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error(`Không kiểm tra được Proxy (HTTP ${response.status}).`);
    const body = await response.json();
    return { ip: String(body.ip || 'Không xác định') };
  });

  handle('homeproxy:configure', async (input) => {
    const token = String(input?.token || '').trim();
    const merchant = String(input?.merchant || '').trim();
    if (!token || token.length > 4096 || merchant.length > 512) throw new Error('Thông tin HomeProxy không hợp lệ.');
    await store.setSecret('homeproxy:token', token);
    await store.setSecret('homeproxy:merchant', merchant);
    broadcastState();
    return true;
  });

  handle('homeproxy:overview', async () => {
    const data = await homeProxyRequest('/api/v2/auth/me');
    const user = data?.data || data;
    return { balance: Number(user?.coin ?? 0), username: String(user?.username || user?.name || 'HomeProxy'), status: String(user?.status || 'OK') };
  });

  handle('homeproxy:import-proxies', async () => {
    const query = '/api/v2/users/proxies?sort=%5B%7B%22orderBy%22%3A%22createdAt%22%2C%22order%22%3A%22desc%22%7D%5D&filters=%7B%22proxy%22%3A%7B%22ipaddress%22%3A%7B%22categorytype%22%3A%7B%22id%22%3A1%7D%7D%7D%7D';
    const data = await homeProxyRequest(query);
    const items = unwrapProxyList(data);
    let imported = 0;
    for (const item of items) {
      const detail = item?.proxy || item;
      const host = String(detail?.ipaddress?.ip || detail?.ipaddress?.domain || detail?.host || '').trim();
      const port = Number(detail?.port || item?.port);
      const username = String(detail?.username || '');
      const password = String(detail?.password || '');
      if (!host || !Number.isInteger(port) || port < 1 || port > 65535) continue;
      const providerId = String(item.id || detail.id || '');
      const existing = store.state.proxies.find((entry) => (providerId && entry.providerId === providerId) || (!providerId && entry.provider === 'homeproxy' && entry.host === host && entry.port === port));
      if (existing) continue;
      const id = makeId('proxy');
      const entry = { id, label: `HomeProxy ${host}:${port}`, protocol: String(detail.protocol || 'http').toLowerCase() === 'socks5' ? 'socks5' : 'http', host, port, accountId: '', authConfigured: Boolean(username && password), provider: 'homeproxy', providerId };
      if (username && password) {
        await store.setSecret(`proxy:${id}:username`, username);
        await store.setSecret(`proxy:${id}:password`, password);
      }
      store.state.proxies.push(entry);
      imported += 1;
    }
    await store.save();
    broadcastState();
    return { imported, total: items.length };
  });

  handle('remote:configure', async (input) => {
    const url = validateRemoteUrl(String(input?.url || ''));
    const token = String(input?.token || '').trim() || await store.getSecret('remote:token');
    if (!token || token.length < 24 || token.length > 4096) throw new Error('Remote token phải có ít nhất 24 ký tự.');
    store.state.settings.remoteUrl = url;
    store.state.settings.remoteEnabled = true;
    store.state.settings.remoteControlEnabled = Boolean(input?.allowIncoming);
    await store.setSecret('remote:token', token);
    await store.save();
    await remoteBridge.connect(url, token, `HENDY ${store.state.deviceId.slice(0, 8)}`);
    broadcastState();
    return true;
  });

  handle('remote:disconnect', async () => {
    remoteBridge.disconnect();
    store.state.settings.remoteEnabled = false;
    await store.save();
    broadcastState();
    return true;
  });

  handle('remote:set-allow-incoming', async (enabled) => {
    store.state.settings.remoteControlEnabled = Boolean(enabled);
    await store.save();
    broadcastState();
    return true;
  });

  handle('remote:add-origin', async (value) => {
    const origin = safeOrigin(String(value || ''));
    const list = store.state.settings.remoteAllowedOrigins || [];
    if (!list.includes(origin)) list.push(origin);
    store.state.settings.remoteAllowedOrigins = list.slice(0, 100);
    await store.save();
    broadcastState();
    return origin;
  });

  handle('remote:remove-origin', async (origin) => {
    store.state.settings.remoteAllowedOrigins = (store.state.settings.remoteAllowedOrigins || []).filter((item) => item !== origin);
    await store.save();
    broadcastState();
    return true;
  });

  handle('remote:command', async (input) => {
    const action = validateRemoteAction(String(input?.action || ''));
    const payload = input?.payload && typeof input.payload === 'object' ? input.payload : {};
    return remoteBridge.command(String(input?.deviceId || ''), action, payload);
  });

  handle('app:open-data-folder', async () => {
    const result = await shell.openPath(app.getPath('userData'));
    if (result) throw new Error(result);
    return true;
  });
}

app.on('login', (event, webContents, _details, authInfo, callback) => {
  if (!authInfo?.isProxy) return;
  const accountId = accountForWebContents.get(webContents.id);
  const account = store?.state.accounts.find((item) => item.id === accountId);
  const proxy = account?.proxyId && store.state.proxies.find((item) => item.id === account.proxyId);
  if (!proxy?.authConfigured) return;
  event.preventDefault();
  Promise.all([
    store.getSecret(`proxy:${proxy.id}:username`),
    store.getSecret(`proxy:${proxy.id}:password`)
  ]).then(([username, password]) => callback(username, password)).catch(() => callback('', ''));
});

app.whenReady().then(async () => {
  store = new SecureStore(path.join(app.getPath('userData'), 'state.json'), safeStorage);
  await store.init();
  remoteBridge = new RemoteBridge({
    deviceId: store.state.deviceId,
    onStatus: (status) => publish('remote:status', status),
    onDevices: (devices) => { publish('remote:devices', devices); broadcastState(); },
    onCommand: async (action, payload) => handleRemoteCommand(action, payload)
  });
  registerIpc();
  createWindow();
  if (store.state.settings.remoteEnabled && store.state.settings.remoteUrl && store.state.secrets['remote:token']) {
    try {
      const token = await store.getSecret('remote:token');
      await remoteBridge.connect(store.state.settings.remoteUrl, token, `HENDY ${store.state.deviceId.slice(0, 8)}`);
    } catch (error) {
      publish('remote:status', { state: 'error', message: error.message });
    }
  }
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('before-quit', () => {
  remoteBridge?.disconnect();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
