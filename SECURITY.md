# Security policy

Olvos stores people's financial data and provider credentials, so we take security reports seriously.

## Reporting a vulnerability

**Please do not open a public issue, discussion or pull request for a security problem.** Report it privately with
GitHub's [private vulnerability reporting](https://github.com/olvos-app/olvos/security/advisories/new) (the
repository's **Security** tab → **Report a vulnerability**). Only the maintainers can see the report. If you can't use
GitHub, write to [support@olvos.app](mailto:support@olvos.app) instead.

Please include:

- what the problem is and the impact you expect;
- steps to reproduce, or a proof of concept, against a local installation with sample data;
- the affected version (Settings → About) or commit, and how Olvos was run (Docker, Node, hosting platform).

Never include real account data, statements or credentials in a report; synthetic examples are enough.

### What to expect

- An acknowledgement within **5 working days**, and an initial assessment within **14 days**.
- Updates as we work on a fix, and a coordinated release date agreed with you. We aim to fix confirmed, serious issues
  within **90 days**.
- A published GitHub security advisory with a CVE where appropriate, and credit in the advisory and release notes
  unless you prefer to stay anonymous.

### Scope

In scope: the Olvos server and web app, the published container image, the deployment files in this repository, and
the connectors in `server/connectors/`.

Out of scope: problems in third-party services Olvos connects to (report those to the provider), attacks that need an
already compromised host or browser, missing hardening on an installation exposed against this guidance (for example
without a password or HTTPS), and automated scanner output without a demonstrated impact.

### Safe harbour

We will not pursue or support legal action against anyone who researches and reports in good faith under this policy:
test only against your own installation, never access or keep other people's data, avoid degrading anyone's service,
and give us reasonable time to fix the problem before disclosing it.

## Supported versions

Olvos is in beta. Security fixes go into the latest release only, so [update](docs/operations.md#upgrades-and-rollback)
regularly.

## Checking a release

Container images, and the source archive attached to each release after 0.1.0, are signed when GitHub builds them. With the
[GitHub CLI](https://cli.github.com):

```sh
gh attestation verify oci://ghcr.io/olvos-app/olvos:latest --repo olvos-app/olvos
gh attestation verify olvos-<version>.tar.gz --repo olvos-app/olvos
```

## Keeping secrets out of the repository

- Configuration lives in environment variables / `.env` (git-ignored); see `.env.example`.
- Credentials and financial data live only in `DATA_DIR` (git-ignored, encrypted where sensitive).
- `npm run check:secrets` blocks keys, tokens, `.env` files, databases, backups and statements. It runs
  in `npm run check`, as a pre-commit hook (installed by `npm ci`) and in CI, where gitleaks also
  scans the full history.
- Test fixtures are synthetic by rule. If a real secret is ever committed, rotate it immediately:
  removing it from history is not enough.

## How Olvos protects data

Olvos stays on this computer until you open it to others, and then it requires a password. Connections are read-only,
and credentials and backups are encrypted. Accounts and transactions are not: they rely on your disk encryption.

- [Security model](docs/security-model.md): what Olvos guarantees, and what is and isn't encrypted on disk.
- [Outside services](docs/outside-services.md): every service it can contact, when, what is sent and how to turn it off.
- [Threat model](docs/threat-model.md): what is protected, from whom, and how.
