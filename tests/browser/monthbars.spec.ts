// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Bars under 24px wide are one target: a slider for the keyboard and assistive technology, tapped by place, with a
// Pin button. The sample plan's chart of October has 31 bars; its card is sized here, so each side of the rule is met
// on every screen. At rest it shows Monday the 26th, the next buy.
import type { Locator, Page } from '@playwright/test';

import { barWidth } from './bars';
import { expect, test } from './clock';
import { chooseView } from './controls';

const parts = (page: Page) => {
  const card = page.locator('.buy-days');
  const bars = card.locator('.month-bars');
  return {
    card,
    bars,
    slider: card.getByRole('slider', { name: 'Buys in October', exact: true }),
    pin: card.getByRole('button', { name: 'Pin', exact: true }),
    readout: card.locator('.month-readout'),
    active: () => bars.locator('.month-bar.active'),
  };
};
/** The chart with bars of `width` px (what the rule measures), drawn as that width asks. */
async function sized(page: Page, width: number) {
  const { card, bars } = parts(page);
  await card.evaluate((box, px) => {
    const chart = box.querySelector<HTMLElement>('.month-bars')!;
    const gap = Number.parseFloat(getComputedStyle(chart).columnGap) || 0;
    const extra = box.getBoundingClientRect().width - chart.getBoundingClientRect().width;
    (box as HTMLElement).style.width = `${px * 31 + gap * 30 + extra}px`;
  }, width);
  expect(await barWidth(bars)).toBeCloseTo(width, 1);
  await expect(bars.getByRole('slider')).toHaveCount(width < 24 ? 1 : 0);
  await expect(bars.getByRole('button')).toHaveCount(width < 24 ? 0 : 31);
}
async function open(page: Page, width = 9) {
  await page.goto('/#/planning');
  await parts(page).bars.scrollIntoViewIfNeeded();
  await sized(page, width);
}
const shows = async (page: Page, day: string) => {
  const { readout, bars } = parts(page);
  await expect(readout.locator('> strong')).toContainText(new RegExp(`\\b${day}\\b`));
  // The one lit bar is the one read out.
  await expect
    .poll(() =>
      bars.evaluate(box =>
        [...box.querySelectorAll('.month-bar')]
          .map((bar, i) => (bar.classList.contains('active') ? i + 1 : 0))
          .filter(Boolean),
      ),
    )
    .toEqual([Number(day)]);
};
/** Where bar `day` is drawn, in the middle of the screen: clear of the tab bar, once what loads above it is there. */
const place = async (bars: Locator, day: number) => {
  const bar = bars.locator('.month-bar').nth(day - 1);
  let spot = { x: 0, y: 0 };
  await expect(async () => {
    // The box in the mouse's coordinates, which differ from the page's in WebKit with the scrollbar on the left.
    const read = async () => {
      await bar.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      const box = (await bar.boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    spot = await read();
    await bar.page().waitForTimeout(100);
    expect(await read()).toEqual(spot);
  }).toPass();
  return spot;
};
async function tap(page: Page, day: number, touch: boolean) {
  const { x, y } = await place(parts(page).bars, day);
  if (touch) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
}
/** A screen reader changes the value itself, without keys and without focus. */
const setValue = (slider: Locator, value: number) =>
  slider.evaluate((el, next) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, String(next));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return el?.closest('.buy-days .month-bars') ? `${el.tagName} ${(el as HTMLInputElement).value}` : el?.tagName;
  });

