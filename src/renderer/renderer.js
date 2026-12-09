'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
let state = null;
let remoteDevices = [];
let remoteStatus = { state: 'disconnected', message: 'Offline' };
let registryOverview = null;
let toastTimer;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function toast(message, isError = false) {
  const node = $('#toast');
  node.textContent = message;
  node.className = `toast show${isError ? ' error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.className = 'toast'; }, 3200);
}
function setPage(page) {
  $$('.page').forEach((node) => node.classList.toggle('active', node.id === `page-${page}`));
  $$('.nav-item').forEach((node) => node.classList.toggle('active', node.dataset.page === page));
  const titles = { dashboard: 'Tổng quan', accounts: 'Tài khoản', browser: 'Trình duyệt', proxy: 'Proxy', remote: 'Điều khiển tập trung', registry: 'Thiết bị & Bot', settings: 'Cài đặt' };
  $('#page-title').textContent = titles[page] || 'HENDY MASTER';
  updateBrowserLayout();
}
function selectedAccount(select, preferred = '') {
  const options = (state?.accounts || []).map((account) => `<option value="${escapeHtml(account.id)}">${escapeHtml(account.name)}</option>`).join('');
  select.innerHTML = `<option value="">Chọn tài khoản</option>${options}`;
  if (preferred && state.accounts.some((account) => account.id === preferred)) select.value = preferred;
}
function renderAccounts() {
  const accounts = state?.accounts || [];
  $('#account-count').textContent = `${accounts.length} hồ sơ`;
  if (!accounts.length) {
    $('#account-list').innerHTML = '<div class="empty-state">Chưa có tài khoản. Thêm hồ sơ để bắt đầu.</div>';
  } else {
    $('#account-list').innerHTML = `<table class="data-table"><thead><tr><th>Tài khoản</th><th>Website</th><th>Bảo mật</th><th>Proxy</th><th>Thao tác</th></tr></thead><tbody>${accounts.map((account) => {
      const proxy = state.proxies.find((item) => item.id === account.proxyId);
      return `<tr><td><span class="row-main">${escapeHtml(account.name)}</span><span class="row-sub">${escapeHtml(account.id.slice(0, 18))}</span></td><td>${escapeHtml(new URL(account.siteUrl).hostname)}</td><td><span class="status-pill ${account.credentialConfigured ? 'ok' : 'warn'}">${account.credentialConfigured ? 'Đã mã hóa' : 'Chưa có'}</span></td><td>${proxy ? escapeHtml(proxy.host + ':' + proxy.port) : '—'}</td><td><div class="table-actions"><button class="button" data-copy-user="${escapeHtml(account.id)}">Copy user</button><button class="button" data-copy-pass="${escapeHtml(account.id)}">Copy mật khẩu</button><button class="button danger-outline" data-delete-account="${escapeHtml(account.id)}">Xóa</button></div></td></tr>`;
    }).join('')}</tbody></table>`;
  }
  selectedAccount($('#browser-account'));
  selectedAccount($('#proxy-account'));
}
function renderProxies() {
  const proxies = state?.proxies || [];
  if (!proxies.length) {
    $('#proxy-list').innerHTML = '<div class="empty-state">Chưa có proxy. Thêm cấu hình hoặc nhập từ HomeProxy.</div>';
    return;
  }
  $('#proxy-list').innerHTML = `<table class="data-table"><thead><tr><th>Proxy</th><th>Giao thức</th><th>Gán cho</th><th>Xác thực</th><th>Nguồn</th><th>Thao tác</th></tr></thead><tbody>${proxies.map((proxy) => {
    const assignOptions = state.accounts.map((item) => `<option value="${escapeHtml(item.id)}" ${item.id === proxy.accountId ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join('');
    return `<tr><td><span class="row-main">${escapeHtml(proxy.label)}</span><span class="row-sub">${escapeHtml(proxy.host)}:${proxy.port}</span></td><td>${escapeHtml(proxy.protocol.toUpperCase())}</td><td><select data-proxy-account="${escapeHtml(proxy.id)}"><option value="">Chưa gán</option>${assignOptions}</select> <button class="button small" data-assign-proxy="${escapeHtml(proxy.id)}">Lưu</button></td><td>${proxy.authConfigured ? 'Đã mã hóa' : 'Không cần'}</td><td>${escapeHtml(proxy.provider)}</td><td><div class="table-actions"><button class="button danger-outline" data-delete-proxy="${escapeHtml(proxy.id)}">Xóa</button></div></td></tr>`;
  }).join('')}</tbody></table>`;
}
function renderTabs() {
  const tabs = state?.tabs || [];
  if (!tabs.length) $('#tab-strip').innerHTML = '<span class="hint">Chưa mở tab</span>';
  else $('#tab-strip').innerHTML = tabs.map((tab) => `<button class="tab-chip ${tab.active ? 'active' : ''}" data-activate-tab="${escapeHtml(tab.id)}" title="${escapeHtml(tab.url)}">${tab.loading ? '◌ ' : ''}${escapeHtml(tab.title || tab.label)}</button>`).join('');
  const active = tabs.find((tab) => tab.id === state.activeTabId);
  $('#active-tab-title').textContent = active ? `${active.title || active.label} · ${active.url}` : 'Chưa chọn phiên';
  $('#browser-reload').disabled = !active;
  $('#browser-close').disabled = !active;
  $('#browser-stage').querySelector('.stage-empty')?.toggleAttribute('hidden', Boolean(active));
}
function renderRemoteDevices() {
  const devices = remoteDevices.filter((device) => device.deviceId !== state.deviceId);
  if (!devices.length) {
    $('#remote-devices').innerHTML = '<div class="empty-state">Chưa có thiết bị khác trực tuyến trên relay này.</div>';
    return;
  }
  $('#remote-devices').innerHTML = devices.map((device) => `<div class="device-card"><div><strong>${escapeHtml(device.label)}</strong><small>ID: ${escapeHtml(device.deviceId)}</small></div><div class="device-actions"><button class="button small" data-remote-state="${escapeHtml(device.deviceId)}">Xem trạng thái</button><button class="button small" data-remote-activate="${escapeHtml(device.deviceId)}">Chọn tab</button><button class="button small" data-remote-refresh="${escapeHtml(device.deviceId)}">Refresh tab</button></div></div>`).join('');
}
function renderOrigins() {
  const origins = state?.settings?.remoteAllowedOrigins || [];
  $('#origin-list').innerHTML = origins.length ? origins.map((origin) => `<span class="origin-chip">${escapeHtml(origin)}<button type="button" title="Xóa" data-remove-origin="${escapeHtml(origin)}">×</button></span>`).join('') : '<span class="hint">Chưa thêm origin tin cậy.</span>';
}
function renderRegistry() {
  const slaves = registryOverview?.slaves || [];
  const bots = registryOverview?.bots || [];
  $('#registry-slave-count').textContent = String(slaves.length);
  $('#registry-bot-count').textContent = String(bots.length);
  $('#registry-slaves').innerHTML = slaves.length ? slaves.map((item) => `<div class="registry-row"><div><b>${escapeHtml(item.label || item.id)}</b><small>${escapeHtml(item.id)} · ${escapeHtml(item.role || 'MANAGED')}</small></div><span class="status-pill ok">ONLINE</span></div>`).join('') : 'Chưa có thiết bị online.';
  $('#registry-bots').innerHTML = bots.length ? bots.map((item) => `<div class="registry-row"><div><b>${escapeHtml(item.name || item.id)}</b><small>${escapeHtml(item.id)} · ${escapeHtml(item.updatedAt || '')}</small></div><span class="status-pill ${item.status === 'RUNNING' ? 'ok' : 'neutral'}">${escapeHtml(item.status || 'UNKNOWN')}</span></div>`).join('') : 'Chưa có Bot đăng ký.';
}

function updateStatus() {
  const secure = Boolean(state?.encryptionAvailable);
  $('#encryption-status').textContent = secure ? 'Mã hóa khả dụng' : 'Mã hóa chưa sẵn sàng';
  $('#encryption-status').className = `status-pill ${secure ? 'ok' : 'error'}`;
  $('#settings-encryption').textContent = secure ? 'Windows DPAPI / Electron Safe Storage' : 'Không khả dụng — không lưu bí mật';
  $('#remote-status').textContent = remoteStatus.state === 'connected' ? 'Remote online' : 'Remote offline';
  $('#remote-status').className = `status-pill ${remoteStatus.state === 'connected' ? 'ok' : remoteStatus.state === 'error' ? 'error' : 'neutral'}`;
  $('#remote-state-badge').textContent = remoteStatus.message || remoteStatus.state;
  $('#remote-state-badge').className = `status-pill ${remoteStatus.state === 'connected' ? 'ok' : remoteStatus.state === 'error' ? 'error' : 'neutral'}`;
}
function renderDashboard() {
  $('#stat-accounts').textContent = state.accounts.length;
  $('#stat-tabs').textContent = state.tabs.length;
  $('#stat-proxies').textContent = state.proxies.length;
  $('#stat-devices').textContent = remoteDevices.length;
  const recent = state.tabs.slice(-6).reverse();
  $('#recent-tabs').innerHTML = recent.length ? recent.map((tab) => `<div class="settings-row"><span>${escapeHtml(tab.title || tab.label)}</span><b>${tab.loading ? 'Đang tải' : 'Sẵn sàng'}</b></div>`).join('') : '<div class="empty-state">Chưa có phiên trình duyệt.</div>';
}
function renderAll() {
  if (!state) return;
  renderAccounts();
  renderProxies();
  renderTabs();
  renderRemoteDevices();
  renderOrigins();
  renderDashboard();
  updateStatus();
  $('#device-id').textContent = state.deviceId;
  $('#remote-form').elements.url.value = state.settings.remoteUrl || '';
  $('#allow-incoming').checked = Boolean(state.settings.remoteControlEnabled);
  updateBrowserLayout();
}
function updateBrowserLayout() {
  const stage = $('#browser-stage');
  if (!stage) return;
  const rect = stage.getBoundingClientRect();
  const visible = $('#page-browser').classList.contains('active') && Boolean(state?.activeTabId);
  window.hendy.setBrowserLayout({ x: rect.left, y: rect.top, width: rect.width, height: rect.height, visible }).catch(() => {});
}
async function refreshState() {
  state = await window.hendy.getState();
  renderAll();
}

$('#main-nav').addEventListener('click', (event) => {
  const button = event.target.closest('[data-page]');
  if (button) setPage(button.dataset.page);
});
$$('[data-goto]').forEach((button) => button.addEventListener('click', () => setPage(button.dataset.goto)));
window.addEventListener('resize', updateBrowserLayout);
new ResizeObserver(updateBrowserLayout).observe($('#browser-stage'));

$('#account-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  try {
    await window.hendy.addAccount({ name: form.get('name'), siteUrl: form.get('siteUrl'), username: form.get('username'), password: form.get('password') });
    event.currentTarget.reset();
    await refreshState();
    toast('Đã lưu tài khoản vào kho mã hóa trên máy này.');
  } catch (error) { toast(error.message, true); }
});

$('#account-list').addEventListener('click', async (event) => {
  const copyUser = event.target.closest('[data-copy-user]');
  const copyPass = event.target.closest('[data-copy-pass]');
  const remove = event.target.closest('[data-delete-account]');
  try {
    if (copyUser) { await window.hendy.copyAccountSecret(copyUser.dataset.copyUser, 'username'); toast('Username đã được sao chép vào clipboard.'); }
    if (copyPass) { await window.hendy.copyAccountSecret(copyPass.dataset.copyPass, 'password'); toast('Mật khẩu đã được sao chép. Clipboard sẽ được bạn quản lý.'); }
    if (remove) {
      const item = state.accounts.find((account) => account.id === remove.dataset.deleteAccount);
      if (confirm(`Xóa hồ sơ “${item?.name || ''}” và đóng các tab liên quan?`)) {
        await window.hendy.removeAccount(remove.dataset.deleteAccount);
        await refreshState();
        toast('Đã xóa hồ sơ và bí mật liên quan.');
      }
    }
  } catch (error) { toast(error.message, true); }
});

$('#browser-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  try {
    await window.hendy.openTab({ accountId: form.get('accountId'), url: form.get('url') });
    setPage('browser');
    await refreshState();
    toast('Đã mở tab trong session riêng của tài khoản.');
  } catch (error) { toast(error.message, true); }
});
$('#tab-strip').addEventListener('click', async (event) => {
  const tab = event.target.closest('[data-activate-tab]');
  if (!tab) return;
  try { await window.hendy.activateTab(tab.dataset.activateTab); await refreshState(); }
  catch (error) { toast(error.message, true); }
});
$('#browser-reload').addEventListener('click', async () => {
  try { if (state.activeTabId) await window.hendy.reloadTab(state.activeTabId); }
  catch (error) { toast(error.message, true); }
});
$('#browser-close').addEventListener('click', async () => {
  try { if (state.activeTabId) { await window.hendy.closeTab(state.activeTabId); await refreshState(); } }
  catch (error) { toast(error.message, true); }
});

