// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Headlines on what you follow, with their tone and where they came from.
import { expect, type Page, test } from './clock';

/** On a phone a listing's financials and news are a section of their own: open it there. */
async function listingMore(page: Page) {
  await expect(page.getByRole('heading', { name: 'Price history' })).toBeVisible();
  const sections = page.getByRole('group', { name: 'Listing sections' });
  if (await sections.isVisible()) await sections.getByRole('button', { name: 'Financials and news' }).click();
}

test('headlines from a news provider say their tone and where they came from, under the week’s tone', async ({
  page,
}) => {
  // What the server answers with a sentiment news provider on (merging is covered in tests/server/markets/news.test.mjs).
  await page.route('**/api/markets/details', async route => {
    const response = await route.fetch();
    const body = await response.json();
    const at = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
    const scored = (title: string, tone: number, hours: number) => ({
      title,
      publisher: 'wire.example',
      link: `https://wire.example/${hours}`,
      at: at(hours),
      tone,
      via: 'Synthetic News',
    });
    await route.fulfill({
      response,
      json: {
        ...body,
        news: [
          scored('Synthetic outlook raised', 0.6, 2),
          scored('Synthetic contract won', 0.4, 5),
          scored('Synthetic analysts split', 0.05, 9),
          { ...scored('Synthetic recall announced', -0.5, 12), via: null, toneBy: 'assistant' },
          ...(body.news ?? []).map((item: object) => ({ ...item, tone: null, via: null })),
        ],
        tone: { score: 0.35, count: 3, lean: 'positive' },
      },
    });
  });
  await page.goto('/#/markets/SMPL');
  await listingMore(page);
  const news = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'In the news' }) });
  await expect(news.locator('.news-tone')).toContainText('Positive');
  await expect(news.locator('.news-tone')).toContainText(
    'Tone of 3 scored headlines this week: 0.35 on a scale from −1 to 1.',
  );
  const first = news.getByRole('listitem').filter({ hasText: 'Synthetic outlook raised' });
  await expect(first).toContainText('Positive tone');
  await expect(first).toContainText('via Synthetic News');
  await expect(news.getByRole('listitem').filter({ hasText: 'Synthetic analysts split' })).toContainText('Mixed tone');
  await expect(news.getByRole('listitem').filter({ hasText: 'Synthetic recall announced' })).toContainText(
    'Negative tone (read by your assistant)',
  );
  await expect(news).toContainText('your assistant’s reading of the headline, which can be wrong');
  const plain = news.getByRole('listitem').filter({ hasText: 'Sample Shares opens a new example plant' });
  await expect(plain).not.toContainText('tone');
  await expect(news).toContainText('Not a forecast or financial advice.');
});

test('news on what you follow: kept headlines at once, then read ones; listings that lean are named; each opens its listing', async ({
  page,
}) => {
  const at = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const item = (title: string, listing: string, name: string, hours: number, tone: number | null) => ({
    title,
    publisher: 'wire.example',
    link: `https://wire.example/${listing}/${hours}`,
    at: at(hours),
    tone,
    via: tone === null ? null : 'Synthetic News',
    listing,
    name,
  });
  const kept = {
    followed: 3,
    unread: 1,
    tones: [],
    items: [item('Synthetic kept headline', 'SMPL', 'Sample Shares', 6, null)],
  };
  const read = {
    followed: 3,
    unread: 0,
    tones: [
      { symbol: 'SMPL', name: 'Sample Shares', score: -0.4, count: 3, lean: 'negative' },
      { symbol: 'EXON.DE', name: 'Example One', score: 0.02, count: 3, lean: 'mixed' },
    ],
    items: [
      item('Synthetic recall widens', 'SMPL', 'Sample Shares', 1, -0.5),
      item('Synthetic kept headline', 'SMPL', 'Sample Shares', 6, null),
    ],
  };
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  const asked: boolean[] = [];
  await page.route('**/api/markets/news', async route => {
    const reading = route.request().postDataJSON()?.read === true;
    asked.push(reading);
    if (reading) await held;
    await route.fulfill({ json: reading ? read : kept });
  });
  await page.goto('/#/markets');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'News on what you follow' }) });
  await expect(card).toContainText('Reading the latest headlines…');
  await expect(card.getByRole('link', { name: 'Synthetic kept headline' })).toBeVisible();
  release();
  await expect(card).toContainText('Headlines kept for the 3 listings you hold or watch, newest first.');
  const first = card.locator('.news-list').getByRole('listitem').first();
  await expect(first).toContainText('Synthetic recall widens');
  await expect(first).toContainText('Negative tone');
  await expect(first).toContainText('via Synthetic News');
  await expect(first.getByRole('link')).toHaveAttribute('rel', /noreferrer/);
  await expect(first.getByRole('button', { name: 'Sample Shares' })).toBeVisible();
  const leans = card.getByRole('list', { name: 'Listings whose week’s headlines lean one way' });
  await expect(leans.getByRole('listitem')).toHaveCount(1);
  await expect(card).toContainText('Not financial advice.');
  expect(asked.sort()).toEqual([false, true]);
  await leans.getByRole('button', { name: 'Sample Shares: leans negative' }).click();
  await expect(page).toHaveURL(/#\/markets\/SMPL/);
  await expect(page.getByRole('heading', { name: 'News on what you follow' })).toHaveCount(0);
});

test('with nothing to show, the news view takes no room', async ({ page }) => {
  await page.route('**/api/markets/news', route =>
    route.fulfill({ json: { followed: 4, unread: 0, tones: [], items: [] } }),
  );
  await page.goto('/#/markets');
  await expect(page.getByRole('heading', { name: 'Markets', level: 1 })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { name: 'News on what you follow' })).toHaveCount(0);
});
