# HENDY MASTER — Windows desktop + secure Render Relay

HENDY MASTER is a security-first Electron desktop application with a separately deployed Render Relay.

## Scope

- Encrypted local account profiles using Electron safeStorage (Windows DPAPI).
- Isolated browser sessions and multi-tab management.
- Per-account HTTP, HTTPS and SOCKS5 proxy profiles.
- HomeProxy balance/inventory read-only integration; purchases and deposits remain disabled.
- Authenticated WSS Relay for device presence and narrowly scoped tab control.
- Bot/device registry metadata only. **AI Manager, AI command execution and AI endpoints are removed from the product scope.**

## Security boundaries

- No password, cookie, account credential or proxy secret synchronization to Relay.
- No CAPTCHA bypass, remote password injection, arbitrary command broadcast or credential scraping.
- Relay requires a generated `HENDY_RELAY_TOKEN` for protected HTTP and WebSocket routes.
- Public endpoint is health/status only; device commands are target-scoped and allowlisted.
- Local secrets are encrypted with OS-backed storage; never commit tokens or certificates.

## Build

Requirements: Node.js 24+, Windows 10/11 x64.

```sh
npm install
npm run check
npm test
npm start
```

Windows packages are built with:

```sh
npm run build:win
```

The build intentionally fails closed unless a trusted code-signing certificate is configured. GitHub Actions signing secrets are `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD`; these require a certificate and password supplied by the owner. They cannot be fabricated by the workflow.

## Render Relay

`render.yaml` provisions a separate Singapore web service with a generated `HENDY_RELAY_TOKEN`, `/health` health check and `/relay` WebSocket path. Review the Render Blueprint plan before applying it. The Free tier may sleep when idle.

After deployment, configure the desktop app with the Relay WSS URL and token. Never place the token in source code or commit history.

## CI and release

CI validates syntax and security tests on Node 24. A Windows release workflow should run only after source integration and CI pass. Signing is enabled only when the owner adds the two certificate secrets above.
