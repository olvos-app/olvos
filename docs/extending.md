# Extending

Step-by-step recipes for the things contributors add most often. Each one names every file you touch, and
`npm run check` catches what you forget (the message says what to do). Read [architecture](architecture.md) first for
how the parts fit, and the [code](code-guidelines.md) and [design](design-guidelines.md) guidelines for how they're
written.

- [A data source (connector)](#a-data-source-connector)
- [An Overview widget](#an-overview-widget)
- [A page](#a-page)
- [An interface language](#an-interface-language)
- [An API route](#an-api-route)
- [A market-data or news provider](#a-market-data-or-news-provider)
- [A preference that follows the person](#a-preference-that-follows-the-person)

## A data source (connector)

A connector reads one provider (a broker, bank, exchange or file format) and hands Olvos accounts, balances,
transactions and positions in one shape. Connectors are read-only and self-contained.

1. Scaffold it: `npm run new-connector -- <id> "<Name>" <category>`, where the category is `bank`, `broker`, `card`,
   `crypto`, `aggregator` or `file`. This creates `server/connectors/<id>/index.mjs` from the template, a synthetic
   fixture in `tests/connectors/<id>.fixture.mjs`, and registers the connector in `server/connectors/index.mjs`.
2. Fill in the manifest (name, website, regions, the fields people enter, `auth.steps`) and `read()`, following
   [connectors](connectors.md). Make every request with `createHttp()` from the SDK: it adds timeouts, size limits and
   safe errors.
3. Make the fixture answer like the provider does, with made-up values, and run `npm run test:connectors`.
4. Leave it `status: 'beta'` until someone confirms it on a real account.
5. Run `npm run sources`: it adds the connector to [the sources page](sources.md).

The Sources catalogue, guided setup, preview and sync work from the manifest; no UI code is needed.

## An Overview widget

1. Scaffold it: `npm run new-widget -- <id> "<Name>"`, for example `npm run new-widget -- net-fees "Fees this year"`.
   This creates a working `src/pages/overview/widgets/<Name>.tsx`, lists it in `widgets/index.ts` (its order there is
   its order in the picker) and names it in `src/i18n/en/overview.json`.
2. Make it show what it is for. Good ones to borrow from: `Holdings.tsx` for a list, `Monthly.tsx` for a chart,
   `KeyNumbers.tsx` for figures. The end of the file says how it behaves on the page:

   ```tsx
   export const definition: WidgetDefinition = {
     id: 'net-fees', // also its name's key in the language files
     icon: Coins,
     component: NetFeesWidget,
     w: 6, // width on the 12-column grid
     h: 10, // first guess at the height; the card measures itself
     options: [ROWS], // optional: settings the person can change
     page: PAGE.investments, // optional: hidden when that page is switched off
   };
   ```

3. To show it by default, add it to a preset in `src/pages/overview/layout.mjs`.

Use `Head` from `./shared` for the card's heading, read data through the app's hooks (`useModel`, `useRead`) rather
than fetching in an effect, and keep the card's size steady while it loads.
`tests/src/overviewpresets.test.mjs` checks that presets only name real widgets and that every named widget is listed.

## A page

1. Declare it in `shared/app/pages.mjs` (`PAGES`): its address (`slug`), which is also its key everywhere (routes,
   preferences, labels), and its sidebar `group` (without one it never appears in the sidebar). Say too whether it can
   be hidden (`optional`), takes a second part in its address (`sub`, `tabbed`), follows the reporting period
   (`periodic`) or is described to the assistant (`view`). Routes, the sidebar and Settings follow from this entry.
2. Write the page in `src/pages/<Name>.tsx`, exporting a component of the same name. Its text usually needs
   [an area of its own](#a-text-area).
3. Give it its code and icon in `SHELL` in `src/app/App.tsx` (the type checker asks for one entry per page).
4. Label it in `src/i18n/en/common.json` under `pages` (keyed by its slug), and in each other language.

`tests/shared/app/pages.test.mjs` checks that every page has a unique address, routes back to itself and has a label in every
language.

## An interface language

1. Copy `src/i18n/en/` to `src/i18n/<code>/` and translate the values, keeping every `{{placeholder}}`.
2. `npm run check:translations` reports missing keys, empty values and changed placeholders, and how complete the
   language is. A missing key falls back to English, so a language can grow file by file.
3. While incomplete it can be previewed by setting `olvos-language` to `<code>` in the browser's storage. Once complete,
   add `{ code, name, beta: true }` to `LANGUAGES` in `src/i18n/languages.ts` so Settings offers it.

You never have to translate to add a text: write the English one, and other languages show it until someone translates
it. A language stays offered while at least 95% of its texts are translated.

The check counts keys, not meaning: a translation whose English changed later still counts as done. So when you change
what an English text says, change it in the languages you know and delete its key in the others, which then show the
English. A language nobody who speaks it has read through carries `beta: true` in `LANGUAGES`, which Settings shows.
Reading one through, and removing that mark, is a very welcome contribution.

Arabic and Urdu read from right to left (`src/lib/direction.mjs` lists such languages). Write styles with
`margin-inline-start`, `inset-inline-end` and `text-align: start` rather than left and right; charts keep time running
from left to right.

Numbers, dates and currencies follow the region setting through `Intl`, not the language, so they need nothing here.
Server messages (alerts) read the same catalogues through `server/operations/wording.mjs`.

### A text area

The texts of one page or feature, in `src/i18n/en/<area>.json`. A new one also needs an entry in `Resources` in
`src/i18n/index.ts`, and `src/i18n/text/<area>.ts` (copy a neighbour), imported by every file that shows that area's
text; the conventions check names any file that forgets.

## An API route

1. Add the endpoint to its area in `server/endpoints/` (`post` for anything given a JSON body, `get` for a plain read
   given the query), calling a function in its own module. The area takes the services it uses from its argument; a
   new service is built once in `server/services.mjs` and added to what it returns; one that only works out figures
   from saved data, and that a read tool also answers from, is built in `server/figures.mjs` instead. Throw `fail(message, status)` from
   `server/lib/errors.mjs` for anything the person should read. A new area is listed in `server/endpoints/index.mjs`.
2. Declare it in `server/http/routes.mjs`: its methods, who may call it (`'any'`, `'admin-writes'` or `'admin'`), whether
   members may only act on their own connections (`own`), and whether its answer may be kept (`cache`, only for reads
   that depend on nothing but the database and the date). `tests/server/http/routes.test.mjs` fails on a route that isn't listed.
3. Call it from the app through a typed function in its area's module under `src/lib/api/` (everything is imported
   from `src/lib/api.ts`). A read goes in `READS` in `src/lib/api/client.ts` (its answer is kept and shared); a
   request that changes nothing but isn't worth keeping goes in `ASKS`. Anything else is treated as a change and makes
   every page read again.
4. If it's part of the public read-only API, name it in `server/assistant/readtools.mjs`, answer it in
   `server/assistant/readprojections.mjs` (what is saved) or `insightprojections.mjs` (what explains it) from the figures it is
   given, and describe it in `docs/api/openapi.json`. REST, MCP, the
   assistant, the sharing pack and beneficiaries all get that one set of tools, never the services.

## A market-data or news provider

1. Describe it in `PROVIDERS` in `server/markets/providers.mjs`: `id`, `name`, `url`, `region` (one text, such as "US"), what
   it `covers`, whether it needs a key, and a one-line note saying what it provides and what it sends.
2. Add its price adapter to `ADAPTERS` in `server/markets/quoteproviders.mjs`, and/or its news adapter to `NEWS_ADAPTERS` in
   `server/markets/newsproviders.mjs`. Only symbols leave the server, never amounts.
3. List the outside call in [outside services](outside-services.md) (what is sent, when, and how to switch it off).

`tests/server/markets/providers.test.mjs` checks the list and the order providers are asked in; add the new adapter's answers there.

**Settings → Market data** lists it, takes its key and lets people order and switch providers without further code.

## A preference that follows the person

Preferences live in the browser (`src/app/preferences.tsx`). To have one follow the person to their other devices, add
its storage key to `SYNCED_PREFERENCES` in `shared/app/preferences.mjs`. Keys are named `olvos-<name>`.