test('a bar is its own target from 24px on, whatever the screen', async ({ page }) => {
  await open(page, 23.9);
  const { pin } = parts(page);
  const box = (await pin.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(24);
  await sized(page, 24.1);
  await expect(pin).toHaveCount(0);
  await sized(page, 9);
});

test('a slider names each narrow bar and its values, and Pin says whether it is pressed', async ({ page }) => {
  await open(page);
  const { slider, pin, bars } = parts(page);
  await expect(slider).toHaveAttribute('aria-valuetext', /\b26\b.*: Planned .*\d/);
  await slider.focus();
  await page.keyboard.press('Home');
  await expect(slider).toHaveAttribute('aria-valuetext', /\b1\b.*: Due .*\d/);
  expect(await slider.evaluate(el => el.matches('input[type="range"]'))).toBe(true);
  // As big as the chart it stands for.
  expect((await slider.boundingBox())!.width).toBeCloseTo((await bars.boundingBox())!.width, 0);
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await pin.press('Enter');
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await shows(page, '1');
  await pin.press('Space');
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await shows(page, '1');
});

test('activating without a place pins the bar shown, as assistive technology does', async ({ page }) => {
  await open(page);
  const { slider, pin, bars } = parts(page);
  for (const target of [slider, bars, pin]) {
    await target.evaluate(el => (el as HTMLElement).click());
    await expect(pin).toHaveAttribute('aria-pressed', 'true');
    await shows(page, '26');
    await target.evaluate(el => (el as HTMLElement).click());
    await expect(pin).toHaveAttribute('aria-pressed', 'false');
  }
  await setValue(slider, 4);
  await shows(page, '5');
  await pin.evaluate(el => (el as HTMLElement).click());
  await shows(page, '5');
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
});

test('a tap or a click picks the bar under it, and Pin works the same way', async ({ page, isMobile }) => {
  await open(page);
  const { pin, slider } = parts(page);
  await tap(page, 3, isMobile);
  await shows(page, '3');
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect(slider).toBeFocused();
  await tap(page, 30, isMobile);
  await shows(page, '30');
  await tap(page, 30, isMobile);
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  if (isMobile) await pin.tap();
  else await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  if (isMobile) await pin.tap();
  else await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  // Nothing stays lit once the chart is left.
  await page.mouse.move(1, 1);
  await slider.evaluate(el => (el as HTMLElement).blur());
  await shows(page, '26');
});

test('a finger can scroll the page from a narrow chart', async ({ page, isMobile, browserName }) => {
  test.skip(!isMobile || browserName !== 'chromium', 'Touch scrolling, sent the way only Chromium takes it');
  await open(page);
  const { bars, pin } = parts(page);
  const from = await place(bars, 10);
  const before = await page.evaluate(() => scrollY);
  const client = await page.context().newCDPSession(page);
  const at = (y: number) => [{ x: from.x, y }];
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(from.y) });
  for (let i = 1; i <= 10; i++) {
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(from.y - i * 12) });
  }
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before);
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
});

test('the ring shows around the chart while its slider has the keyboard', async ({ page }) => {
  await open(page);
  const { bars, slider, pin } = parts(page);
  const ring = () => bars.evaluate(el => getComputedStyle(el).outlineStyle);
  expect(await ring()).toBe('none');
  await slider.focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(ring).toBe('solid');
  await pin.focus();
  await expect.poll(ring).toBe('none');
});

test('keys move a pinned bar, and Enter acts on the one shown', async ({ page }) => {
  await open(page);
  const { slider, pin } = parts(page);
  await slider.focus();
  await page.keyboard.press('Enter');
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  for (const [key, day] of [
    ['ArrowLeft', '25'],
    ['Home', '1'],
    ['ArrowRight', '2'],
    ['End', '31'],
    ['ArrowRight', '31'],
  ]) {
    await page.keyboard.press(key);
    await shows(page, day);
    await expect(pin).toHaveAttribute('aria-pressed', 'true');
  }
  await page.keyboard.press('Enter');
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await shows(page, '31');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Space');
  await shows(page, '30');
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
});

for (const width of [9, 26]) {
  test(`a mouse passing over never moves the keyboard's bar (${width}px bars)`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'A mouse');
    await page.setViewportSize({ width: 1600, height: 900 });
    await open(page, width);
    const { bars, slider } = parts(page);
    await (width < 24 ? slider : bars.getByRole('button').nth(25)).focus();
    for (const key of ['Home', 'ArrowRight']) await page.keyboard.press(key);
    await shows(page, '2');
    const over = await place(bars, 12);
    await page.mouse.move(over.x, over.y);
    await shows(page, '12');
    await page.mouse.move(1, 1);
    await shows(page, '2');
    await page.keyboard.press('ArrowRight');
    await shows(page, '3');
  });
}

