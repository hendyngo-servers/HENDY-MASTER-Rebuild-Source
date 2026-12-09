# HENDY MASTER — Security audit and scope

## Trust boundaries

- Electron Main Process owns local persistence, browser sessions, secret access and remote transport.
- Preload exposes a small allowlisted API; Renderer does not receive Node.js or raw IPC access.
- Relay holds only in-memory live device/Bot metadata and forwards scoped, allowlisted device commands.

## Security controls

- `nodeIntegration: false`, `contextIsolation: true`, sandbox enabled and strict Content Security Policy.
- IPC handlers verify the calling renderer and its local file URL.
- Account, Proxy, HomeProxy and Relay tokens are stored only as OS-encrypted blobs through Electron Safe Storage; the app fails closed if encryption is unavailable.
- Browser pages use isolated Electron sessions without the application preload or Node.js access.
- Website URLs require HTTPS; Proxy protocol/host/port and remote command names are validated.
- Remote navigation/opening must target an origin explicitly allowlisted on the receiving desktop.
- Relay requires Bearer authentication for protected HTTP APIs and WebSocket upgrades, enforces payload and rate limits, routes commands to a specific device and correlates request/results.
- Public `/health` returns only general liveness and counts. Device/Bot APIs expose filtered metadata, never credentials.
- AI Manager UI, AI command parsing, and `/api/ai/*` routes are not part of this source tree. The legacy AI command surface has been removed.
- HomeProxy is read-only for balance/inventory in this build. Purchase and wallet-deposit calls are not included.

## Intentionally excluded

Automatic CAPTCHA solving/submission, remote website login, password synchronization, arbitrary chat injection, unrestricted URL redirect, automatic Bot start/stop, account locking, log clearing and account transactions are not implemented.

## Automated verification

Tests cover encrypted persistence and key rotation, fail-closed storage, URL/Proxy validation, remote action allowlisting, Relay Bearer authentication, WebSocket authorization, targeted device routing, metadata filtering and HTTP 404 responses for removed AI routes.

Not proven by source tests alone: Windows SmartScreen reputation, all third-party Proxy providers, all HomeProxy response variants, external Render uptime or production Bot Agent integration. Windows release signing requires a valid code-signing certificate and protected certificate password.
