# Code guidelines

How code is written in Olvos, for anyone changing it. Consistency beats personal preference: if the codebase already
does something one way, do it that way. Rules marked **(checked)** fail `npm run check` (and the pre-commit hook and
CI); the rest are checked in review. Formatting is never discussed in review: Prettier decides.

## Tooling (all checked)

| Tool                                   | What it enforces                                                                                                                  | Fix locally                        |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Prettier                               | Formatting (120 columns, single quotes, trailing commas)                                                                          | `npm run fix`                      |
| ESLint                                 | Correctness and house rules (sorted imports, braces on multi-line bodies, no `console`, type imports, no `any`, banned libraries) | `npm run fix`                      |
| TypeScript                             | Types in `src/` and what it uses from `shared/`, with unused locals and parameters as errors                                      | `npm run typecheck`                |
| `scripts/check-conventions.mjs`        | Project conventions below (colours, API client, storage, config, connectors, TODOs…)                                              | read the message: it says how      |
| `scripts/check-links.mjs`              | Every relative link and anchor in the Markdown files leads somewhere                                                              | correct the link                   |
| Knip                                   | No unused files, exports or dependencies                                                                                          | delete it, or use it               |
| `scripts/check-secrets.mjs` + gitleaks | No keys, tokens, databases or statements in the repository                                                                        | move it to `.env` / `DATA_DIR`     |
| `scripts/third-party-notices.mjs`      | Every shipped package has an allowed licence; `THIRD_PARTY_NOTICES.md` is current                                                 | `npm run notices`                  |
| `scripts/check-commit-message.mjs`     | Conventional Commits for commits and PR titles                                                                                    | reword                             |
| Node test runner, Playwright           | Behaviour                                                                                                                         | `npm test`, `npm run test:browser` |

Install with `npm ci`: it enables the git hooks (`.githooks/`). Editors: use the recommended VS Code extensions
(`.vscode/`) or any editor with Prettier, ESLint and EditorConfig.

## Architecture boundaries

```text
src/ (browser)  →  src/lib/api.ts  →  server/http/handler.mjs  →  server/endpoints/<area>  →  store · sources · analytics · …
                                                                                     →  server/connectors/<id> (via the SDK only)
shared/ is imported by both sides and has no side effects.
```

- The browser talks to the server **only** through `src/lib/api.ts` **(checked)**.
- Configuration is read **only** in `server/config.mjs` and documented in `.env.example` **(checked)**.
- Browser storage only through preferences (`olvos-*` keys) **(checked)**.
- Connectors depend only on `server/connectors/sdk.mjs`, `server/connectors/lib/`, `shared/` and the server's file and
  history helpers. They never import the store or the handler, and never call `fetch` directly (that last part is
  **checked**).
- Money rules live in `shared/core/domain.mjs`; date rules in `shared/core/period.mjs`. Don't re-implement them.
- New server capability = a module `server/<area>/<name>.mjs` exposing `create<Name>(store, options)` that
  `server/services.mjs` builds and endpoints use (see `auth.mjs`, `logos.mjs`).

## Money and data (non-negotiable)

- Money is a **decimal string** in storage and APIs (`'1520.40'`); arithmetic in integer minor units
  (`minor()` / `toAmount()`); floats only for display.
- Debts are positive amounts owed (`kind: 'Debt'`); source transactions are signed (money out negative).
- Amounts stay in their native currency; convert only for display.
- Never double count; prevent duplicates with stable `externalId`s.
- Unknown is `null` and shown as unknown, never `0`.

## Naming and files

| Thing                         | Convention                                         | Example                                |
| ----------------------------- | -------------------------------------------------- | -------------------------------------- |
| React component file          | `PascalCase.tsx`, one main component **(checked)** | `AccountDialog.tsx`                    |
| Collection of small parts     | one lowercase word **(checked)**                   | `ui.tsx`, `charts.tsx`                 |
| Server / shared module        | lowercase `.mjs`                                   | `logos.mjs`                            |
| Connector                     | folder = manifest `id` **(checked)**               | `server/connectors/kraken/`            |
| Components, types             | `PascalCase`                                       | `HoldingAvatar`, `AuthStatus`          |
| Functions, variables          | `camelCase`, verbs for actions                     | `combinedHoldings`, `setPeriod`        |
| Constants (module-level sets) | `UPPER_SNAKE`                                      | `ACCENTS`, `RANGES`                    |
| Booleans                      | read as yes/no                                     | `hidden`, `signedIn`, `logosForcedOff` |
| Events between parts          | `olvos:<name>`                                     | `olvos:signed-out`                     |

