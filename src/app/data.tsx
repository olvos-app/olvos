// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Data provider: workspace, selected period and server insights, with save/reload helpers.
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { localDate, periodRange } from '../../shared/core/period.mjs';
import { Button } from '../components/ui/primitives/button';
import {
  type AccountChanges,
  api,
  changeAccounts,
  getHouseholdView,
  getInsights,
  getWorkspace,
  type HouseholdView,
  type Insights,
  invalidateReads,
  leaveSample,
  loadSample,
  onReadsRenewed,
  peek,
  resetWorkspace,
  rowsOf,
  type Seen,
} from '../lib/api';
import type { Period } from '../lib/dates';
import type { Workspace } from '../types';
import { readDraft, usePreferences, writeDraft } from './preferences';

type Data = {
  revision: number;
  workspace: Workspace | null;
  error: string;
  period: Period;
  setPeriod: (period: Period) => void;
  insights: Insights | null;
  insightsLoading: boolean;
  insightsError: string;
  /** The insights shown were read for the workspace shown: figures from both sides can be set against each other. */
  insightsCurrent: boolean;
  retryInsights: () => void;
  /** Save what was changed on the accounts this page read, and refresh insights. Refused, see `refused`. */
  change: (changes: AccountChanges, typing?: boolean) => Promise<Workspace>;
  /** Leave the sample this page shows, or load it into an empty workspace. */
  leaveSample: (seen: Seen) => Promise<Workspace>;
  loadSample: () => Promise<void>;
  /** Empty the workspace this page shows, whole or not at all. */
  reset: (seen: Seen) => Promise<void>;
  /**
   * A failed change in the person's words. One refused over a change elsewhere has nothing written: the workspace is
   * read again, and `fresh` is how it is now. While `typing`, not when the account or the sample itself is gone: the
   * page under the form would go, and the typing with it.
   */
  refused: (error: unknown, typing?: boolean) => Promise<Refused>;
  /** Replace local state after a server-side change (imports, source updates). */
  setWorkspace: (next: Workspace) => void;
  reload: () => Promise<Workspace | null>;
  /** The household view the workspace shown was read for: what its figures describe, until a new read arrives. */
  shownView: HouseholdView;
};

/** Why a change was refused (`reason`, absent for any other failure), and the workspace read again since. */
export type Refused = Error & { reason?: string; fresh?: Workspace };

const REFUSALS = ['changed', 'gone', 'switched', 'hidden', 'notEmpty'] as const;

const Context = createContext<Data | null>(null);

// The period chosen is kept for this tab (a draft of the session), so a reload shows the same one; a new tab starts on
// this month. Only the two dates are kept, never a figure.
const day = /^\d{4}-\d{2}-\d{2}$/;
function keptPeriod(): Period {
  const kept = readDraft<Period>('period');
  const valid = (text: unknown) => text === '' || (typeof text === 'string' && day.test(text));
  if (kept && valid(kept.start) && valid(kept.end) && (!kept.start || !kept.end || kept.start <= kept.end)) {
    return { start: kept.start, end: kept.end };
  }
  return periodRange('month', localDate());
}
const keepPeriod = (period: Period) => writeDraft('period', { start: period.start, end: period.end });

