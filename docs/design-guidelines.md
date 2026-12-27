# Design guidelines

For anyone changing a screen. Olvos should feel like one product, whoever built it, and this page is the contract for
every UI change. Rules marked **(checked)** are enforced by `npm run check`; the rest are checked in review.

## Principles

1. **Answer the question first.** Every page leads with the number people came for (net worth, what
   changed, money in/out), then the detail. One primary number per card.
2. **Calm, not busy.** Few borders, generous space, one accent colour, no decoration that carries no
   meaning. If two elements say the same thing, remove one.
3. **Explain, don't assume.** Every number that isn't obvious has an `InfoTip` in plain language.
   Unknown values are shown as unknown (“—”, a warning), never guessed or shown as 0.
4. **Combined first, then a source.** Pages show everything together; a selector narrows to one source
   (and is reflected in the URL).
5. **Nothing empty, nothing dead-ended.** No row of zeros, no blank card: hide the section or show an
   `Empty` state that says why and offers the next step.
6. **Yours to shape.** Respect the user's settings everywhere: theme, accent, density, hidden amounts,
   whole numbers, reporting currency. Never hard-code what a preference controls.
7. **Private by default.** Nothing leaves the server unless the user chose it, and the UI says so.
8. **Phone first.** Design each screen at 390 px wide, then let it grow: one column, thumb-reach actions, nothing that
   scrolls sideways. A wide screen gets more columns, never more steps.
9. **Drawn, not written.** A figure comes with a drawing that reads at a glance: a ring for a share, bars for a
   comparison, a line for a trend. A tile of plain numbers is the exception.
10. **Each breakdown once.** The same split (by asset class, by sector, by account) appears in one place on a page,
    with a way to look deeper there, never twice.
11. **Cards, not one sheet.** Each section is its own card on the page's background; figures inside a card are set
    apart by space, not by lines. A page's key figures may share one card as a summary strip, divided by hairlines.
12. **Fewer words.** A label, not a sentence; a sentence, not a paragraph. Plain punctuation: commas, colons and full
    stops, no middle dots or dashes inside sentences.
13. **Steady while loading.** A placeholder takes the size of what replaces it, so nothing on the page moves when the
    figures arrive.

## Tokens

All colours are CSS custom properties in `src/styles/tokens.css`, with light and dark values. **(checked:
no hex, `rgb()` or `hsl()` anywhere else in `src/`)**

| Purpose         | Tokens                                                                               |
| --------------- | ------------------------------------------------------------------------------------ |
| Surfaces        | `--bg` (page), `--surface` (cards), `--surface-2` (insets), `--surface-hover`        |
| Lines           | `--border`, `--border-strong`                                                        |
| Text            | `--text` (primary), `--text-2` (secondary), `--text-3` (hints, labels)               |
| Selection       | `--accent`, `--accent-soft`, `--accent-text` (ink, not a colour)                     |
| Pop             | `--pop`, `--pop-text`, `--focus` (the one colour: olive by default)                  |
| Primary action  | `--primary-bg`, `--primary-text` (the pop)                                           |
| Meaning         | `--positive(-soft)`, `--negative(-soft)`, `--warning(-soft)`                         |
| Data            | `--chart-1` … `--chart-8`, `--chart-other`                                           |
| Shape and depth | `--radius-xs/sm/md`, `--radius` (cards), `--radius-pill`, `--shadow`, `--shadow-pop` |

- Green/red only for **meaning** (gain/loss, money in/out, error), never decoration. Pair colour with a
  sign or word (`+€120`, “Needs attention”) so it works for colour-blind users.
- **Two neutrals and one colour that pops.** The page is off-white and ink; links, the current selection and
  highlights are ink (`--accent`). The one colour, olive by default and the user's choice in Settings → Appearance,
  appears only on the **one** primary action per screen and on the focus ring (`--pop`, `--focus`). Used that rarely,
  it is the first thing the eye finds. Gain and loss keep their own green and red, so the pop is never either. People
  can swap those two (Settings → Appearance → Gains and losses) where red means up; signs and arrows never change.
