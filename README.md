# HENDY MASTER — Windows desktop + secure Render Relay

HENDY MASTER is rebuilt as two trust boundaries:

1. **Windows desktop**: Electron app for local account vault, isolated browser sessions, per-account proxy, HomeProxy inventory and optional central control.
2. **Render Relay**: authenticated WebSocket relay and read-only Bot/Slave/AI Manager APIs. It stores only live device/Bot metadata in memory; it does not store browser credentials, account passwords, cookies, proxy passwords or HomeProxy tokens.

## Reused from hendy-railway-server

The previous Railway repository provided the useful concepts: Master Control Panel, WebSocket hub, active Slave/device registry, Bot registry and AI Manager command interface. The old unauthenticated HTTP routes and unrestricted broadcast protocol were replaced with Bearer authentication, per-device command routing, payload limits, rate limits and a strict command allowlist.

## Desktop capabilities

- Multiple account profiles with credentials encrypted by Electron safeStorage (Windows DPAPI).
- Separate persistent browser sessions per account and multi-tab controls.
- HTTP, HTTPS and SOCKS5 proxy profiles with encrypted proxy credentials.
- HomeProxy balance/inventory integration; proxy purchases and wallet deposits are deliberately disabled.
- WSS remote presence, device status and opt-in tab controls.
- Bot/AI Hub for read-only status, listing and CSV reports.

No credential scraping, CAPTCHA bypass, password forwarding, remote password injection or arbitrary browser-origin command endpoint is included.

## Build and test

Requirements: Node.js 24+ and Windows 10/11 x64 for the desktop package.

    npm install
    npm run check
    npm test
    npm start

Build Windows x64 packages only after supplying a trusted code-signing certificate:

    npm run build:win

The build is configured to fail closed when code-signing material is unavailable.

## Render deployment

The root render.yaml provisions a separate Singapore Relay web service with a generated HENDY_RELAY_TOKEN, health check /health and WebSocket endpoint /relay. It is configured as a new service and does not adopt/replace other HENDY production services.

The Free tier is for initial smoke testing only; free web services can sleep when idle. Upgrade only after reviewing cost and approving.

After deployment, set the generated Relay token in the desktop application's Remote settings. The token is stored in the local encrypted vault; do not commit it.

## GitHub Actions

- CI checks source syntax and runs tests on Node 24.
- Windows release workflow packages NSIS and portable x64 EXEs.
- Signing requires GitHub Actions Secrets WIN_CSC_LINK and WIN_CSC_KEY_PASSWORD. Never commit certificates or passwords.