$('#proxy-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const data = Object.fromEntries(form.entries());
  data.port = Number(data.port);
  try {
    await window.hendy.saveProxy(data);
    event.currentTarget.reset();
    await refreshState();
    toast('Đã lưu và gán Proxy cho tài khoản.');
  } catch (error) { toast(error.message, true); }
});
$('#proxy-list').addEventListener('click', async (event) => {
  const remove = event.target.closest('[data-delete-proxy]');
  const assign = event.target.closest('[data-assign-proxy]');
  try {
    if (assign) {
      const select = [...$$('[data-proxy-account]')].find((item) => item.dataset.proxyAccount === assign.dataset.assignProxy);
      await window.hendy.assignProxy(assign.dataset.assignProxy, select?.value || '');
      await refreshState();
      toast('Đã cập nhật gán Proxy.');
    }
    if (remove) {
      if (!confirm('Xóa cấu hình Proxy này?')) return;
      await window.hendy.removeProxy(remove.dataset.deleteProxy);
      await refreshState();
      toast('Đã xóa Proxy.');
    }
  } catch (error) { toast(error.message, true); }
});

$('#homeproxy-open').addEventListener('click', () => $('#homeproxy-panel').hidden = false);
$('#homeproxy-hide').addEventListener('click', () => $('#homeproxy-panel').hidden = true);
$('#homeproxy-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  try { await window.hendy.configureHomeProxy(data); event.currentTarget.reset(); await refreshState(); toast('Đã lưu HomeProxy token mã hóa.'); }
  catch (error) { toast(error.message, true); }
});
$('#homeproxy-check').addEventListener('click', async () => {
  try { const result = await window.hendy.getHomeProxyOverview(); $('#homeproxy-result').textContent = `Kết nối thành công · Ví: ${Number(result.balance).toLocaleString('vi-VN')} · ${result.username}`; }
  catch (error) { $('#homeproxy-result').textContent = error.message; toast(error.message, true); }
});
$('#homeproxy-import').addEventListener('click', async () => {
  try { const result = await window.hendy.importHomeProxyProxies(); await refreshState(); $('#homeproxy-result').textContent = `Đã nhập ${result.imported}/${result.total} Proxy hợp lệ.`; toast('Đã nhập Proxy mà không hiển thị mật khẩu ra giao diện.'); }
  catch (error) { $('#homeproxy-result').textContent = error.message; toast(error.message, true); }
});

