'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { SecureStore } = require('../src/main/persistence');

const mockSafeStorage = {
  async isAsyncEncryptionAvailable() { return true; },
  async encryptStringAsync(value) { return Buffer.from(`encrypted:${value}`, 'utf8'); },
  async decryptStringAsync(value) { return { result: value.toString('utf8').replace(/^encrypted:/, ''), shouldReEncrypt: false }; }
};

test('stores secrets only as encrypted blobs and returns sanitized public state', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'hendy-store-'));
  const file = path.join(folder, 'state.json');
  try {
    const store = await new SecureStore(file, mockSafeStorage).init();
    await store.setSecret('account:test:password', 'sample-password');
    const raw = await fs.readFile(file, 'utf8');
    assert.equal(raw.includes('sample-password'), false);
    assert.equal(await store.getSecret('account:test:password'), 'sample-password');
    assert.equal(JSON.stringify(store.publicState()).includes('sample-password'), false);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});

test('fails closed when OS encryption is not available', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'hendy-store-'));
  try {
    const unavailable = { ...mockSafeStorage, async isAsyncEncryptionAvailable() { return false; } };
    const store = await new SecureStore(path.join(folder, 'state.json'), unavailable).init();
    await assert.rejects(store.setSecret('account:test:password', 'sample-password'));
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});


test('re-encrypts stored secrets when safeStorage requests key rotation', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'hendy-store-'));
  const file = path.join(folder, 'state.json');
  try {
    let encryptCount = 0;
    const rotating = {
      async isAsyncEncryptionAvailable() { return true; },
      async encryptStringAsync(value) { encryptCount += 1; return Buffer.from(`rotated:${value}`, 'utf8'); },
      async decryptStringAsync(value) { return { result: value.toString('utf8').replace(/^(?:encrypted:|rotated:)/, ''), shouldReEncrypt: value.toString('utf8').startsWith('encrypted:') }; }
    };
    const store = await new SecureStore(file, rotating).init();
    store.state.secrets['account:rotate:password'] = Buffer.from('encrypted:rotate-me').toString('base64');
    await store.save();
    assert.equal(await store.getSecret('account:rotate:password'), 'rotate-me');
    assert.equal(encryptCount, 1);
    const persisted = JSON.parse(await fs.readFile(file, 'utf8'));
    assert.equal(Buffer.from(persisted.secrets['account:rotate:password'], 'base64').toString('utf8'), 'rotated:rotate-me');
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});
