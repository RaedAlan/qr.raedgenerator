# QR.RaedGenerator

Create static QR codes in your browser and manage editable links and dynamic QR codes from a signed-in dashboard. This source preview includes the application, tests, migrations and infrastructure examples. Deployment records and environment-specific runbooks are private. Use a fresh isolated environment for testing. Do not run staging scripts against live services.

The dashboard lives in apps/web, Express in apps/api, contracts in packages/shared and migrations in packages/database. Development uses compose.yaml. Production-like builds opt in to compose.production.yaml with a separate project and secrets. Use Node 24. Run the disposable [candidate script](infra/scripts/candidate.sh) only on a fresh Linux runner with Docker, OpenSSL and sudo.

## Local setup

Use Node.js 24.7 or newer in the 24.x line for [native Argon2id](https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptoargon2algorithm-parameters-callback), npm and Docker Compose v2. From the project root, run these commands in PowerShell on first setup. If PowerShell blocks npm.ps1, use `npm.cmd` and `npx.cmd`.

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm ci
npm run db:up
npm run db:migrate
npm run dev
```

On Linux or macOS, use `cp -n .env.example .env` for the first step. Keep the local database credentials in `.env` consistent with `DATABASE_URL`. If you already have PostgreSQL, set that URL to your development database and skip `db:up`.

Open the [generator](http://127.0.0.1:5173/), [dashboard](http://127.0.0.1:5173/dashboard) or [service status](http://127.0.0.1:5173/status). Vite proxies `/api` to port 3000. Check `GET /api/v1/health` for API liveness and `GET /api/v1/ready` for database connectivity. Stop development with Ctrl+C and run `npm run db:down` to stop PostgreSQL while keeping its volume.

Replace the sample URL to create a static code. The browser keeps the destination in memory and encodes it directly. For an editable destination, verify an account and select **Create QR code** in the dashboard. Save before downloading. The encoded URL remains the same after editing. **Test destination** follows the saved redirect in another tab. Disabling or deleting a resource permanently stops its URL.

## Local manual testing

The manual preview uses Node 24, npm and PostgreSQL 17 binaries (`pg_ctl` and `initdb`). It builds the web app and API, migrates an isolated database on `127.0.0.1:5434` and writes verification and reset messages to `.local-test/mail/`. No Docker or mail credentials are required. The ignored `.local-test/` directory persists between runs and contains private data. Use test credentials only. Normal development, production and automated test settings stay separate.

On this prepared Windows checkout, open PowerShell and run the following. The PATH change lasts only for this terminal. On another machine, put your installed Node 24 and PostgreSQL 17 binaries on PATH and run `npm ci` once first.

```powershell
Set-Location C:\projects\qr.raedgenerator
$env:Path = "$PWD\.npm-cache\m1\node_modules\node-win-x64\bin;$PWD\.npm-cache\m1\node_modules\@embedded-postgres\windows-x64\native\bin;$env:Path"
npm.cmd run manual
```

Use [generator](http://127.0.0.1:5173/), [registration](http://127.0.0.1:5173/register), [sign in](http://127.0.0.1:5173/login), [dashboard](http://127.0.0.1:5173/dashboard), [status](http://127.0.0.1:5173/status) and [API readiness](http://127.0.0.1:3000/api/v1/ready) on the PC. The default redirect origin is `http://localhost:3000`. Stop the preview with Ctrl+C or run `npm.cmd run manual -- --stop` from another terminal in the repository. Wait for PostgreSQL to stop before switching modes.

### Opt in to phone scans

Use a trusted Wi-Fi network. The PC and phone must be on the same subnet. From the prepared terminal, start **one** preview using the PC's current private Wi-Fi IPv4 address. This command discovers it each time.

```powershell
$ip = (Get-NetIPAddress -InterfaceAlias 'Wi-Fi' -AddressFamily IPv4 -AddressState Preferred | Select-Object -First 1).IPAddress
npm.cmd run manual -- --lan $ip
```

Open the printed redirect origin on your phone, for example `http://172.20.10.9:3001/` if that is the PC address. Look for the Smart QR connection message. Only the connection check and redirects are available there. The dashboard and API remain on the PC. Only use non-sensitive destinations because local HTTP traffic is unencrypted. Do not forward ports, expose a tunnel or disable the firewall. If blocked, check client isolation, VPN routing and local firewall policy. No firewall changes are made by this launcher.