test('crossing 24px keeps the pinned bar and the focus, and leaves nothing lit', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await open(page);
  const { slider, pin, bars, card } = parts(page);
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await sized(page, 26);
  await shows(page, '1');
  await expect(bars.getByRole('button').first()).toBeFocused();
  await expect(bars.getByRole('button').first()).toHaveAttribute('aria-pressed', 'true');
  await sized(page, 9);
  await shows(page, '1');
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect(slider).toBeFocused();
  // From the buttons beside the bars as well.
  await pin.focus();
  await sized(page, 26);
  await expect(bars.getByRole('button').first()).toBeFocused();
  await card.getByRole('button', { name: 'Unpin month', exact: true }).focus();
  await sized(page, 9);
  await expect(slider).toBeFocused();
  // Not pinned: the bar the keyboard is on stays, for as long as it is there.
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await shows(page, '2');
  await sized(page, 26);
  await expect(bars.getByRole('button').nth(1)).toBeFocused();
  await shows(page, '2');
  await sized(page, 9);
  expect(await focused(page)).toBe('INPUT 1');
  await slider.evaluate(el => (el as HTMLElement).blur());
  await shows(page, '26');
  // A bar chosen without focus isn't left lit on the other side.
  await setValue(slider, 4);
  await shows(page, '5');
  await sized(page, 26);
  await shows(page, '26');
  await sized(page, 9);
  // Focus elsewhere stays there.
  const elsewhere = card.locator('.chart-view');
  await elsewhere.focus();
  await sized(page, 26);
  await expect(elsewhere).toBeFocused();
  await shows(page, '26');
});

