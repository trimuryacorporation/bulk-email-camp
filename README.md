# Trimurya Email Automation

Monorepo foundation for Trimurya Corporation Private Limited. Frontend source is JavaScript React (`.jsx`) and backend source is JavaScript (`.js`). The backend connects to MongoDB Atlas database `bulkemai`; its User model maps to the existing `user` collection. The implemented workflows are authenticated sign-in, database-derived dashboard metrics, role-scoped contact management and CSV import, consent recording, soft deletion, campaign drafts, recipient selection, and SMTP campaign sending with per-recipient result records.

## Code layout

- `frontend/app/` — Next.js routes and page styling.
- `frontend/components/` — contacts and campaign workflows.
- `frontend/services/` — API client and CSV parsing/preview.
- `backend/src/` — Express API entry point, auth middleware, MongoDB connection/models, and feature routers.
- `backend/scripts/` — administrator bootstrap script.
- `docker-compose.yml` — API and web containers; database is MongoDB Atlas.

## Requirements

- Node.js 22+ and npm
- A MongoDB Atlas cluster and database user with read/write access to `bulkemai`
- Docker Compose (optional)

## Local development

1. Copy the backend environment template:

   ```powershell
   Copy-Item backend\.env.example backend\.env
   $bytes = New-Object byte[] 32
   $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
   $rng.GetBytes($bytes)
   $rng.Dispose()
   $jwtSecret = [Convert]::ToBase64String($bytes)
   (Get-Content backend\.env -Raw).Replace('replace-with-at-least-32-random-bytes', $jwtSecret) | Set-Content backend\.env
   notepad backend\.env
   ```

   In Atlas, create a database user, allow your client/VPS IP in Network Access, and copy the Atlas driver URI into `MONGODB_URI` (`MONGO_URI` and `MONGO_URL` are also accepted). Keep the URI private and percent-encode special characters in the database user's password. Set `MONGODB_DB_NAME=bulkemai`, `JWT_SECRET` (at least 32 characters), `BOOTSTRAP_ADMIN_EMAIL`, and `BOOTSTRAP_ADMIN_PASSWORD` (at least 8 characters). SMTP may be configured through the administrator's Settings page or with `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, and `SMTP_PASS` in `backend/.env`. Use an app password where required by your provider; port 587 normally uses `SMTP_SECURE=false`, while port 465 normally uses `SMTP_SECURE=true`. Saved SMTP passwords are encrypted using `JWT_SECRET`; keep that secret stable or re-enter the SMTP password after rotating it. Set `PUBLIC_API_URL` to the externally reachable API base ending in `/api` (for example `https://api.example.com/api`) to enable open tracking and unsubscribe links. Localhost URLs cannot be reached by recipients. To enable private Google Sheets recipient imports, enable the Google Sheets API in Google Cloud, create a service account, set its JSON credentials as a single-line `GOOGLE_SERVICE_ACCOUNT_JSON` value in `backend/.env` (with escaped `\\n` in the private key), and share each recipient sheet with the service-account email shown in the campaign composer as Viewer. Keep the credentials server-side and never commit them. If Atlas SRV DNS resolution fails on your network, optionally set `MONGO_DNS_SERVERS=1.1.1.1,8.8.8.8`. The API loads `backend/.env` automatically. Never commit it.
2. Install dependencies, then create the admin account:

   ```powershell
   npm install
   npm run db:seed
   ```

3. In separate terminals run `npm run dev:api` and `npm run dev:web`. Or start the backend directly from its folder:

   ```powershell
   Set-Location backend
   node server.js
   ```

4. Visit http://localhost:3000. API health check is http://localhost:5000/api/health.

The admin seed is explicit and promotes the configured bootstrap account to `SUPER_ADMIN` (creating it if it does not exist). Run `npm run db:seed` to bootstrap/promote the account. Keep bootstrap credentials out of source control and rotate the password after initial setup. Mongoose creates collections and indexes automatically.

## Docker Compose

```powershell
# Create backend/.env using the steps above before starting.
docker compose up --build -d
docker compose exec api npm run db:seed
```

Atlas stores the application data. Docker Compose does not start a local database. Production still requires a host firewall, HTTPS termination/reverse proxy, restricted API access, backup/restore drills, and production secrets management; Compose here is a deployment foundation, not a fully hardened VPS release.

## API implemented in this slice

