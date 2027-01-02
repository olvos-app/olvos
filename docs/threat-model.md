# Threat model

For anyone deciding whether to trust Olvos with their finances, or reviewing its security: what it protects, from whom,
how, and what it leaves to you. The [security model](security-model.md) has the guarantees in short, and
[operations](operations.md#incidents) what to do when something goes wrong.

## What's worth protecting

| Asset                                                | Where it lives                                                                                          | Harm if exposed                                                            |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Accounts, balances, transactions, holdings, plans    | `olvos.sqlite` in `DATA_DIR`, not encrypted                                                             | A full picture of someone's finances                                       |
| Provider credentials and keys, the two-factor secret | Same database, encrypted with `DATA_DIR/source-key`                                                     | Read access to bank and broker accounts                                    |
| Backups                                              | Downloads and the backup folder, encrypted                                                              | As the database, if the backup password is weak                            |
| Readable exports (JSON, CSV)                         | Wherever you save them, not encrypted                                                                   | As the database                                                            |
| Sessions                                             | A cookie in the browser, a token in a phone app; only a hash on the server                              | Someone else signed in as you                                              |
| Planning numbers                                     | Your account on the server; a copy in this browser so Planning opens at once, removed when you sign out | Anyone using that browser profile while you're signed in can read the copy |

Connectors can only read, so the worst a stolen provider key can do through Olvos is read. A key taken out of
Olvos, though, carries whatever rights the provider gave it, so create read-only keys wherever a provider offers them.

## Who might try

1. **Someone on the same network or the internet** reaching the server. The main threat once Olvos is put online.
2. **A malicious web page** in your browser, trying to make requests to Olvos for you.
3. **Someone with access to the machine or its disk**: a stolen laptop, a shared server, a hosting provider.
4. **A compromised or malicious provider, price service or file**: odd responses, oversized files, hostile spreadsheets.
5. **A compromised dependency or release image.**

Out of scope: someone who already controls your signed-in browser, your operating system or the server's root account.
They can read whatever you can.

## Boundaries and controls

**Network (1).** Olvos answers only the computer it runs on until `OLVOS_URL` names another address, and then it refuses
to start without sign-in. It checks where each connection comes from, not what the request says. In Docker that is the
container network's gateway, which is how the computer itself arrives, so other containers on the network are refused;
Docker Desktop shows everyone who reaches the published port that way, and Podman's addresses can't be told apart, so
there the published port decides. Every example without a password publishes it on `127.0.0.1`, and Olvos warns in its
log. Requests for any other host name are refused, also through a public tunnel, which reaches
only the one-time bank callback. Without a session, only sign-in and a [beneficiary's](beneficiaries.md) release code
are answered, each with its own limits. [Who can get in](security-model.md#who-can-get-in) has the details. Outside a
home network, put it behind HTTPS.

**Other web pages (2).** API calls must carry JSON, and a request whose `Origin` isn't Olvos's own is refused, so a
page elsewhere can't send forms or scripted requests that act for you. A strict Content-Security-Policy allows only
Olvos's own scripts, and pages refuse to be framed.

**AI clients and scripts.** MCP and the REST API are off by default. When on, anyone holding a valid token can read the
whole workspace: balances, holdings, transactions, spending, budgets, bills and goals. They can't change or sync
anything, see provider credentials or manage tokens. A stolen token reads until you revoke it, and nothing can take back
what was read. The client, or the company behind its model, may keep it or pass it on, and a transaction's description
may hold text written to mislead a model. You choose the client and protect its token:
[access tokens](self-hosting.md#access-tokens) has the limits.

**The disk (3).** Credentials and the two-factor secret are encrypted, but the key sits beside them, and everything else
is plain. Against a stolen disk, Olvos relies on **your disk encryption**. Erase everything overwrites the freed
space. Backups are encrypted with their own password and checked by decrypting them before they count.

**Providers and files (4).** Connectors call fixed read endpoints and never echo a provider's response to the browser.
Requests and uploads have size limits. Imported files are parsed as data and never run. Prices that look wrong (another
currency, a missing listing) are shown as unknown rather than guessed. Logs and metrics are scrubbed of anything that
looks like financial data or a secret.

**Supply chain (5).** Dependencies are few. The [release image](security-model.md#release-images) has no package
managers, is built from pinned bases and actions, is scanned, and can be verified.

## Seeing what happened

**Settings → Security → Recent activity** lists sign-ins, failed sign-ins, sign-outs, two-factor changes, exports,
backup downloads (and whether they included credentials), restores, erases, source changes, and what MCP and REST tokens
read.

- Each entry has its time and, for a person's action, the address it came from. It never holds amounts, passwords,
  codes, credentials, questions or answers.
- It keeps the newest 1,000 entries and stays out of backups, so a restore can't rewrite it. **Erase everything** clears
  it, then records itself.
- Someone who can write to the disk can still edit it, as with any log on the same machine.

## What's left to you

- Turn on disk encryption, and keep `DATA_DIR` readable only by the user that runs Olvos.
- Use a long, unique `OLVOS_PASSWORD` and two-factor for anything reachable beyond this computer.
- Create read-only API keys at providers that offer them.
- Keep backup passwords strong, and treat readable exports like the data they hold.
- Check Recent activity now and then. A failed sign-in you don't recognise, or an export you didn't make, is the signal
  to follow the steps for a [suspected break-in or leak](operations.md#incidents).