- Buttons, chips, tags and segmented controls are pills; fields, search, selects and menu triggers take
  `--radius-sm` (10); cards use `--radius` (18). How much a card stands out depends on what it is for (Surfaces,
  below); floating things (menus, dialogs) cast the strongest shadow.
- New colour? Add a token with a light **and** a dark value, then use it.

## Typography

Manrope (bundled, Latin and Greek), one family. Numbers use tabular figures (`font-variant-numeric: tabular-nums`) so
columns align.

All sizes, weights and radii come from tokens in `tokens.css`; the conventions script rejects raw values. Sizes are
rem, so the text-size setting scales them.

| Token               | Size  | Typical use                           |
| ------------------- | ----- | ------------------------------------- |
| `--text-display`    | 48 px | Hero figure (`.hero-value`), semibold |
| `--text-display-sm` | 36 px | Hero figure on a phone                |
| `--text-3xl`        | 32 px | Large figures in tiles                |
| `--text-page`       | 28 px | Page title (`h1` in `.page-head`)     |
| `--text-2xl`        | 24 px | Page title on a phone, section values |
| `--text-xl`         | 20 px | Section figures                       |
| `--text-lg`         | 17 px | Card title (`h2` in `.card-head`)     |
| `--text-md`         | 15 px | Body (default)                        |
| `--text-base`       | 14 px | Dense body, table cells               |
| `--text-sm`         | 13 px | Secondary text, hints, `small`        |
| `--text-xs`         | 12 px | Table headers, overlines, chips       |
| `--text-2xs`        | 11 px | Axis labels, badges                   |

Spacing: `--space-1` to `--space-10` (4–40 px, a 4 px grid) for padding, margin and gap; 1–2 px hairlines stay literal.
Weights: `--weight-regular` (400), `--weight-medium` (500), `--weight-semibold` (600), `--weight-bold` (700). Radii:
`--radius-xs` (6), `--radius-sm` (10, controls), `--radius-md` (12), `--radius` (18, cards, every palette),
`--radius-pill`; circles use `50%`.

Sentence case everywhere (“Cash flow”, not “Cash Flow”). No all-caps except short overlines.

## Surfaces

A card says what it is for with `Card`'s `surface` (or the `surface-*` class on a card built by hand). Without one it
keeps the plain card look.

| Surface   | For                                                                             | Light                                      | Dark                                      |
| --------- | ------------------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------- |
| `hero`    | The page's answer: net worth, portfolio value, a month's spending; one per page | Brightest card, soft raised shadow         | A step brighter than cards, top highlight |
| `insight` | An explanation, or something needing attention (`attention`), with one action   | Card colour, hairline shadow               | Card colour, no border                    |
| `working` | Lists to work in: holdings, transactions, accounts, upcoming payments           | Card colour, hairline border, compact head | Same                                      |
| `setting` | Assumptions, setup offers, preferences                                          | Recessed between page and card, flat       | Below the cards                           |

On Overview the answer leads the page's top row: the figure, its change and how current it is sit on a filled **answer
panel** (`.hero-summary`): the theme's ink as a field with its own text colour (`--hero-fill`, `--hero-fill-end`,
`--hero-ink`), a deep tint of it in dark, and the plain surface in High contrast. The panel re-points the text and
change tokens, so a gain or loss inside it reads by its sign and arrow, not its colour. Its foot says what was kept in
the period; pressing it opens money in, out and kept as **figure tiles**: a hairline card each with its name, the amount
and a bar that names what it is measured against ("of usual spending", "of money in"); spending's bar is the plain data
colour, never a score. Beside the panel the **next step** (`NextStep`) is one thing to do: the first open inbox
question, a check that couldn't run, a bill due within the week, or that nothing needs you. An account to look at stands
there instead, never in both places. The line has its own titled `hero` card under them, and beside it **where it sits**
draws what you own as one bar and lists each part as a row: an icon tile, its name and share, its amount and how it
moved. Overview's widget cards share the look: a hairline edge, no shadow, the title alone and a firm accent link.

