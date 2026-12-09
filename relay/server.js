'use strict';

const http = require('node:http');
const fs = require('node:fs');
const pathModule = require('node:path');
const crypto = require('node:crypto');
const { WebSocketServer, WebSocket } = require('ws');

const ACTIONS = new Set(['GET_STATE', 'ACTIVATE_TAB', 'RELOAD_TAB', 'CLOSE_TAB', 'NAVIGATE_TAB', 'OPEN_TAB']);
const DEVICE_ID = /^[a-f0-9-]{36}$/i;
const BOT_ID = /^[a-zA-Z0-9_-]{1,80}$/;
const REQUEST_ID = /^[a-f0-9-]{36}$/i;
const MAX_BODY = 8 * 1024;
const MAX_CLIENT_MESSAGES_PER_MINUTE = 120;

function secureEquals(candidate, expected) {
  const a = Buffer.from(String(candidate));
  const b = Buffer.from(String(expected));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function safeLabel(value, fallback) {
  return String(value || fallback).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80) || fallback;
}

function send(socket, value) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value));
}

function json(response, status, value, headers = {}) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers
  });
  response.end(JSON.stringify(value));
}

async function readJson(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > MAX_BODY) throw new Error('Request body quá lớn.');
    chunks.push(chunk);
  }
  if (!bytes) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function createRelayServer({ token = process.env.HENDY_RELAY_TOKEN, path: websocketPath = process.env.HENDY_RELAY_PATH || '/relay', host = '0.0.0.0', port = Number(process.env.PORT || 8787), logger = console } = {}) {
  if (typeof token !== 'string' || token.length < 32 || token.length > 4096 || !/^[A-Za-z0-9._~+/-]+=*$/.test(token)) {
    throw new Error('HENDY_RELAY_TOKEN phải có từ 32 đến 4096 ký tự hợp lệ.');
  }
  if (!websocketPath.startsWith('/') || websocketPath.includes('?') || websocketPath.includes('#')) throw new Error('HENDY_RELAY_PATH không hợp lệ.');

  const devices = new Map();
  const bots = new Map();
  const pendingCommands = new Map();
  const perSocketRate = new WeakMap();
  const socketToDevice = new WeakMap();
  const socketToBot = new WeakMap();
  let closing = false;

  function isAuthorized(request) {
    const header = String(request.headers.authorization || '');
    return header.startsWith('Bearer ') && secureEquals(header.slice(7), token);
  }

  function safeSnapshot() {
    const onlineDevices = [...devices.values()].map((device) => ({
      id: device.id,
      label: device.label,
      role: device.role,
      online: true,
      connectedAt: device.connectedAt,
      lastSeen: device.lastSeen
    }));
    const activeBots = [...bots.values()].map((bot) => ({
      id: bot.id,
      name: bot.name,
      status: bot.status,
      updatedAt: bot.updatedAt
    }));
    return { onlineDevices, activeBots, deviceCount: onlineDevices.length, botCount: activeBots.length };
  }

  function broadcast(value, exceptSocket = null) {
    for (const device of devices.values()) {
      if (device.socket !== exceptSocket) send(device.socket, value);
    }
  }

  function removeDevice(socket) {
    const id = socketToDevice.get(socket);
    if (!id || devices.get(id)?.socket !== socket) return;
    devices.delete(id);
    broadcast({ type: 'presence_leave', deviceId: id });
    for (const [requestId, pending] of pendingCommands.entries()) {
      if (pending.sourceSocket === socket || pending.targetSocket === socket) {
        send(pending.sourceSocket, { type: 'command_result', requestId, result: { ok: false, error: 'Thiết bị đã ngắt kết nối.' } });
        clearTimeout(pending.timer);
        pendingCommands.delete(requestId);
      }
    }
  }

  function removeBot(socket) {
    const id = socketToBot.get(socket);
    if (!id || bots.get(id)?.socket !== socket) return;
    bots.delete(id);
    broadcast({ type: 'bot_presence', botId: id, online: false });
  }

  const httpServer = http.createServer(async (request, response) => {
    const pathname = new URL(request.url || '/', 'http://localhost').pathname;
    if (pathname === '/health' || pathname === '/healthz') {
      const snapshot = safeSnapshot();
      json(response, 200, { ok: true, service: 'hendy-master-relay', connectedDevices: snapshot.deviceCount, activeBots: snapshot.botCount });
      return;
    }

    if (request.method === 'GET' && pathname === '/') {
      const indexPath = pathModule.join(__dirname, 'index.html');
      if (fs.existsSync(indexPath)) {
        response.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:"
        });
        response.end(fs.readFileSync(indexPath));
      } else {
        json(response, 200, { service: 'hendy-master-relay', health: '/health', websocket: websocketPath });
      }
      return;
    }

    if (!isAuthorized(request)) {
      json(response, 401, { error: 'Unauthorized' }, { 'www-authenticate': 'Bearer' });
      return;
    }

    if (request.method === 'GET' && pathname === '/api/slaves') {
      json(response, 200, safeSnapshot().onlineDevices);
      return;
    }
    if (request.method === 'GET' && pathname === '/api/bots') {
      json(response, 200, safeSnapshot().activeBots);
      return;
    }
    if (request.method === 'GET' && pathname === '/api/bots/export.csv') {
      const rows = [['id', 'name', 'status', 'updatedAt']];
      for (const bot of safeSnapshot().activeBots) rows.push([bot.id, bot.name, bot.status, bot.updatedAt]);
      const csv = rows.map((row) => row.map((value) => `"${String(value ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
      response.writeHead(200, {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="hendy-bots.csv"',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff'
      });
      response.end(`\uFEFF${csv}`);
      return;
    }
    if (request.method === 'POST' && pathname === '/api/bots/register') {
      try {
        const body = await readJson(request);
        const id = String(body.id || '');
        if (!BOT_ID.test(id)) throw new Error('Bot ID không hợp lệ.');
        const bot = {
          id,
          name: safeLabel(body.name, 'HENDY Bot'),
          status: ['RUNNING', 'STOPPED', 'DEGRADED'].includes(body.status) ? body.status : 'RUNNING',
          updatedAt: new Date().toISOString(),
          socket: null
        };
        bots.set(id, bot);
        broadcast({ type: 'bot_presence', botId: id, online: true, name: bot.name, status: bot.status });
        json(response, 201, { success: true, bot: { id: bot.id, name: bot.name, status: bot.status, updatedAt: bot.updatedAt } });
      } catch (error) {
        json(response, 400, { error: error.message || 'Bot registration failed.' });
      }
      return;
    }
    json(response, 404, { error: 'Not found' });
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024, perMessageDeflate: false, clientTracking: false });
  httpServer.on('upgrade', (request, socket, head) => {
    let pathname;
    try { pathname = new URL(request.url || '/', 'http://localhost').pathname; }
    catch { socket.destroy(); return; }
    // Desktop clients use native WebSocket and do not send Origin. Browser-origin clients are refused.
    if (pathname !== websocketPath || request.headers.origin || !isAuthorized(request) || closing) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws, request));
  });

  wss.on('connection', (socket) => {
    socket.isAlive = true;
    socket.on('pong', () => { socket.isAlive = true; });
    socket.on('message', (raw) => {
      const now = Date.now();
      let rate = perSocketRate.get(socket);
      if (!rate || now - rate.startedAt >= 60_000) rate = { startedAt: now, count: 0 };
      rate.count += 1;
      perSocketRate.set(socket, rate);
      if (rate.count > MAX_CLIENT_MESSAGES_PER_MINUTE) { socket.close(1008, 'Rate limit exceeded'); return; }

      let message;
      try { message = JSON.parse(raw.toString('utf8')); }
      catch { socket.close(1008, 'Invalid JSON'); return; }
      if (!message || typeof message !== 'object' || Array.isArray(message)) return;

      if (message.type === 'hello') {
        const id = String(message.deviceId || '');
        if (!DEVICE_ID.test(id)) { socket.close(1008, 'Invalid device id'); return; }
        const old = devices.get(id);
        if (old && old.socket !== socket) old.socket.close(4001, 'Device reconnected');
        const device = {
          id,
          label: safeLabel(message.label, 'HENDY Device'),
          role: ['MASTER', 'MANAGED', 'MONITOR'].includes(message.role) ? message.role : 'MANAGED',
          socket,
          connectedAt: old?.connectedAt || new Date().toISOString(),
          lastSeen: new Date().toISOString()
        };
        devices.set(id, device);
        socketToDevice.set(socket, id);
        for (const peer of devices.values()) {
          if (peer.socket !== socket) send(socket, { type: 'presence', deviceId: peer.id, label: peer.label, role: peer.role, online: true });
        }
        broadcast({ type: 'presence', deviceId: id, label: device.label, role: device.role, online: true }, socket);
        send(socket, { type: 'hello_ack', deviceId: id });
        return;
      }

      if (message.type === 'heartbeat') {
        const id = socketToDevice.get(socket);
        if (id && devices.get(id)?.socket === socket) devices.get(id).lastSeen = new Date().toISOString();
        send(socket, { type: 'heartbeat_ack', at: Date.now() });
        return;
      }

      if (message.type === 'bot_register') {
        const id = String(message.botId || '');
        if (!BOT_ID.test(id)) { socket.close(1008, 'Invalid bot id'); return; }
        const bot = {
          id,
          name: safeLabel(message.name, 'HENDY Bot'),
          status: ['RUNNING', 'STOPPED', 'DEGRADED'].includes(message.status) ? message.status : 'RUNNING',
          updatedAt: new Date().toISOString(),
          socket
        };
        bots.set(id, bot);
        socketToBot.set(socket, id);
        broadcast({ type: 'bot_presence', botId: id, online: true, name: bot.name, status: bot.status }, socket);
        send(socket, { type: 'bot_register_ack', botId: id });
        return;
      }

      if (message.type === 'command') {
        const sourceId = socketToDevice.get(socket);
        const targetId = String(message.targetDeviceId || '');
        const requestId = String(message.requestId || '');
        const action = String(message.action || '');
        const target = devices.get(targetId);
        if (!sourceId || !target || target.socket === socket || !ACTIONS.has(action) || !REQUEST_ID.test(requestId) || pendingCommands.has(requestId)) {
          send(socket, { type: 'command_result', requestId, result: { ok: false, error: 'Lệnh không hợp lệ hoặc thiết bị offline.' } });
          return;
        }
        const payload = message.payload && typeof message.payload === 'object' && !Array.isArray(message.payload) ? message.payload : {};
        const sourceSocket = socket;
        const timer = setTimeout(() => {
          const pending = pendingCommands.get(requestId);
          if (!pending) return;
          pendingCommands.delete(requestId);
          send(sourceSocket, { type: 'command_result', requestId, result: { ok: false, error: 'Thiết bị không phản hồi trong thời hạn.' } });
        }, 15_000);
        timer.unref?.();
        pendingCommands.set(requestId, { sourceSocket, targetSocket: target.socket, timer });
        send(target.socket, { type: 'command', requestId, targetDeviceId: targetId, sourceDeviceId: sourceId, action, payload });
        return;
      }

      if (message.type === 'command_result') {
        const requestId = String(message.requestId || '');
        const pending = pendingCommands.get(requestId);
        if (!pending || pending.targetSocket !== socket) return;
        clearTimeout(pending.timer);
        pendingCommands.delete(requestId);
        const result = message.result && typeof message.result === 'object' ? message.result : { ok: false, error: 'No result' };
        send(pending.sourceSocket, { type: 'command_result', requestId, result });
        return;
      }

      send(socket, { type: 'error', message: 'Unsupported message type.' });
    });

    socket.on('close', () => {
      removeDevice(socket);
      removeBot(socket);
    });
    socket.on('error', () => {
      removeDevice(socket);
      removeBot(socket);
    });
  });

  const heartbeat = setInterval(() => {
    for (const device of devices.values()) {
      if (!device.socket.isAlive) { device.socket.terminate(); continue; }
      device.socket.isAlive = false;
      device.socket.ping();
    }
  }, 30_000);
  heartbeat.unref?.();

  async function listen() {
    await new Promise((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(port, host, resolve);
    });
    const address = httpServer.address();
    logger.info?.(`[HENDY RELAY] listening on ${address.port}${websocketPath}`);
    return address;
  }

  async function close() {
    closing = true;
    clearInterval(heartbeat);
    for (const pending of pendingCommands.values()) clearTimeout(pending.timer);
    pendingCommands.clear();
    for (const device of devices.values()) device.socket.close(1001, 'Server shutting down');
    devices.clear();
    bots.clear();
    await new Promise((resolve) => httpServer.close(() => resolve()));
  }

  return { httpServer, wss, devices, bots, listen, close, snapshot: safeSnapshot };
}

async function startRelay() {
  const relay = createRelayServer();
  await relay.listen();
  const shutdown = async () => {
    try { await relay.close(); process.exit(0); }
    catch { process.exit(1); }
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return relay;
}

if (require.main === module) {
  startRelay().catch((error) => {
    process.stderr.write(`[HENDY RELAY] ${error.message}\n`);
    process.exit(1);
  });
}

module.exports = { createRelayServer, ACTIONS };
