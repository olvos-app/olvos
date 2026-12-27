// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The continuity kit (docs/beneficiaries.md): where the papers are, who to call, and where the backups and their
// password are kept, never the password itself. Saved with the beneficiaries, a part they can be shown, and printable,
// so it still helps if this server is gone too.
import '../../i18n/text/settings';

import { Plus, Printer, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { localDate } from '../../../shared/core/period.mjs';
import type { ContinuityKit as Kit } from '../../lib/api';
import { shortDate } from '../../lib/model';
import { APP } from '../../lib/server';
import { Button } from '../ui/primitives/button';

type Document = Kit['documents'][number];
type Contact = Kit['contacts'][number];
// A new row has its id from the start, so it keeps its place (focus, cursor) when a row above it is removed.
const blankDocument = (): Document => ({ id: crypto.randomUUID(), what: '', where: '' });
const blankContact = (): Contact => ({ id: crypto.randomUUID(), name: '', role: '', reach: '' });
const same = (a: Kit, b: Kit) =>
  JSON.stringify([a.documents, a.contacts, a.backups]) === JSON.stringify([b.documents, b.contacts, b.backups]);

export function ContinuityKit({
  kit,
  busy,
  address,
  onSave,
  onChecked,
}: {
  kit: Kit;
  busy: boolean;
  /** Where a beneficiary goes with their code, printed on the sheet. */
  address: string;
  onSave: (kit: Kit) => void;
  onChecked: () => void;
}) {
  const { t } = useTranslation('settings');
  const [draft, setDraft] = useState<Kit>(kit);
  const [printing, setPrinting] = useState(false);
  // Taken up again only when the saved kit itself changed: another save in Settings (the letter, a wait) keeps what is
  // being typed here.
  const [base, setBase] = useState<Kit>(kit);
  /** What the last save sent: only that is replaced by the saved kit, never what was typed since. */
  const [sent, setSent] = useState<Kit | null>(null);
  if (!same(base, kit)) {
    setBase(kit);
    if (!sent || same(draft, sent)) setDraft(kit);
    setSent(null);
  }
  const changed = !same(draft, kit);
  const filled = kit.documents.length > 0 || kit.contacts.length > 0 || kit.backups !== '';
  useEffect(() => {
    if (!printing) return;
    // The sheet is drawn first, then printed; the page comes back once the print dialog closes.
    document.body.classList.add('print-kit');
    const done = () => setPrinting(false);
    window.addEventListener('afterprint', done);
    // A browser's print() returns once its dialog is closed; one that can't print (an app's web view) returns at once
    // and never says afterprint, so the page comes back either way.
    const frame = requestAnimationFrame(() => {
      window.print();
      done();
    });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('afterprint', done);
      document.body.classList.remove('print-kit');
    };
  }, [printing]);
  const setDocument = (index: number, part: Partial<Document>) =>
    setDraft(d => ({ ...d, documents: d.documents.map((row, i) => (i === index ? { ...row, ...part } : row)) }));
  const setContact = (index: number, part: Partial<Contact>) =>
    setDraft(d => ({ ...d, contacts: d.contacts.map((row, i) => (i === index ? { ...row, ...part } : row)) }));
  return (
    <div className="continuity-kit">
      <h3 className="kit-title">{t('kit.title')}</h3>
      <p className="form-hint">{t('kit.intro')}</p>

      <fieldset className="kit-list">
        <legend>{t('kit.documents')}</legend>
        {draft.documents.map((row, i) => (
          <div className="kit-row" key={row.id ?? i}>
            <input
              aria-label={t('kit.what', { n: i + 1 })}
              placeholder={t('kit.whatPlaceholder')}
              maxLength={80}
              value={row.what}
              onChange={e => setDocument(i, { what: e.target.value })}
            />
            <input
              aria-label={t('kit.where', { n: i + 1 })}
              placeholder={t('kit.wherePlaceholder')}
              maxLength={200}
              value={row.where}
              onChange={e => setDocument(i, { where: e.target.value })}
            />
            <button
              type="button"
              className="icon-btn"
              aria-label={t('kit.removeDocument', { n: i + 1 })}
              onClick={() => setDraft(d => ({ ...d, documents: d.documents.filter((_, j) => j !== i) }))}
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="text-button"
          disabled={draft.documents.length >= 30}
          onClick={() => setDraft(d => ({ ...d, documents: [...d.documents, blankDocument()] }))}
        >
          <Plus size={14} /> {t('kit.addDocument')}
        </button>
      </fieldset>

      <fieldset className="kit-list">
        <legend>{t('kit.contacts')}</legend>
        {draft.contacts.map((row, i) => (
          <div className="kit-row kit-contact" key={row.id ?? i}>
            <input
              aria-label={t('kit.contactName', { n: i + 1 })}
              placeholder={t('kit.contactNamePlaceholder')}
              maxLength={60}
              value={row.name}
              onChange={e => setContact(i, { name: e.target.value })}
            />
            <input
              aria-label={t('kit.role', { n: i + 1 })}
              placeholder={t('kit.rolePlaceholder')}
              maxLength={60}
              value={row.role}
              onChange={e => setContact(i, { role: e.target.value })}
            />
            <input
              aria-label={t('kit.reach', { n: i + 1 })}
              placeholder={t('kit.reachPlaceholder')}
              maxLength={120}
              value={row.reach}
              onChange={e => setContact(i, { reach: e.target.value })}
            />
            <button
              type="button"
              className="icon-btn"
              aria-label={t('kit.removeContact', { n: i + 1 })}
              onClick={() => setDraft(d => ({ ...d, contacts: d.contacts.filter((_, j) => j !== i) }))}
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="text-button"
          disabled={draft.contacts.length >= 20}
          onClick={() => setDraft(d => ({ ...d, contacts: [...d.contacts, blankContact()] }))}
        >
          <Plus size={14} /> {t('kit.addContact')}
        </button>
      </fieldset>

      <label className="form-field">
        {t('kit.backups')}
        <textarea
          rows={3}
          maxLength={500}
          value={draft.backups}
          placeholder={t('kit.backupsPlaceholder')}
          onChange={e => setDraft(d => ({ ...d, backups: e.target.value }))}
        />
      </label>
      <p className="form-hint">{t('kit.never')}</p>

      <div className="kit-actions">
        <Button
          variant="primary"
          disabled={busy || !changed}
          onClick={() => {
            setSent(draft);
            onSave({ documents: draft.documents, contacts: draft.contacts, backups: draft.backups });
          }}
        >
          {t('kit.save')}
        </Button>
        {filled && !changed && (
          <Button variant="secondary" disabled={busy} onClick={onChecked}>
            {t('kit.stillRight')}
          </Button>
        )}
        {/* The phone app's web view can't print; the kit prints from a browser. */}
        {filled && !APP && (
          <Button variant="secondary" disabled={changed} onClick={() => setPrinting(true)}>
            <Printer size={15} /> {t('kit.print')}
          </Button>
        )}
      </div>
      {kit.checkedAt && (
        <p className="form-hint" role="status">
          {t('kit.checked', { date: shortDate(localDate(new Date(kit.checkedAt))) })}
        </p>
      )}
      {printing && createPortal(<KitSheet kit={kit} address={address} />, document.body)}
    </div>
  );
}

/** The printed kit: plain, on paper, readable without Olvos. */
function KitSheet({ kit, address }: { kit: Kit; address: string }) {
  const { t } = useTranslation('settings');
  return (
    <div className="kit-sheet">
      <h1>{t('kit.title')}</h1>
      {kit.checkedAt && <p>{t('kit.checked', { date: shortDate(localDate(new Date(kit.checkedAt))) })}</p>}
      {kit.documents.length > 0 && (
        <>
          <h2>{t('kit.documents')}</h2>
          <table>
            <tbody>
              {kit.documents.map((row, i) => (
                <tr key={i}>
                  <th scope="row">{row.what}</th>
                  <td>{row.where}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {kit.contacts.length > 0 && (
        <>
          <h2>{t('kit.contacts')}</h2>
          <table>
            <tbody>
              {kit.contacts.map((row, i) => (
                <tr key={i}>
                  <th scope="row">{row.name}</th>
                  <td>{row.role}</td>
                  <td>{row.reach}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {kit.backups && (
        <>
          <h2>{t('kit.backups')}</h2>
          <p className="kit-pre">{kit.backups}</p>
        </>
      )}
      <h2>{t('kit.olvos')}</h2>
      <p>{t('kit.olvosText', { address })}</p>
    </div>
  );
}
