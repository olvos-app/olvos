// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Getting in and keeping others out: the password, joining a household by invite, two-factor sign-in with its recovery
// codes, and what ends a person's access. Servers of its own, with sign-in on.
import { totp } from '../../server/access/auth.mjs';
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, type Page, test } from './clock';
import { ownServer } from './ownserver';

const ADMIN = 'synthetic horse battery';
const MEMBER = 'another synthetic phrase';
let stop = () => {};
test.afterEach(() => stop());

const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
async function withPassword(page: Page, password: string) {
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
/** The app is open, whether on figures or, for someone with none yet, on its welcome. */
const signedIn = (page: Page) =>
  expect(
    page
      .getByRole('button', { name: 'Sign out', exact: true })
      .or(page.locator('.mobile-nav'))
      .filter({ visible: true })
      .first(),
  ).toBeVisible();

test('a wrong password is refused and says so; the right one opens the app', async ({ page }) => {
  const own = await ownServer({ OLVOS_PASSWORD: ADMIN });
  stop = own.stop;
  own.store.save(demoWorkspace());
  await page.goto(own.base);
  await expect(heading(page, 'Welcome back')).toBeVisible();
  await withPassword(page, 'not the password at all');
  await expect(page.getByRole('alert')).toHaveText('That password is not correct.');
  expect((await page.request.get(`${own.base}/api/workspace`)).status()).toBe(401);
  await withPassword(page, ADMIN);
  await signedIn(page);
});

test('a person is invited, joins with their own password, gets a new link and is removed', async ({
  page,
  otherBrowser,
}) => {
  const own = await ownServer({ OLVOS_PASSWORD: ADMIN });
  stop = own.stop;
  own.store.save({ ...demoWorkspace(), demo: false });
  await page.goto(own.base);
  await withPassword(page, ADMIN);
  await signedIn(page);
  await page.goto(`${own.base}/#/settings/household`);
  const household = page.locator('.household');
  await household.getByLabel('Name', { exact: true }).fill('Sam');
  await household.getByRole('button', { name: 'Invite', exact: true }).click();
  const link = household.getByRole('status').locator('code');
  await expect(link).toContainText(`${own.base}/#/invite/`);
  const first = await link.innerText();
  await expect(household.getByRole('listitem').filter({ hasText: 'Sam' })).toContainText('not joined yet');

  const sam = await (await otherBrowser()).newPage();
  await sam.goto(first);
  await expect(heading(sam, 'Welcome, Sam')).toBeVisible();
  await sam.getByLabel('Your password', { exact: true }).fill(MEMBER);
  await sam.getByLabel('The same password again', { exact: true }).fill(`${MEMBER}s`);
  await sam.getByRole('button', { name: 'Set my password', exact: true }).click();
  await expect(sam.getByRole('alert')).toHaveText('The two passwords are not the same.');
  await sam.getByLabel('The same password again', { exact: true }).fill(MEMBER);
  await sam.getByRole('button', { name: 'Set my password', exact: true }).click();
  await signedIn(sam);
  await sam.goto(`${own.base}/#/settings/security`);
  await expect(sam.getByText('Signed in as Sam', { exact: true })).toBeVisible();

  // The link worked once. A new one replaces it, and the person is out until they use it.
  const late = await (await otherBrowser()).newPage();
  await late.goto(first);
  await expect(heading(late, 'This invite no longer works')).toBeVisible();
  await late.getByRole('button', { name: 'Go to sign in', exact: true }).click();
  await expect(heading(late, 'Welcome back')).toBeVisible();
  await late.goBack();
  await expect(heading(late, 'This invite no longer works')).toBeVisible();
  await page.reload();
  const row = household.getByRole('listitem').filter({ hasText: 'Sam' });
  await expect(row).toContainText('Member');
  await row.getByRole('button', { name: 'New invite link', exact: true }).click();
  await row.getByRole('button', { name: 'Clear and make a link', exact: true }).click();
  await expect(link).toContainText('/#/invite/');
  await sam.reload();
  await expect(heading(sam, 'Welcome back')).toBeVisible();
  const second = await link.innerText();
  expect(second).not.toBe(first);
  await sam.goto(second);
  await sam.reload();
  await sam.getByLabel('Your password', { exact: true }).fill(MEMBER);
  await sam.getByLabel('The same password again', { exact: true }).fill(MEMBER);
  await sam.getByRole('button', { name: 'Set my password', exact: true }).click();
  await signedIn(sam);

  // Removed: asked first, then the open session ends and the password no longer opens anything.
  await row.getByRole('button', { name: 'Remove Sam', exact: true }).click();
  await expect(row).toContainText('Their accounts and sources pass to you');
  await row.getByRole('button', { name: 'Remove Sam', exact: true }).click();
  await expect(household.getByRole('listitem')).toHaveCount(1);
  await sam.reload();
  await withPassword(sam, MEMBER);
  await expect(sam.getByRole('alert')).toHaveText('That password is not correct.');
});

test('two-factor sign-in is set up once, then asks for a code or a recovery code that works once', async ({
  page,
  otherBrowser,
}) => {
  const own = await ownServer({ OLVOS_PASSWORD: ADMIN, OLVOS_2FA: 'totp' });
  stop = own.stop;
  own.store.save(demoWorkspace());
  await page.goto(own.base);
  await withPassword(page, ADMIN);
  await expect(heading(page, 'Set up two-factor sign-in')).toBeVisible();
  await expect(page.getByRole('img', { name: 'QR code for your authenticator app' })).toBeVisible();
  const secret = (await page.getByTitle('Copy the setup key').innerText()).replace(/\s/g, '');
  // A code works once and one step early or late is taken: each sign-in here uses the step after the last one.
  const step = Math.floor(Date.now() / 30_000);
  const right = totp(secret, step);
  const code = page.getByLabel('Code from the app', { exact: true });
  await code.fill(right === '000000' ? '111111' : '000000');
  await page.getByRole('button', { name: 'Turn on two-factor sign-in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('That code is not correct.');
  await code.fill(right);
  await page.getByRole('button', { name: 'Turn on two-factor sign-in', exact: true }).click();
  await expect(heading(page, 'Save your recovery codes')).toBeVisible();
  const [recovery] = await page.locator('.recovery-codes li').allInnerTexts();
  // Held until the codes are said to be kept.
  const next = page.getByRole('button', { name: 'Continue', exact: true });
  await expect(next).toBeDisabled();
  await page.getByLabel('I saved my recovery codes', { exact: true }).check();
  await next.click();
  await signedIn(page);

  const second = await (await otherBrowser()).newPage();
  await second.goto(own.base);
  await withPassword(second, ADMIN);
  await expect(heading(second, 'Two-factor sign-in')).toBeVisible();
  // The password alone opens nothing.
  expect((await second.request.get(`${own.base}/api/workspace`)).status()).toBe(401);
  await second.getByLabel('Code', { exact: true }).fill(totp(secret, step + 1));
  await second.getByRole('button', { name: 'Continue', exact: true }).click();
  await signedIn(second);

  const withRecovery = async () => {
    const lost = await (await otherBrowser()).newPage();
    await lost.goto(own.base);
    await withPassword(lost, ADMIN);
    await lost.getByRole('button', { name: 'Lost your phone? Use a recovery code', exact: true }).click();
    await lost.getByLabel('Recovery code', { exact: true }).fill(recovery);
    await lost.getByRole('button', { name: 'Continue', exact: true }).click();
    return lost;
  };
  await signedIn(await withRecovery());
  await expect((await withRecovery()).getByRole('alert')).toContainText('That code is not correct.');

  // Signing out everywhere ends the other browsers too.
  await page.goto(`${own.base}/#/settings/security`);
  await page.getByRole('button', { name: 'Sign out on every device', exact: true }).click();
  await expect(heading(page, 'Welcome back')).toBeVisible();
  await second.reload();
  await expect(heading(second, 'Welcome back')).toBeVisible();
});