- `POST /api/auth/login` — bcrypt password verification, short-lived JWT.
- `GET /api/auth/me`, `PUT /api/auth/me` — view and update the signed-in user's name and profile photo (PNG/JPEG/WebP, under 1 MB); email and role are read-only.
- `GET /api/users`, `POST /api/users`, `PUT /api/users/:id`, `DELETE /api/users/:id` — super-admin-only user creation, role/access management, password reset, and soft deletion. The API refreshes the account's role on each authenticated request; at least one active super admin must remain.
- `GET /api/settings/smtp`, `PUT /api/settings/smtp` — administrator-only SMTP configuration and plain-text outgoing signature; the SMTP password is encrypted in MongoDB and is never returned by the API.
- `GET /api/settings/signature` — authenticated current outgoing signature for display in the campaign composer.
- `POST /api/settings/smtp/test` — administrator-only SMTP connection and authentication check; returns a safe, actionable error without exposing credentials.
- `GET /api/settings/imap`, `PUT /api/settings/imap` — administrator-only incoming IMAP configuration; the password is encrypted in MongoDB and is never returned by the API. Inbox synchronization is not implemented yet.
- `GET /api/dashboard/stats` — aggregates persisted event and contact rows; no fabricated analytics.
- `GET /api/contacts?q=&page=`, `POST /api/contacts`, `PUT /api/contacts/:id`, `DELETE /api/contacts/:id` — paginated, role-scoped contact CRUD and soft deletion.
- `POST /api/contacts/import` — batches up to 500 CSV-parsed rows with required `name,email` columns, skips duplicates, and reports rejected rows. Optional `consent,consentSource` columns record permission when provided; consent is never inferred, so rows without it remain ineligible for campaigns.
- `POST /api/contacts/recipient-import/excel`, `POST /api/contacts/recipient-import/google-sheet` — read an Email column from an `.xlsx`/`.csv` file or a private Google Sheet (service account required), then match only existing contacts with recorded consent that are not unsubscribed. Imports return contact IDs and counts only, never email addresses; each campaign is limited to 500 recipients.
- `GET /api/campaigns`, `POST /api/campaigns`, `GET /api/campaigns/:id`, `PUT /api/campaigns/:id` — persisted campaign drafts; only drafts are editable.
- `GET /api/campaigns/:id/recipients`, `POST /api/campaigns/:id/recipients` — recipient management restricted to consented, non-unsubscribed contacts in the caller's access scope.
- `POST /api/campaigns/:id/send` — sends a saved draft through configured SMTP, rechecks consent before delivery, and records each accepted, failed, or suppressed recipient plus campaign email events. Campaign sending is sequential and runs in the API request; a campaign can contain at most 500 recipients.
- `POST /api/campaigns/:id/schedule` — schedule a saved draft for a future date and time; the API scheduler checks every 15 seconds and requires the API process to be running at the scheduled time.
- `GET /api/inbox/sent?page=1` — paginated list of sent campaign messages with recipient and estimated-open status.
- `GET /api/inbox/opens?after=<ISO-date>` — newly recorded open events for in-app notifications.
- `GET /api/tracking/open/:token.gif` — public transparent tracking pixel; records the first open event for a sent recipient.
- `GET /api/tracking/unsubscribe/:token`, `POST /api/tracking/unsubscribe/:token` — unsubscribe confirmation and one-click unsubscribe endpoints.

Protected API endpoints require `Authorization: Bearer <accessToken>`. `/api/docs` currently returns a basic JSON service descriptor; interactive OpenAPI/Swagger documentation is not configured.

## Integration status

The initial bootstrap account has the `SUPER_ADMIN` role. It can manage users and assign `SUPER_ADMIN`, `ADMIN` (SMTP settings), or `STAFF` access. Super admins use the regular sign-in form. The workspace root also supplies branded page metadata and a favicon; set `NEXT_PUBLIC_SITE_URL` to the canonical public HTTPS site URL at build time to resolve social preview image URLs. Google search appearance still depends on the deployed public URL, indexing, and Google's own results processing.

Sending is SMTP-backed, supports attachments up to 8 MB total, includes a plain-text alternative (generated from the HTML when omitted), appends the configured outgoing signature to every campaign, and adds one-click unsubscribe headers and links when `PUBLIC_API_URL` is configured. Recipient lists can be imported from `.xlsx`/`.csv` files or private Google Sheets. Open tracking is approximate: image blocking may miss reads and privacy proxies may report opens without a person reading the email. Tracking and unsubscribe links require `PUBLIC_API_URL` to be publicly reachable. Final delivery and bounce tracking are not confirmed without provider webhooks. Configure SPF and DKIM exactly as published by the sending-mail provider, and publish a DMARC policy for the sender domain; use a verified sender aligned with that domain. Gmail spam placement depends on authentication, reputation, recipient engagement, and content; application code cannot guarantee inbox placement. The current dependency audit reports known vulnerabilities, including a critical frontend dependency advisory; upgrade and re-audit before production deployment. Verify provider compliance and test all opt-out/tracking flows before production campaigns.

## Security notes

Use HTTPS in every non-local environment. Keep secrets server-side, restrict allowed origins, rotate JWT and database secrets, apply least-privilege database access, and establish retention, consent, suppression, backup, and privacy workflows before importing real contact data. Syntax checks do not prove mailbox ownership or consent.
# bulk-email-camp
# bulk-email-camp