test('keys move a pinned bar on wide charts too, and crossing 24px hands the focus over with it', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await open(page);
  const { slider, bars, pin } = parts(page);
  const button = (day: number) => bars.getByRole('button').nth(day - 1);
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await sized(page, 26);
  await page.keyboard.press('ArrowRight');
  await shows(page, '2');
  await expect(button(2)).toBeFocused();
  await expect(button(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(button(1)).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await shows(page, '30');
  await expect(button(30)).toBeFocused();
  await sized(page, 9);
  await shows(page, '30');
  await expect(slider).toBeFocused();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowLeft');
  await shows(page, '29');
  await sized(page, 26);
  await expect(button(29)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button(29)).toHaveAttribute('aria-pressed', 'false');
  // Let go, the bar that has the focus has the keyboard on the other side.
  await button(7).focus();
  await page.mouse.move(1, 1);
  await sized(page, 9);
  expect(await focused(page)).toBe('INPUT 6');
});

test('the bar a click left the focus on has the keyboard after crossing 24px', async ({
  page,
  browserName,
  isMobile,
}) => {
  test.skip(browserName === 'webkit' || isMobile, 'A click that leaves the focus on a button, and no hover');
  await page.setViewportSize({ width: 1600, height: 900 });
  await open(page, 26);
  const { bars } = parts(page);
  await tap(page, 9, false);
  await tap(page, 9, false);
  await page.mouse.move(1, 1);
  await expect(bars.getByRole('button').nth(8)).toBeFocused();
  await shows(page, '26');
  await sized(page, 9);
  expect(await focused(page)).toBe('INPUT 8');
  await shows(page, '9');
});

test('what the pointer is over never changes the slider or where its arrows start', async ({ page, isMobile }) => {
  test.skip(isMobile, 'A mouse');
  await page.setViewportSize({ width: 1600, height: 900 });
  await open(page);
  const { bars, slider, pin } = parts(page);
  const over = await place(bars, 12);
  for (const pinned of [false, true]) {
    await slider.focus();
    await page.keyboard.press('Home');
    if (pinned) await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    await page.mouse.move(over.x, over.y);
    await page.mouse.move(over.x + 1, over.y);
    await expect(slider).toHaveValue('1');
    await expect(slider).toHaveAttribute('aria-valuetext', /October 2: Due €0\.00$/);
    // The preview itself still shows, unless a bar is pinned.
    await shows(page, pinned ? '2' : '12');
    await page.keyboard.press('ArrowRight');
    await shows(page, '3');
    await expect(slider).toHaveValue('2');
    // And Enter pins or lets go of the slider's own bar.
    await page.mouse.move(over.x + 2, over.y + 1);
    await page.keyboard.press('Enter');
    await expect(pin).toHaveAttribute('aria-pressed', String(!pinned));
    await shows(page, '3');
    if (!pinned) await page.keyboard.press('Enter');
    await page.mouse.move(1, 1);
  }
});

test('keyboard focus entering a bar takes the read-out from the pointer', async ({ page, isMobile, browserName }) => {
  test.skip(isMobile, 'A mouse');
  await page.setViewportSize({ width: 1600, height: 900 });
  for (const width of [26, 9]) {
    await open(page, width);
    const { bars, slider, card } = parts(page);
    const over = await place(bars, 12);
    await page.mouse.move(over.x, over.y);
    await shows(page, '12');
    // Tab in from the control before the bars: the View menu's button.
    await card.locator('.chart-view').focus();
    await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
    await expect(width < 24 ? slider : bars.getByRole('button').first()).toBeFocused();
    await shows(page, width < 24 ? '26' : '1');
  }
});

test('Pin pressed from the keyboard pins the slider’s bar, not the one under the pointer', async ({
  page,
  isMobile,
  browserName,
}) => {
  test.skip(isMobile, 'A mouse');
  await page.setViewportSize({ width: 1600, height: 900 });
  await open(page);
  const { bars, slider, pin } = parts(page);
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(pin).toBeFocused();
  const over = await place(bars, 12);
  await page.mouse.move(over.x, over.y);
  await shows(page, '12');
  for (const key of ['Enter', ' ']) {
    await page.keyboard.press(key);
    await expect(pin).toHaveAttribute('aria-pressed', 'true');
    await shows(page, '1');
    await page.keyboard.press('Escape');
    await page.mouse.move(over.x + 1, over.y);
  }
  // A click is the pointer's, so it pins what the pointer shows.
  await pin.click();
  await shows(page, '12');
  await expect(slider).toHaveValue('11');
});

for (const key of ['Enter', 'Escape']) {
  test(`${key} on Unpin month goes back to the pinned bar, not the one the pointer passed`, async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'A mouse');
    await page.setViewportSize({ width: 1600, height: 900 });
    await open(page, 26);
    const { bars, card } = parts(page);
    const unpin = card.getByRole('button', { name: 'Unpin month', exact: true });
    const over = await place(bars, 12);
    await bars.getByRole('button').first().focus();
    await page.keyboard.press('Enter');
    await page.mouse.move(over.x, over.y);
    const box = (await unpin.boundingBox())!;
    await page.mouse.move(box.x + 5, box.y + 5);
    await unpin.focus();
    await page.keyboard.press(key);
    await expect(unpin).toHaveCount(0);
    await expect(bars.getByRole('button').first()).toBeFocused();
    await shows(page, '1');
    await page.mouse.move(1, 1);
    await shows(page, '1');
  });
}

test('Pin comes after the slider, and Escape lets go on both', async ({ page, browserName }) => {
  await open(page);
  const { slider, pin } = parts(page);
  // WebKit's Tab reaches buttons only with Option held.
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  const back = browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab';
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press(tab);
  await expect(pin).toBeFocused();
  await shows(page, '1');
  await page.keyboard.press('Enter');
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await expect(pin).toBeFocused();
  await shows(page, '1');
  await page.keyboard.press(back);
  await expect(slider).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await shows(page, '1');
});

for (const key of ['Enter', 'Escape']) {
  test(`letting go with ${key} on Unpin month gives the focus back to its bar`, async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await open(page, 26);
    const { bars, card } = parts(page);
    const bar = bars.getByRole('button').nth(6);
    await bar.focus();
    await page.keyboard.press('Enter');
    const unpin = card.getByRole('button', { name: 'Unpin month', exact: true });
    await unpin.focus();
    await page.keyboard.press(key);
    await expect(unpin).toHaveCount(0);
    await expect(bar).toBeFocused();
    await expect(bar).toHaveAttribute('aria-pressed', 'false');
    await shows(page, '7');
  });
}

