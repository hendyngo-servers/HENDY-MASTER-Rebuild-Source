'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULT_STATE = () => ({
  schemaVersion: 1,
  deviceId: crypto.randomUUID(),
  accounts: [],
  proxies: [],
  settings: {
    remoteUrl: '',
    remoteEnabled: false,
    remoteControlEnabled: false,
    remoteAllowedOrigins: [],
    appTheme: 'dark'
  },
  secrets: {}
});

class SecureStore {
  constructor(filePath, safeStorage) {
    this.filePath = filePath;
    this.safeStorage = safeStorage;
    this.state = DEFAULT_STATE();
    this.encryptionAvailable = false;
  }

  async init() {
    try {
      this.encryptionAvailable = await this.safeStorage.isAsyncEncryptionAvailable();
    } catch {
      this.encryptionAvailable = false;
    }

    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== 1) {
        throw new Error('Phiên bản dữ liệu không được hỗ trợ.');
      }
      this.state = {
        ...DEFAULT_STATE(),
        ...parsed,
        accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
        proxies: Array.isArray(parsed.proxies) ? parsed.proxies : [],
        settings: { ...DEFAULT_STATE().settings, ...(parsed.settings || {}) },
        secrets: parsed.secrets && typeof parsed.secrets === 'object' ? parsed.secrets : {}
      };
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await this.save();
    }
    return this;
  }

  async save() {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const tempPath = `${this.filePath}.${process.pid}.tmp`;
    await fs.writeFile(tempPath, JSON.stringify(this.state, null, 2), { encoding: 'utf8', mode: 0o600 });
    await fs.rename(tempPath, this.filePath);
  }

  async setSecret(key, value) {
    if (typeof key !== 'string' || !/^[a-zA-Z0-9:_-]{1,180}$/.test(key)) throw new Error('Khóa bí mật không hợp lệ.');
    if (typeof value !== 'string') throw new Error('Giá trị bí mật không hợp lệ.');
    if (!value) {
      delete this.state.secrets[key];
      await this.save();
      return;
    }
    if (!this.encryptionAvailable) throw new Error('Windows Secure Storage chưa sẵn sàng. Không lưu bí mật ở dạng văn bản thuần.');
    const encrypted = await this.safeStorage.encryptStringAsync(value);
    this.state.secrets[key] = encrypted.toString('base64');
    await this.save();
  }

  async getSecret(key) {
    const encoded = this.state.secrets[key];
    if (!encoded) return '';
    if (!this.encryptionAvailable) throw new Error('Không thể giải mã bí mật trên môi trường hiện tại.');
    const bytes = Buffer.from(encoded, 'base64');
    const decrypted = await this.safeStorage.decryptStringAsync(bytes);
    // Electron's async API returns { result, shouldReEncrypt }.
    // Re-encrypt transparently after an OS key rotation or provider change.
    if (typeof decrypted === 'string') return decrypted; // compatibility with older Electron builds
    if (!decrypted || typeof decrypted.result !== 'string') throw new Error('Dữ liệu bí mật không giải mã được.');
    if (decrypted.shouldReEncrypt) {
      const rotated = await this.safeStorage.encryptStringAsync(decrypted.result);
      this.state.secrets[key] = rotated.toString('base64');
      await this.save();
    }
    return decrypted.result;
  }

  async deleteSecret(key) {
    delete this.state.secrets[key];
    await this.save();
  }

  publicState(extra = {}) {
    return {
      deviceId: this.state.deviceId,
      accounts: this.state.accounts.map(({ id, name, siteUrl, createdAt, proxyId, credentialConfigured }) => ({
        id, name, siteUrl, createdAt, proxyId: proxyId || '', credentialConfigured: Boolean(credentialConfigured)
      })),
      proxies: this.state.proxies.map(({ id, label, protocol, host, port, accountId, authConfigured, provider }) => ({
        id, label, protocol, host, port, accountId: accountId || '', authConfigured: Boolean(authConfigured), provider: provider || 'manual'
      })),
      settings: {
        ...this.state.settings,
        remoteTokenConfigured: Boolean(this.state.secrets['remote:token']),
        homeProxyConfigured: Boolean(this.state.secrets['homeproxy:token'])
      },
      encryptionAvailable: this.encryptionAvailable,
      ...extra
    };
  }
}

module.exports = { SecureStore };
