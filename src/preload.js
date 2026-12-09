'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function invoke(channel, ...args) {
  return ipcRenderer.invoke(channel, ...args);
}

const api = Object.freeze({
  getState: () => invoke('app:get-state'),
  getRegistryOverview: () => invoke('registry:overview'),
  addAccount: (data) => invoke('accounts:add', data),
  copyAccountSecret: (id, field) => invoke('accounts:copy-secret', id, field),
  removeAccount: (id) => invoke('accounts:remove', id),
  openTab: (data) => invoke('browser:open', data),
  activateTab: (id) => invoke('browser:activate', id),
  closeTab: (id) => invoke('browser:close', id),
  navigateTab: (id, url) => invoke('browser:navigate', id, url),
  reloadTab: (id) => invoke('browser:reload', id),
  setBrowserLayout: (layout) => invoke('browser:set-layout', layout),
  saveProxy: (data) => invoke('proxy:save', data),
  removeProxy: (id) => invoke('proxy:remove', id),
  assignProxy: (proxyId, accountId) => invoke('proxy:assign', proxyId, accountId),
  testProxy: (accountId) => invoke('proxy:test', accountId),
  configureHomeProxy: (data) => invoke('homeproxy:configure', data),
  getHomeProxyOverview: () => invoke('homeproxy:overview'),
  importHomeProxyProxies: () => invoke('homeproxy:import-proxies'),
  configureRemote: (data) => invoke('remote:configure', data),
  disconnectRemote: () => invoke('remote:disconnect'),
  setAllowIncomingRemote: (value) => invoke('remote:set-allow-incoming', value),
  addRemoteOrigin: (value) => invoke('remote:add-origin', value),
  removeRemoteOrigin: (value) => invoke('remote:remove-origin', value),
  sendRemoteCommand: (data) => invoke('remote:command', data),
  openDataFolder: () => invoke('app:open-data-folder'),
  onState: (callback) => subscribe('app:state', callback),
  onTabs: (callback) => subscribe('browser:tabs', callback),
  onRemoteStatus: (callback) => subscribe('remote:status', callback),
  onRemoteDevices: (callback) => subscribe('remote:devices', callback)
});

function subscribe(channel, callback) {
  if (typeof callback !== 'function') return () => {};
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('hendy', api);