/** As a browser that takes the focus from a control the moment it is disabled. */
const blurWhenDisabled = (slider: Locator) =>
  slider.evaluate(el => {
    const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'disabled')!;
    Object.defineProperty(el, 'disabled', {
      configurable: true,
      get: () => native.get!.call(el) as boolean,
      set: (off: boolean) => {
        native.set!.call(el, off);
        if (off) (el as HTMLElement).blur();
      },
    });
  });
/** The chart's own timer for coming back, held: `run` lets it through if it was not cancelled. */
const holdTimer = (page: Page) =>
  page.evaluate(() => {
    const held = { run: () => {}, waiting: false };
    const { setTimeout: set, clearTimeout: clear } = window;
    window.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
      if (ms !== undefined || document.activeElement === null || held.waiting) return set(fn, ms, ...rest);
      if (!document.querySelector('.month-slider:disabled')) return set(fn, ms, ...rest);
      held.waiting = true;
      held.run = () => held.waiting && ((held.waiting = false), fn());
      return 987654;
    }) as typeof window.setTimeout;
    window.clearTimeout = (id?: number) => (id === 987654 ? (held.waiting = false) : clear(id)) as void;
    (window as unknown as { held: typeof held }).held = held;
  });
const held = (page: Page) =>
  page.evaluate(() => {
    const { waiting, run } = (window as unknown as { held: { waiting: boolean; run: () => void } }).held;
    run();
    return waiting;
  });
const shortcut = (slider: Locator) =>
  slider.evaluate(el => {
    window.addEventListener('keydown', e => e.preventDefault(), { once: true });
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true }));
  });

test('a shortcut that takes the focus for a moment keeps the bar the keyboard was on', async ({ page }) => {
  await open(page);
  const { slider } = parts(page);
  await slider.focus();
  await page.keyboard.press('Home');
  await blurWhenDisabled(slider);
  await shortcut(slider);
  await expect(slider).toBeEnabled();
  await expect(slider).toBeFocused();
  await shows(page, '1');
  await page.keyboard.press('ArrowRight');
  await shows(page, '2');
});

for (const other of ['another control', 'Pin']) {
  test(`a shortcut’s timer takes no focus back once ${other} had it`, async ({ page }) => {
    await open(page);
    const { slider, card, pin } = parts(page);
    await blurWhenDisabled(slider);
    await slider.focus();
    await page.keyboard.press('Home');
    await holdTimer(page);
    await shortcut(slider);
    await (other === 'Pin' ? pin : card.locator('.chart-view')).focus();
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await held(page);
    await expect(slider).toBeEnabled();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
    // Nor later, when the chart next draws, and nothing is left lit.
    await page.mouse.move(2, 2);
    await shows(page, '26');
    await sized(page, 26);
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  });
}

test('a shortcut’s timer ends with the chart, and gives focus only to the slider it came from', async ({ page }) => {
  await open(page);
  const { slider, card } = parts(page);
  await blurWhenDisabled(slider);
  await slider.focus();
  await page.keyboard.press('Home');
  await shows(page, '1');
  await holdTimer(page);
  await shortcut(slider);
  await expect(slider).toBeDisabled();
  // Focus has gone elsewhere since: it stays there, and nothing is left lit.
  await card.locator('.chart-view').focus();
  expect(await held(page)).toBe(false);
  await expect(slider).toBeEnabled();
  await expect(card.locator('.chart-view')).toBeFocused();
  await shows(page, '26');
  // Crossed over and back: another slider, which the first one's timer leaves alone.
  await slider.focus();
  await shortcut(slider);
  await sized(page, 26);
  await sized(page, 9);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  expect(await held(page)).toBe(false);
  await expect(slider).not.toBeFocused();
  // Gone with the page.
  await blurWhenDisabled(slider);
  await slider.focus();
  await shortcut(slider);
  await expect(slider).toBeDisabled();
  await page.evaluate(() => (location.hash = '#/settings'));
  await expect(card).toHaveCount(0);
  expect(await held(page)).toBe(false);
});

