// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Several sources: each says what it holds, a kind can be picked out, and the list view puts one source on a row.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { choose } from './controls';
import { fitsWidth, loadWorkspace } from './setup';
for (const w of [1440, 390]) {
  test(`several sources as cards and as a list, by kind, at ${w}px`, async ({ page }) => {
    const workspace = demoWorkspace();
    const links = [
      ['enablebanking', 'c-bank'],
      ['enablebanking', 'c-bank2'],
      ['etoro', 'c-broker'],
      ['binance', 'c-crypto'],
    ];
    let i = 0;
    for (const a of workspace.accounts) {
      const pair = links[i];
      if (!pair || ['Property', 'Metals', 'Debt'].includes(a.kind)) continue;
      a.source = {
        providerId: pair[0],
        connectionId: pair[1],
        externalAccountId: `x${i}`,
        asOf: '2026-10-20T00:00:00.000Z',
      };
      i++;
    }
    await loadWorkspace(page, { ...workspace, demo: false });
    const at = new Date().toISOString();
    const ids = [...new Set(workspace.accounts.filter(a => a.source).map(a => a.source.connectionId))];
    await page.route('**/api/sources', async route => {
      const real = await route.fetch();
      const body = await real.json();
      body.connections = ids.map((id, n) => ({
        id,
        providerId: workspace.accounts.find(a => a.source?.connectionId === id).source.providerId,
        label: ['Sample Bank', 'Sample Fintech', 'Sample Broker', 'Sample Exchange'][n],
        status: 'ready',
        lastAppliedAt: at,
        lastFetchedAt: at,
        nextSyncAt: new Date(Date.now() + 8.64e7).toISOString(),
        runs: [
          { id: 'r1', action: 'details', status: 'success', finishedAt: at },
          { id: 'r2', action: 'import', status: 'success', message: 'Updated 1 account.', finishedAt: at },
        ],
      }));
      await route.fulfill({ response: real, json: body });
    });
    await page.setViewportSize({ width: w, height: 1000 });
    await page.goto('/#/sources');
    const cards = page.locator('.source-cards > .source-card');
    await expect(cards).toHaveCount(4);
    await expect(cards.first().locator('header p')).toHaveText(/^1 account, €[\d,.]+$/);
    await expect(page.getByText(/sign in at the provider|Read-only API key/i)).toHaveCount(0);
    if (w > 600) {
      await cards.first().getByText('Recent activity').click();
      await expect(cards.first().locator('.source-history li')).toHaveText(['Updated 1 account.just now']);
    }
    await choose(page, 'Sources shown', /^Banks/);
    await expect(cards).toHaveCount(2);
    await choose(page, 'Sources shown', /^All/);
    const view = page.getByRole('group', { name: 'View', exact: true });
    await view.getByRole('button', { name: 'List', exact: true }).click();
    await expect(page.locator('.source-cards')).toHaveClass(/as-list/);
    for (const box of await cards.evaluateAll(els => els.map(e => e.getBoundingClientRect().height))) {
      expect(box).toBeLessThan(90);
    }
    expect(await fitsWidth(page)).toBeTruthy();
    await page.reload();
    await expect(page.locator('.source-cards')).toHaveClass(/as-list/);
    await view.getByRole('button', { name: 'Cards', exact: true }).click();
  });
}
