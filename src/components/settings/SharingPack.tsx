// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A sharing pack for a partner or an adviser: choose the parts and the period, see the file itself, then save it.
// The preview is the file, so what is seen is exactly what leaves; Olvos sends it nowhere.
import '../../i18n/text/settings';

import { Download, Eye } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { addDays, localDate } from '../../../shared/core/period.mjs';
import { usePreferences } from '../../app/preferences';
import { buildPack, PACK_PARTS, type PackPart, saveFile, type SharingPack as Pack } from '../../lib/api';
import { categoryName } from '../../lib/categoryName';
import { monthShortYear } from '../../lib/dates';
import { Button } from '../ui/primitives/button';
import { Dialog } from '../ui/ui';

type PackAccount = NonNullable<Pack['accounts']>[number];

// The file stands alone, outside the app's themes: ink on paper, the same in light and dark.
const PAPER = { ink: '#1a1a1a', paper: '#fff', muted: '#5c5c5c', rule: '#c9c9c9', line: '#e6e6e6' }; // convention: allow color

type Text = (key: string, values?: Record<string, unknown>) => string;

const escape = (value: unknown) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/** The file: plain HTML that opens anywhere, prints on paper, and runs nothing. */
export function packHtml(pack: Pack, t: Text) {
  const money = (amount: string | null, code = pack.currency) =>
    amount === null
      ? t('pack.file.unknown')
      : new Intl.NumberFormat(appLocale(), { style: 'currency', currency: code }).format(Number(amount));
  const day = (date: string) =>
    new Intl.DateTimeFormat(appLocale(), { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${date}T00:00Z`));
  const percent = (n: number | null) =>
    n === null ? '' : `${new Intl.NumberFormat(appLocale(), { maximumFractionDigits: 1 }).format(n)}%`;
  const label = (account: PackAccount['account'] | null) =>
    !account
      ? ''
      : 'name' in account
        ? account.name
        : t('pack.file.numbered', {
            kind: t(`pack.kinds.${account.kind}`, { defaultValue: account.kind }),
            n: account.n,
          });
  const table = (head: string[], rows: string[][], numeric: number[] = []) =>
    `<table><thead><tr>${head.map((h, i) => `<th${numeric.includes(i) ? ' class="n"' : ''}>${escape(h)}</th>`).join('')}</tr></thead><tbody>${rows
      .map(
        r => `<tr>${r.map((c, i) => `<td${numeric.includes(i) ? ' class="n"' : ''}>${escape(c)}</td>`).join('')}</tr>`,
      )
      .join('')}</tbody></table>`;
  const section = (title: string, body: string) => `<section><h2>${escape(title)}</h2>${body}</section>`;
  const accountRows = (list: PackAccount[]) =>
    table(
      [t('pack.file.account'), t('pack.file.type'), t('pack.file.share'), t('pack.file.value')],
      list.map(a => [
        [label(a.account), a.institution].filter(Boolean).join(', '),
        t(`pack.kinds.${a.kind}`, { defaultValue: a.kind }),
        a.share === 100 ? '' : percent(a.share),
        a.value === null
          ? t('pack.file.unknown')
          : money(a.value) +
            (a.currency !== pack.currency && a.balance !== null ? ` (${money(a.balance, a.currency)})` : ''),
      ]),
      [2, 3],
    );
  const parts: string[] = [];
  if (pack.netWorth) {
    parts.push(
      section(
        t('pack.parts.netWorth'),
        `<p class="big">${escape(money(pack.netWorth.amount))}</p><p class="muted">${escape(t('pack.file.asOf', { date: day(pack.netWorth.asOf) }))}</p>${
          pack.netWorth.months.length
            ? table(
                [t('pack.file.month'), t('pack.file.value')],
                pack.netWorth.months.map(m => [
                  monthShortYear(m.month),
                  money(m.amount) + (m.rebuilt ? ` ${t('pack.file.rebuilt')}` : ''),
                ]),
                [1],
              )
            : ''
        }`,
      ),
    );
  }
  if (pack.accounts) {
    parts.push(
      section(
        t('pack.parts.accounts'),
        pack.accounts.length ? accountRows(pack.accounts) : `<p class="muted">${escape(t('pack.file.none'))}</p>`,
      ),
    );
  }
  if (pack.debts) {
    parts.push(
      section(
        t('pack.parts.debts'),
        pack.debts.length ? accountRows(pack.debts) : `<p class="muted">${escape(t('pack.file.none'))}</p>`,
      ),
    );
  }
  if (pack.holdings) {
    parts.push(
      section(
        t('pack.parts.holdings'),
        pack.holdings.items.length
          ? table(
              [t('pack.file.holding'), t('pack.file.account'), t('pack.file.value'), t('pack.file.ofTotal')],
              pack.holdings.items.map(h => [
                [h.name, h.symbol].filter(Boolean).join(', '),
                label(h.account),
                money(h.value),
                percent(h.percent),
              ]),
              [2, 3],
            )
          : `<p class="muted">${escape(t('pack.file.none'))}</p>`,
      ),
    );
  }
  if (pack.spending) {
    parts.push(
      section(
        t('pack.parts.spending'),
        `<p class="muted">${escape(t('pack.file.period', { from: day(pack.from), to: day(pack.to) }))}</p>${
          pack.spending.length
            ? table(
                [t('pack.file.category'), t('pack.file.value')],
                pack.spending.map(s => [categoryName(s.category), money(s.amount)]),
                [1],
              )
            : `<p class="muted">${escape(t('pack.file.none'))}</p>`
        }`,
      ),
    );
  }
  if (pack.bills) {
    parts.push(
      section(
        t('pack.parts.bills'),
        `<p class="muted">${escape(t('pack.file.nextDays', { count: pack.bills.days }))}</p>${
          pack.bills.items.length
            ? table(
                [t('pack.file.bill'), t('pack.file.date'), t('pack.file.value')],
                pack.bills.items.map(b => [b.name, day(b.date), money(b.amount, b.currency)]),
                [2],
              )
            : `<p class="muted">${escape(t('pack.file.none'))}</p>`
        }`,
      ),
    );
  }
  if (pack.goals) {
    parts.push(
      section(
        t('pack.parts.goals'),
        pack.goals.length
          ? table(
              [t('pack.file.goal'), t('pack.file.saved'), t('pack.file.target')],
              pack.goals.map(g => [g.name, money(g.amount, g.currency), money(g.target, g.currency)]),
              [1, 2],
            )
          : `<p class="muted">${escape(t('pack.file.none'))}</p>`,
      ),
    );
  }
  const unknown = pack.unknown.length
    ? section(t('pack.file.unknownTitle'), `<ul>${pack.unknown.map(line => `<li>${escape(line)}</li>`).join('')}</ul>`)
    : '';
  const title = t('pack.file.title');
  return `<!DOCTYPE html>
<html lang="${escape(document.documentElement.lang || 'en')}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${escape(title)}</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;color:${PAPER.ink};background:${PAPER.paper};max-width:760px;margin:0 auto;padding:24px 16px}
h1{font-size:24px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 8px}
.muted{color:${PAPER.muted};margin:0 0 8px}.big{font-size:28px;font-weight:600;margin:0}
.note{white-space:pre-wrap;border-left:3px solid ${PAPER.rule};padding:2px 0 2px 12px}
table{width:100%;border-collapse:collapse}th,td{text-align:start;padding:6px 8px 6px 0;border-bottom:1px solid ${PAPER.line};vertical-align:top}
th{font-weight:600;font-size:13px;color:${PAPER.muted}}.n{text-align:end;font-variant-numeric:tabular-nums}
footer{margin-top:32px;font-size:13px;color:${PAPER.muted}}
</style></head><body>
<h1>${escape(title)}</h1>
<p class="muted">${escape(
    t('pack.file.made', {
      date: new Intl.DateTimeFormat(appLocale(), { dateStyle: 'medium' }).format(new Date(pack.made)),
      currency: pack.currency,
    }),
  )}</p>
${pack.note ? `<p class="note">${escape(pack.note)}</p>` : ''}
${parts.join('\n')}
${unknown}
<footer>${escape(t('pack.file.footer'))}</footer>
</body></html>
`;
}

export function SharingPackDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('settings');
  const { currency } = usePreferences();
  const today = localDate();
  const [parts, setParts] = useState<PackPart[]>(['netWorth', 'accounts', 'debts', 'spending']);
  const [from, setFrom] = useState(addDays(today, -364));
  const [to, setTo] = useState(today);
  const [hideNames, setHideNames] = useState(false);
  const [note, setNote] = useState('');
  const [html, setHtml] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Each preview is numbered; an answer for choices changed since is dropped, never shown or saved.
  const asked = useRef(0);
  const [error, setError] = useState('');
  const [savedCount, setSavedCount] = useState(0);
  // Any change makes the preview old, so what is saved is always what was last seen.
  const changed = () => {
    asked.current++;
    setHtml(null);
    setError('');
  };
  async function preview() {
    const mine = ++asked.current;
    setBusy(true);
    setError('');
    try {
      const pack = await buildPack({ parts, from, to, currency, hideNames, note });
      if (mine === asked.current) setHtml(packHtml(pack, t as unknown as Text));
    } catch (e) {
      if (mine === asked.current) setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!html) return;
    try {
      await saveFile(`olvos-pack-${today}.html`, html, 'text/html');
      setSavedCount(n => n + 1);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Dialog title={t('pack.title')} onClose={onClose} wide guard saved={savedCount}>
      <p className="form-hint">{t('pack.intro')}</p>
      <fieldset className="pack-parts">
        <legend>{t('pack.holds')}</legend>
        {PACK_PARTS.map(part => (
          <label key={part} className="check">
            <input
              type="checkbox"
              checked={parts.includes(part)}
              onChange={e => {
                setParts(list => (e.target.checked ? [...list, part] : list.filter(p => p !== part)));
                changed();
              }}
            />
            {t(`pack.parts.${part}`)}
          </label>
        ))}
      </fieldset>
      <div className="form-pair">
        <label>
          {t('pack.from')}
          <input type="date" value={from} max={to} onChange={e => (setFrom(e.target.value), changed())} />
        </label>
        <label>
          {t('pack.to')}
          <input type="date" value={to} min={from} max={today} onChange={e => (setTo(e.target.value), changed())} />
        </label>
      </div>
      <p className="form-hint">{t('pack.periodHint')}</p>
      <label className="check pack-option">
        <input type="checkbox" checked={hideNames} onChange={e => (setHideNames(e.target.checked), changed())} />
        {t('pack.hideNames')}
      </label>
      <p className="form-hint">{t('pack.hideNamesHint')}</p>
      <label className="form-field">
        {t('pack.note')}
        <textarea rows={2} maxLength={500} value={note} onChange={e => (setNote(e.target.value), changed())} />
      </label>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      <div className="kit-actions">
        <Button variant="secondary" disabled={busy || !parts.length || !from || !to} onClick={() => void preview()}>
          <Eye size={15} /> {t('pack.preview')}
        </Button>
        <Button variant="primary" disabled={!html} onClick={() => void save()}>
          <Download size={15} /> {t('pack.save')}
        </Button>
      </div>
      {html ? (
        <iframe className="pack-preview" title={t('pack.previewTitle')} sandbox="" srcDoc={html} />
      ) : (
        <p className="form-hint">{t('pack.previewFirst')}</p>
      )}
    </Dialog>
  );
}