type CashMonth = { month: string; income: number; spending: number; usualIncome: number; usualSpending: number };
const cashMonth = (month: string, income: number, spending: number): CashMonth => ({
  month,
  income,
  spending,
  usualIncome: income,
  usualSpending: spending,
});
async function cashMonths(page: Page, of: (accountId?: string) => CashMonth[]) {
  await page.route('**/api/cashflow/months', route =>
    route.fulfill({ json: of((route.request().postDataJSON() as { accountId?: string }).accountId) }),
  );
}
const year = Array.from({ length: 10 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);

for (const table of [false, true]) {
  test(`a pin goes with its month when a filter takes the month away (${table ? 'table' : 'columns'})`, async ({
    page,
  }) => {
    await cashMonths(page, id =>
      year.map((month, i) => cashMonth(month, id && i < 5 ? 0 : 4000, id && i < 5 ? 0 : 900)),
    );
    await page.goto('/#/cash-flow');
    await chooseView(page, 'Trends');
    const card = page.locator('#cash-flow-months');
    if (table) {
      await card.locator('.chart-view').click();
      await page.getByRole('menuitemradio', { name: 'Table', exact: true }).click();
    }
    const month = card.getByRole('button', { name: /March 2026/ });
    const pressed = card.locator('button[aria-pressed="true"]').filter({ hasText: /20\d\d/ });
    await month.click();
    await expect(pressed).toHaveCount(1);
    await page.evaluate(() => (location.hash = '#/cash-flow/cash'));
    await expect(month).toHaveCount(0);
    await expect(card.getByRole('button', { name: /July 2026/ })).toBeVisible();
    await expect(pressed).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Unpin month', exact: true })).toHaveCount(0);
    // It isn't waiting to come back either.
    await page.evaluate(() => (location.hash = '#/cash-flow'));
    await expect(month).toBeVisible();
    await expect(pressed).toHaveCount(0);
  });
}

test('a pin stays on its month when a filter moves it', async ({ page }) => {
  await cashMonths(page, id => year.map((month, i) => cashMonth(month, id && i < 5 ? 0 : 4000, id && i < 5 ? 0 : 900)));
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Trends');
  const card = page.locator('#cash-flow-months');
  const month = card.getByRole('button', { name: /July 2026/ });
  await month.click();
  await page.evaluate(() => (location.hash = '#/cash-flow/cash'));
  await expect(card.getByRole('button', { name: /March 2026/ })).toHaveCount(0);
  // The bar is at another place now, and still the one pinned.
  await expect(month).toHaveAttribute('aria-pressed', 'true');
  await expect(card.getByRole('button', { name: /June 2026/ })).toBeVisible();
  await expect(card.locator('.month-readout > strong')).toHaveText('July 2026');
  await expect(card.locator('.month-bar.active')).toHaveCount(1);
});

test('what follows a pin lets go with it when the chart goes', async ({ page }) => {
  await page.goto('/#/investments');
  await chooseView(page, 'Everything');
  const income = page.locator('section', { has: page.getByRole('heading', { name: 'Dividends', exact: true }) });
  const views = income.getByRole('button', { name: 'Estimated', exact: true });
  await expect(views).toBeVisible();
  await income.locator('.month-bars').getByRole('button').first().click();
  const paid = income.getByRole('heading', { name: /^Paid in/ });
  await expect(paid).toBeVisible();
  await views.click();
  await income.getByRole('button', { name: 'Received', exact: true }).click();
  await expect(income.locator('.month-bars')).toBeVisible();
  await expect(paid).toHaveCount(0);
});

test('a month with no income has no savings rate: unknown to read, to hear and in the table, a gap in the line', async ({
  page,
}) => {
  await cashMonths(page, () => [
    ...year.slice(0, 5).map(month => cashMonth(month, 4000, 3000)),
    cashMonth('2026-06', 0, 800),
    ...year.slice(6, 9).map(month => cashMonth(month, 4000, 4400)),
    cashMonth('2026-10', 0, 500),
  ]);
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Trends');
  const card = page.locator('#cash-flow-months');
  await page.setViewportSize({ width: 1600, height: 900 });
  await card.getByRole('button', { name: 'Kept', exact: true }).click();
  const bars = card.getByRole('group', { name: 'Savings rate by month', exact: true });
  await expect(bars).toBeVisible();
  const readout = card.locator('.month-readout');
  // At rest the latest month that has a rate.
  await expect(readout).toContainText('September 2026');
  const june = bars.getByRole('button', { name: /June 2026.*Savings rate Unknown$/ });
  await june.click();
  // A dash to see, the word to hear.
  const unknown = async (box: Locator) => {
    await expect(box.locator('[aria-hidden="true"]').filter({ hasText: '—' })).toBeVisible();
    await expect(box.locator('.sr-only').filter({ hasText: 'Unknown' })).toHaveCount(1);
    await expect(box.getByText('Unknown', { exact: true })).toHaveClass('sr-only');
  };
  await unknown(readout);
  await expect(june.locator('.month-value')).toHaveCount(0);
  await card.evaluate(el => ((el as HTMLElement).style.width = '220px'));
  const slider = card.getByRole('slider', { name: 'Savings rate by month', exact: true });
  await expect(slider).toHaveAttribute('aria-valuetext', /June 2026.*Savings rate Unknown$/);
  await expect(readout).not.toContainText('%');
  await card.evaluate(el => ((el as HTMLElement).style.width = ''));
  await card.locator('.chart-view').click();
  await page.getByRole('menuitemradio', { name: 'Table', exact: true }).click();
  const row = card.getByRole('row', { name: /June 2026/ });
  await unknown(row.getByRole('cell').last());
  await expect(
    card
      .getByRole('row', { name: /May 2026/ })
      .getByRole('cell')
      .last(),
  ).toHaveText(/25/);
  await card.locator('.chart-view').click();
  await page.getByRole('menuitemradio', { name: 'Line', exact: true }).click();
  // Two pieces with June between them, and nothing after September.
  await expect(card.locator('.plot-series path')).toHaveCount(2);
  await unknown(card.locator('.plot-tooltip'));
  await expect(card.getByRole('slider')).toHaveAttribute('aria-valuetext', /June 2026.*Unknown/);
});

test('turning the screen keeps the pinned bar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning');
  const { bars, slider, pin, card } = parts(page);
  await expect(slider).toHaveCount(1);
  expect(await barWidth(bars)).toBeLessThan(24);
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await page.setViewportSize({ width: 1600, height: 900 });
  await expect(bars.getByRole('button')).toHaveCount(31);
  expect(await barWidth(bars)).toBeGreaterThanOrEqual(24);
  await shows(page, '1');
  await expect(bars.getByRole('button').first()).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await shows(page, '1');
  await expect(card.locator('input:focus')).toHaveCount(1);
});

