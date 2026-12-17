# Smart QR architecture

## 1. Implemented foundation

The npm workspaces form a TypeScript modular monolith. See the [README](../README.md) for setup and API contracts and the implementation plan for verification status.

| Boundary | Responsibility and interface | Dependencies |
| --- | --- | --- |
| [Web](../apps/web/src/main.tsx) | React 19 and Tailwind 4 generator with lazy-loaded account, dashboard and information screens. Vite 7 proxies `/api` from `127.0.0.1:5173` to `127.0.0.1:3000` in development. | Shared contracts, browser Fetch API |
| [API](../apps/api/src/app.ts) | Express 5 separates public redirects by Host before processing dashboard JSON, sessions or ownership. The [server](../apps/api/src/server.ts) configures mail and runs credential cleanup. | Shared contracts, database package |
| [Shared](../packages/shared/src/index.ts) | Exports status paths, response parsing, strict request schemas and the API error type. | Zod, no server or database imports |
| [Database](../packages/database/src/index.ts) | Exposes a Prisma 6 client and `checkDatabase()`. Local [Compose](../compose.yaml) runs PostgreSQL 17 with a persistent volume. | Prisma Client, `DATABASE_URL` |

**Liveness** — `GET /api/v1/health` returns 200 and `ok` without querying PostgreSQL. This distinguishes a running API from an available database.

**Readiness** — The [status page](../apps/web/src/Information.tsx) requests `GET /api/v1/ready` on load or retry. Express runs `SELECT 1` and returns an uncached JSON `status` of `ready` (200) or `database-unavailable` (503), suppressing database error details. The browser treats timeouts and unexpected responses as `unreachable`. This probe checks connectivity only. Schema drift is a separate [CI check](../.github/workflows/ci.yml).

## 2. Persistence and conventions

