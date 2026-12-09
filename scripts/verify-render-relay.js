'use strict';

const assert = require('node:assert/strict');
const { WebSocket } = require('ws');

const relayUrl = process.env.HENDY_RELAY_URL || 'https://hendy-master-relay-1igj.onrender.com';
const token = process.env.HENDY_RELAY_TOKEN || '';

function makeSocketUrl() {
  const base = new URL(relayUrl);
  if (base.protocol !== 'https:') throw new Error('HENDY_RELAY_URL must use HTTPS.');
  const socketUrl = new URL('/relay', base);
  socketUrl.protocol = 'wss:';
  return socketUrl.toString();
}

function expectUnauthorized(socketUrl, authorization) {
  return new Promise((resolve, reject) => {
    const headers = authorization ? { Authorization: authorization } : {};
    const socket = new WebSocket(socketUrl, { headers, handshakeTimeout: 10000 });
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      socket.terminate();
      finish(reject, new Error('Unauthenticated WSS handshake timed out.'));
    }, 11000);
    socket.once('unexpected-response', (_request, response) => {
      const status = response.statusCode;
      response.resume();
      finish(resolve, status);
    });
    socket.once('open', () => {
      socket.close();
      finish(reject, new Error('Relay unexpectedly accepted an unauthenticated WSS handshake.'));
    });
    socket.once('error', (error) => finish(reject, error));
  });
}

function authenticatedHello(socketUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(socketUrl, {
      headers: { Authorization: `Bearer ${token}` },
      handshakeTimeout: 10000,
      maxPayload: 32768
    });
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.close(1000, 'release preflight complete'); } catch { /* already closed */ }
      fn(value);
    };
    const timer = setTimeout(() => {
      socket.terminate();
      finish(reject, new Error('Authenticated WSS hello acknowledgement timed out.'));
    }, 12000);
    socket.once('open', () => {
      socket.send(JSON.stringify({
        type: 'hello',
        deviceId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        label: 'HENDY Release Preflight',
        role: 'MONITOR'
      }));
    });
    socket.on('message', (raw) => {
      let message;
      try { message = JSON.parse(raw.toString('utf8')); }
      catch { return; }
      if (message.type === 'hello_ack') {
        finish(resolve, message);
      }
    });
    socket.once('error', (error) => finish(reject, error));
    socket.once('unexpected-response', (_request, response) => {
      const status = response.statusCode;
      response.resume();
      finish(reject, new Error(`Authenticated WSS handshake returned HTTP ${status}.`));
    });
  });
}

async function main() {
  if (token.length < 32 || token.length > 4096 || !/^[A-Za-z0-9._~+/-]+=*$/.test(token)) {
    throw new Error('HENDY_RELAY_TOKEN secret is missing or is not a valid 32-4096 character Bearer token.');
  }
  const base = new URL(relayUrl);
  const healthUrl = new URL('/health', base);
  const response = await fetch(healthUrl, { signal: AbortSignal.timeout(15000) });
  assert.equal(response.status, 200, 'Relay /health must return HTTP 200.');
  const health = await response.json();
  assert.equal(health.ok, true, 'Relay health payload must report ok=true.');
  assert.equal(health.service, 'hendy-master-relay', 'Unexpected Relay service identity.');

  const socketUrl = makeSocketUrl();
  const anonymousStatus = await expectUnauthorized(socketUrl, '');
  assert.equal(anonymousStatus, 401, 'WSS must reject clients without a Bearer token.');
  const invalidStatus = await expectUnauthorized(socketUrl, 'Bearer invalid-token');
  assert.equal(invalidStatus, 401, 'WSS must reject an invalid Bearer token.');
  const ack = await authenticatedHello(socketUrl);
  assert.equal(ack.type, 'hello_ack');
  assert.equal(ack.deviceId, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc');

  process.stdout.write('Relay preflight passed: HTTPS health, anonymous rejection, invalid-token rejection, and authenticated WSS hello.\n');
}

main().catch((error) => {
  process.stderr.write(`Relay preflight failed: ${error.message}\n`);
  process.exitCode = 1;
});
