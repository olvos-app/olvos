// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Questions to the assistant from Signal. The person runs a signal-cli-rest-api bridge next to Olvos with a number of
// its own; Olvos asks the bridge for new messages every few seconds, answers the numbers allowed to ask
// (OLVOS_SIGNAL_ALLOW) with their own AI provider, and sends the answer back as plain text. Signal encrypts the
// messages end to end between the phone and the bridge. Off until turned on in Settings; nothing else is answered.
import { PREFERENCES_KEY } from '../../shared/app/preferences.mjs';
import { asViewer } from '../access/viewer.mjs';
import { fail } from '../lib/errors.mjs';
import { readText } from '../lib/http.mjs';
import { isObject, kept } from '../lib/kept.mjs';
import { wording } from '../operations/wording.mjs';

export const SIGNAL_CHAT_KEY = kept('signal-chat-v1', 'assistant', isObject);
const TIMEOUT = 20_000;
const MAX_RECEIVED = 1_000_000; // bytes of one read from the bridge
const MAX_QUESTION = 2000;
const MAX_REPLY = 4000;
const PER_HOUR = 30; // questions per number
const FRESH = 15 * 60_000; // older questions (left in the bridge while this was off) are not answered
// Questions are asked as the household's admin, like the admin in the app: the conversation is the admin's, and the
// household's other conversations are left alone.
const ADMIN = { id: 'admin', role: 'admin', mode: 'household' };
const ERRORS = ['The Signal bridge timed out.', 'The Signal bridge refused the request.', 'The Signal bridge failed.'];

/** A figure block's JSON (```figure) as one line of words, amounts as plain numbers with their unit. */
function figureLine(source, locale) {
  try {
    const f = JSON.parse(source);
    if (!f || typeof f.label !== 'string' || typeof f.value !== 'number' || !Number.isFinite(f.value)) return null;
    const amount = (n, sign = false) =>
      `${sign && n > 0 ? '+' : ''}${n.toLocaleString(locale, { maximumFractionDigits: 2 })}${
        typeof f.unit === 'string' && f.unit ? ` ${f.unit.slice(0, 12)}` : ''
      }`;
    const change =
      f.change && typeof f.change.value === 'number' && Number.isFinite(f.change.value)
        ? `${amount(f.change.value, true)}${typeof f.change.vs === 'string' && f.change.vs ? ` (${f.change.vs.slice(0, 40)})` : ''}`
        : null;
    return [`${f.label.slice(0, 60)}: ${amount(f.value)}`, f.period, change, f.note]
      .filter(part => typeof part === 'string' && part.trim())
      .map(part => String(part).slice(0, 120))
      .join(', ');
  } catch {
    return null;
  }
}

/**
 * An answer as a text message: headline figures and table rows as lines, charts named only, next questions and
 * formatting marks left out.
 */