- Named exports only in `src/` **(checked)**; connector modules have one default export.
- Each source file starts with the two SPDX licence lines (copyright and `AGPL-3.0-only`) **(checked)**, then a one- or
  two-line comment saying what it is for **(checked)**.

## React

- Function components and hooks. Read shared state through the providers: `useData`, `usePreferences`, `useRoute`,
  `useAuth`, `useModel`. Don't fetch the same data twice in different components; lift it into a hook.
- Props are typed inline or with a local `type`; no `any` **(checked)**, no `as` casts to silence errors.
- Derive, don't duplicate: compute from props/state during render (`useMemo` only when it's expensive).
- Side effects in `useEffect` with complete dependency arrays (the `react-hooks` lint rule); if you must disable it, add
  a comment saying why.
- Styling: new surfaces use the primitives in `src/components/ui/primitives/` (Tailwind utilities on the design tokens);
  other styles are class names in the files `src/styles/app.css` lists in order (`base/`, `components/`, `shell/`,
  `pages/`) using tokens. Inline `style` only for computed values (widths, sizes), never for colours **(checked)**.
- No `dangerouslySetInnerHTML` **(checked)**.
- Everything a user can see follows [the design guidelines](design-guidelines.md).

## Interface text

Words people read live in language files, not in components, so Olvos can be translated: one JSON file per area and
language under `src/i18n/<language>/` (English is `en`; German is in progress). Components use
`const { t } = useTranslation('<area>')` and `t('key', { name })`; keys are typed, so a misspelt key fails the
typecheck. Numbers, dates and currencies are formatted with `Intl` in the reader's locale, never in the text.

`node scripts/interface-text.mjs` lists the text still written in code. It is a ratchet checked with the conventions: a
file may lose text but never gain it, and a new file starts at zero. After moving text out, run
`node scripts/interface-text.mjs --update` and commit the lower numbers. A route name or other key that only looks like
text can be marked `convention: allow text` on its line.

Only the text every page shares (`common`) is part of the app's first file. Each other area's English text is added by
`src/i18n/text/<area>.ts`, and a file that shows an area's text imports it beside its other imports
(`import '../i18n/text/tax';`), so the text arrives with the first page that needs it. `npm run check:conventions`
refuses a file that names an area without that import, and a new area needs its own `src/i18n/text/<area>.ts`.

