# Security model

What Olvos guarantees about access, credentials and your data, and where it relies on you. The
[threat model](threat-model.md) reasons about who might attack and how; to report a problem, see the
[security policy](../SECURITY.md).

> **In plain terms**
>
> - Your finances live on your server, not with us.
> - Connections only read. They can't move money or trade.
> - Protect the computer it runs on: Olvos encrypts credentials and backups, but not your accounts and transactions.
>
> See [what can leave your server](outside-services.md) and [how to back up safely](operations.md#backups).

## Where your data is

- **One server, yours.** Data lives in `DATA_DIR` on the host. There is no telemetry and no Olvos-operated server.
  [Outside services](outside-services.md) lists everything it can contact.
- **No accounts or transactions kept on the device.** So that the app opens without a connection, its service worker
  (`public/sw.js`) keeps the app's own files: the page, scripts, styles and icons. Responses from `/api` stay in the
  open page's memory for up to five minutes and are never stored. One exception: the numbers typed into Planning have a
  copy in the browser until you sign out ([threat model](threat-model.md)).
- **Read-only connections.** Connectors may only call read endpoints. Code that moves money or changes provider settings
  is not accepted.
- **No financial data in logs and metrics.** Sensitive fields are redacted, and text is scrubbed of anything shaped like
  a secret. See [operations](operations.md#what-is-never-logged).

## What is encrypted on disk

| Data in `DATA_DIR`                                       | Encrypted by Olvos?                                   |
| -------------------------------------------------------- | ----------------------------------------------------- |
| Provider credentials and the two-factor secret           | Yes, with `source-key`, which sits in the same folder |
| Encrypted and scheduled backups                          | Yes, with their own password                          |
| Accounts, transactions, history, settings, cached prices | **No**: plain in `olvos.sqlite`                       |
| Readable JSON and CSV exports                            | **No**                                                |

Anyone who can read `DATA_DIR` can read your finances, and can decrypt credentials using `source-key`. Olvos relies on
the host here, so [turn on disk encryption](self-hosting.md#encrypt-the-disk).

Provider credentials are encrypted with AES-256-GCM and bound to their connection. The key file, `DATA_DIR/source-key`,
is readable only by the server's user. Credentials are never returned by the API or written to logs. They enter a backup
only when you tick the box on a manual backup, or when you set a scheduled backup password.

## Who can get in

- **Local by default.** The server answers only requests addressed to this computer unless `OLVOS_URL` names another
  address. Then a password or OpenID Connect sign-in is mandatory.
- **Sessions** are random tokens in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` on https), with only a hash stored on
  the server. You can sign out one device or all of them.
- **Sign-in limits.** After five wrong passwords an address waits, longer each time (an IPv6 address counts by its /64),
  and a flood from many addresses brings a short pause for everyone. A browser that has signed in before skips that
  shared pause, so a flood can't lock the household out; its own address's limit still holds.
- **Two-factor** (`OLVOS_2FA=totp`) uses standard authenticator codes (RFC 6238). A code works once, recovery codes are
  single-use, and the secret is encrypted at rest.
- **Single sign-on** uses the authorization code flow with S256 PKCE. ID tokens must pass signature, issuer, audience,
  lifetime and nonce checks, and a mandatory allowlist names who may enter. No tokens or profiles are kept.
  [Setting it up](self-hosting.md#single-sign-on-openid-connect).
- **Without a session**, only sign-in and a beneficiary's release code are answered. A release code only starts a
  waiting period you are told about and can stop; see [beneficiaries](beneficiaries.md).
- **Bank sign-in tunnels** reach only `/api/sources/callback`, which checks a one-time state. Mono, Plaid and
  SnapTrade don't send it back, so for them the only bank sign-in started in the last 30 minutes is taken instead.

## AI clients and scripts

MCP and the REST API are off until `OLVOS_MCP=on` or `OLVOS_API=on`. Both accept only a named token, never a session or
password, and can only read. A token reads everything, amounts hidden in the app included, and what a client has read
can't be taken back. [Access tokens](self-hosting.md#access-tokens) has every rule.

## Requests the server makes

- **Provider responses are never echoed** to the browser, because they can contain secrets.
- **Addresses typed into a source stay on the internet.** Once other devices can open the server, a source's requests (a
  Solana RPC URL, a SimpleFIN link, every provider's own address) go only to public addresses. A name that is, or leads
  to, this machine or a private, link-local or shared network is refused.
  - The address each connection really uses is checked, so a name can't answer one way for the check and another for the
    request. Redirects are never followed.
  - Only a server that this computer alone can open may reach private addresses, so a server shared on a home network
    can't use a node on that network. A tunnel that presents itself to Olvos as `localhost` counts as this computer
    alone, as it does for sign-in.
  - An IPv6-only host behind NAT64 still reaches IPv4 providers. Behind an outgoing proxy (`NODE_USE_ENV_PROXY`), the
    address checked is the proxy's.
- **Price links** follow a stricter rule: public HTTPS addresses only, on any server.
- **Alert channels** come from the server's environment, so they may be on your own network. Webhooks are signed, and
  messages leave out names and amounts unless you choose otherwise. See
  [alert delivery](self-hosting.md#alert-delivery-optional).

## Seeing what happened

**Settings → Security → Recent activity** lists sign-ins, failed attempts, exports, backups, restores, erases and source
changes, without amounts or secrets: [what it covers](threat-model.md#seeing-what-happened).

## Release images

Images are built on a pinned base without package managers and scanned in CI. Each carries an SBOM and signed build
provenance, which you can check:

```sh
gh attestation verify oci://ghcr.io/olvos-app/olvos:latest --owner olvos-app
```