Tokens: `--surface-raised`, `--surface-inset`, `--shadow-quiet`, `--shadow-raised`, `--surface-highlight`, derived from
each palette's page and card colours. Dark depth comes from brightness, not outlines.

- **One attention area.** Something needing action shows once, near the answer it affects: the most urgent first, the
  rest one press away, never suppressed.
- **Uncertainty on screen.** Dated, partial, estimated and failed-refresh figures say so beside the figure; a tip may
  add detail but never carries it alone. Figures of another account, source or period are never shown as a new
  result after a change.
- **Whole amounts readable.** Only the hero figure sets its decimals lighter; lists, tables and inputs show every digit
  at full strength.
- **A hero's change names what it compares** ("change since Jul 21"), with the breakdown one press away.

## Spacing and layout

- Scale: **4, 8, 12, 16, 24, 32** px. Gaps between cards are 16 (12 in compact density).
- Pages: `.page-head` (title + one-line description + actions), then content in `.stack`, `.grid-2` or
  `.grid-3-1`. Content width is capped by `.content`.
- Cards: `Card` (or `.card` + `.card-head` + `.card-body`). Lists inside cards use `.list` and `.list-row`.
- Every screen works at **390 px wide** with no horizontal scrolling **(checked by browser tests)**, and in
  both themes and both densities.

## Components

Use what exists before writing something new. Buttons come from `src/components/ui/primitives/button.tsx` (Tailwind
utilities on the tokens); cards, figures, dialogs, chips and empty states from `src/components/ui/ui.tsx`. If you need a
new part, add it to `src/components/ui/ui.tsx` (small parts) or its own `PascalCase.tsx` file, and use it in at least the
place that needed it.

| Need                      | Use                                                               |
| ------------------------- | ----------------------------------------------------------------- |
| A section with a title    | `Card` (`title`, `subtitle`, `action`)                            |
| A key figure              | `Stat` (with `info` for an explanation), `BigNumber` for the hero |
| Change over time          | `Delta`, `AreaChart`, `LinesChart`                                |
| Parts of a whole          | `Donut` (≤ 6 slices + “Other”, via `topWithOther`), `Bar`         |
| Explain a number          | `InfoTip`                                                         |
| Choose one of 2–6 options | `Segmented`                                                       |
| Choose from a list        | `SelectField` (Radix)                                             |
| On/off setting            | `Switch`                                                          |
| A logo or initials        | `HoldingAvatar`, `AccountAvatar`, `ProviderAvatar`                |
| Nothing to show yet       | `Empty` (title, one sentence, one action)                         |
| Focused task              | `Dialog` (Escape closes, focus returns)                           |
| Sortable table            | `<table>` + `SortHeader`, `.table-wrap` for overflow              |
| Icons                     | `lucide-react` only **(checked)**, 14–18 px, inherit colour       |

Buttons: `<Button>` with `variant` `primary` (one per screen), `secondary` (default), `soft`, `ghost` or `link` (low
emphasis), `danger` (destructive; always behind a confirmation), and `size="icon"` (always with `aria-label`). A link
or a Radix trigger that looks like a button takes `className={buttonVariants({ variant })}` **(checked)**.

## Numbers and money

- Format money only with `usePreferences().format` (respects locale, currency, hidden amounts and whole numbers).
  Convert with `value()` / `amount()`. Never `toFixed()` for display: `formatNumber()` and `formatPercent()` in
  `src/lib/numbers.mjs` follow the region **(checked)**. A gain or loss is coloured with `toneOf()` **(checked)**.
- Hidden amounts also mask a percentage of your own money, through `usePreferences().share()` (or `shareNumber()` in a
  translated sentence): a share of a whole (a holding, a source, a category, a class), a rate of income or assets (the
  savings rate, debt to assets) and progress to a target. Rings and bars of those shares draw equal parts. Performance
  stays shown, since it gives no size away: a return, an investment total's own change, a price move, a fall from the
  high. A change in net worth is hidden: it says how much was saved.
- Debts are shown as negative amounts in red; gains and income carry a `+` sign, losses a minus sign
  (`format(n, undefined, { sign: true })`).
