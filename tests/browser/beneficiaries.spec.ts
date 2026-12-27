// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Beneficiaries (docs/beneficiaries.md): naming someone shows their code once; a running wait has Stop on every page;
// the release page starts the wait, then shows the summary. The test server has sign-in off, so sign-in and the
// beneficiary answers are stood in for here; the server's side is covered in tests/server/access/beneficiaries.test.mjs.
import { expect, type Page, test } from './clock';
import { fitsWidth } from './setup';

const CODE = 'ABCD-EFGH-JKMN-PQRS-TUVW-XYZ2';
const KIT = { documents: [], contacts: [], backups: '', checkedAt: null };
const signedIn = (page: Page, yes: boolean, role: 'admin' | 'member' = 'admin') =>
  page.route('**/api/auth/status', route =>
    route.fulfill({
      json: {
        enabled: true,
        apiLevel: 1,
        twoFactor: false,
        password: true,
        oidc: null,
        signedIn: yes,
        step: yes ? null : 'password',
        ...(yes
          ? { person: role === 'admin' ? { id: 'admin', role, name: null } : { id: 'm1', role, name: 'Alex' } }
          : {}),
      },
    }),
  );

for (const width of [1280, 390]) {
  test(`naming a beneficiary at ${width}px shows their code once, and a running wait can be stopped from any page`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await signedIn(page, true);
    let state = {
      available: true,
      letter: '',
      kit: KIT,
      waitDays: 14,
      idleDays: null as number | null,
      people: [] as unknown[],
    };
    let waiting: unknown[] = [];
    let added: { name: string; sees: string[] } | null = null;
    let stopped = 0;
    await page.route('**/api/beneficiaries', route => route.fulfill({ json: state }));
    await page.route('**/api/beneficiaries/waiting', route => route.fulfill({ json: { waiting } }));
    await page.route('**/api/beneficiaries/add', route => {
      added = route.request().postDataJSON();
      state = {
        ...state,
        people: [
          { id: 'b1', name: added!.name, sees: added!.sees, createdAt: '2026-03-02T09:00:00.000Z', request: null },
        ],
      };
      return route.fulfill({ json: { ...state, code: CODE, id: 'b1' } });
    });
    await page.route('**/api/beneficiaries/stop', route => {
      stopped++;
      waiting = [];
      return route.fulfill({ json: state });
    });
    await page.goto('/#/settings/beneficiaries');
    const section = page.locator('section.beneficiaries');
    await expect(section.getByRole('heading', { name: 'Beneficiaries' })).toBeVisible();
    await section.getByLabel('Name', { exact: true }).fill('Sam');
    const parts = section.getByRole('group', { name: 'They will see' });
    await parts.getByLabel('Investments').check();
    await parts.getByLabel('Your letter').uncheck();
    await section.getByRole('button', { name: 'Name them' }).click();
    await expect
      .poll(() => added)
      .toEqual({ name: 'Sam', sees: ['accounts', 'investments', 'debts', 'recurring', 'kit'] });
    await expect(section.getByText(CODE)).toBeVisible();
    await expect(section.getByText(/isn.t shown again/)).toBeVisible();
    await expect(section.getByRole('group', { name: 'What Sam will see' })).toBeVisible();
    // Nothing sideways on a phone.
    expect(await fitsWidth(page)).toBe(true);
    // Someone used their code: every page says so, with Stop.
    waiting = [
      { id: 'b1', name: 'Sam', stage: 'waiting', at: '2026-03-02T09:00:00.000Z', opensAt: '2026-03-16T09:00:00.000Z' },
    ];
    await page.goto('/#/overview');
    await page.reload();
    const notice = page.getByRole('region', { name: 'A request to read your summary' });
    await expect(notice).toContainText('Sam used their release code');
    await notice.getByRole('button', { name: 'Stop' }).click();
    await expect(notice).toHaveCount(0);
    expect(stopped).toBe(1);
  });
}