for (const width of [9, 26]) {
  test(`keys held with Alt, Ctrl or Meta are left to the browser (${width}px bars)`, async ({ page, browserName }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await open(page, width);
    const { bars, slider } = parts(page);
    const control = width < 24 ? slider : bars.getByRole('button').nth(25);
    await control.focus();
    await shows(page, '26');
    // Dispatched, and stopped once the page has had its say: WebKit follows even these.
    for (const modifier of ['altKey', 'ctrlKey', 'metaKey']) {
      for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' ', 'Escape']) {
        const left = await control.evaluate(
          (el, init) =>
            new Promise(resolve => {
              const last = (e: KeyboardEvent) => {
                resolve(!e.defaultPrevented);
                e.preventDefault();
              };
              window.addEventListener('keydown', last, { once: true });
              el.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }));
            }),
          { key, [modifier]: true },
        );
        expect(left, `${modifier} ${key}`).toBe(true);
      }
    }
    await shows(page, '26');
    // Pressed for real, they don't move the bar either (WebKit goes back a page: the test below).
    const real =
      browserName === 'webkit' ? ['Alt+ArrowRight'] : ['Control+ArrowLeft', 'Control+Home', 'Alt+ArrowRight'];
    for (const keys of real) await page.keyboard.press(keys);
    await shows(page, '26');
    await expect(control).toBeFocused();
    if (width > 24) return;
    // And the slider is whole again.
    await page.keyboard.press('Home');
    await shows(page, '1');
    await page.keyboard.press('ArrowUp');
    await shows(page, '2');
    await page.keyboard.press('End');
    await expect(slider).toHaveValue('30');
  });
}

