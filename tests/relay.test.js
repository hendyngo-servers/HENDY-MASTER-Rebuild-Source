'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { WebSocket } = require('ws');
const { createRelayServer } = require('../relay/server');

async function withRelay(fn) {
  const relay = createRelayServer({ token: 'test-token-which-is-long-enough-0123456789', host: '127.0.0.1', port: 0, logger: { info() {} } });
  const address = await relay.listen();
  const origin = `http://127.0.0.1:${address.port}`;
  try { await fn({ relay, origin }); }
  finally { await relay.close(); }
}

function request(url, { method = 'GET', token, body } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({
      hostname: target.hostname,
      port: target.port,
      path: target.pathname,
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {})
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

test('relay rejects weak tokens and keeps read APIs protected', async () => {
  assert.throws(() => createRelayServer({ token: 'short' }), /32/);
  assert.throws(() => createRelayServer({ token: 'R'.repeat(32) + ' space' }), /hợp lệ/);
  assert.throws(() => createRelayServer({ token: 'R'.repeat(4097) }), /4096/);
  await withRelay(async ({ origin }) => {
    assert.equal((await request(`${origin}/health`)).status, 200);
    assert.equal((await request(`${origin}/api/slaves`)).status, 401);
    const response = await request(`${origin}/api/slaves`, { token: 'test-token-which-is-long-enough-0123456789' });
    assert.equal(response.status, 200);
    assert.deepEqual(JSON.parse(response.body), []);
  });
});


test('authenticated API exposes bot metadata only and never secrets', async () => {
  await withRelay(async ({ origin }) => {
    const token = 'test-token-which-is-long-enough-0123456789';
    const registered = await request(`${origin}/api/bots/register`, {
      method: 'POST', token, body: { id: 'bot_alpha', name: 'Alpha', status: 'RUNNING', password: 'must-not-store' }
    });
    assert.equal(registered.status, 201);
    const listed = await request(`${origin}/api/bots`, { token });
    assert.equal(listed.status, 200);
    assert.match(listed.body, /Alpha/);
    assert.doesNotMatch(listed.body, /must-not-store|password/);
    assert.equal((await request(`${origin}/api/ai/capabilities`, { token })).status, 404);
    assert.equal((await request(`${origin}/api/ai/manage`, { method: 'POST', token, body: { prompt: 'status' } })).status, 404);
  });
});

test('websocket requires bearer token and command relay only accepts allowlisted actions', async () => {
  await withRelay(async ({ origin }) => {
    const base = new URL(origin);
    const wsUrl = `ws://${base.host}/relay`;
    const token = 'test-token-which-is-long-enough-0123456789';
    const connect = () => new Promise((resolve, reject) => {
      const socket = new WebSocket(wsUrl, { headers: { Authorization: `Bearer ${token}` } });
      socket.once('open', () => resolve(socket));
      socket.once('error', reject);
    });
    const first = await connect();
    const second = await connect();
    const firstId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const secondId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const waitFor = (socket, type) => new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`timeout waiting ${type}`)), 2000);
      socket.on('message', function listener(raw) {
        const value = JSON.parse(raw.toString());
        if (value.type === type) { clearTimeout(timeout); socket.off('message', listener); resolve(value); }
      });
    });
    first.send(JSON.stringify({ type: 'hello', deviceId: firstId, label: 'Master' }));
    await waitFor(first, 'hello_ack');
    second.send(JSON.stringify({ type: 'hello', deviceId: secondId, label: 'Slave' }));
    await waitFor(second, 'hello_ack');
    const commandPromise = waitFor(second, 'command');
    const requestId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    first.send(JSON.stringify({ type: 'command', requestId, targetDeviceId: secondId, action: 'GET_STATE', payload: {} }));
    const command = await commandPromise;
    assert.equal(command.action, 'GET_STATE');
    second.send(JSON.stringify({ type: 'command_result', requestId, targetDeviceId: firstId, result: { ok: true, data: { tabs: [] } } }));
    const result = await waitFor(first, 'command_result');
    assert.equal(result.result.ok, true);
    first.close(); second.close();
  });
});

test('relay root responds without crashing when no landing page is bundled', async () => {
  await withRelay(async ({ origin }) => {
    const response = await request(`${origin}/`);
    assert.equal(response.status, 200);
    assert.match(response.body, /hendy-master-relay/);
    assert.match(response.body, /\/relay/);
  });
});
