'use strict';

const net = require('node:net');
const crypto = require('node:crypto');

function cleanText(value, label, max = 120) {
  if (typeof value !== 'string') throw new Error(`${label} phải là chuỗi.`);
  const result = value.trim();
  if (!result || result.length > max) throw new Error(`${label} không hợp lệ.`);
  return result;
}

function safeWebUrl(value, { allowLocalHttp = false } = {}) {
  const raw = cleanText(value, 'Địa chỉ website', 2048);
  let url;
  try { url = new URL(raw.includes('://') ? raw : `https://${raw}`); }
  catch { throw new Error('Địa chỉ website không hợp lệ.'); }

  if (url.username || url.password) throw new Error('Không đặt username/password trong URL.');
  if (url.protocol !== 'https:') {
    const local = allowLocalHttp && url.protocol === 'http:' &&
      (url.hostname === 'localhost' || net.isIP(url.hostname));
    if (!local) throw new Error('Chỉ chấp nhận HTTPS (HTTP chỉ được dùng cho localhost khi phát triển).');
  }
  if (!url.hostname || url.hostname.length > 253) throw new Error('Tên miền không hợp lệ.');
  url.hash = '';
  return url.toString();
}

function safeOrigin(value) {
  const url = new URL(safeWebUrl(value));
  return url.origin;
}

function validateProxy(input) {
  if (!input || typeof input !== 'object') throw new Error('Cấu hình proxy không hợp lệ.');
  const protocol = String(input.protocol || 'http').toLowerCase();
  if (!['http', 'https', 'socks5'].includes(protocol)) throw new Error('Proxy chỉ hỗ trợ HTTP, HTTPS hoặc SOCKS5.');
  const host = cleanText(String(input.host || ''), 'Proxy host', 253);
  if (!/^[a-z0-9.-]+$/i.test(host) && net.isIP(host) !== 4) throw new Error('Proxy host không hợp lệ. IPv6 chưa được hỗ trợ trong bản này.');
  const port = Number(input.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Proxy port phải từ 1 đến 65535.');
  const username = input.username == null ? '' : String(input.username).trim();
  const password = input.password == null ? '' : String(input.password);
  if (username.length > 256 || password.length > 1024) throw new Error('Thông tin xác thực proxy quá dài.');
  if (Boolean(username) !== Boolean(password)) throw new Error('Proxy cần cả username và password hoặc không cần cả hai.');
  return { protocol, host, port, username, password };
}

function validateRemoteUrl(value) {
  const raw = cleanText(value, 'Địa chỉ máy chủ điều khiển', 2048);
  let url;
  try { url = new URL(raw); } catch { throw new Error('URL máy chủ điều khiển không hợp lệ.'); }
  if (url.protocol !== 'wss:') throw new Error('Máy chủ điều khiển từ xa bắt buộc dùng WSS/TLS.');
  if (url.username || url.password) throw new Error('Không đặt thông tin đăng nhập trong URL.');
  return url.toString();
}

function validateRelayToken(value) {
  if (typeof value !== 'string') throw new Error('Relay token phải là chuỗi.');
  const token = value.trim();
  if (token.length < 32 || token.length > 4096 || !/^[A-Za-z0-9._~+/-]+=*$/.test(token)) {
    throw new Error('Relay token phải có từ 32 đến 4096 ký tự hợp lệ.');
  }
  return token;
}

function validateRemoteAction(action) {
  const allowed = new Set(['GET_STATE', 'ACTIVATE_TAB', 'RELOAD_TAB', 'CLOSE_TAB', 'NAVIGATE_TAB', 'OPEN_TAB']);
  if (!allowed.has(action)) throw new Error('Lệnh điều khiển từ xa không được hỗ trợ.');
  return action;
}

function makeId(prefix = 'id') {
  return `${prefix}_${crypto.randomUUID()}`;
}

module.exports = { cleanText, safeWebUrl, safeOrigin, validateProxy, validateRemoteUrl, validateRelayToken, validateRemoteAction, makeId };