Create and download the dynamic sample **after** starting LAN mode. The address and port are part of the encoded URL. Keep the same mode and IP throughout the test. If either changes, download fresh test samples. Keep production domains deferred and these files off distributed materials.

### Manual checklist

1. Confirm status is connected. Generate an anonymous static code for a distinctive URL. Change colors, check the contrast warning and download PNG and SVG. Check DevTools Network for the URL. It should never appear.
2. Register with a test email. Open the newest JSON file in `.local-test/mail/` locally and follow the complete link in its `text` on the PC. Verify, sign in and try password reset. Check that a used link fails and offers recovery.
3. In LAN mode, create a dynamic QR for a phone-reachable HTTPS destination. Note its encoded URL. Save the original PNG and SVG and print private samples with all margins intact.
4. Scan originals on iOS and Android, change the destination and colors, then rescan the same files and prints. Check that the encoded URL stays identical and the new page opens. Confirm static originals still open their initial URL directly. Record OS, device and results.
5. Create a separate short link. Verify distinct addresses, copy, rename, search, filter and test it. Cancel a disable, then disable and delete disposable resources. Check that their URLs stop redirecting and other resources still work. Sign out and stop the preview.

## Redirect API

Use `APP_ORIGIN` (default `http://127.0.0.1:5173`) for the app and `REDIRECT_ORIGIN` (default `http://localhost:3000`) for public URLs. Use distinct hostnames, omit trailing slashes and preserve the public Host header through a proxy. Set both to HTTPS in production. Keep these development URLs off printed material.

Send JSON to `/api/v1`. Include the exact app `Origin` and `X-SmartQR: 1` on writes, including login and logout. Browsers supply Origin automatically. Keep the session cookie on same-origin requests. Errors return `{ "error": { "code": "...", "message": "..." } }`.

| Method and path under `/api/v1` | Body or result |
| --- | --- |
| POST `/auth/register`, `/auth/login` | `email`, `password` (12–256 characters). Registration returns 202. Login sets a Secure HttpOnly cookie and returns 204. |
| POST `/auth/verify/resend`, `/auth/password-reset` | `email`. A new message replaces the previous token for that purpose. |
| POST `/auth/verify`, `/auth/password-reset/confirm` | `token` from the email link fragment. Include the new `password` for reset. Both return 204 on success. |
| GET `/auth/session` | Current account ID, email and verification time. |
| POST `/auth/session/rotate`, `/auth/logout` | Rotate the credential or sign out. |
| POST `/links` | Verified account, `name` and `destinationUrl`. Returns 201 with the link, including `id`, `slug` and `publicUrl`. |
| GET `/links?page=1&limit=20`, GET `/links/:id` | Owner-only page with `items`, `page`, `limit` and `hasMore`, or one owned link. |
| PATCH `/links/:id`, DELETE `/links/:id` | Patch `name`, `destinationUrl` or `status: "DISABLED"`. Deletion returns 204 and permanently reserves the slug. |
| GET `/overview` | Owner counts for standalone links and dynamic QR codes, the shared creation `limit` and the five most recently updated resources. |
| GET/POST `/qr-codes`, GET/PATCH/DELETE `/qr-codes/:id` | Same ownership, verification, paging and edit rules as standalone links. Use the QR ID for management. Responses include `linkId` and `designConfig`. POST and PATCH accept a design such as `{"foreground":"#101D36","background":"#FFFFFF"}`. |
| GET `/analytics/:linkId` | Owner-only `from`, `to`, `timeZone`, `total` and `daily` entries with `date` and `visits`. Use the backing link ID for a QR. |
| PATCH `/account`, POST `/account/password` | Update `displayName` or send `currentPassword` and `newPassword` to change the password and sign out everywhere. |
| GET `/account/export` | Download JSON with the owner's mappings, status and QR designs. Protect this file like the destinations it contains. |
| DELETE `/account` | Send `currentPassword` and `confirmation` set to `DELETE`. Removes account data and resources immediately. The slug registry survives and existing dynamic URLs return 404 permanently. |
| POST `/abuse-reports` | Public form at `/abuse`. Send `publicUrl` on this service and a `reason` of Phishing, Malware, Spam or Other abuse. Returns 202. |
| GET `/operator/reports`, GET `/operator/audit` | Verified operators only. Paginated review queue and moderation history. |
| POST `/operator/links/:id` | Use the link ID, current `updatedAt` from the queue and `action` of QUARANTINE, DISABLE, RESTORE or DISMISS. Refresh on 409. |
| GET `/operator/metrics` | Verified operators can read current process counts for `pending`, `droppedEvents` and `failedWrites`. |

