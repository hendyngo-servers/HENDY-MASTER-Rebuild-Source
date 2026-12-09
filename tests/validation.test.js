'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { safeWebUrl, safeOrigin, validateProxy, validateRemoteUrl, validateRemoteAction } = require('../src/main/validation');

test('accepts HTTPS website URLs and normalizes missing scheme', () => {
  assert.equal(safeWebUrl('example.com'), 'https://example.com/');
  assert.equal(safeOrigin('https://example.com/path'), 'https://example.com');
});

test('blocks unsafe URL protocols and embedded credentials', () => {
  assert.throws(() => safeWebUrl('javascript:alert(1)'));
  assert.throws(() => safeWebUrl('https://user:pass@example.com'));
  assert.throws(() => safeWebUrl('http://example.com'));
});

test('validates supported proxy types and ports', () => {
  assert.deepEqual(validateProxy({ protocol: 'socks5', host: '127.0.0.1', port: 1080 }), {
    protocol: 'socks5', host: '127.0.0.1', port: 1080, username: '', password: ''
  });
  assert.throws(() => validateProxy({ protocol: 'ftp', host: '127.0.0.1', port: 21 }));
  assert.throws(() => validateProxy({ protocol: 'http', host: 'proxy.example', port: 70000 }));
  assert.throws(() => validateProxy({ protocol: 'http', host: 'proxy.example', port: 8080, username: 'u' }));
});

test('requires WSS and limits remote command names', () => {
  assert.equal(validateRemoteUrl('wss://relay.example.com/relay'), 'wss://relay.example.com/relay');
  assert.throws(() => validateRemoteUrl('ws://relay.example.com'));
  assert.equal(validateRemoteAction('GET_STATE'), 'GET_STATE');
  assert.throws(() => validateRemoteAction('RUN_SCRIPT'));
});
