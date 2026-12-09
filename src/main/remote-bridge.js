'use strict';

const { WebSocket } = require('ws');
const crypto = require('node:crypto');
const { validateRemoteUrl, validateRelayToken, validateRemoteAction } = require('./validation');

class RemoteBridge {
  constructor({ onStatus, onDevices, onCommand, deviceId }) {
    this.onStatus = onStatus;
    this.onDevices = onDevices;
    this.onCommand = onCommand;
    this.deviceId = deviceId;
    this.socket = null;
    this.url = '';
    this.token = '';
    this.label = 'HENDY Desktop';
    this.devices = new Map();
    this.pending = new Map();
    this.enabled = false;
    this.reconnectTimer = null;
    this.retryDelay = 1000;
  }

  status(state, message = '') {
    this.onStatus?.({ state, message });
  }

  async connect(url, token, label = 'HENDY Desktop') {
    this.disconnect();
    if (!url || !token) throw new Error('Cần URL WSS và token để kết nối.');
    this.url = validateRemoteUrl(url);
    this.token = validateRelayToken(token);
    this.label = label;
    this.enabled = true;
    this.retryDelay = 1000;
    this.openSocket();
  }

  openSocket() {
    if (!this.enabled || this.socket) return;
    this.status('connecting', 'Đang kết nối máy chủ điều khiển…');
    const ws = new WebSocket(this.url, { headers: { Authorization: `Bearer ${this.token}` }, handshakeTimeout: 12000, maxPayload: 32768 });
    this.socket = ws;

    ws.on('open', () => {
      this.retryDelay = 1000;
      this.status('connected', 'Đã kết nối an toàn qua WSS.');
      this.send({ type: 'hello', deviceId: this.deviceId, label: this.label });
    });
    ws.on('message', async (raw) => {
      let message;
      try { message = JSON.parse(raw.toString('utf8')); } catch { return; }
      if (!message || typeof message !== 'object') return;
      if (message.type === 'presence' && typeof message.deviceId === 'string') {
        if (message.deviceId !== this.deviceId) this.devices.set(message.deviceId, { deviceId: message.deviceId, label: String(message.label || 'HENDY Desktop'), online: true });
        this.emitDevices();
        return;
      }
      if (message.type === 'presence_leave' && typeof message.deviceId === 'string') {
        this.devices.delete(message.deviceId);
        this.emitDevices();
        return;
      }
      if (message.type === 'command_result') {
        const pending = this.pending.get(message.requestId);
        if (pending) {
          clearTimeout(pending.timer);
          this.pending.delete(message.requestId);
          pending.resolve(message.result || { ok: false, error: 'Thiết bị không trả kết quả.' });
        }
        return;
      }
      if (message.type === 'command' && message.targetDeviceId === this.deviceId) {
        try {
          const action = validateRemoteAction(message.action);
          const result = await this.onCommand?.(action, message.payload || {}, message.sourceDeviceId);
          this.send({ type: 'command_result', requestId: message.requestId, targetDeviceId: message.sourceDeviceId, result: { ok: true, data: result ?? null } });
        } catch (error) {
          this.send({ type: 'command_result', requestId: message.requestId, targetDeviceId: message.sourceDeviceId, result: { ok: false, error: String(error.message || 'Lệnh bị từ chối.') } });
        }
      }
    });
    ws.on('error', (error) => this.status('error', error.message || 'Lỗi kết nối WSS.'));
    ws.on('close', () => {
      if (this.socket === ws) this.socket = null;
      this.devices.clear();
      this.emitDevices();
      if (this.enabled) {
        this.status('connecting', 'Mất kết nối; đang thử kết nối lại…');
        const delay = this.retryDelay;
        this.retryDelay = Math.min(this.retryDelay * 2, 30000);
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          this.openSocket();
        }, delay);
      } else {
        this.status('disconnected', 'Đã ngắt kết nối.');
      }
    });
  }

  send(message) {
    if (this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }

  async command(deviceId, action, payload = {}) {
    validateRemoteAction(action);
    if (!this.devices.has(deviceId)) throw new Error('Thiết bị đích không còn trực tuyến.');
    const requestId = crypto.randomUUID();
    const sent = this.send({ type: 'command', requestId, targetDeviceId: deviceId, action, payload });
    if (!sent) throw new Error('Chưa kết nối máy chủ điều khiển.');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error('Thiết bị không phản hồi trong thời hạn.'));
      }, 12000);
      this.pending.set(requestId, { resolve, reject, timer });
    });
  }

  emitDevices() {
    this.onDevices?.([...this.devices.values()]);
  }

  disconnect() {
    this.enabled = false;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Đã ngắt kết nối điều khiển.'));
    }
    this.pending.clear();
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      try { socket.close(); } catch { /* no-op */ }
    }
    this.devices.clear();
    this.emitDevices();
    this.status('disconnected', 'Đã ngắt kết nối.');
  }
}

module.exports = { RemoteBridge };
