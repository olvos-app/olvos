// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Cards that only offer an action stay cards of their own: Budgets and Spending events, one after the other on Cash
// flow, each keep their rounded surface with the page between them.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { chooseView } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

for (const width of [390, 1440]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`Budgets and Spending events are two cards at ${width}px in ${colorScheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/#/cash-flow');
      await chooseView(page, 'Review');
      const card = (title: string) =>
        page.locator('section.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
      const budgets = card('Budgets');
      const events = card('Spending events');
      await expect(budgets.getByRole('button', { name: 'Set budgets' })).toBeVisible();
      await expect(events.getByRole('button', { name: 'Add an event' })).toBeVisible();
      const [above, below] = [await budgets.boundingBox(), await events.boundingBox()];
      expect(above && below).toBeTruthy();
      // The page shows between them: the second starts below the first one's foot.
      expect(below!.y).toBeGreaterThanOrEqual(above!.y + above!.height + 8);
      for (const section of [budgets, events]) {
        const corners = await section.evaluate(el => {
          const style = getComputedStyle(el);
          return [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius];
        });
        for (const radius of corners) expect(parseFloat(radius)).toBeGreaterThan(0);
        // No divider drawn at a join.
        expect(await section.evaluate(el => getComputedStyle(el, '::before').content)).toMatch(/^(none|normal)$/);
      }
    });
  }
}

// A card's action never covers its heading or the heading's info mark: it goes below when both don't fit, as with the
// long German names at phone width.
test('at 390px in German no card action covers its heading or info mark', async ({ page }) => {
  const kept = (await (await page.request.get('/api/preferences')).json()).values ?? {};
  await page.request.post('/api/preferences', { data: { values: { ...kept, 'olvos-language': 'de' } } });
  await page.addInitScript(() => localStorage.setItem('olvos-language', 'de'));
  await page.setViewportSize({ width: 390, height: 844 });
  for (const route of ['cash-flow', 'overview', 'investments', 'assets']) {
    await page.goto(`/#/${route}`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.locator('section.card .card-head').first()).toBeVisible();
    if (route === 'cash-flow') {
      await page.locator('.page-views').getByRole('combobox').first().click();
      await page.getByRole('option', { name: 'Alles', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Ereignis hinzufügen' })).toBeVisible();
      // A name that fits the card on its own line keeps its words whole: the button moves, the word doesn't break.
      const heading = page.getByRole('heading', { name: 'Ausgabenereignisse', exact: true });
      expect(
        await heading.evaluate(
          h => h.getBoundingClientRect().height < parseFloat(getComputedStyle(h).lineHeight) * 1.5,
        ),
      ).toBeTruthy();
    }
    const covered = await page.locator('section.card > .card-head').evaluateAll(heads =>
      heads.flatMap(head => {
        const title = head.firstElementChild;
        const parts = [...(title?.querySelectorAll('h2:not(.sr-only), .info-tip') ?? [])];
        const actions = [...head.children].slice(1);
        const meets = (a: Element, b: Element) => {
          const r = a.getBoundingClientRect();
          const s = b.getBoundingClientRect();
          if (!r.width || !s.width) return false;
          return r.left < s.right - 1 && s.left < r.right - 1 && r.top < s.bottom - 1 && s.top < r.bottom - 1;
        };
        return parts.flatMap(part =>
          actions.filter(action => meets(part, action)).map(() => head.textContent?.slice(0, 40) ?? ''),
        );
      }),
    );
    expect(covered, route).toEqual([]);
    // The heading fits inside its card rather than running under the action.
    const spills = await page
      .locator('section.card > .card-head h2:not(.sr-only)')
      .evaluateAll(hs => hs.filter(h => h.scrollWidth > h.clientWidth + 1).map(h => h.textContent));
    expect(spills, route).toEqual([]);
    expect(await fitsWidth(page)).toBeTruthy();
  }
});

test('a heading with one long unbroken word breaks inside its card, info mark and action inside too', async ({
  page,
}) => {
  const workspace = demoWorkspace();
  const loan = workspace.accounts.find(account => account.id === 'loan')!;
  Object.assign(loan, {
    name: 'Hypothekendarlehensvertragsnummerzweitausendsechsundzwanzig',
    loan: { annualRate: 4, originalPrincipal: '150000.00', startDate: '2020-01-31', termMonths: 360 },
  });
  await loadWorkspace(page, workspace);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/assets');
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: /loan estimate/ }) });
  await expect(card).toBeVisible();
  const outside = await card.evaluate(section => {
    const box = section.getBoundingClientRect();
    const head = section.querySelector('.card-head')!;
    const parts = [...head.querySelectorAll('h2, .info-tip, button')];
    return parts
      .filter(part => {
        const r = part.getBoundingClientRect();
        return r.width > 0 && (r.left < box.left - 0.5 || r.right > box.right + 0.5);
      })
      .map(part => part.outerHTML.slice(0, 60));
  });
  expect(outside).toEqual([]);
  const heading = card.getByRole('heading', { name: /loan estimate/ });
  expect(await heading.evaluate(h => h.scrollWidth <= h.clientWidth + 1)).toBeTruthy();
  expect(await fitsWidth(page)).toBeTruthy();
});
