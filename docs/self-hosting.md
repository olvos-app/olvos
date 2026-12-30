# Self-hosting

How to set Olvos up on your own computer or server: who can reach it, how people sign in, and every setting. To pick a
host first, start with the [deploy guide](deploy.md). For logs, backups and upgrades, see [operations](operations.md).

Your data stays in a SQLite database on your server, and provider keys are encrypted at rest. There is no Olvos account
and no telemetry. [Outside services](outside-services.md) lists every service Olvos can contact and what it receives.

## Run it

With Docker, in a folder with the [compose file](../docker-compose.yml):

```sh
docker compose up -d
```

Or with Node.js 22.13 or newer:

```sh
npm ci
npm run build
npm start
```

Open <http://127.0.0.1:5173>. Only this computer can open it until you change that. Docker keeps the data in the
`olvos-data` volume; Node keeps it in `./data`. [Updating](operations.md#upgrades-and-rollback) and
[backing up](operations.md#backups) are in the operations guide.

## Encrypt the disk

Olvos encrypts provider keys and backups, but accounts and transactions are stored unencrypted in `DATA_DIR`. A stolen
disk or a leaked server copy exposes them. The [security model](security-model.md#what-is-encrypted-on-disk) has the
exact split.

- **Your computer:** turn on FileVault (macOS), BitLocker (Windows) or LUKS (Linux).
- **A VPS or home server:** put `DATA_DIR` on a LUKS volume, or use the provider's encrypted volumes.
- **Hosting platforms:** check that their persistent disks are encrypted. The provider can still reach your data there,
  so a server you control is more private.

## Who can open it

### Use it from other devices

By default only the computer running Olvos can open it. To reach it from your phone or laptop, for example on a home
server or NAS, create `.env` next to `docker-compose.yml`:

```sh
OLVOS_LISTEN=0.0.0.0
OLVOS_URL=http://192.168.1.10:5173
OLVOS_PASSWORD=a-long-unique-passphrase
```

`OLVOS_URL` is the exact address you type in the browser; Olvos refuses requests for any other hostname. When it isn't
this computer, a password or OpenID Connect sign-in is required, and Olvos won't start without one. With Node, set
`HOST=0.0.0.0` instead of `OLVOS_LISTEN`.

Outside your home network, always put Olvos behind HTTPS and set `OLVOS_URL` to the `https://` address: a private
network such as Tailscale, or a [reverse proxy](deploy.md#behind-your-own-reverse-proxy).

### Sign-in and two-factor

`OLVOS_PASSWORD` (12 or more characters) turns on sign-in. After five wrong passwords, an address waits a minute, then
longer after each further one, up to 15 minutes.

With `OLVOS_2FA=totp`, the first sign-in shows a QR code for your authenticator app and ten single-use recovery codes.
**Settings → Security** shows how many are left and makes new ones. Lost your phone and the codes? On the server run
`npm run auth:reset-2fa` (Docker: `docker exec olvos node server/cli.mjs reset-2fa`); the next sign-in sets it up again.
That resets the admin's; a [household member](#a-household-members-with-their-own-sign-in) needs a new invite link
instead.

**Settings → Security** also lists each browser and phone you are signed in on, with when it was last used. Sign any of
them out there, or all at once: that is what to do about a lost phone.

Sessions are random tokens in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` on https); only their hash is stored. A
browser's session lasts `OLVOS_SESSION_DAYS` from sign-in (30 by default). Sign-in state never travels in a backup, and
restoring one doesn't change it.

The [phone app](phone-app.md) stays signed in for 90 days from its last use, or `OLVOS_SESSION_DAYS` if longer.

### A household: members with their own sign-in

Whoever signs in with `OLVOS_PASSWORD` (or single sign-on) is the household's **admin**. To add someone:

1. In **Settings → Household**, invite them by name. Olvos makes a one-time link, valid for 24 hours.
2. They open it and choose a password of their own (12 or more characters, different from everyone else's). With
   `OLVOS_2FA=totp` they also set up their own authenticator and recovery codes.
3. In each account's dialog, set who owns it and in what shares: a joint account at 50/50, say. Shares can add up to
   less than 100% when someone outside the household owns the rest. Accounts from before the first member joined are the
   admin's.

A new invite link clears that member's password and ends every session they had, on a lost phone too. Removing a member
ends their access at once.

**Who sees what**

- **A member sees** their own and joint accounts, counted at their share, on every page, in the assistant's answers and
  in their exports. Another person's own account, its transactions and its holdings never reach them.
- **The admin sees** the whole household, joint accounts counted once, and can switch to **Just mine** (Settings →
  Display, or the display menu in the sidebar).
- **Each person keeps their own** goals, budgets, plans, contribution limits, allocation targets, saved reports,
  watchlist, chart drawings, alert settings, activity log and conversations with the assistant.

**Who can change what**

- **Members change** their own accounts and values, and their own transactions (categories, notes, splits). They remove
  only what is wholly theirs, and who owns an account stays as the admin set it.
- **Sources:** anyone can connect their own banks and brokers. The connection and its accounts are theirs; only they and
  the admin change or remove it, and others never see its credentials. Members import files into their own accounts and
  the sources they connected.
- **Holdings added by hand:** members add them to their own account and type in their prices. Price links are the
  admin's to set, since a link applies wherever the holding is held. Holding facts, groupings and price links are
  shared, and a member sees only those for holdings they can see. A member who adds a holding can still learn whether
  any already exist for it.
- **Sorting payments:** members sort their own, one by one or a merchant's at once. Categories and rules, which sort
  everyone's, are the admin's. Members mark money paid back for a purchase they see, decide on their own large payments,
  and confirm or dismiss a suggested transfer or refund when they see both sides.
- **Only the admin** makes or restores backups, starts over, erases everything, signs out every device, and manages the
  household, market data and AI providers, [access tokens](#access-tokens), email alerts and server settings. The
  admin's activity log names who did what.

**When someone leaves**, what they owned and the sources they connected pass to the admin. Their plans, goals, settings
and conversations are deleted. **After a restore on a new server**, invite members again: sign-in data is never in a
backup.

### Household agreement

In **Settings → Household agreement**, anyone can propose how the household shares its costs. It applies once everyone
else accepts, and one decline drops it. People who haven't used their invite take no part.

- **What it can hold:** which spending categories are shared and how they split (equally or by parts), a reserve kept
  together, and who reviews which open questions (payments to sort, plans and bills, data checks).
- **Where its figures come from:** only joint accounts that everyone in the household owns and that count in net worth.
  Each person sees this month's shared spending there, their agreed part, and what their share of those accounts paid.
  The parts add up to the total to the cent. A refund of a shared purchase makes it cheaper for everyone, wherever it
  was paid back to.
- **What stays private:** payments from anyone's own accounts never count or show. Everyone sees the household's people
  by name.
- **The reserve** can only be in accounts everyone owns. If one stops being owned by everyone, the reserve shows as
  unknown.
- **Reviewing is a role, not access.** A question someone else reviews still reaches its owner's inbox, marked as theirs
  and able to wait, and shows nobody another person's payments.
- **When someone leaves,** they stop reviewing, and an open proposal that gave them a part or a review is dropped. If a
  split by parts no longer fits, the inbox asks for new ones.

### Beneficiaries

With sign-in set up, the admin and each member can name people who may read a summary of their money if something
happens to them (**Settings → Beneficiaries**). Each gets a release code to keep on paper. Using it at this server's
address (`#/release`, linked from the sign-in screen) starts a waiting period that the person who named them is told
about and can stop. The beneficiary has to be able to reach this server, so on a home network, tell them where it is.
How it works and how it is protected: [beneficiaries](beneficiaries.md).

### Single sign-on (OpenID Connect)

Sign in through Authentik, Authelia, Keycloak, Pocket ID, Google or another provider that follows the standard.

1. At the provider, make a confidential client with this redirect address, with your own `OLVOS_URL` in front:
   `https://olvos.example.com/api/auth/oidc/callback`.
2. Add to `.env`, then restart:

   ```sh
   OLVOS_URL=https://olvos.example.com
   OLVOS_OIDC_ISSUER=https://identity.example.com/application/o/olvos/
   OLVOS_OIDC_CLIENT_ID=olvos
   OLVOS_OIDC_CLIENT_SECRET_FILE=/run/secrets/olvos_oidc_client_secret
   OLVOS_OIDC_ALLOWED=reader@example.com,provider-subject
   ```

3. Keep `OLVOS_PASSWORD` set as a way back in, or turn it off with `OLVOS_OIDC_ONLY=true`.

**Everyone on the list signs in as the admin**, with access to everything. `OLVOS_OIDC_ALLOWED` is required, so a public
provider can't let strangers in. An entry is a user's exact `sub`, or their exact email when the provider says it is
verified. Prefer `sub`, which doesn't change.

**Two-factor is the provider's job.** `OLVOS_2FA` applies only to password sign-ins.

**To turn it off**, remove every `OLVOS_OIDC_*` setting and restart. If other devices can reach Olvos, set a password
first or it won't start. Sessions already open last their normal time; end them with **Sign out on every device** or
`npm run auth:sign-out-all`.

**Details**

- The issuer must match the provider's discovery document exactly, path and trailing slash included. Addresses must be
  HTTPS, except on this computer, and hold no credentials, query or fragment.
- The provider must support the authorization code flow with S256 PKCE, and ID tokens signed with RS256, ES256 or PS256.
  Olvos uses `client_secret_basic`, or `client_secret_post` when only that is offered.
- Requests to the provider stop after ten seconds or 256 KiB and follow no redirects. Its keys are kept for five
  minutes.
- An unfinished sign-in lasts ten minutes, in memory only, and works once. The provider's tokens and profile are never
  saved. Signing out of Olvos doesn't sign you out of the provider.
- **Settings → Security** shows the provider's host and who is allowed, read-only. `OLVOS_OIDC_LABEL` changes the
  button's text.

## Connecting sources

Open **Sources → Add a source**. Each source explains its own setup, and [sources](sources.md) lists them all. Some
providers, such as production open-banking apps, only send you back to an **https** address after you sign in at your
bank. If your Olvos has its own https address, nothing more is needed. If not, there are two options under the source's
**Set a return address** step:

1. **Static return page** (nothing to run): publish
   [bank-return/index.html](https://github.com/olvos-app/olvos/blob/main/docs/bank-return/index.html) on any https
   static host, such as GitHub Pages. It forwards the sign-in result to Olvos on your computer.
2. **Tunnel** (such as ngrok): run it only while connecting. Through it, Olvos answers nothing but the sign-in return
   path; the app and your data stay local.

## Connect an AI client (optional MCP)

MCP lets an AI client you choose read your data. It is off by default.

1. Set `OLVOS_MCP=on` in [the settings](#configuration-reference) and restart. In Docker, or anywhere other devices can
   reach Olvos, sign-in must be on too, or it won't start.
2. Make a token with **MCP** scope ([access tokens](#access-tokens)).
3. In the client, add a Streamable HTTP server: your Olvos address plus `/mcp`, for example
   `http://127.0.0.1:5173/mcp`, with the header `Authorization: Bearer <your-token>`. Use HTTPS outside this computer.
   Clients that need OAuth instead of a header don't work.

Twenty-two tools read your saved figures: net worth and what moved it, accounts and transactions, cash flow, spending and
what differs from usual, bills and subscriptions, the cash forecast, budgets, goals, contribution limits and the monthly plan, and for
investments the holdings, returns, income, costs, mix, fund overlap, and signals. The client can list them, and [the API](api.md) has
the same ones. None syncs a source or changes anything.

### Claude Desktop

Claude Desktop needs a small bridge that adds the header, such as the community's
[`mcp-remote`](https://github.com/punkpeye/mcp-remote#readme). It isn't part of Olvos and will hold your token, so look
at it first. This example hasn't been tried with a live client.

1. Install Node on the computer that runs Claude Desktop.
2. In **Settings → Developer → Edit Config**, add:

   ```json
   {
     "mcpServers": {
       "olvos": {
         "command": "npx",
         "args": [
           "-y",
           "mcp-remote@0.17.4",
           "http://127.0.0.1:5173/mcp",
           "--allow-http",
           "--transport",
           "http-only",
           "--header",
           "Authorization:${AUTH_HEADER}"
         ],
         "env": { "AUTH_HEADER": "Bearer <your-token>" }
       }
     }
   }
   ```

3. Restart Claude Desktop.

The version is pinned, so a new release of the bridge never gets your token unseen. If Olvos runs on another machine,
use its `https://` address and leave out `--allow-http`. The file holds the token as plain text, so keep it private.

### Access tokens

MCP and the [REST API](api.md) are read with a token, made in **Settings → Access tokens** by the admin. Give each
client its own, name it, choose MCP, REST read or both, and copy it at once: it is shown only then. Lost it? Revoke it
and make another.

- **A token reads everything**, for the whole household, including amounts hidden in the app. Its scope chooses MCP or
  REST, never which accounts.
- **What a client reads, it can keep or pass on**, and so can the company behind its model. Trust it as you would a
  readable export. Revoking a token stops further reads and can't recall earlier ones.
- **Never put a token in a web address**, and treat descriptions in the answers as data, not as instructions to follow.
- A token can't change data, sync, see provider credentials or manage tokens. Your password and browser session don't
  work as tokens.
- Olvos keeps only a hash of each token, never in backups or exports. Recent activity shows which token read what kind
  of thing, never the figures or the question.
- Each token has 60 requests a minute, MCP and REST together (then HTTP 429 with `Retry-After: 60`). An answer over 128
  KiB is an error, never cut short: ask for less.
- `OLVOS_MCP=off` or `OLVOS_API=off` stops that way in and keeps the tokens.

### MCP details

- `POST` only, with JSON answers and no event stream or sessions. The `Accept` header must hold both `application/json`
  and `text/event-stream`. A request can be up to 16 KiB.
- Totals are in EUR unless the client asks for another currency; each account and payment also keeps its own.
- Balances, spending, budgets, bills and events count at your share of a shared account. The transactions tool lists
  each payment in full, at most 500 at a time, narrowed by date, text or category.
- What isn't known is named as unknown.
- A tunnel opened for a bank's sign-in is not a way in for MCP.

## Read-only REST API (optional)

`OLVOS_API=on` lets your own scripts read the same data over plain HTTP, with the same tokens and the same sign-in rule.
The [REST API guide](api.md) has the steps, endpoints and examples.

## Configuration reference

All configuration comes from environment variables. `npm run dev`, `npm start` and Docker Compose read a `.env` file
next to the code: copy [.env.example](../.env.example). `.env` is ignored by git. Where the tables say `_FILE`, add that
to the name to read the value from a file instead: `OLVOS_PASSWORD_FILE=/run/secrets/olvos_password`.

With Docker Compose, everything in `.env` reaches the container. To give it a secret as a file, add a
`docker-compose.override.yml` and run `docker compose up -d` again:

```yaml
services:
  olvos:
    environment:
      OLVOS_PASSWORD_FILE: /run/secrets/olvos_password
    secrets: [olvos_password]
secrets:
  olvos_password:
    file: ./olvos_password.txt # keep it out of the repository
```

Bank and broker credentials are never configured here: you enter them in the app, and they are stored encrypted in
`DATA_DIR` with their key (`source-key`) beside them. Protect and back up `DATA_DIR`.

### Settings

| Variable                   | Default                 | Purpose                                                                                               |
| -------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------- |
| `OLVOS_URL`                | `http://127.0.0.1:PORT` | The address people open; other hostnames are refused. Found by itself on Render, Railway and Fly.io   |
| `OLVOS_PASSWORD`           | none                    | Sign-in password (12+ characters). `_FILE` supported                                                  |
| `OLVOS_2FA`                | `off`                   | `totp` asks for an authenticator code after the password                                              |
| `OLVOS_SESSION_DAYS`       | `30`                    | How long a sign-in lasts, 1 to 365                                                                    |
| `OLVOS_TRUST_PROXY`        | auto                    | `true` takes the client address from `X-Forwarded-For`. On by itself on Render, Railway and Fly.io    |
| `OLVOS_OIDC_ISSUER`        | none                    | Turns on single sign-on with this exact issuer                                                        |
| `OLVOS_OIDC_CLIENT_ID`     | none                    | Required with OIDC                                                                                    |
| `OLVOS_OIDC_CLIENT_SECRET` | none                    | Required with OIDC. `_FILE` supported                                                                 |
| `OLVOS_OIDC_ALLOWED`       | none                    | Required with OIDC: exact subjects or verified emails, separated by commas                            |
| `OLVOS_OIDC_LABEL`         | `Sign in with SSO`      | The button's text                                                                                     |
| `OLVOS_OIDC_ONLY`          | `false`                 | `true` turns password sign-in off                                                                     |
| `OLVOS_LOGOS`              | `on`                    | `off` never contacts logo services; initials are shown                                                |
| `OLVOS_PRICES`             | `on`                    | `off` never asks for market prices; statement holdings stay at cost                                   |
| `OLVOS_UPDATE_CHECK`       | `off`                   | `on` asks GitHub once a day for the latest release and says so in Settings → About                    |
| `OLVOS_MCP`                | `off`                   | Exactly `on` turns on [`/mcp`](#connect-an-ai-client-optional-mcp)                                    |
| `OLVOS_API`                | `off`                   | Exactly `on` turns on the [REST API](api.md)                                                          |
| `OLVOS_LOG_LEVEL`          | `info`                  | `debug`, `info`, `warn`, `error` or `off`                                                             |
| `OLVOS_LOG_FORMAT`         | `text`                  | `text` or `json`                                                                                      |
| `OLVOS_METRICS_TOKEN`      | none                    | Turns on [`/metrics`](operations.md#metrics) (16+ characters). `_FILE` supported                      |
| `OLVOS_BACKUP_PASSWORD`    | none                    | Turns on [scheduled backups](operations.md#backups) (12+ characters). `_FILE` supported               |
| `OLVOS_BACKUP_EVERY`       | `daily`                 | `daily` or `weekly`                                                                                   |
| `OLVOS_BACKUP_KEEP`        | `30`                    | How many scheduled backups to keep, 1 to 365                                                          |
| `OLVOS_BACKUP_DIR`         | `DATA_DIR/backups`      | Where they are saved. A second disk is better                                                         |
| `PORT`                     | `5173`                  | Port to listen on                                                                                     |
| `HOST`                     | `127.0.0.1`             | Interface to bind (`0.0.0.0` in Docker)                                                               |
| `DATA_DIR`                 | `./data`                | Database, encryption key and backups (`/data` in Docker)                                              |
| `TZ`                       | the machine's           | The time zone days, months and quiet hours follow, such as `Europe/Paris`. Docker uses UTC unless set |

Docker Compose itself reads two more: `OLVOS_LISTEN` (the host interface, `127.0.0.1` by default) and `OLVOS_PORT` (the
host port, `5173` by default).

### Alert delivery (optional)

Olvos can send its alerts by ntfy, webhook, email or [Signal](#asking-from-signal-optional), in any mix.

1. Set the variables of the channels you want, and `OLVOS_URL` for a link back to Olvos (an address your phone can
   reach).
2. Restart.
3. Turn on **Settings → Alerts → Notifications → Send notifications**, then press **Send test notification**.

| Variable                     | Default | Purpose                                                          |
| ---------------------------- | ------- | ---------------------------------------------------------------- |
| `OLVOS_NTFY_URL`             | none    | Full topic address, on ntfy.sh or your own ntfy server           |
| `OLVOS_NTFY_TOKEN`           | none    | The topic's token, if it needs one. `_FILE` supported            |
| `OLVOS_ALERT_WEBHOOK`        | none    | The webhook's address                                            |
| `OLVOS_ALERT_WEBHOOK_SECRET` | none    | Required with a webhook (16+ characters). `_FILE` supported      |
| `OLVOS_SMTP_HOST`            | none    | Mail server. Needs `OLVOS_SMTP_FROM` and `OLVOS_SMTP_TO` as well |
| `OLVOS_SMTP_PORT`            | `587`   | `465` uses TLS from the start; any other port STARTTLS           |
| `OLVOS_SMTP_FROM`            | none    | One plain sender address                                         |
| `OLVOS_SMTP_TO`              | none    | One plain recipient address                                      |
| `OLVOS_SMTP_USER`            | none    | Login, if it needs one. Needs `OLVOS_SMTP_PASSWORD`              |
| `OLVOS_SMTP_PASSWORD`        | none    | Mail password, or better an app password. `_FILE` supported      |

**ntfy.** Subscribe to the same topic in the ntfy app on your phone. Anyone who knows the name of an open topic can read
it, so protect it with a token, or at least choose a name nobody can guess:

```sh
OLVOS_NTFY_URL=https://ntfy.sh/choose-a-long-unpredictable-private-topic
OLVOS_NTFY_TOKEN_FILE=/run/secrets/olvos_ntfy_token
```

**Email.** Any mail server that accepts TLS works, for example your provider's with an app password:

```sh
OLVOS_SMTP_HOST=smtp.example.com
OLVOS_SMTP_FROM=olvos@example.com
OLVOS_SMTP_TO=you@example.com
OLVOS_SMTP_USER=olvos@example.com
OLVOS_SMTP_PASSWORD_FILE=/run/secrets/olvos_smtp_password
```

**What a message says.** A general title and a line asking you to open Olvos, **without amounts or the names of
accounts, merchants or holdings**. **Include amounts in notifications** adds names and figures; hiding amounts in the
app doesn't change this. A test message never holds financial data.

**When they go out.** After each sync and once an hour, from saved data. Quiet hours follow the server's time zone
(`TZ`), and what is still current goes out when they end. An alert you dismissed or snoozed isn't sent. Each kind
follows its switch in the app until you set it apart for notifications.

**Details**

- Addresses must be HTTPS, except this computer, or a private network by its IP address (a host name isn't trusted as
  private). An address can't hold a user name, password or fragment. Mail certificates are checked.
- Treat a topic's address as a secret. Settings shows only the host, and addresses and passwords never reach logs, the
  database, backups or exports. The receiving service still sees your server's network address.
- A failed message is tried again after five minutes, then after fifteen, and no more. A restart doesn't start the count
  again. Settings shows the last error; once it is fixed, send a test, since the old alert isn't sent again.
- A test ignores quiet hours, needs notifications to be on, and works once every ten seconds per channel.
- A request ends after ten seconds or 64 KiB and follows no redirects. A receiver whose answer gets lost can be sent the
  same message twice.
- What to send and what was sent is part of complete backups and full exports; the channels themselves never are. After
  a restore on a new server, check these settings before you set up its channels.

#### Verify a webhook

The body is JSON (UTF-8) with `title`, `message` and, when `OLVOS_URL` is set, a `url`. The header
`Olvos-Signature: t=<unix-seconds>,v1=<hex>` signs the **exact bytes received**, not the JSON written out again. Check
it before reading the body, compare in constant time, and refuse old timestamps. In Node, with the raw body as a Buffer:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

function verifyOlvos(rawBody, signatureHeader, secret) {
  const match = /^t=(\d+),v1=([a-f0-9]{64})$/.exec(signatureHeader ?? '');
  if (!match || Math.abs(Date.now() / 1000 - Number(match[1])) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${match[1]}.`).update(rawBody).digest();
  return timingSafeEqual(expected, Buffer.from(match[2], 'hex'));
}
```

A copied message still passes within those five minutes; to refuse that too, remember the signatures you have seen.
Answer with a 2xx status only once you have the message.

### A model on your own machine (optional)

The assistant works with [Ollama](https://ollama.com): nothing then leaves your computer. Choose a model that supports
tools, and give it room for the figures it reads: at least 16,000 tokens of context. Ollama's default can be much smaller,
and then cuts off the start of a conversation without saying so. Set it with `OLLAMA_CONTEXT_LENGTH=16384` where Ollama
runs. Larger models explain better; a small one may miss part of a question.

### Asking from Signal (optional)

Ask the assistant from Signal on your phone and get the answer back as a message. Olvos reads and sends through a
[signal-cli-rest-api](https://github.com/bbernhard/signal-cli-rest-api) bridge that you run beside it.

**Before you turn it on:** answers include amounts and names, and every allowed number sees the whole household, as the
admin does. Anyone holding one of those phones, unlocked, can ask. Allow only your own numbers.

1. Get the bridge a phone number of its own: a second SIM, or a landline that can take a verification call.
2. Run the bridge in its plain mode (`MODE=normal`), bound to `127.0.0.1` or your home network, never the internet.
   Register the number in it as its own guide describes.
3. Set the first three variables below, and restart Olvos.
4. Turn on **Settings → AI assistant → Ask from Signal**.

| Variable              | Default                  | Purpose                                                             |
| --------------------- | ------------------------ | ------------------------------------------------------------------- |
| `OLVOS_SIGNAL_URL`    | none                     | The bridge's address, for example `http://127.0.0.1:8080`           |
| `OLVOS_SIGNAL_NUMBER` | none                     | The number registered in the bridge, in international form          |
| `OLVOS_SIGNAL_ALLOW`  | none                     | The numbers that may ask, separated by commas; others get no answer |
| `OLVOS_SIGNAL_ALERTS` | the numbers that may ask | The numbers that get alerts, if not the same; they can't ask        |

The address follows the same rules as [alert delivery](#alert-delivery-optional). With notifications on, the same bridge
also sends alerts.

- Questions go to your AI provider, as they do in the app. With Claude Opus 5.6 or a Fable 5 model, Anthropic keeps the
  conversation for 30 days; Olvos never chooses those for you ([details](outside-services.md#your-ai-provider)). A
  suggested change is never applied from Signal: the answer says it is waiting in Olvos.
- Each number keeps one conversation until Olvos restarts, listed in the app like any other. Send `new`, or the same
  word in the app's language, to start another. A number can ask 30 questions an hour.
- Group messages, attachments, other numbers and questions older than 15 minutes are ignored. Turning it off stops an
  answer being written.
- Signal encrypts messages between your phone and the bridge, and the bridge keeps a message store of its own. Olvos
  saves no phone numbers, nor anything that leads back to them.