test('a member names their own beneficiaries, told that notices go to the household channels with their name', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await signedIn(page, true, 'member');
  const state = { available: true, letter: '', kit: KIT, waitDays: 14, idleDays: null, people: [] };
  await page.route('**/api/beneficiaries', route => route.fulfill({ json: state }));
  await page.route('**/api/beneficiaries/waiting', route => route.fulfill({ json: { waiting: [] } }));
  await page.goto('/#/settings/beneficiaries');
  const section = page.locator('section.beneficiaries');
  await expect(section.getByRole('heading', { name: 'Beneficiaries' })).toBeVisible();
  await expect(section.getByText(/household’s notification channels with your name/)).toBeVisible();
  await expect(section.getByRole('button', { name: 'Name them' })).toBeVisible();
});

test('the release page starts the wait, then shows only the summary, keeping nothing in the browser', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await signedIn(page, false);
  let asked = 0;
  await page.route('**/api/release', route => {
    asked++;
    expect(route.request().postDataJSON()).toEqual({ code: CODE.toLowerCase() });
    return route.fulfill({
      json:
        asked === 1
          ? { stage: 'waiting', opensAt: '2026-03-16T09:00:00.000Z' }
          : {
              stage: 'open',
              until: '2026-04-15T09:00:00.000Z',
              summary: {
                name: 'Sam',
                at: '2026-03-16T10:00:00.000Z',
                letter: 'The papers are in the blue folder.',
                accounts: [
                  {
                    institution: 'Example Bank',
                    name: 'Everyday',
                    kind: 'Cash',
                    currency: 'EUR',
                    balance: '1200.50',
                    asOf: '2026-03-15',
                  },
                ],
                debts: [],
                recurring: [{ name: 'Example Streaming', next: '2026-03-20', amount: '12.99', currency: 'EUR' }],
                kit: {
                  documents: [{ what: 'Will', where: 'Blue folder, desk drawer' }],
                  contacts: [{ name: 'Alex Example', role: 'Lawyer', reach: '555 0100' }],
                  backups: 'Backup disk in the hall cupboard.',
                  checkedAt: '2026-03-01T09:00:00.000Z',
                },
              },
            },
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'I have a release code' }).click();
  const field = page.getByLabel('Release code', { exact: true });
  await field.fill(CODE.toLowerCase());
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'The wait has started' })).toBeVisible();
  await expect(page.getByText('March 16, 2026')).toBeVisible();
  // Later, the same code again.
  await page.reload();
  await page.getByLabel('Release code', { exact: true }).fill(CODE.toLowerCase());
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible();
  await expect(page.getByText('The papers are in the blue folder.')).toBeVisible();
  await expect(page.getByText('Everyday')).toBeVisible();
  await expect(page.getByText('Example Bank, as of March 15, 2026')).toBeVisible();
  await expect(page.getByText('Example Streaming')).toBeVisible();
  const kit = page.locator('section', { has: page.getByRole('heading', { name: 'Where things are and who to call' }) });
  await expect(kit).toContainText('Blue folder, desk drawer');
  await expect(kit).toContainText('Lawyer, 555 0100');
  await expect(kit).toContainText('Backup disk in the hall cupboard.');
  await expect(page.getByRole('heading', { name: 'Debts' })).toHaveCount(0);
  const stored = await page.evaluate(async () => {
    const databases = (await indexedDB.databases?.())?.map(d => d.name) ?? [];
    const caches_ = 'caches' in window ? await caches.keys() : [];
    return [
      JSON.stringify({ ...localStorage }),
      JSON.stringify({ ...sessionStorage }),
      databases,
      caches_,
      location.href,
    ]
      .join(' ')
      .toLowerCase();
  });
  expect(stored).not.toContain('abcd');
  expect(stored).not.toContain('everyday');
  expect(await fitsWidth(page)).toBe(true);
});

