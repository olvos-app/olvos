// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Changes the assistant suggested in an answer: applied, set aside or taken back here.
import '../../i18n/text/assistant';

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useIsMember } from '../../app/auth';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useModel } from '../../app/useModel';
import type { Similar } from '../../components/cashflow/CategoryEditor';
import { Button } from '../../components/ui/primitives/button';
import { api, type AssistantProposal, markAssistantProposal, undoAssistantProposal } from '../../lib/api';
import { assistantSession } from '../../lib/assistantSession';
import { shortDate } from '../../lib/model';

/** Why the server refused to apply or undo a suggestion (server: refuse()), each said in proposals.refused. */
const REFUSALS = ['admin-only', 'rule-changed', 'goal-changed', 'too-old', 'account-changed'];

/**
 * Changes the assistant suggested: Apply uses the same calls as the app's forms, Dismiss sets it aside; the
 * conversation remembers either choice. A rule says what it would match before it's applied, and an applied change
 * links to where it is kept and can be taken back.
 */
export function Proposals({
  threadId,
  decisions,
  onDecided,
  proposals,
  onChange,
}: {
  threadId: string;
  /** Decisions made in this conversation so far: each may change what a goal would follow, in any answer. */
  decisions: number;
  onDecided: () => void;
  proposals: AssistantProposal[];
  onChange: (next: AssistantProposal[]) => void;
}) {
  const { t } = useTranslation('assistant');
  const { format } = usePreferences();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState<Record<string, string>>({});
  const [undone, setUndone] = useState('');
  const { navigate } = useRoute();
  // What each rule still waiting would match now (the same count the category editor shows), read again whenever the
  // figures do (a sync, another change, the household view); an answer for figures since replaced is dropped.
  const { revision } = useData();
  const member = useIsMember();
  const [covers, setCovers] = useState<{ revision: number; by: Record<string, Similar> }>({ revision, by: {} });
  const waiting = proposals.flatMap(p => (p.kind === 'rule' && p.status === 'pending' ? [p.match] : [])).join('\n');
  useEffect(() => {
    let live = true;
    for (const match of new Set(waiting.split('\n').filter(Boolean))) {
      api<Similar>('categories/similar', { match })
        .then(s => {
          if (live) setCovers(c => ({ revision, by: { ...(c.revision === revision ? c.by : {}), [match]: s } }));
        })
        .catch(() => {});
    }
    return () => {
      live = false;
    };
  }, [waiting, revision]);
  // The account each goal waiting would follow once applied, read as above and again after each decision in this
  // conversation (one applied may take it). Apply sends what the card shows; the server refuses if it would link another.
  const { allAccounts } = useModel();
  const at = `${revision}/${decisions}`;
  const [follows, setFollows] = useState<{ at: string; by: Record<string, string[]> }>({ at, by: {} });
  const goalCurrencies = [
    ...new Set(proposals.flatMap(p => (p.kind === 'goal' && p.status === 'pending' ? [p.currency] : []))),
  ].join('\n');
  useEffect(() => {
    let live = true;
    for (const currency of goalCurrencies.split('\n').filter(Boolean)) {
      api<{ accountIds: string[] }>('goals/likely', { currency })
        .then(({ accountIds }) => {
          if (live) setFollows(f => ({ at, by: { ...(f.at === at ? f.by : {}), [currency]: accountIds } }));
        })
        // Unread: it shows no account, and Apply links none.
        .catch(() => {
          if (live) setFollows(f => ({ at, by: { ...(f.at === at ? f.by : {}), [currency]: [] } }));
        });
    }
    return () => {
      live = false;
    };
  }, [goalCurrencies, at]);
  // Only accounts this page can name count as shown (one added elsewhere since isn't, so it isn't linked).
  const shownFor = (currency: string) =>
    follows.at === at ? follows.by[currency]?.filter(id => allAccounts.some(a => a.id === id)) : undefined;
  const follow = (currency: string) => {
    const ids = shownFor(currency);
    const names = (ids ?? []).flatMap(id => allAccounts.find(a => a.id === id)?.name ?? []);
    return names.length ? t('proposals.goalFollows', { account: names.join(', ') }) : null;
  };
  const cover = (match: string) => {
    const s = covers.revision === revision ? covers.by[match] : undefined;
    if (!s) return null;
    // A member's Apply sorts what is there now; only the household's rule sorts future ones too.
    if (!s.count) return t(member ? 'proposals.coversNoneNow' : 'proposals.coversNone');
    return s.uncategorized
      ? t('proposals.coversSorting', { count: s.count, uncategorized: s.uncategorized })
      : t('proposals.covers', { count: s.count });
  };
  const view = (p: AssistantProposal) => {
    assistantSession.setOpen(false);
    if (p.kind === 'rule') navigate('settings', 'categories');
    else navigate('planning', 'goal');
  };
  async function decide(p: AssistantProposal, status: 'applied' | 'dismissed') {
    setBusy(p.id);
    setError('');
    setUndone('');
    try {
      // One request makes the change and records it; pressed again, it answers as before and changes nothing more.
      const shown = status === 'applied' && p.kind === 'goal' ? shownFor(p.currency) : undefined;
      const { proposal } = await markAssistantProposal({
        threadId,
        proposalId: p.id,
        status,
        ...(shown ? { accounts: shown } : {}),
      });
      if (status === 'applied' && proposal.kind === 'rule') {
        setDone(d => ({ ...d, [p.id]: t('proposals.ruleDone', { count: proposal.updated ?? 0 }) }));
      }
      onChange(proposals.map(x => (x.id === p.id ? proposal : x)));
    } catch (e) {
      setError(refusal(e));
    } finally {
      setBusy('');
      onDecided();
    }
  }
  async function undo(p: AssistantProposal) {
    setBusy(p.id);
    setError('');
    setUndone('');
    try {
      // The rule goes (one it replaced comes back) or the goal is removed, and the suggestion is offered again.
      const { proposal, updated } = await undoAssistantProposal({ threadId, proposalId: p.id });
      setDone(({ [p.id]: _was, ...rest }) => rest);
      setUndone(p.kind === 'rule' ? t('proposals.undoneRule', { count: updated }) : t('proposals.undoneGoal'));
      onChange(proposals.map(x => (x.id === p.id ? proposal : x)));
    } catch (e) {
      setError(refusal(e));
    } finally {
      setBusy('');
      onDecided();
    }
  }
  // A refusal the server gives a reason for, in the page's own words.
  const refusal = (e: unknown) => {
    const reason = (e as { data?: { reason?: unknown } })?.data?.reason;
    if (typeof reason === 'string' && REFUSALS.includes(reason)) {
      return t(`proposals.refused.${reason}` as 'proposals.refused.too-old');
    }
    return e instanceof Error ? e.message : t('failed');
  };
  const describe = (p: AssistantProposal) =>
    p.kind === 'rule'
      ? t('proposals.rule', { match: p.match, category: p.category })
      : p.date
        ? t('proposals.goal', { name: p.name, amount: format(Number(p.target), p.currency), date: shortDate(p.date) })
        : t('proposals.goalNoDate', { name: p.name, amount: format(Number(p.target), p.currency) });
  return (
    <div className="assistant-proposals" role="group" aria-label={t('proposals.label')}>
      {proposals.map(p => (
        <div key={p.id} className="assistant-proposal">
          <span className="assistant-proposal-text">
            {describe(p)}
            {/* In place before the count arrives, so the count is announced when it does. */}
            {p.kind === 'rule' && p.status === 'pending' && (
              <small className="muted" role="status">
                {cover(p.match)}
              </small>
            )}
            {p.kind === 'goal' && p.status === 'pending' && (
              <small className="muted" role="status">
                {follow(p.currency)}
              </small>
            )}
          </span>
          {p.status === 'pending' ? (
            <span className="assistant-proposal-actions">
              <button className="text-button" disabled={busy === p.id} onClick={() => void decide(p, 'dismissed')}>
                {t('proposals.dismiss')}
              </button>
              <Button
                variant="primary"
                size="sm"
                // A goal waits for its card to say what it would follow: Apply links that, nothing else.
                disabled={busy === p.id || (p.kind === 'goal' && shownFor(p.currency) === undefined)}
                onClick={() => void decide(p, 'applied')}
              >
                {t('proposals.apply')}
              </Button>
            </span>
          ) : (
            <span className="assistant-proposal-actions">
              <span className="chip">
                {p.status === 'applied' ? t('proposals.applied') : t('proposals.dismissed')}
                {done[p.id] ? `, ${done[p.id]}` : ''}
              </span>
              {/* A member's Apply saves no rule, so there is none to view. */}
              {p.status === 'applied' && !(member && p.kind === 'rule') && (
                <button className="text-button" onClick={() => view(p)}>
                  {t(p.kind === 'rule' ? 'proposals.viewRule' : 'proposals.viewGoal')}
                </button>
              )}
              {p.status === 'applied' && p.undoable && (
                <button className="text-button" disabled={busy === p.id} onClick={() => void undo(p)}>
                  {t('proposals.undo')}
                </button>
              )}
            </span>
          )}
        </div>
      ))}
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      <small className="muted" role="status">
        {undone || t('proposals.note')}
      </small>
    </div>
  );
}
