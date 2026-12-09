'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { safeWebUrl, safeOrigin, validateProxy, validateRemoteUrl, validateRelayToken, validateRemoteAction } = require('../src/main/validation');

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

test('requires strong, header-safe Relay bearer tokens', () => {
  const token = 'R'.repeat(32) + '._-/+=';
  assert.equal(validateRelayToken(token), token);
  assert.equal(validateRelayToken(`  ${token}  `), token);
  assert.throws(() => validateRelayToken('R'.repeat(31)), /32/);
  assert.throws(() => validateRelayToken('R'.repeat(4097)), /4096/);
  assert.throws(() => validateRelayToken('R'.repeat(31) + ' space'), /hợp lệ/);
  assert.throws(() => validateRelayToken('R'.repeat(31) + '\\n'), /hợp lệ/);
});

test('requires WSS and limits remote command names', () => {
  assert.equal(validateRemoteUrl('wss://relay.example.com/relay'), 'wss://relay.example.com/relay');
  assert.throws(() => validateRemoteUrl('ws://relay.example.com'));
  assert.equal(validateRemoteAction('GET_STATE'), 'GET_STATE');
  assert.throws(() => validateRemoteAction('RUN_SCRIPT'));
});