- Compact notation (`€25.8K`) only where space is tight (charts, legends); full amounts in tables.
- Dates through `shortDate()` / `formatPeriod()` (browser locale). Never show ISO dates to users.
- Percentages: one decimal for returns and shares (`+5.2%`), none for large shares (`80%`).

## Writing (UI copy)

- Plain, short, friendly. Say what something **does for the user**: “Connect your bank to see what comes in
  and goes out.”
- Name things the way people do: “Cash flow”, “Debts”, “Sources”, not internal terms (snapshot, archive,
  connector).
- Buttons are verbs: “Connect & preview”, “Save”, “Sign out on every device”.
- Errors say what happened and what to do next, without blame or stack traces.
- No exclamation marks, no jargon without an `InfoTip`, no country- or provider-specific text outside a
  connector.

## Accessibility

- Everything works with the keyboard; focus is visible; dialogs trap focus and restore it.
- Every interactive element has an accessible name (`aria-label` on icon buttons).
- Text contrast meets WCAG AA in both themes; meaning never depends on colour alone.
- Respect `prefers-reduced-motion`; animations are short and never block input.
- **Motion is for changes people make, never for arriving.** A page, card or chart is complete in its first frame: no
  entry fades, rises or staggered reveals. A value animates only when it changes after it was shown (`useChange` in
  `src/components/ui/ui.tsx`); a chart redraws (300 ms) only when its range or style is changed; a widget rises in only
  when it is added in Customise; the Overview grid moves widgets only while it is being arranged. The one exception
  is the switch between pages: a fade of about 150 ms (the View Transitions API, `src/app/router.tsx`), the old page
  gone before the new one shows so their figures never overlap, with no movement between peer pages; both pages are
  complete, so nothing waits behind it; off under reduced motion. On a phone, a page inside another (a holding, a
  settings section) instead comes about 24 px forward with a 200 ms fade, and Back brings it from the other side. That
  step moves the live page with CSS, not a view transition, because a press during a view transition reaches only
  the page's root and is lost.
- **Never show a skeleton for something already read.** Reads go through the cache in `src/lib/api/client.ts`: a page
  visited in the last five minutes renders from memory and refreshes quietly; a new period keeps the old figures until
  the new ones arrive. `tests/browser/performance.spec.ts` fails if a page fades in, keeps animating, or refetches on a
  revisit.

## Discoverability and responsive controls

- Page presets belong on the page, with Customise reserved for arranging sections. Switching presets
  must preserve a custom arrangement. Hiding every section must leave a recovery action.
- On phones the app has an app's frame. A tab bar on the bottom edge holds the main destinations and More, which
  opens the full list as a sheet; the tab you are on returns to the top of its page. A top bar holds the way back
  from a page inside another, the page's name once its heading has scrolled away, and at most two actions: hiding
  amounts and search. The inbox, alerts and assistant lead the More sheet, and the More tab carries a dot while
  something waits; issues that touch a figure stay beside it on its page. One sheet at a time: a sheet opened from
  More waits until More has gone. Reserve space below content, including the device safe area, so the tab bar never
  covers the last row.
- On phones a page starts with its title, then its main action with the others in one labelled More menu (`PageActions`;
  wider screens keep every action a button), then the period, then content. Don't add a second way back inside the page:
  the top bar has it. Sheets rise from the bottom and close when pulled down.
- On phones two or three short choices stay buttons, each at least 44 px. Four or more become one labelled chooser
  (`Segmented` does this by itself; `mobileSelect` turns it on or off), so a page's tools, a dialog's options or a
  source never run off the screen. A chart's range keeps three shortcuts (`shortcuts`) and puts every range in More; a
  range picked there is named on More, so the chosen range is always in sight. Never assume that no document overflow
  means all controls are visible: check clipped containers too.
- Dialogs use the shared sticky heading. Keep the task title and close action visible when content scrolls.
- Compact amounts retain one decimal at thousands and millions. Scenario comparisons must remain
  distinguishable; exact amounts still belong in tables.

## Review checklist for UI changes