- The [Prisma schema](../packages/database/prisma/schema.prisma) and [initial migration](../packages/database/prisma/migrations/20261214000000_init/migration.sql) define `users` → many `links` → zero or one `qr_codes` row per link.
- Email and slug are unique. The owner key is indexed. A QR has a unique link reference and JSONB design settings. The link holds the destination and owner, avoiding a second destination to synchronize.
- Both foreign keys restrict parent deletion. The [M1 migration](../packages/database/prisma/migrations/20261215000000_redirect_core/migration.sql) backfills permanent slug reservations. A PostgreSQL trigger reserves each slug in the insert transaction and prevents slug or owner changes and reversal of retirement. Deleting links and users leaves only the slug in this registry. Integration tests cover the trigger because Prisma schema diff does not check its behavior.
- Target Node.js 24 per [`.nvmrc`](../.nvmrc). Use strict TypeScript and ESM, NodeNext for server packages and bundler resolution for the web app. Generate Prisma Client and build shared packages before consuming their compiled exports. Pair schema changes with migrations.
- Keep the Prisma CLI and Client paired at [6.19.3](https://github.com/prisma/prisma/releases/tag/6.19.3). Root npm overrides apply only to `@prisma/config@6.19.3`. Its `effect` pin predates the [template decoder fix](https://github.com/advisories/GHSA-7589-6fvf-x4pw) and its `deepmerge-ts` pin predates [recursive merge handling](https://github.com/advisories/GHSA-ggr8-5vv4-36mx). Use Effect 3.22.6 and deepmerge-ts 8.0.2. Prisma loads the named `deepmerge` function for configuration. The [v8 changes](https://github.com/RebeccaStevens/deepmerge-ts/releases/tag/v8.0.0) to Maps, custom metadata and in-place merging do not affect this project's plain settings. Re-evaluate both overrides on the next Prisma change.
- Node tests use injected probes for database-independent checks. The [test launcher](../scripts/test-db.mjs) pins integration and Playwright runs to the separate PostgreSQL 17 service on loopback port 5433, overriding any inherited development URL before migration. Compose uses tmpfs for this service to keep test writes out of the persistent development volume. Playwright starts its own API and Vite so the browser exercises the real proxy.

## 3. Redirect core

### 3.1. Accounts (AUTH-01, AUTH-02)

- [Auth routes](../apps/api/src/modules/auth/routes.ts) normalize email and default new accounts to USER. The API uses [Node Argon2id](https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptoargon2algorithm-parameters-callback) with random salts and [OWASP parameters](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#argon2id). Only SHA-256 digests of 256-bit random session and email credentials enter PostgreSQL.
- Resends replace the token for that user and purpose. Verification lasts 24 hours and reset 30 minutes. A conditional update claims the token once in the transaction that verifies the account or replaces its password and revokes all sessions. Login locks the user row and rechecks the password hash before creating a session to serialize against resets.
- The host-only Secure HttpOnly SameSite=Lax cookie rotates at login or explicit rotation. Rotation preserves the seven-day absolute deadline. Requests check expiry directly, with cleanup at startup and hourly. All API mutations require the exact configured Origin and a custom header. Keep the browser and API same-origin and cross-origin requests disabled.
- [Resend](https://resend.com/docs/api-reference/emails/send-email) supports a simple HTTPS integration and [free tier](https://resend.com/docs/knowledge-base/account-quotas-and-limits) for initial testing. Development can use a private file inbox. The browser removes verification and reset fragments from history on load or fragment navigation. [Account screens](../apps/web/src/Account.tsx) submit the token by POST on explicit confirmation. A GET alone never consumes a token.

### 3.2. Links (LINK-01–04)

- [Management](../apps/api/src/modules/links/routes.ts) reads identity from a live session. Creation requires verification. Item queries and mutations include owner and resource ID in the same statement. Missing and other-owned resources return the same 404. Creation retries up to eight random 72-bit base64url candidates, skipping reserved paths and retrying slug uniqueness violations.
- [Redirects](../apps/api/src/modules/links/redirect.ts) use a unique indexed slug lookup and validate the stored target again. [Shared validation](../packages/shared/src/requests.ts) normalizes absolute HTTP(S) URLs and rejects credentials, header injection and the redirect hostname across ports and schemes. No destination is fetched. Active links return an empty uncached 302. Unavailable links return 410, absent links 404 and lookup failures 503 with static error pages.

## 4. QR experience

### 4.1. Browser rendering (QR-01, QR-04, QR-05)

- The [generator](../apps/web/src/Generator.tsx) holds static URLs only in component state. No form submission, storage, analytics, remote assets or site preview requests use the destination. Switching to dynamic creation starts a separate authenticated form. Static payloads preserve spelling and fragments, with an HTTP(S) check and a 2,048-byte limit.
- [qrcode.react 4.2.0](https://github.com/zpao/qrcode.react) supports React 19 and provides a local SVG renderer with no extra runtime dependencies beyond React. The ISC wrapper bundles the MIT-licensed Nayuki encoder. Vite emits dependency licenses alongside [additional notices](../apps/web/public/third-party-notices.txt). Only validated colors and text enter the renderer. Image embedding and raw SVG input are excluded.
- A single SVG matrix with at least M error correction and a [four-module quiet zone](https://www.qrcode.com/en/howto/code.html) drives preview and both exports. [Export helpers](../apps/web/src/qr.ts) serialize the SVG or rasterize it to an integer number of pixels per module at 1,024 pixels or larger. A dark-on-light luminance ratio below 4.5 triggers a warning. This heuristic does not guarantee camera readability.

### 4.2. Dashboard and ownership (DASH-01, AUTH-02, QR-02, QR-03)

- The [dashboard](../apps/web/src/Dashboard.tsx) uses the [management router](../apps/api/src/modules/links/routes.ts) for counts, recent updates and independently paginated collections. A QR is identified by its QR row ID. Its backing link is excluded from standalone endpoints. Even identical destinations get separate slugs for standalone and QR use.
- Prisma nested writes create both records and reserve the slug atomically. A nested update maintains the two existing name columns. Only the link carries ownership, destination, status and slug. The design JSON holds two hex colors. Deletion removes the QR first and its link in the same transaction. No schema changes were needed.
- A dynamic image encodes the configured redirect origin and immutable slug. Changing that origin breaks distributed codes. The Smart QR identity uses blue, ink and white. Both hosts remain local until permanent domains are confirmed. A future web host must serve the app entry for browser routes while preserving API and redirect routing.

### 4.3. Local phone testing

The [manual launcher](../scripts/manual.mjs) builds the app and uses an independent loopback database, local mail and the Vite preview proxy. It leaves normal development and production origin validation intact. Only an explicit LAN address starts the [phone listener](../apps/api/src/local-redirect.ts). It binds that assigned private IPv4 address on port 3001, checks the direct socket peer against the interface subnet and requires the exact Host. A separate Express app serves a connection check and the existing redirect router for GET and HEAD. No management routes, account cookies, web assets or database ports are shared. HTTP traffic is unencrypted. Use only disposable test data on a trusted network. See [manual checks](../README.md#local-manual-testing).

## 5. Analytics and safeguards

### 5.1. Recorded visits (ANALYTICS-01, ANALYTICS-02)

The [M3 migration](../packages/database/prisma/migrations/20261215010000_analytics_safeguards/migration.sql) keys counts by link and UTC date. A completed GET 302 records one visit. HEAD, errors and downloads are excluded. The [buffer](../apps/api/src/modules/analytics/visits.ts) coalesces counts before a one-second flush. A single write can be in flight. Queued and in-flight events together are capped at 4,096, allowing about 40 seconds of stalled writes at 100 visits/s. Overflow drops new events. One atomic additive upsert skips deleted links. A failed batch increments failure and loss counters and is discarded to avoid double counting an uncertain commit.

The server drains on normal shutdown. Crashes can lose recent visits and reset counters. Operators can poll [metrics](../README.md#visits-and-safeguards). External alerting is M4. The API and writer share PostgreSQL, so total database downtime still affects resolution. No raw event, IP address, location or visitor identifier enters analytics.

The [owner endpoint](../apps/api/src/modules/analytics/routes.ts) sums retained days including today. A rolling 90 UTC dates gives recent campaign history without an indefinite total. The 14-day audit window allows short-term incident review while limiting actor history. Reads enforce cutoffs independently of startup and hourly deletion. Resolved reports expire after 14 days. Open reports stay until reviewed or their URL is removed. These MVP defaults require operational and legal review before launch.

### 5.2. Creation and request limits (LIMIT-01)

Both resource types [lock the owner row](../apps/api/src/modules/links/slugs.ts) before counting and inserting a redirect. A disabled or restricted address remains managed until deletion. Each QR uses its one backing link. The PRD draft limit of ten is configurable. Quota checks never run on edits or redirects.

The [single-process limiter](../apps/api/src/rate-limit.ts) uses fixed windows with up to 16,384 keys each, evicting the oldest on saturation. Per peer per minute allow 10 registrations, 20 logins, 10 combined reset and resend requests and 10 reports. Per account allow 30 creates and 10 sensitive settings requests per minute. A separate redirect window allows 1,500 requests per peer per ten seconds, leaving room for campaign bursts without a shared slug cap. Restarts clear windows. Peer addresses are used only in memory. Shared networks and proxy configuration affect fairness. Revisit limits before scaling out.

### 5.3. Abuse and account lifecycle (ABUSE-01, AUTH-02, ACCOUNT-01, LINK-04)

[Reporting](../apps/api/src/modules/abuse/routes.ts) accepts a configured public URL and a reason category without reporter identity or free text. Verified operators review others' links. Decisions lock the link, check the reviewed timestamp, resolve open reports and record actor, resource ID, time and action atomically. Quarantine and operator disable block redirects and owner edits. Clearing moderation preserves the owner's independent disabled state. The queue includes restricted URLs even after report expiry.

[Settings](../apps/api/src/modules/accounts/routes.ts) expose display name changes and a session-scoped JSON export. Password changes and deletion require the current password, rechecked against the locked account. Both revoke sessions. Deletion also requires explicit confirmation, removes dependent data in one transaction and leaves only permanent slug reservations and limited audit history. Deleted operators' audit references are nulled. Resource removal cascades to counts and reports.
