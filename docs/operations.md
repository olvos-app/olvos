# Operations

For whoever runs the server: see what Olvos is doing, know when something is wrong, and fix it. For installing it, see
the [deploy guide](deploy.md). For every setting, see [self-hosting](self-hosting.md#configuration-reference).

> **Usual tasks:** [back up](#backups), [restore](#restoring), [update](#upgrades-and-rollback), and
> [get a source syncing again](#a-source-that-stops-syncing).

Olvos has no telemetry. Logs and metrics stay on your server, and nothing here sends data anywhere unless you set
that up yourself.

## Health checks

| Endpoint       | Answers                   | Use it for                             |
| -------------- | ------------------------- | -------------------------------------- |
| `GET /healthz` | Is the process up?        | Liveness: restart the container if not |
| `GET /readyz`  | Can it read its database? | Readiness: send traffic only if `200`  |

Both need no sign-in and reveal nothing except `ok` or `unavailable`. The Docker image, `render.yaml` and `fly.toml`
already use `/healthz`.

## Logs

Logs go to standard output, one line per event.

| Setting            | Default | Options                                 |
| ------------------ | ------- | --------------------------------------- |
| `OLVOS_LOG_LEVEL`  | `info`  | `debug`, `info`, `warn`, `error`, `off` |
| `OLVOS_LOG_FORMAT` | `text`  | `text` to read, `json` for a log tool   |

```sh
docker compose logs -f olvos          # follow
docker compose logs olvos | grep ERROR # find problems
```

The Docker commands on this page use the names in the repository's `docker-compose.yml`. With the VPS or tunnel files,
run `docker compose exec olvos …` in their folder where a command says `docker exec olvos …`.

With `json`, each line is one object:

```json
{
  "time": "2026-10-31T10:00:00.000Z",
  "level": "warn",
  "event": "sign_in_refused",
  "requestId": "3f2b8c1e-…",
  "method": "POST",
  "route": "/api/auth/login",
  "status": 401,
  "ms": 203
}
```

### What is logged

**`error`**

- Requests: `request` with a 5xx status, `request_failed`, `not_ready`
- The server: `scheduler_failed`, `server_error`, `crashed`

**`warn`**

- Sign-in: `sign_in_refused`, `refused_without_sign_in`, `oidc_failed`
- Background work: `background_work_failed`, `background_sync_failed`, `price_update_failed`, `notification_failed`,
  `signal_chat_failed`
- Backups: `backup_failed`, `backup_values_unread`, `backup_check_left`, `backup_check_unsaved`
- Data: `change_not_recorded`, `data_erased`

**`info`** (the default)

- The server: startup, `shutting_down`
- Sign-in: `signed_in` (single sign-on)
- Your data: `source_synced`, `backup_saved`, `receipt_read`
- Market data: `asset_lists`, `provider_facts`, `news_read`, `signals_read`
- `slow_request`: over 250 ms, with its route and duration

**`debug`**

- Every `request`, with its route, status and duration

### What is never logged

Logs say what happened to the system, never what's in your data. Amounts, balances, account and merchant names,
descriptions, notes, credentials, cookies and query strings are never written. Fields with sensitive names are redacted
by the logger, and all text is scrubbed for anything shaped like an IBAN, card number, email or token, in case an error
message from a provider carries one. Routes are logged as fixed patterns, so nothing typed in a request reaches a log.

### Tracing a problem

Every response has an `X-Request-Id` header, and a proxy's own id is reused if it sends one. When something fails, the
page shows a reference such as `Reference: 3f2b8c1e-…`. Search the log for it:

```sh
docker compose logs olvos | grep 3f2b8c1e
```

### Rotation

The compose files keep three files of 10 MB each. Without Docker, send output to your init system: `journald`
rotates by itself.

## Metrics

Prometheus metrics are off until you set a token, and `/metrics` answers `404` until then:

```sh
# .env
OLVOS_METRICS_TOKEN=a-long-random-value   # or OLVOS_METRICS_TOKEN_FILE; 16+ characters
```

```sh
curl -H "Authorization: Bearer $TOKEN" http://127.0.0.1:5173/metrics
```

| Metric                                               | Type      | Meaning                     |
| ---------------------------------------------------- | --------- | --------------------------- |
| `olvos_build_info{version}`                          | gauge     | Version running             |
| `olvos_uptime_seconds`                               | gauge     | Time since start            |
| `olvos_http_requests_total{method,route,status}`     | counter   | Requests by route pattern   |
| `olvos_http_request_duration_seconds`                | histogram | Latency by route pattern    |
| `olvos_source_syncs_total{provider,result}`          | counter   | Background syncs            |
| `olvos_source_last_sync_timestamp_seconds{provider}` | gauge     | Last good sync per provider |
| `olvos_sources_connected`                            | gauge     | Connected sources           |
| `olvos_background_failures_total`                    | counter   | Failed background tasks     |
| `olvos_database_bytes`                               | gauge     | Database size               |
| `olvos_memory_rss_bytes`                             | gauge     | Memory in use               |

Metrics describe the server, never your money: no amounts, balances or names, and a label never holds a value from a
request.

Ready-made Prometheus files are in [deploy/monitoring](../deploy/monitoring): a scrape config and alerts for downtime,
server errors, failing or stale syncs and repeated failed sign-ins. For Grafana, import
[grafana-dashboard.json](../deploy/monitoring/grafana-dashboard.json) (Dashboards → New → Import) and pick your
Prometheus data source: version, uptime, traffic, errors, the slowest routes, syncs per provider, time since each
provider's last good sync, database size and memory.

## Backups

Your data is two things in `DATA_DIR`: the database and `source-key`, which encrypts saved provider credentials. Lose
the key and saved credentials can't be read, though your financial data can.

| Method                                    | Includes                          | Good for                                                |
| ----------------------------------------- | --------------------------------- | ------------------------------------------------------- |
| **Settings → Data & backups** (encrypted) | Everything, keys optional         | Moving, and offsite copies                              |
| **Scheduled backups** (encrypted)         | Everything except browser layouts | Automatic protection on the server                      |
| Copy of `DATA_DIR`, stopped first         | Everything                        | Disk-level copies                                       |
| Full export, JSON                         | Your data, readable               | Leaving Olvos ([format](data-export.md)), not restoring |

### Scheduled backups

They start when you set `OLVOS_BACKUP_PASSWORD`, run daily by default and keep the latest 30, in `DATA_DIR/backups`
unless `OLVOS_BACKUP_DIR` says otherwise. The password isn't stored in any backup: **lose it and they can't be read**.

Making and testing one is the most memory Olvos ever uses: about 512 MB for 50,000 transactions, and 640 MB for 100,000.
If the server runs out, **Settings → Data & backups** says so, and it waits 12 hours before trying again.

- **Each one is tested.** It is decrypted and restored into a scratch copy in `DATA_DIR` before it counts. If anything
  doesn't come back, it isn't kept and Settings says so. The copy is unencrypted, readable only by the server's user,
  and deleted straight after; one left by a crash is removed at the next start.
- **Old ones go only after a new one is saved**, and nothing is saved while the workspace is empty or sample data, so
  clearing it can't push good backups out.
- **Settings shows** the last backup, the last test restore and any failure, with **Back up now** and **Download
  latest**. A failure is also logged as `backup_failed` and counted in `olvos_background_failures_total`.
- **A saved list or setting this version can't read** never stops a backup: it stays in the file, everything else is
  restored without it. Settings names what it is after a backup by hand, beside the last test restore and in the restore
  review. The log says `backup_values_unread`.
- **They include saved keys** (sources, the AI assistant, market data and price links), encrypted like the rest.

By default they sit on the same disk as the data, so they protect against mistakes and bad upgrades, not a lost disk.
Keep `DATA_DIR` out of folders that sync software uploads: it holds the live data unencrypted.

### Restoring

In **Settings → Data & backups**, choose **Restore complete backup**, pick the file and enter its password. You review
what it holds before it replaces what is there.

Then press **Sync now** once on each source. Automatic sync waits for that, so a backup restored on a spare install
doesn't use up the few reads a day your bank allows.

Keep one copy away from the server, and **test a restore** on a spare install now and then: an unrestored backup isn't
proven. To copy the data while the server runs, use SQLite's backup command rather than copying the file:

```sh
sqlite3 data/olvos.sqlite ".backup 'olvos-backup.sqlite'"
```

### Saved data that can't be read

A saved list or setting can be damaged, or left by another version in a shape this one can't use. Its page then says it
couldn't be read, instead of showing none, and saving there is refused, so what is saved stays as it is. Everything
else goes on. Category rules, prices and outside providers that depend on it wait rather than guess. The log says
`stored_value_unreadable`, and `stored_value_refused` for each save, with the kind of data only.

To get it back:

1. **If an upgrade or a downgrade caused it**, start the version that saved it, as under
   [upgrades and rollback](#upgrades-and-rollback).
2. **Otherwise restore a backup from before it happened.** That brings back the whole workspace as it was then, so sync
   and add again what came since.
3. **With no such backup**, make one now and restore it. It holds everything but what can't be read, which starts again
   empty. Keep the file: the unread data stays in it.

Household members, beneficiaries and access tokens belong to sign-in and are in no backup. Put back a copy of
`DATA_DIR` from before, or start them again. This command, run on the server, removes everything that can't be read and
nothing else, and says what it was. It first saves the whole database as `olvos-before-forget-<time>.sqlite` in
`DATA_DIR`. Restart the server afterwards:

```sh
node server/cli.mjs forget-unreadable   # in Docker: docker exec olvos node server/cli.mjs forget-unreadable
```

Then invite members and add beneficiaries again, and make new tokens. Delete the saved copy once all is well: it holds
your data unencrypted, and **Erase everything** doesn't remove it.

## Erasing your data

**Settings → Data & backups → Erase everything** can't be undone. To confirm, type `ERASE`.

- **It deletes** accounts, transactions, history, connected sources, saved keys, settings, cached prices and logos, and
  the scheduled backups on the server. Then it overwrites the freed space in the database.
- **It keeps** sign-in, with the password and two-factor, so you stay signed in, and public exchange rates.
  Beneficiaries, with their letters and continuity kit, stay too: remove them in **Settings** first if they should go.
- **It can't reach** copies elsewhere: backups and exports you downloaded, server snapshots, and layouts saved in other
  browsers. An SSD or a copy-on-write filesystem can keep old blocks until it reuses them, so
  [encrypt the disk](self-hosting.md#encrypt-the-disk) if that matters to you.

## Upgrades and rollback

1. Download an encrypted backup.
2. Read the [changelog](../CHANGELOG.md) for changed settings.
3. Update, depending on how you installed it:
   - Docker Compose (also the VPS and tunnel files): `docker compose pull && docker compose up -d`
   - your own build from a checkout: `git pull && docker compose up -d --build`
   - Render, Railway, Fly.io or Kubernetes: [updating](deploy.md#updating-and-moving)
   - Node: `git pull && npm ci && npm run build`, then restart
4. Check: `curl -f http://127.0.0.1:5173/readyz`, then open the app.

The database carries a schema version, and a new version of Olvos updates it on start, one step at a time. A step that
fails is undone and the server doesn't start, so the data stays at the last good version.

An older version refuses a database saved by a newer one and changes nothing. **To roll back after a schema change**,
stop Olvos, move `DATA_DIR` aside, start the previous version (pin its image tag, or check out its git tag) and restore
the backup from step 1.

## Troubleshooting

| Symptom                               | Likely cause and fix                                                                               |
| ------------------------------------- | -------------------------------------------------------------------------------------------------- |
| "Olvos cannot start"                  | The message names the setting. Most often `OLVOS_URL` is public with no password                   |
| Blank page or 403 from another device | `OLVOS_URL` must be the exact address you type, and the port must be published                     |
| Locked out of sign-in                 | Wait for the lockout to pass. Lost two-factor: `docker exec olvos node server/cli.mjs reset-2fa`   |
| A source stops syncing                | Open **Sources**: it says why, and [what happens next](#a-source-that-stops-syncing) depends on it |
| "Something went wrong… Reference: …"  | Search the log [for the reference](#tracing-a-problem)                                             |
| Exchange rates are stale              | The server can't reach the rate provider. Totals use the last rates saved                          |
| "What's saved here couldn't be read"  | [Get it back](#saved-data-that-cant-be-read) from a backup                                         |
| Disk filling up                       | Check `olvos_database_bytes` and log rotation                                                      |

### A source that stops syncing

- **It tries again by itself** after a lost connection, a provider that is down or a rate limit: after 15 minutes at
  first, then up to four times a day, never more often than a bank allows.
- **It waits for you** after a refused key, a sync that needs your review, or a bank's consent that ran out (usually
  after 90 to 180 days).

## Incidents

Olvos has no central service, so whoever runs the server responds. Copy the logs first, because they rotate, and note
the time of each step.

**What a scheduled backup saves you.** You can lose at most what came after the last one, a day by default. Sources sync
that back; entries made by hand must be redone. Restoring takes seconds once the app runs, even with 100,000
transactions. Allow 30 minutes if you need a new server, and [test it yourself](#restoring).

**Lost or damaged data**

1. Stop the server, and copy `DATA_DIR` as it is, in case you need it later.
2. Start a fresh install, or the previous image if an upgrade caused this.
3. Restore the latest backup under **Settings → Data & backups**.
4. Sync sources to catch up, then check totals against your bank.

**Suspected break-in or leak.** If someone may have read `DATA_DIR`, a backup with its password, or a signed-in device:

1. Take the server off the network, and copy `DATA_DIR` and the logs for investigation.
2. **Revoke every key at its provider**, banks and brokers first. Connections can only read, but the keys and your
   financial history may be exposed.
3. Change `OLVOS_PASSWORD` and `OLVOS_BACKUP_PASSWORD`, plus any host secrets.
4. End all sessions with `npm run auth:sign-out-all` (in Docker, `docker exec olvos node server/cli.mjs sign-out-all`),
   and revoke every token in **Settings → Access tokens**.
5. While the server is stopped, delete `DATA_DIR/source-key`, so saved keys can't be read. A new one is made on start,
   and the admin signs in again.
6. That key also protects two-factor, so run `npm run auth:reset-2fa` (in Docker,
   `docker exec olvos node server/cli.mjs reset-2fa`) and enrol again. Household members need new invite links. Then
   reconnect each source with its new keys.
7. Search the logs for repeated `sign_in_refused`, and check each provider for access you don't recognise.

If the host itself was compromised, rebuild it and restore a backup from before the incident instead of steps 5 and 6.

Old backups made with the old password still hold the old data, so replace them too. If other people's data is on the
server, you may have a legal duty to report the breach: take advice. If you think Olvos itself is at fault, report it as
the [security policy](../SECURITY.md) says.

## Reporting a problem

Open an issue with the version, how you run Olvos and the relevant log lines. Logs are written to be safe to share, but
read them first. For a security problem, follow the [security policy](../SECURITY.md) instead of opening an issue.
