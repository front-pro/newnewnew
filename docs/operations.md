# Backend operations

## Runtime

- Node.js 22.5 or newer is required because the data store uses the built-in `node:sqlite` driver.
- `KT_AGENT_DATA_DIR` selects the private data directory. The default is `.data/`.
- Production responses set baseline browser security headers, including a
  Content Security Policy. Deploy behind HTTPS. The current policy allows inline
  scripts/styles for the application shell; move inline bootstrapping to nonce or
  hash-based CSP before tightening that policy further.
- The runtime database is `agent.sqlite`. On first startup, an existing `agent.json` is imported once and retained as a legacy copy. Keep a separate backup before moving a production data directory.
- The SQLite tables and indexes are declared in `app/api/auth/schema.ts`. Startup migration 3 copies existing `app_state` data into relational entity tables; migration 4 separates document versions, shares, group shares, comments, and per-user organization settings into child tables while preserving the original snapshot. Foreign keys cascade document deletion to those child rows, and SQL audit events are append-only. The database file is created at `.data/agent.sqlite` by default (or under `KT_AGENT_DATA_DIR`); it is not a source file and is ignored by Git.
- `npm run build` creates the production build with webpack (`next build --webpack`).

## Production environment

- `KT_AGENT_DATA_DIR`: persistent writable storage location; do not place it in an ephemeral deployment directory.
- `KT_BOOTSTRAP_ADMIN_EMAIL` and `KT_BOOTSTRAP_ADMIN_PASSWORD`: create the first admin when initializing a new database. Use a unique strong password and remove the secret from the runtime environment after provisioning.
- `KT_EMAIL_DELIVERY_URL` and `KT_EMAIL_DELIVERY_TOKEN`: HTTPS JSON endpoint and bearer token for verification and password-reset emails. The endpoint receives `{ "to", "subject", "text" }` and must return a successful HTTP status only after accepting delivery.
- `KT_ANTIVIRUS_COMMAND`: path to an antivirus command that exits with code 0 only when the file is clean. Configure a maintained scanner such as ClamAV. The app removes its temporary scan file after each request; production file parsing returns 503 until a scanner command is configured. Scanner nonzero exits reject the upload. `KT_ANTIVIRUS_ARGS` can provide a JSON array of fixed argument strings before the app appends `--no-summary <temporary-file>`; use it only when the scanner wrapper requires a prefix.
- `KT_PLATFORM_OPERATOR_EMAILS`: comma-separated addresses that receive the separate platform-operator flag.
- `KT_STUN_URLS`: optional comma-separated WebRTC STUN URLs; defaults to `stun:stun.l.google.com:19302` for address discovery. For infrastructure fully controlled by the deployment, set this to an operator-managed STUN service.
- `KT_TURN_URLS`, `KT_TURN_USERNAME`, `KT_TURN_CREDENTIAL`: optional TURN relay settings for participants behind restrictive NATs or firewalls. Use an operator-managed TURN service and keep its credential server-side. Without TURN, some networks cannot establish peer-to-peer media.
- `KT_EMAIL_DEV_TOKENS=1`: test-only switch that returns email tokens in API responses. Never enable it in a public production environment.
- `OPENAI_API_KEY`: optional server-only OpenAI API key used by the AI-assisted A/B document comparison. `OPENAI_MODEL` optionally selects a supported model; defaults to `gpt-4o-mini`. The A/B document text and detected changes are sent to OpenAI only when the user selects the AI analysis action. Without the key, the normal deterministic comparison continues to work and the AI result explains that configuration is missing.

Registration and password reset return `503` in production if email delivery is not configured. Local development can complete those flows by entering the development token returned by the API.

Project calls use the app API for short-lived WebRTC signaling and send audio/video peer-to-peer; the app does not record or persist media. Calls support up to five project members. Both devices must open the same HTTPS deployment URL, sign in, and join the same project; `localhost` is local to each device. Browsers require camera/microphone permission. Configure TURN for reliable connectivity across restrictive networks.

## Backup and restore

Create a consistent SQLite backup while the application may be running:

```powershell
node scripts/backup-store.mjs C:\secure-backups\agent-2026-11-09.sqlite
```

The backup command uses SQLite `VACUUM INTO`, validates database integrity, foreign-key consistency, and application state, and refuses to overwrite a destination file. Store the result outside the application directory with restricted access.

Restore only during a maintenance window with the app stopped:

```powershell
node scripts/restore-store.mjs C:\secure-backups\agent-2026-11-09.sqlite --apply
```

Restore validates database integrity, foreign-key consistency, and application state before replacing the live database, then retains the previous database and SQLite sidecars beside it as a rollback copy. Do not start another app process during restore.

### Scheduled backup rotation

Run a verified snapshot and prune expired managed snapshots with:

```powershell
npm run backup:rotate
```

The script calls the same integrity-checked backup routine above. It keeps at most
30 snapshots and removes snapshots older than 30 days by default. Configure
`KT_AGENT_BACKUP_DIR`, `KT_AGENT_BACKUP_RETENTION_DAYS`, and
`KT_AGENT_BACKUP_RETENTION_COUNT` for the deployment. Keep the backup directory
outside the source checkout and restrict access to it. Schedule this command
daily with the host scheduler (for example, Windows Task Scheduler); set the
task's working directory to the project root and pass the same
`KT_AGENT_DATA_DIR` and backup environment used by the running app. The admin
overview reports the latest managed snapshot and file count, but cannot confirm
that an OS scheduler is installed or that a restore will succeed.

## Email provider contract

The provider endpoint must accept an authenticated `POST` with JSON content type and the email payload above. Keep its token in the server environment only. Verification codes expire after 24 hours and are single-use. Password-reset codes expire after one hour and revoke all existing sessions when consumed.