for (const [width, colorScheme] of [
  [390, 'dark'],
  [1280, 'light'],
] as const) {
  test(`the continuity kit is filled in, saved, checked and printed, at ${width} in ${colorScheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await signedIn(page, true);
    // Printing is stood in for: the page is printed with the kit sheet in front.
    await page.addInitScript(() => {
      (window as unknown as { printed: string[] }).printed = [];
      window.print = () => {
        const sheet = document.querySelector('.kit-sheet');
        (window as unknown as { printed: string[] }).printed.push(
          `${document.body.classList.contains('print-kit')}|${sheet?.textContent ?? ''}`,
        );
        window.dispatchEvent(new Event('afterprint'));
      };
    });
    let state = { available: true, letter: '', kit: KIT, waitDays: 14, idleDays: null, people: [] as unknown[] };
    let saved: { kit?: typeof KIT } | null = null;
    let checked = 0;
    await page.route('**/api/beneficiaries', route => route.fulfill({ json: state }));
    await page.route('**/api/beneficiaries/waiting', route => route.fulfill({ json: { waiting: [] } }));
    await page.route('**/api/beneficiaries/save', route => {
      saved = route.request().postDataJSON();
      state = { ...state, kit: { ...saved!.kit!, checkedAt: '2026-10-20T09:00:00.000Z' } };
      return route.fulfill({ json: state });
    });
    await page.route('**/api/beneficiaries/kit/checked', route => {
      checked++;
      return route.fulfill({ json: state });
    });
    await page.goto('/#/settings/beneficiaries');
    const kit = page.locator('.continuity-kit');
    await expect(kit.getByRole('heading', { name: 'Continuity kit' })).toBeVisible();
    await expect(kit.getByRole('button', { name: 'Print' })).toHaveCount(0);
    await kit.getByRole('button', { name: 'Add a place' }).click();
    await kit.getByLabel('Document 1', { exact: true }).fill('Will');
    await kit.getByLabel('Where document 1 is kept').fill('Blue folder, desk drawer');
    await kit.getByRole('button', { name: 'Add someone' }).click();
    await kit.getByLabel('Contact 1 name', { exact: true }).fill('Alex Example');
    await kit.getByLabel('Contact 1 role', { exact: true }).fill('Lawyer');
    await kit.getByLabel('How to reach contact 1').fill('555 0100');
    await kit.getByLabel('Backups and how to restore them').fill('Backup disk in the hall cupboard.');
    expect(await fitsWidth(page)).toBe(true);
    await kit.getByRole('button', { name: 'Save the kit' }).click();
    await expect
      .poll(() => saved)
      .toEqual({
        kit: {
          documents: [{ id: expect.any(String), what: 'Will', where: 'Blue folder, desk drawer' }],
          contacts: [{ id: expect.any(String), name: 'Alex Example', role: 'Lawyer', reach: '555 0100' }],
          backups: 'Backup disk in the hall cupboard.',
        },
      });
    await expect(kit.getByRole('status')).toContainText(/Last checked (Oct 20|20 Oct)/);
    await kit.getByRole('button', { name: 'Still right' }).click();
    await expect.poll(() => checked).toBe(1);
    await kit.getByRole('button', { name: 'Print' }).click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { printed: string[] }).printed))
      .toEqual([expect.stringMatching(/^true\|Continuity kit.*Blue folder, desk drawer.*Alex Example.*#\/release/)]);
    // Back to the page: nothing left over from printing.
    await expect(page.locator('body.print-kit')).toHaveCount(0);
    await expect(page.locator('.kit-sheet')).toHaveCount(0);
  });
}

test('what is typed while the continuity kit is being saved is kept', async ({ page }) => {
  let state = { available: true, letter: '', kit: KIT, waitDays: 14, idleDays: null, people: [] as unknown[] };
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  let asked = false;
  await page.route('**/api/beneficiaries', route => route.fulfill({ json: state }));
  await page.route('**/api/beneficiaries/waiting', route => route.fulfill({ json: { waiting: [] } }));
  await page.route('**/api/beneficiaries/save', async route => {
    const { kit } = route.request().postDataJSON();
    asked = true;
    await held;
    state = { ...state, kit: { ...kit, checkedAt: '2026-10-20T09:00:00.000Z' } };
    await route.fulfill({ json: state });
  });
  await page.goto('/#/settings/beneficiaries');
  const kit = page.locator('.continuity-kit');
  const backups = kit.getByLabel('Backups and how to restore them');
  const save = kit.getByRole('button', { name: 'Save the kit' });
  await backups.fill('Backup disk');
  await save.click();
  await expect.poll(() => asked).toBe(true);
  await backups.fill('Backup disk in the hall cupboard.');
  release();
  await expect(kit.getByRole('status')).toContainText('Last checked');
  await expect(backups).toHaveValue('Backup disk in the hall cupboard.');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(save).toBeDisabled();
  expect(state.kit.backups).toBe('Backup disk in the hall cupboard.');
});
