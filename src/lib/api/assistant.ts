// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The assistant: providers, models, conversations and answers.
import { i18n } from '../../i18n';
import { authHeader, serverUrl } from '../server';
import { api, personChanged, personHeader, readFresh, signedOut, viewHeader } from './client';

/** The AI assistant settings and panel. Keys never come back; `hasKey` says one is saved. */
export type AiProvider = {
  id: string;
  name: string;
  needsKey: boolean;
  hasKey: boolean;
  model: string;
  defaultModel: string;
  base: string | null;
  /** Runs on the person's own machine or at an address they give. */
  local: boolean;
  keyUrl: string | null;
  ready: boolean;
};
export type AiProviders = { active: string | null; providers: AiProvider[] };
/**
 * A change the assistant suggests; nothing happens until the person applies it (server/assistant/assistant.mjs). `undoable`:
 * applied, and can be taken back.
 */
export type AssistantProposal = { id: string; status: 'pending' | 'applied' | 'dismissed'; undoable?: boolean } &
  /** `updated`: once applied, how many transactions the rule sorted. */
  (
    | { kind: 'rule'; match: string; category: string; updated?: number }
    /** `goalId`: once applied, the goal it became. */
    | { kind: 'goal'; name: string; target: string; currency: string; date: string | null; goalId?: string }
  );
/** One read behind an answer, as the server's own result had it (server/assistant/receipts.mjs). */
export type AssistantReceipt = {
  tool: string;
  readAt: string;
  currency: string;
  from?: string;
  to?: string;
  month?: string;
  /** The words or category the transactions were searched for, as the model chose them. */
  search?: string;
  figures: { key: string; value: string | null; unit: string }[];
  rows: { name: string; value: string | null; unit: string; currency?: string }[];
  /** What the rows' amounts are, when their names don't say. */
  rowsAre?: 'remaining';
  more?: number;
  estimate?: boolean;
  ratesAsOf?: string;
  leftOut: string[];
  moreLeftOut?: number;
};
export type AssistantMessage = {
  role: 'user' | 'assistant';
  text: string;
  tools?: string[];
  receipts?: AssistantReceipt[];
  at: string;
  /** The provider and model that wrote an answer; `again` marks another answer to the same question. */
  provider?: string;
  model?: string;
  again?: boolean;
  /** Stopped before it was finished: `text` is what was written by then. */
  stopped?: boolean;
  /** Questions the model suggests asking next. */
  followups?: string[];
  /** What the person was looking at when they asked (a question's). */
  context?: string;
  proposals?: AssistantProposal[];
};
export const markAssistantProposal = (input: {
  threadId: string;
  proposalId: string;
  status: 'applied' | 'dismissed';
  /** For a goal: the accounts its card showed it would follow, so it links those or none. */
  accounts?: string[];
}) => api<{ proposal: AssistantProposal }>('assistant/proposal', input);
/** Takes back an applied suggestion and offers it again; `updated`: how many transactions went back. */
export const undoAssistantProposal = (input: { threadId: string; proposalId: string }) =>
  api<{ proposal: AssistantProposal; updated: number }>('assistant/proposal/undo', input);
export const getAiProviders = () => api<AiProviders>('assistant/providers', {});
/** The setup as saved now, past the kept read: another tab or device may have changed it since. */
export const getAiProvidersFresh = () => readFresh<AiProviders>('assistant/providers', {});
/** Asking from Signal: set up in the server's environment (`configured`), then turned on here. */
export type SignalChat = {
  configured: boolean;
  host: string | null;
  allowed: number;
  enabled: boolean;
  lastAnswer: string | null;
  lastError: 'timeout' | 'refused' | 'failed' | null;
};
export const getSignalChat = () => api<SignalChat>('assistant/signal', {});
export const enableSignalChat = (enabled: boolean) => api<SignalChat>('assistant/signal/enable', { enabled });
/** The models a provider offers, as it lists them; empty with a reason when it can't be asked. */
export type AiModels = {
  /** `keptDays`: how long the provider keeps conversations with this model, where it asks for that. */
  models: { id: string; name: string; keptDays?: number }[];
  reason?: 'key' | 'base' | 'refused' | 'unreachable';
};
export const getAiModels = (id: string) => api<AiModels>('assistant/models', { id });
export const configureAiProvider = (input: {
  id: string;
  key?: string | null;
  model?: string;
  base?: string;
  active?: boolean;
}) => api<AiProviders>('assistant/configure', input);
export const getAssistantThreads = () =>
  api<{ id: string; title: string; updatedAt: string }[]>('assistant/threads', {});
export const getAssistantThread = (id: string) =>
  api<{ id: string; title: string; updatedAt: string; messages: AssistantMessage[] }>('assistant/thread', { id });

export type AssistantProgress =
  { type: 'tool'; name: string } | { type: 'text'; delta: string } | { type: 'thread'; threadId: string };

/**
 * Ask, with the answer's progress as it's written: the conversation's id, the tools it reads, then its words. Resolves
 * with the saved reply. Aborting `signal` stops the answer; the server keeps what was written by then.
 */
export async function askAssistantStream(
  input: {
    threadId?: string | null;
    question?: string;
    provider?: string | null;
    /** A model for this question only; the provider's saved one otherwise. */
    model?: string | null;
    again?: boolean;
    edit?: boolean;
    context?: string | null;
    /** The currency the figures are read in, so the answer's are in the same one. */
    currency?: string;
  },
  onProgress: (event: AssistantProgress) => void,
  signal?: AbortSignal,
): Promise<{ threadId: string; reply: AssistantMessage }> {
  // This app's own server not answering is its own failure, apart from the provider's.
  const offline = (error: unknown) =>
    signal?.aborted ? error : Object.assign(Error(i18n.t('errors.serverUnreachable')), { code: 'offline' });
  const response = await fetch(serverUrl('/api/assistant/ask'), {
    method: 'POST',
    headers: {
      ...authHeader(),
      ...viewHeader(),
      ...personHeader(),
      'Content-Type': 'application/json',
      Accept: 'application/x-ndjson',
    },
    body: JSON.stringify(input),
    signal,
  }).catch(error => Promise.reject(offline(error)));
  if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('application/x-ndjson')) {
    const data = await response.json().catch(() => ({}));
    signedOut(response, data);
    personChanged(data);
    throw Object.assign(Error(data.error || 'Request failed.'), { status: response.status });
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read().catch(error => Promise.reject(offline(error)));
    buffer += value ?? '';
    const lines = done ? [buffer] : buffer.split('\n');
    buffer = done ? '' : (lines.pop() ?? '');
    for (const line of lines) {
      if (!line.trim()) continue;
      const event = JSON.parse(line);
      if (event.type === 'done') return { threadId: event.threadId, reply: event.reply };
      if (event.type === 'error') throw Object.assign(Error(event.error), { code: event.code, detail: event.detail });
      onProgress(event);
    }
    if (done) throw Error(i18n.t('errors.stopped'));
  }
}
export const renameAssistantThread = (id: string, title: string) =>
  api<{ id: string; title: string }>('assistant/thread/rename', { id, title });
export const removeAssistantThread = (id: string) => api<{ removed: boolean }>('assistant/thread/remove', { id });
export const restoreAssistantThread = (id: string) => api<{ restored: boolean }>('assistant/thread/restore', { id });