Adding a language: [extending](extending.md#an-interface-language).

## Server

- ES modules (`.mjs`), JSDoc on exported functions when the types aren't obvious.
- Validate every input at the boundary (handler or module entry); throw `fail(message, status)` from
  `server/lib/errors.mjs` for user errors. Messages are safe to show; internals never leak.
- Never log, return or store credentials outside the vault; never echo provider response bodies. The server logs through
  `logger`; only `server/cli.mjs` prints with `console.log` **(checked)**.
- New tables: `CREATE TABLE IF NOT EXISTS` in `store.mjs`; changes to existing tables are numbered migrations in
  `migrations.mjs` with an old database saved in `tests/fixtures`. Decide explicitly whether new data belongs in
  backups.
- Any new third-party network call: behind a setting or env var when it reveals anything about the user, listed in
  [outside services](outside-services.md).

## Connectors

Follow [connectors](connectors.md). In short: `defineConnector()`, `createHttp()`, read-only, synthetic fixture in
`tests/connectors/<id>.fixture.mjs`, registered in `server/connectors/index.mjs` **(checked)**, `status: 'beta'` until
verified with a real account (`'stable'` needs a “verified” comment **(checked)**).

## Tests

- Every behaviour change has a test. Unit and integration: `tests/<server, shared or src>/<area>/<name>.test.mjs` (Node test runner), one file per
  server or shared module. Connectors: a synthetic `tests/connectors/<id>.fixture.mjs`. UI flows:
  `tests/browser/*.spec.ts`, by page or feature, against the isolated synthetic server. CI runs them on Chromium for
  every pull request, and on Chromium, Firefox, WebKit and a phone profile on `main` (WebKit on a Mac each night); set `TEST_BROWSER` to `firefox`,
  `webkit` or `phone` to run one locally.
- Tests never touch the network or real data: temporary directories, fake `fetch`, synthetic values.
- Browser specs import `test` from `./clock`, which fixes the date in the server, the test process and the page, and
  starts each test from an erased server with the sample workspace. A spec never depends on the real date or on another
  test, and cleans nothing up. Shared steps are in `controls.ts` (the app's controls), `setup.ts` (a workspace, page
  width), `axe.ts` (accessibility) and `ownserver.ts` (a server of its own, for sign-in and several people).
- What reads files from outside is also fuzzed: `<name>.fuzz.test.ts` generates input with fast-check, the same cases on
  every `npm test`. `npm run test:fuzz` tries 20,000 new ones per test; keep any it finds as a plain example.
- `npm run test:scale` measures a large synthetic workspace against time budgets, and CI runs it.
- `npm run eval:assistant -- --model <name>` asks a model on your own machine the questions people ask the assistant, over
  the sample data, and checks its answers against Olvos's own figures. Run it before and after changing the assistant's
  instructions or a read tool. Answers vary, so compare runs; it is never part of `npm run check`.
- Test names describe behaviour: “missing logos are remembered”, not “test 3”.
- No `.only` **(checked)**.

## Comments and TODOs

Comments say what the code can't: a constraint, a provider's quirk, a privacy or security reason, an ordering or timing
subtlety, a unit or format. If a better name would make a comment unnecessary, rename instead.

- **One line by default, three at most.** A longer explanation belongs in `docs/`, with a link.
- **The present only.** No history ("was", "now", "as before", "moved from"), no dates, no PR numbers, no people or
  reviews: git keeps the history. For a cache key's version, state the rule ("bump to drop cached misses").
- **File headers** are one or two lines: what the module is for and the invariant it keeps.
- **JSDoc** on what other modules call (exported functions in `shared/`, server and connector APIs): one summary line,
  with `@param` and `@returns` only where a JavaScript type would be ambiguous. Not on local helpers or on React
  components whose props are typed.
- **Tests:** the test's name states the behaviour; comment only a fixture whose purpose isn't plain.
- **TODOs** are `TODO(area): what is left, and why it isn't done yet`, where the area is a folder or feature
  (`i18n`, `connectors`, `overview`), or `TODO(#123): …` with an issue. Bare TODOs and FIXME fail the check
  **(checked)**.
- Delete commented-out code.

## Dependencies

Prefer none. A new dependency must be well maintained, small, licence-compatible with AGPL-3.0 (the allowlist in
`scripts/third-party-notices.mjs`, **checked**), and justified in the PR. After any dependency change, run
`npm run notices` to refresh `THIRD_PARTY_NOTICES.md` **(checked)**. Banned (with alternatives in the lint message):
axios, node-fetch, moment, lodash, other icon or component libraries **(checked)**.

`dependencies` holds only what the server imports at run time (the Docker image installs nothing else). A package only
the browser uses is a `devDependency`: Vite bundles it, and the notices still list it.

## Commits and pull requests

- Commits and PR titles use **Conventional Commits** **(checked)**: `type(scope): summary`, imperative, lower-case, ≤ 72
  characters, no full stop. Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`,
  `revert`, `security`. Scopes are areas: `connectors`, `overview`, `cash-flow`, `investments`, `sources`, `auth`,
  `settings`, `server`, `deploy`, `docs`.
- One change per PR. PRs are squash-merged; the PR title becomes the commit.
- First-time contributors sign the [Contributor License Agreement](../CLA.md); CLA Assistant asks on the pull request.
- Fill in the PR template; UI changes include screenshots (light and dark, desktop and 390 px).
- Update `CHANGELOG.md` (under “Unreleased”) and docs when users would notice.

## Definition of done

- Numbers: pure functions with tests covering edge cases, empty data, other currencies and missing rates.
- UI: starts from the user's data; states for loading, empty, error and partial data; light, dark, compact, 390 px and
  hidden amounts all work; a browser test covers the main flow; real screen checked by eye.
- Honest: unknown values stay unknown; warnings tested against awkward real cases; estimates labelled.
- Data: stored in a way backups include, restored correctly, and exportable.
- Privacy: outside calls can be turned off and are listed in [outside services](outside-services.md) and `.env.example`.
- Docs: `README.md`, the files in `docs/`, `AGENTS.md` and `CHANGELOG.md` updated where users or contributors would
  notice.
- `npm run check`, `npm run build` and `npm run test:browser` all pass, and the PR template checklist is complete.