for (const width of [9, 26]) {
  test(`the browser's own shortcut for going back works from the chart (${width}px bars)`, async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'webkit' || process.platform !== 'darwin', 'The shortcut Safari has on a Mac');
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('/#/settings');
    await expect(page.getByRole('searchbox').or(page.getByRole('heading')).first()).toBeVisible();
    await open(page, width);
    const { bars, slider } = parts(page);
    await (width < 24 ? slider : bars.getByRole('button').nth(25)).focus();
    await page.keyboard.press('Meta+ArrowLeft');
    await expect(page).not.toHaveURL(/planning$/);
  });
}

for (const width of [9, 26]) {
  test(`right to left, pointing and the arrows follow the drawn order (${width}px bars)`, async ({
    page,
    isMobile,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await open(page, width);
    await page.evaluate(() => (document.documentElement.dir = 'rtl'));
    const { bars, slider } = parts(page);
    expect((await place(bars, 1)).x).toBeGreaterThan((await place(bars, 31)).x);
    await (width < 24 ? slider : bars.getByRole('button').nth(25)).focus();
    await page.keyboard.press('ArrowLeft');
    await shows(page, '27');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await shows(page, '25');
    await page.keyboard.press('Home');
    await shows(page, '1');
    await tap(page, 4, isMobile);
    await shows(page, '4');
    if (isMobile) return;
    await tap(page, 4, false);
    const over = await place(bars, 9);
    await page.mouse.move(over.x, over.y);
    await shows(page, '9');
  });
}

test('Tab and Shift+Tab walk the bars one by one, and leave at both ends', async ({ page, isMobile, browserName }) => {
  test.skip(isMobile, 'Tab is a keyboard walk');
  // Safari walks buttons with Option+Tab.
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  const back = browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab';
  await open(page, 30);
  const buttons = parts(page).bars.getByRole('button');
  const at = () =>
    page.evaluate(() => {
      const all = [...document.querySelectorAll('.buy-days .month-bars button')];
      return all.indexOf(document.activeElement as Element);
    });
  await buttons.nth(0).focus();
  for (let i = 1; i < 31; i++) {
    await page.keyboard.press(tab);
    await expect.poll(at).toBe(i);
  }
  await page.keyboard.press(tab);
  await expect.poll(at).toBe(-1);
  await page.keyboard.press(back);
  await expect.poll(at).toBe(30);
  for (let i = 29; i >= 0; i--) {
    await page.keyboard.press(back);
    await expect.poll(at).toBe(i);
  }
  await page.keyboard.press(back);
  await expect.poll(at).toBe(-1);
});

test('a bar pinned by the mouse gets the focus back when Unpin month goes from the keyboard', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'A mouse');
  await page.setViewportSize({ width: 1600, height: 900 });
  await open(page, 26);
  const { bars, card } = parts(page);
  const unpin = card.getByRole('button', { name: 'Unpin month', exact: true });
  await bars.getByRole('button').nth(4).click();
  await expect(unpin).toBeVisible();
  await unpin.focus();
  await page.keyboard.press('Enter');
  await expect(unpin).toHaveCount(0);
  await expect(bars.getByRole('button').nth(4)).toBeFocused();
});

test('a month of days: the days with no date under them stand on the same ground as the others', async ({ page }) => {
  const line = { name: 'Sample ETF', perBuy: 100, every: 'week', day: 1 };
  const save = (lines: object[]) => page.request.post('/api/plan/save', { data: { currency: 'EUR', lines } });
  expect((await save([line, { ...line, name: 'Sample share', every: 'month' }])).ok()).toBeTruthy();
  await page.goto('/#/planning/month');
  await page.reload();
  const tracks = page.locator('.buy-days .month-track');
  await expect(tracks).toHaveCount(31);
  const grounds = await tracks.evaluateAll(all => all.map(e => Math.round(e.getBoundingClientRect().bottom)));
  expect(new Set(grounds).size).toBe(1);
});