export function plainAnswer(text, { locale = 'en', chart = 'A chart is in Olvos.' } = {}) {
  const out = [];
  const lines = String(text ?? '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      const kind = line.trim().slice(3).trim().toLowerCase();
      const body = [];
      while (i + 1 < lines.length && !/^\s*```\s*$/.test(lines[i + 1])) body.push(lines[++i]);
      i++;
      if (kind === 'figure') {
        const said = figureLine(body.join('\n'), locale);
        if (said) out.push(said);
      } else if (kind === 'chart') {
        out.push(chart);
      } else if (kind !== 'followups') {
        out.push(...body);
      }
      continue;
    }
    if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) continue; // a table's rule
    if (/^\s*\|.*\|\s*$/.test(line)) {
      out.push(
        line
          .trim()
          .slice(1, -1)
          .split('|')
          .map(cell => cell.trim())
          .filter(Boolean)
          .join(', '),
      );
      continue;
    }
    out.push(line.replace(/^\s*#{1,4}\s+/, '').replace(/\*\*/g, ''));
  }
  // No links: a phone makes them tappable, and words planted in a payee's name could have the answer carry figures to
  // someone else's site. Olvos's answers never need one.
  const joined = out
    .join('\n')
    .slice(0, MAX_REPLY * 4)
    .replace(/\S+/g, withoutLink)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return joined.length > MAX_REPLY ? `${joined.slice(0, MAX_REPLY - 1)}…` : joined;
}

/**
 * A word with its link taken out. A bare name with a dot (SAP.DE) stays readable, with an invisible joiner after the dot
 * so that no phone takes it for an address.
 */
function withoutLink(word) {
  if (!word.includes('.') && !word.includes('://')) return word;
  if (word.length > 500) return '[link left out]';
  return word
    .replace(
      /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/\S*|[:?#][^\s.,;:!?)]\S*)/gi,
      '[link left out]',
    )
    .replace(/(?<=[\p{L}\p{N}-])\.(?=\p{L}{2})/gu, '.\u2060');
}

export function createSignalChat(
  store,
  { channel = null, assistant, fetchImpl = globalThis.fetch, now = () => Date.now(), log = () => {} } = {},
) {
  const state = () => {
    const saved = store.cache.get(SIGNAL_CHAT_KEY);
    return {
      enabled: saved?.enabled === true,
      lastAnswer: typeof saved?.lastAnswer === 'string' ? saved.lastAnswer : null,
      lastError: ERRORS.includes(saved?.lastError) ? saved.lastError : null,
    };
  };
  const save = next => store.cache.put(SIGNAL_CHAT_KEY, next);
  // Replies are worded in the language the person chose in the app, like notifications.
  const language = () => {
    const chosen = store.cache.get(PREFERENCES_KEY)?.values?.['olvos-language'];
    return typeof chosen === 'string' && /^[a-z]{2}$/.test(chosen) ? chosen : 'en';
  };
  const said = () => wording(language(), 'assistant');
  // Kept in memory only, so no number (nor anything that leads back to one) is ever stored: after a restart, each
  // number starts a new conversation.
  const threads = new Map(); // number → its conversation
  const asked = new Map(); // number → times answered in the last hour
  const told = new Set(); // numbers already told they reached the limit this hour
  let running = false;
  // The answer being written, stopped when this is turned off.
  let stopper = null;
  // Never on while not set up, whatever was saved before.
  const on = () => Boolean(channel) && state().enabled;

  /** A request to the bridge: a time limit, no redirects, a size limit; only known wording leaves on failure. */
  async function bridge(path, init = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT);
    try {
      const response = await fetchImpl(`${channel.url}${path}`, {
        ...init,
        redirect: 'error',
        signal: controller.signal,
      });
      const body = await readText(response, MAX_RECEIVED, 'The Signal bridge failed.');
      if (!response.ok) throw new Error('The Signal bridge refused the request.');
      return body ? JSON.parse(body) : null;
    } catch (error) {
      const known = error?.name === 'AbortError' ? 'The Signal bridge timed out.' : error?.message;
      // eslint-disable-next-line preserve-caught-error -- the cause can hold the bridge's address; only known wording leaves.
      throw new Error(ERRORS.includes(known) ? known : 'The Signal bridge failed.');
    } finally {
      clearTimeout(timer);
    }
  }

  /** The text messages waiting for the bot's number, from numbers allowed to ask; anything else is dropped. */
  async function receive() {
    const query = 'timeout=1&ignore_attachments=true&ignore_stories=true';
    const list = await bridge(`/v1/receive/${encodeURIComponent(channel.number)}?${query}`);
    return (Array.isArray(list) ? list : []).flatMap(item => {
      const envelope = item?.envelope;
      const message = envelope?.dataMessage;
      const from = envelope?.sourceNumber ?? envelope?.source;
      const sent = Number(envelope?.timestamp ?? message?.timestamp);
      // Groups, reactions, receipts and messages from anyone else are not questions to answer.
      if (!message || message.groupInfo || typeof message.message !== 'string' || !message.message.trim()) return [];
      if (typeof from !== 'string' || !channel.allow.includes(from)) return [];
      if (!Number.isFinite(sent) || now() - sent > FRESH) return [];
      return [{ from, text: message.message.trim().slice(0, MAX_QUESTION) }];
    });
  }

  async function send(to, message) {
    // Turned off meanwhile: nothing more leaves.
    if (!on()) return;
    await bridge('/v2/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, number: channel.number, recipients: [to], text_mode: 'normal' }),
    });
  }

  /** One question: a new conversation on "new", else the sender's conversation goes on. */
  async function answer({ from, text }) {
    const t = said();
    const times = (asked.get(from) ?? []).filter(at => now() - at < 3_600_000);
    asked.set(from, times);
    if (times.length >= PER_HOUR) {
      // Said once when the limit is reached, then quiet until the hour has passed. Unanswered ones don't count.
      if (!told.has(from)) {
        told.add(from);
        await send(from, t('signal.reply.limit', {}, 'That is enough questions for now.'));
      }
      return;
    }
    told.delete(from);
    asked.set(from, [...times, now()]);
    // English always works, beside the word in the person's own language, with or without its accents.
    const plain = word => word.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
    if (['new', plain(t('signal.newWord', {}, 'new'))].includes(plain(text.replace(/[.!]$/, '')))) {
      threads.delete(from);
      await send(from, t('signal.reply.new', {}, 'A new conversation starts with your next question.'));
      return;
    }
    let reply;
    let signal;
    try {
      stopper = new AbortController();
      signal = stopper.signal;
      const ask = threadId =>
        asViewer(ADMIN, () => assistant.ask({ ...(threadId ? { threadId } : {}), question: text }, () => {}, signal));
      let result;
      const known = threads.get(from) ?? null;
      try {
        result = await ask(known);
      } catch (error) {
        // The conversation was deleted in Olvos before this was asked: a new one. (Gone while answering is a
        // failure, so the provider isn't asked twice.)
        if (error?.code !== 'missing' || !known) throw error;
        result = await ask(null);
      }
      // Turned off while answering: what came back is cut short, so it is neither kept nor sent.
      if (signal.aborted) return;
      threads.set(from, result.threadId);
      save({ ...state(), lastAnswer: new Date(now()).toISOString() });
      reply = plainAnswer(result.reply?.text, {
        locale: language(),
        chart: t('signal.reply.chart', {}, 'A chart is in Olvos.'),
      });
      if (result.reply?.proposals?.length) {
        reply += `\n\n${t('signal.reply.proposals', {}, 'Suggested changes are waiting in Olvos.')}`;
      }
      if (!reply) reply = t('signal.reply.empty', {}, 'No answer came back. Try asking again.');
    } catch (error) {
      if (signal?.aborted) return;
      reply =
        error?.code === 'busy'
          ? t('signal.reply.busy', {}, 'Still answering your last question. Ask again in a moment.')
          : error?.status === 400 && /set up/i.test(String(error?.message))
            ? t('signal.reply.noProvider', {}, 'Set up an AI provider in Olvos first.')
            : t('signal.reply.failed', {}, 'That question couldn’t be answered. Open Olvos to see why.');
    } finally {
      stopper = null;
    }
    await send(from, reply);
  }

  return {
    /** What Settings shows: whether it is set up, the bridge's host, how many numbers may ask, the last answer. */
    settings() {
      const current = state();
      return {
        configured: Boolean(channel),
        host: channel ? new URL(channel.url).host : null,
        allowed: channel?.allow.length ?? 0,
        enabled: on(),
        lastAnswer: current.lastAnswer,
        // As a code the page words: timeout, refused or failed.
        lastError: current.lastError ? ['timeout', 'refused', 'failed'][ERRORS.indexOf(current.lastError)] : null,
      };
    },
    setEnabled({ enabled } = {}) {
      if (typeof enabled !== 'boolean') throw fail('Turn it on or off.');
      if (!channel) throw fail('Set up the Signal bridge first.');
      save({ ...state(), enabled, lastError: null });
      if (!enabled) stopper?.abort();
      return this.settings();
    },
    /** Read and answer what has come in. One read at a time; nothing while it is off or not set up. */
    async poll() {
      if (!on() || running) return { answered: 0 };
      running = true;
      let answered = 0;
      try {
        let failed = null;
        for (const message of await receive()) {
          // Turned off meanwhile: the rest are not asked.
          if (!on()) break;
          // A reply that can't be sent loses that answer only; the others are still answered.
          try {
            await answer(message);
            answered++;
          } catch (error) {
            failed = error;
          }
        }
        if (failed) throw failed;
        if (state().lastError) save({ ...state(), lastError: null });
      } catch (error) {
        const message = ERRORS.includes(error?.message) ? error.message : 'The Signal bridge failed.';
        save({ ...state(), lastError: message });
        log('signal_chat_failed', { error: message });
      } finally {
        running = false;
      }
      return { answered };
    },
  };
}
