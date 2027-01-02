# Contributing to Olvos

Thanks for your interest in Olvos. It helps people understand their money, so every change has to keep it **correct,
private and consistent**. Most of the rules below are checked automatically: if `npm run check` passes, you are most of
the way there.

By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md). Report security issues privately as described
in the [security policy](SECURITY.md), never in a public issue.

## Ways to contribute

- **Add or improve a source** (bank, broker, card, exchange, wallet, file format). This is the most valuable
  contribution: each source is one small module, and `npm run new-connector -- <id> "<Name>" <category>` scaffolds it.
  See [extending](docs/extending.md#a-data-source-connector) and [connectors](docs/connectors.md).
- **Add a widget, a page or a language.** `npm run new-widget -- <id> "<Name>"` starts a widget, and
  [extending](docs/extending.md) has a recipe for each, naming every file.
- **Verify a beta source** with your own account and tell us whether it works. Never share data, just the outcome.
- **Fix a bug or a [known limit](docs/known-limits.md).** Issues labelled `good first issue` and `help wanted` are a
  good start.
- **Improve the docs** and the plain-language explanations in the app.
- **Answer questions** in [Discussions](https://github.com/olvos-app/olvos/discussions).

For anything large (a new page, a new dependency, a data-model change), open an issue first so we agree on the
approach before you build it. See the [roadmap](ROADMAP.md) for the direction.

## Contributor License Agreement

Before your first pull request can be merged, you sign the [Contributor License Agreement](CLA.md) once, through the
CLA Assistant link that appears on your pull request (sign in with GitHub and agree). You keep the copyright in your
work; the agreement lets the project accept it under clear terms. It takes a minute and covers all your future
contributions.

## Read first

| Document                                       | Covers                                                                   |
| ---------------------------------------------- | ------------------------------------------------------------------------ |
| [Code guidelines](docs/code-guidelines.md)     | Architecture boundaries, naming, React and server patterns, tests        |
| [Design guidelines](docs/design-guidelines.md) | Principles, tokens, typography, components, numbers, copy, accessibility |
| [Architecture](docs/architecture.md)           | How the server, the app and the data fit together                        |
| [Extending](docs/extending.md)                 | Adding a source, widget, page, language, API route or provider           |
| [Connectors](docs/connectors.md)               | Adding a bank, broker, exchange or wallet                                |
| [AGENTS.md](AGENTS.md)                         | Repository map and commands, for humans and AI coding agents             |

## Set up

```sh
git clone https://github.com/<you>/olvos && cd olvos
nvm use      # Node 26 from .nvmrc (minimum 22.13)
npm ci       # also copies the git hooks in .githooks/ into .git/hooks
DATA_DIR=data/dev npm run dev  # http://127.0.0.1:5173 with sample data, in a folder of its own
```

Use an editor with Prettier, ESLint and EditorConfig (in VS Code, accept the recommended extensions). Never develop on
your real data: without its own `DATA_DIR`, `npm run dev` opens the same data as `npm start`, `data` or what `.env` says.

## Workflow

1. Fork the repository and create a branch from `main` (`feat/revolut-statements`, `fix/card-repayments`).
2. Make one focused change, with tests.
3. Run the checks:

   ```sh
   npm run fix                            # format and auto-fix lint
   npm run check                          # everything a pull request must pass except the browser tests
   npm run build && npm run test:browser  # if you touched the UI
   ```

   Browser tests use your installed Chrome. `npx playwright test facts` runs the files with that name, and
   `TEST_BROWSER=phone` the same at phone size; for `firefox` or `webkit`, run `npx playwright install` first. CI also
   runs them all, a large-data test, the licence and secret scans and the container build.

4. Open a pull request and fill in the template: what and why, how you tested, screenshots for UI changes (light and
   dark, desktop and 390 px wide, sample data only) and the checklist.
5. Update `CHANGELOG.md` under “Unreleased”, and the docs, when users would notice the change.
6. Changed a page in `docs/`? `npm run docs:dev` shows it as the site does (once: `npm --prefix docs ci`).
7. Changed dependencies? Run `npm run notices` to refresh `THIRD_PARTY_NOTICES.md`. Every package Olvos ships must have
   a licence compatible with the AGPL; the check lists the allowed ones.

## The rules

1. **`npm run check` must pass.** Don't disable a rule to get green: fix the cause, or mark a reviewed exception
   (`convention: allow <rule>` or `eslint-disable-next-line <rule> -- reason`) and explain it in the pull request.
2. **Follow the existing pattern.** Find how the codebase already does something (a component, a hook, a server module,
   a connector) and do it the same way. New patterns need agreement in an issue first.
3. **No secrets or real data, ever.** Configuration goes in `.env`, credentials only in the app (encrypted in
   `DATA_DIR`), and fixtures and screenshots use synthetic numbers.
4. **Correct numbers first.** Money as decimal strings, no double counting, transfers are not spending, and unknown is
   shown as unknown.
5. **Private and read-only.** No telemetry, connectors never move money, and any new third-party call can be turned
   off and is documented in `docs/outside-services.md`.
6. **A neutral platform.** Nothing country-, bank- or language-specific outside a connector.
7. **The design system only.** Tokens, components and copy rules from the design guidelines; light, dark, compact and
   390 px all work.
8. **Tested.** Every behaviour change comes with a test, and tests never use the network or real data.
9. **No dead code.** An unused file, export or dependency fails the check (Knip): delete it rather than keep it for
   later.
10. **Comments say why**, in a line or two and in the present tense; open work is a
    `TODO(area): what is left, and why not yet` ([comments](docs/code-guidelines.md#comments-and-todos)).
11. **Conventional Commits** for commit messages and pull request titles, for example `feat(connectors): add Revolut`
    or `fix(cash-flow): count card repayments as transfers`. The commit-msg hook and CI check them.
12. **Small, focused pull requests**, one change each. They are squash-merged, so the title becomes the commit.
13. **Licence headers.** Every source file starts with the two SPDX lines the other files use. Files that can't carry
    a header (images, JSON, configuration) are covered by `REUSE.toml`. Both are checked: by `npm run check`, and in CI
    by the [REUSE](https://reuse.software) tool.

## Reporting bugs and requesting features

Use the issue forms: they ask for what we need to reproduce a problem. Search existing issues first. Never paste real
balances, statements, credentials or logs you haven't checked; describe the shape of the data instead.

## Review

Maintainers review against the rules and guidelines, and for whether the change makes Olvos simpler for the people who
use it. Expect requests to reuse existing components, simplify or split a pull request. Formatting is never a review
topic: Prettier decides. We aim to give a first response within a week.

## Licence

Olvos is licensed under the [GNU AGPL-3.0](LICENSE). Contributions are accepted under the
[Contributor License Agreement](CLA.md). The name and logo are covered by the [trademark policy](TRADEMARKS.md).
