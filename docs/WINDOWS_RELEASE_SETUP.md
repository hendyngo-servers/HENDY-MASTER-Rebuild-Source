# HENDY MASTER — protected release setup

The Windows release workflow is manual, main-only, and gated. Runs dispatched from a branch other than `main` skip both jobs. It will not start the Windows build until the live Relay health endpoint succeeds and the Relay rejects anonymous/invalid WSS credentials while accepting the configured Bearer token.

## Repository Actions secrets

Open **Settings → Secrets and variables → Actions → Repository secrets** and add:

- `HENDY_RELAY_TOKEN`: the generated value of the Render service environment variable with the same name. Retrieve it from the Render service Environment page. Do not rotate it as part of this setup.
- `WIN_CSC_LINK`: a base64-encoded, password-protected Authenticode code-signing `.pfx` / `.p12` certificate, or a secure path/HTTPS URL accessible to the Windows runner.
- `WIN_CSC_KEY_PASSWORD`: the password protecting that PFX/P12 private key.

For a PFX/P12 file on Windows PowerShell, create a one-line base64 file locally:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes((Resolve-Path .\publisher-codesign.pfx))) |
  Set-Content -NoNewline .\publisher-codesign.base64.txt
```

Open the base64 file locally and paste its contents into the GitHub secret value field. Do not commit the PFX/P12, the base64 file, or the certificate password. Delete the local base64 copy securely after storing it. The certificate must be a valid code-signing certificate containing its private key; a self-signed certificate is not a substitute for a trusted publisher certificate.

## Run order

From **Actions → HENDY MASTER Windows Release → Run workflow**:

1. `relay-preflight` verifies HTTPS `/health`, WSS `/relay` rejects missing/invalid Bearer tokens, and an authenticated WSS client receives `hello_ack`.
2. Only if step 1 succeeds, `windows-build-sign` installs dependencies, reruns source checks and tests, builds NSIS + portable x64 EXEs, and checks every EXE's Authenticode signature status is `Valid`.
3. Every signed EXE is checked with Authenticode and receives a SHA-256 checksum file. EXEs and `.sha256` files are retained as the `HENDY-MASTER-Windows-x64` workflow artifact for 14 days.

The workflow never prints the values of secrets. A failed Relay preflight prevents the Windows runner from starting.