$('#remote-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  try {
    await window.hendy.configureRemote({ url: form.get('url'), token: form.get('token'), allowIncoming: $('#allow-incoming').checked });
    event.currentTarget.elements.token.value = '';
    toast('Đã gửi yêu cầu kết nối relay WSS.');
  } catch (error) { toast(error.message, true); }
});
$('#remote-disconnect').addEventListener('click', async () => {
  try { await window.hendy.disconnectRemote(); toast('Đã ngắt kết nối remote.'); }
  catch (error) { toast(error.message, true); }
});
$('#allow-incoming').addEventListener('change', async () => {
  try { await window.hendy.setAllowIncomingRemote($('#allow-incoming').checked); }
  catch (error) { toast(error.message, true); }
});
$('#origin-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const value = new FormData(event.currentTarget).get('origin');
  try { const origin = await window.hendy.addRemoteOrigin(value); event.currentTarget.reset(); await refreshState(); toast(`Đã phê duyệt ${origin} cho lệnh remote.`); }
  catch (error) { toast(error.message, true); }
});
$('#origin-list').addEventListener('click', async (event) => {
  const remove = event.target.closest('[data-remove-origin]');
  if (!remove) return;
  try { await window.hendy.removeRemoteOrigin(remove.dataset.removeOrigin); await refreshState(); }
  catch (error) { toast(error.message, true); }
});
$('#remote-devices').addEventListener('click', async (event) => {
  const getState = event.target.closest('[data-remote-state]');
  const refresh = event.target.closest('[data-remote-refresh]');
  const activate = event.target.closest('[data-remote-activate]');
  try {
    if (getState) {
      const result = await window.hendy.sendRemoteCommand({ deviceId: getState.dataset.remoteState, action: 'GET_STATE' });
      const tabs = result?.data?.tabs || [];
      alert(`Thiết bị có ${tabs.length} tab:\n` + tabs.map((tab) => `${tab.active ? '• ' : '  '}${tab.title} — ${tab.url}`).join('\n'));
    }
    if (activate || refresh) {
      const deviceId = activate ? activate.dataset.remoteActivate : refresh.dataset.remoteRefresh;
      const result = await window.hendy.sendRemoteCommand({ deviceId, action: 'GET_STATE' });
      const remoteTabs = result?.data?.tabs || [];
      if (!remoteTabs.length) return toast('Thiết bị đích không có tab đang mở.', true);
      if (activate) {
        const choices = remoteTabs.map((tab, index) => `${index + 1}. ${tab.title || tab.label}${tab.active ? ' (đang hoạt động)' : ''}`).join('\n');
        const choice = Number(prompt(`Chọn tab cần kích hoạt:\n${choices}\n\nNhập số thứ tự:`));
        if (!Number.isInteger(choice) || choice < 1 || choice > remoteTabs.length) return;
        await window.hendy.sendRemoteCommand({ deviceId, action: 'ACTIVATE_TAB', payload: { tabId: remoteTabs[choice - 1].id } });
        toast('Đã gửi lệnh chuyển tab tới thiết bị.');
      } else {
        const active = remoteTabs.find((tab) => tab.active) || remoteTabs[0];
        await window.hendy.sendRemoteCommand({ deviceId, action: 'RELOAD_TAB', payload: { tabId: active.id } });
        toast('Đã gửi lệnh tải lại tab đang hoạt động.');
      }
    }
  } catch (error) { toast(error.message, true); }
});

$('#registry-refresh').addEventListener('click', async () => {
  try { registryOverview = await window.hendy.getRegistryOverview(); renderRegistry(); toast('Đã cập nhật Bot Registry và danh sách thiết bị.'); }
  catch (error) { toast(error.message, true); }
});

$('#open-data-folder').addEventListener('click', async () => {
  try { await window.hendy.openDataFolder(); }
  catch (error) { toast(error.message, true); }
});

window.hendy.onState((next) => { state = next; renderAll(); });
window.hendy.onTabs((tabs) => { if (state) { state.tabs = tabs; state.activeTabId = tabs.find((tab) => tab.active)?.id || null; renderTabs(); renderDashboard(); updateBrowserLayout(); } });
window.hendy.onRemoteStatus((status) => { remoteStatus = status; updateStatus(); });
window.hendy.onRemoteDevices((devices) => { remoteDevices = devices || []; renderRemoteDevices(); renderDashboard(); });

(async () => {
  try { await refreshState(); }
  catch (error) { toast(`Không tải được trạng thái: ${error.message}`, true); }
})();