export function DataProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation('common');
  const { currency } = usePreferences();
  const [workspace, setWorkspaceState] = useState<Workspace | null>(null);
  const [error, setError] = useState('');
  const [period, setPeriodState] = useState<Period>(keptPeriod);
  const setPeriod = useCallback((next: Period) => {
    setPeriodState(next);
    keepPeriod(next);
  }, []);
  const [insights, setInsights] = useState<Insights | null>(null);
  const [insightsLoading, setInsightsLoading] = useState(false);
  // The revision the insights shown were read at.
  const [insightsAt, setInsightsAt] = useState(-1);
  const [insightsError, setInsightsError] = useState('');
  const [undo, setUndo] = useState<string | null>(null);
  const [undoError, setUndoError] = useState('');
  const [undoBusy, setUndoBusy] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), 5 * 60000);
    return () => clearTimeout(timer);
  }, [undo]);

  // The first load reads the workspace and its figures side by side; nothing read yet predates it.
  const loaded = useRef(false);
  // Each read is numbered: only the latest one's answer is shown, so a slower earlier read can't replace a later one.
  const reads = useRef(0);
  const [shownView, setShownView] = useState<HouseholdView>(getHouseholdView);
  const reload = useCallback(async () => {
    const at = ++reads.current;
    const view = getHouseholdView();
    try {
      const read = await getWorkspace();
      if (at !== reads.current) return null;
      setWorkspaceState(read);
      setShownView(view);
      if (loaded.current) {
        invalidateReads(); // whatever changed the workspace may change every figure read from it
        setRevision(r => r + 1);
      }
      loaded.current = true;
      setError('');
      return read;
    } catch (e) {
      if (at !== reads.current) return null;
      // A first try that failed is still the first: the next one refreshes whatever was read (or failed) beside it.
      loaded.current = true;
      setError((e as Error).message);
      return null;
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  // A read shown from memory and since renewed with something newer: everything that reads asks again, and gets it.
  useEffect(() => onReadsRenewed(() => setRevision(r => r + 1)), []);

  // The question the insights shown answer: another period's or currency's answer is never shown as this one's, even
  // when a refresh starts the read again before it lands.
  const insightsHeld = useRef('');
  // "All time" has empty bounds; the server needs concrete dates.
  const from = period.start || '1970-01-01';
  const to = period.end || localDate();
  useEffect(() => {
    let live = true;
    const key = JSON.stringify([from, to, currency]);
    // A cached answer shows at once; otherwise the previous period's history stays, marked loading, until the new one
    // arrives.
    const cached = peek<Insights>('insights', { from, to, currency });
    const asked = revision;
    if (cached) {
      setInsights(cached);
      setInsightsAt(asked);
      insightsHeld.current = key;
    }
    setInsightsLoading(!cached && (insightsHeld.current !== key || !insights));
    setInsightsError('');
    getInsights(from, to, currency)
      .then(result => {
        if (!live) return;
        setInsights(result);
        setInsightsAt(asked);
        insightsHeld.current = key;
      })
      .catch(() => {
        if (!live) return;
        setInsightsError(t('data.insightsFailed'));
        // Another period's or currency's answer is never shown as this one's: it goes, and the cards say the read
        // failed. A failed refresh of the same question keeps what it already shows.
        if (insightsHeld.current !== key) {
          setInsights(null);
          insightsHeld.current = '';
        }
      })
      .finally(() => live && setInsightsLoading(false));
    return () => {
      live = false;
    };
  }, [from, to, revision, currency]); // eslint-disable-line react-hooks/exhaustive-deps

  // A newly connected account has no positions or history yet: read them once, then refresh insights.
  const fetched = useRef(new Set<string>());
  useEffect(() => {
    if (!workspace || !insights) return;
    const missing = [
      ...new Set(
        workspace.accounts
          .filter(
            a =>
              a.source?.connectionId &&
              !a.source.connectionId.startsWith('demo:') && // sample accounts carry their history already
              (a.kind === 'Investments' || a.kind === 'Crypto') && // only these have positions and history
              !insights.accounts[a.id] &&
              !fetched.current.has(a.source.connectionId),
          )
          .map(a => a.source!.connectionId),
      ),
    ];
    if (!missing.length) return;
    for (const id of missing) fetched.current.add(id);
    Promise.allSettled(missing.map(connectionId => api('sources/details', { connectionId }))).then(results => {
      if (results.some(r => r.status === 'fulfilled')) setRevision(r => r + 1);
    });
  }, [workspace, insights]);

  // What a change answered with is newer than any read still on its way, which is then dropped.
  const show = useCallback((next: Workspace) => {
    reads.current++;
    setWorkspaceState(next);
    setError('');
    setRevision(r => r + 1);
  }, []);
  const replaced = useCallback(
    (next: Workspace) => {
      show(next);
      setUndo(null);
    },
    [show],
  );
  const refused = useCallback(
    async (error: unknown, typing = false): Promise<Refused> => {
      const reason = REFUSALS.find(r => r === (error as { data?: { reason?: string } }).data?.reason);
      if (!reason) return error as Error;
      const stay = typing && (reason === 'gone' || reason === 'switched');
      const fresh = (stay ? null : await reload()) ?? undefined;
      return Object.assign(Error(t(`data.${reason}`)), { reason, fresh });
    },
    [reload, t],
  );

  const value = useMemo<Data>(
    () => ({
      revision,
      workspace,
      error,
      period,
      setPeriod,
      insights,
      insightsLoading,
      insightsError,
      insightsCurrent: insightsAt === revision,
      retryInsights: () => setRevision(r => r + 1),
      reload,
      shownView,
      setWorkspace: replaced,
      refused,
      async change(changes, typing) {
        const saved = await changeAccounts({
          demo: workspace!.demo,
          ...changes,
        }).catch(async e => Promise.reject(await refused(e, typing)));
        show(saved);
        setUndo(saved.undoToken || null);
        setUndoError('');
        return saved;
      },
      async leaveSample(seen) {
        const left = await leaveSample(seen).catch(async e => Promise.reject(await refused(e)));
        replaced(left);
        return left;
      },
      async reset(seen) {
        const saved = await resetWorkspace(workspace!, seen).catch(async e => Promise.reject(await refused(e)));
        replaced(saved);
        setUndo(saved.undoToken || null);
      },
      async loadSample() {
        replaced(await loadSample().catch(async e => Promise.reject(await refused(e))));
      },
    }),
    [
      workspace,
      error,
      period,
      setPeriod,
      insights,
      insightsLoading,
      insightsError,
      insightsAt,
      reload,
      shownView,
      refused,
      replaced,
      show,
      revision,
    ],
  );
  async function restoreEdit() {
    if (!undo) return;
    setUndoBusy(true);
    setUndoError('');
    try {
      const saved = await api<Workspace>('workspace/undo', { token: undo });
      replaced(saved);
    } catch (e) {
      setUndoError((e as Error).message);
      // Refused because something is newer: what is shown may be too old as well.
      if ((e as { status?: number }).status === 409) void reload();
    } finally {
      setUndoBusy(false);
    }
  }
  return (
    <Context value={value}>
      {children}
      {undo && (
        <div className="undo-toast" role="region" aria-label={t('data.undoRegion')} aria-live="polite">
          <span>{undoError || t('data.undoSaved')}</span>
          <Button variant="secondary" disabled={undoBusy} onClick={() => void restoreEdit()}>
            {t('data.undoButton')}
          </Button>
          <Button variant="ghost" aria-label={t('data.dismissLabel')} onClick={() => setUndo(null)}>
            {t('data.dismiss')}
          </Button>
        </div>
      )}
    </Context>
  );
}

/**
 * The rows of these accounts as this page reads them now (`ids`, or every account; null reads nothing), for deleting
 * them; `again` reads them anew, after a refusal.
 */
export function useRows(ids: string[] | null) {
  const [seen, setSeen] = useState<Seen | null>(null);
  const [failed, setFailed] = useState('');
  const [attempt, setAttempt] = useState(0);
  const key = ids && JSON.stringify(ids);
  useEffect(() => {
    setSeen(null);
    setFailed('');
    if (key === null) return;
    let live = true;
    rowsOf(JSON.parse(key) as string[])
      .then(read => live && setSeen(read))
      .catch(e => live && setFailed((e as Error).message));
    return () => {
      live = false;
    };
  }, [key, attempt]);
  const again = () => setAttempt(n => n + 1);
  return {
    seen,
    rows: seen?.rows ?? null,
    again,
    failed: failed ? <RowsFailed message={failed} again={again} /> : null,
  };
}

/** The rows couldn't be read: nothing can be deleted until they are. Says why, with a retry. */
function RowsFailed({ message, again }: { message: string; again: () => void }) {
  const { t } = useTranslation('common');
  return (
    <div className="alert error" role="alert">
      {message}{' '}
      <Button variant="secondary" size="sm" type="button" onClick={again}>
        {t('errors.tryAgain')}
      </Button>
    </div>
  );
}

export function useData() {
  const value = useContext(Context);
  if (!value) throw Error('Data provider is missing.'); // convention: allow text
  return value;
}