Both collections support `q` (literal substring of name, destination or slug), `status` (`ACTIVE`, `DISABLED`, `QUARANTINED` or `BLOCKED`), `page` and `limit`. The links collection excludes QR backing links. Creating a standalone link to the same destination gives it a different public URL.

### Visits and safeguards

The overview shows usage against `RESOURCE_LIMIT` (default 10). Every saved URL occupies one slot until deleted, including disabled URLs. An excess create returns 409. Editing active resources and downloading images do not consume slots. Traffic throttles return 429 with `Retry-After`. Only enable `TRUST_LOOPBACK_PROXY=true` behind a loopback proxy that replaces forwarded addresses with the actual client address.

Open an individual link or QR code to see recorded GET redirects for today and the preceding 89 UTC dates. The total is the sum of the displayed days. Bots, shared links and repeat visits count. These counts can be incomplete and do not establish physical scans. Days without recorded visits are omitted. See [architecture §5](docs/ARCHITECTURE.md#5-analytics-and-safeguards) for loss, retention and throttling details.

Operators are assigned by a database administrator outside the web app. For a private test, use two verified test accounts and set the reviewer's `users.role` to `OPERATOR` only in the isolated database. From the reviewer's overview open **Review reports**. Decisions resolve the URL's open reports. Restricted links remain in the queue for further action. Operators cannot moderate their own URLs. Account settings at `/dashboard/settings` offer export before irreversible deletion.

With both mail settings blank, development writes messages containing sensitive single-use links to the ignored `.mail/` directory. Open the complete link from the message in the browser and remove the message after testing. For [Resend](https://resend.com/docs/api-reference/emails/send-email), set `RESEND_API_KEY` and `MAIL_FROM` from a [verified domain](https://resend.com/docs/dashboard/domains/introduction) in the untracked `.env`. Production requires both. Automated tests use isolated local mail or a stub provider.

## Workspace map

- `apps/web` contains the React, Vite, and Tailwind frontend.
- `apps/api` contains Express, HTTP tests, and feature directories under `src/modules`.
- `packages/shared` defines status endpoints, request validation and error contracts.
- `packages/database` contains the Prisma client, schema, and migrations. The first migration creates users, links, and QR codes. Each dynamic QR code references one link.
- `compose.yaml` runs local PostgreSQL. `infra/` reserves directories for deployment configuration and scripts.

## Development commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Generate Prisma Client and watch the packages, API, and frontend. |
| `npm run db:dev -- --name add_sessions` | Create and apply a development migration after editing the schema. |
| `npm run db:migrate` | Apply committed migrations. |
| `npm run db:check` | Compare the migrated development database with the Prisma schema. Drift returns exit code 2. |
| `npm run build` | Type-check and build all workspaces into their respective `dist/` directories. |
| `npm start` | Run the compiled API after a build. |
| `npm test` | Discover `*.test.ts` recursively under each workspace's `test/` directory. No database required. |

## Integration and browser checks

Playwright starts its own API and Vite on ports 3100 and 5174. On Windows, use a separate checkout if a running development server locks Prisma Client during generation. From the root with the local setup complete, run

```sh
npm run db:test:up
npm run test:integration
npx playwright install chromium --only-shell
npm run test:e2e
npm run db:down
```

Both test commands apply migrations to the separate `db-test` service on 127.0.0.1:5433. The [test launcher](scripts/test-db.mjs) overrides `DATABASE_URL` for its child processes. Without Compose, provide an empty PostgreSQL 17 database matching the test service in [compose.yaml](compose.yaml). Place API integration tests in `apps/api/integration/**/*.test.ts` and Playwright specs in `e2e/`. Stopping the Compose test container discards its data. The development volume survives `db:down`.

## Readiness recovery

With `npm run dev` running, check [readiness](http://127.0.0.1:3000/api/v1/ready). Run `docker compose stop db` in another terminal. Readiness should change from 200 to 503 while [liveness](http://127.0.0.1:3000/api/v1/health) stays at 200. Run `npm run db:up` and select **Check again**. Expect 200 and a connected status without restarting either app.

[CI](.github/workflows/ci.yml) installs from the lockfile, runs migrations, checks drift, builds and runs all three test suites, then probes the compiled API against PostgreSQL.