- [ ] Uses existing components and tokens; no new colours outside `tokens.css`
- [ ] Light and dark, comfortable and compact, 390 px and desktop: screenshots in the PR
- [ ] Empty, loading and error states designed
- [ ] Amounts hidden correctly with “Hide amounts” on
- [ ] Copy follows the writing rules

## Live component reference

The interface preview, a page for developers at the address `#/settings/components` (Settings doesn't list it), is the
shared reference for controls, number/privacy states, loading/errors, empty states, dialogs, tables and charts. Extend
it when adding or changing a primitive. Verify it in both themes and densities at desktop and 390 px. Monthly bars keep
an exact read-out and keyboard/tap pinning; scenario ranges use the shared Plot rather than a separate unlabelled SVG. A
metadata refresh must not close an editor.

## Chart representations

A full-size chart has one **View** menu (`ChartStyle`). It changes how the chart is drawn, never the data, currency or
period. Offer only what the data supports: candles need reported open, high, low and close prices, and account snapshots
never stand in for them. Keep estimates distinct from observations, leave gaps where values are unknown, and keep the
amounts and any drill-down in every view of an allocation.

| Chart                                                                  | Choices                                                                                                         |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Value history, returns, comparisons                                    | Line, area, steps, grouped bars, table                                                                          |
| Forecasts and scenario ranges                                          | Line and area; steps for series without a range; table. Estimates keep their dashed lines and uncertainty bands |
| Monthly income, spending, savings, contributions and dashboard changes | Columns, line, area, table (columns and table for dividends and money flow)                                     |
| Allocation and spending breakdowns                                     | Donut, horizontal bars or treemap                                                                               |
| Month-by-month investment returns                                      | Heatmap, line or bars; missing months remain gaps                                                               |
| Price of a listing (Markets, a holding's page)                         | Area; candles, hollow candles and bars when the provider reports valid OHLC                                     |

Small sparklines, progress indicators, category comparisons and the money-flow diagram keep their purpose-specific
representations. They do not get a toolbar on every row. The interface preview shows the shared controls.

## Chart colours

One rule on every page, so the same colour always means the same thing:

| What the chart shows                                       | Colour                                                                                               |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| A value over time (net worth, an account, a price)         | Gain or loss over what is shown: `--positive` when it ends above where it started, else `--negative` |
| A gain or loss per item (performers, journal, fees)        | `--positive` or `--negative` per item, beside its signed amount                                      |
| Shares of a whole (allocation, spending, where it is held) | Categorical colours (`colorFor`, `--chart-other` for Other); never green or red                      |
| A neutral quantity (a balance, a count, a forecast)        | `--data`; `--warning` and `--negative` only for a threshold the person set or a shortfall            |
| An estimate                                                | The same colour as its series, dashed and labelled: never a colour of its own                        |

A falling value's area is filled more softly than a rising one, so a down period reads as information, not an alarm.
The sign and the words still carry the meaning: colour is never the only cue.

## Candles

A candle shows the reported open, high, low and close of one bar, and the read-out and keyboard description give all
four. Ranges up to a year read daily prices, 5Y weekly and Max monthly ones. Daily bars can be grouped by week or month,
as long as at least two bars remain.

A history of closes alone is drawn as an area, never as candles. Quotes in pence and other minor units convert all four
values together. The prices come from the same request as the closes, with no extra provider or background fetch.

## Interaction and implementation

- Pointer hover, tap/click pinning, keyboard arrows and Escape use the shared chart reading controls.
- Figures stay on the chart, with a compact reading below it on phones. There is no visible observation slider.
- While a point is read, its day is marked under the plot and its value beside the scale, in small ink badges; the
  value badge uses the scale's short form (the reading gives it in full) and is masked with hidden amounts.
- A price chart's tools (chart type, bar length, indicators, drawing, log scale, fit, full screen) are one row on a
  wide screen and one labelled Chart tools menu on a phone, so the plot comes first. Each offers only what the history
  supports: closes alone give no candles and no indicator that needs a bar's range or volume.
- Hidden amounts and whole-number preferences apply to axes, tables and readings through the same formatter.
- Bars start at zero, allow negative values and leave room for the first and last columns. Lines and areas keep
  elapsed-time spacing and missing-value gaps.
- `Plot` is the shared time-series renderer; `LinesChart` and `AreaChart` wrap it. `ProChart` draws a listing's prices.
  `MonthBars` and `Donut` offer alternatives appropriate to their data.
- `ChartStyle` is one labelled menu showing the current view. Keep its SVG size explicit so chart styles cannot enlarge
  the icons.
- `useChartStyle` keeps the choice per kind of chart in the browser (`olvos-chart-styles-v2`), never under a chart's own
  name, which could be an account's. A named view saves the choices with it. An unsupported or damaged entry falls back
  to the chart's default.

## Screen-reader check

The manual half of the accessibility checks. Automated checks already cover contrast, labels, focus rings, zoom and
reduced motion (`tests/browser/audit.spec.ts`). They can't tell whether the app makes sense when heard. This script
takes about 20 minutes with VoiceOver on a Mac.

### Set up

1. Start a synthetic workspace, never your real one:

   ```sh
   npm run build
   node tests/browser/source-browser-server.mjs
   ```

   Open <http://127.0.0.1:5174> in Safari. Its data is temporary and disappears when you stop the server (Ctrl+C).

2. Turn on VoiceOver with ⌘F5. `VO` below means Control+Option. VO+→ reads the next item, VO+Space presses it, VO+U
   opens the rotor (headings, links, form controls), and Tab moves between controls.

For each step, note anything that's **silent** (nothing read), **unclear** (read, but you can't tell what it is or
does), **wrong** (read as something else), or **lost** (focus jumps somewhere unexpected). The step number and a few
words are enough.

### 1. First run (3 min)

- [ ] The page title and "Welcome to Olvos" heading are read first.
- [ ] The currency picker says what it is and which currency is chosen. Change it with the keyboard.
- [ ] Each "Add your first account" option reads its name and description as one button.
- [ ] "Explore with sample data" loads the sample. Afterwards, does VoiceOver say anything, or is the change silent?

### 2. Finding your way (3 min)

- [ ] With VO+U, the rotor's Headings list makes sense on Overview: one page title, then card titles.
- [ ] Main navigation reads each page and marks the current one.
- [ ] ⌘K opens search. Type "spend", arrow to a result and press Enter: focus lands on the new page.
- [ ] Shift+H hides amounts. Do amounts now read as hidden rather than as numbers?

### 3. Reading charts (4 min)

- [ ] On Overview, Tab to the net worth chart. It names itself, and the arrow keys read each date and value.
- [ ] Tab on through Overview's net worth card: the range, the View menu, the chart, then the parts, as on screen.
- [ ] Home and End jump to the first and last point.
- [ ] On Investments, the Income card's month bars read "month: amount". Space pins a month, and "Paid in …" changes
      below it. Escape unpins.
- [ ] Anything that is colour-only: a gain or loss read without its sign, or a chip read without its meaning?

### 4. Adding a holding (4 min)

- [ ] Investments → "Add a holding": the dialog announces its title, and focus is inside it.
- [ ] Type "exon" in Asset. Are the suggestions announced, and does the arrow-key choice read name, exchange and
      currency?
- [ ] Quantity, Price per unit and Date each read their label. A missing field's error is read when you try to save.
- [ ] Escape closes the suggestions first, then the dialog, and focus returns to the button that opened it.

### 5. Sorting spending (3 min)

- [ ] Cash flow → "Sort uncategorised": each merchant group reads its name, count and category choice.
- [ ] Choosing a category announces the change, and Undo names what it undoes.

### 6. Tables and settings (3 min)

- [ ] Investments holdings table: column headers are read with each cell (VO+→ along a row), and a sorted column says
      which way it's sorted.
- [ ] The page controls read "Next holdings page" and the "1–25 of N" position.
- [ ] Settings: the section list says which one is current, and switches read on or off.

### Afterwards

Turn VoiceOver off with ⌘F5 and stop the server with Ctrl+C. Open an issue with the notes as they are; each one becomes
a fix with a test where a test can catch it.
