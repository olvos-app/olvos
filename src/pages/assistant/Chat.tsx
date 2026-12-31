// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The conversation: asking, streamed answers, which provider answers, and proposals to accept.
import '../../i18n/text/assistant';

import type { TFunction } from 'i18next';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  CornerDownRight,
  Eye,
  EyeOff,
  ListChecks,
  Mic,
  Pencil,
  PieChart,
  Plus,
  Repeat,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Target,
  TrendingUp,
  Volume2,
  VolumeX,
  Wallet,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useCopy } from '../../app/useCopy';
import { useRead } from '../../app/useRead';
import type { ViewContext } from '../../app/viewContext';
import { Button } from '../../components/ui/primitives/button';
import { Dialog } from '../../components/ui/ui';
import { providerName, toolName } from '../../lib/aiNames';
import {
  type AiModels,
  type AiProvider,
  type AiProviders,
  askAssistantStream,
  type AssistantMessage,
  type AssistantReceipt,
  getAiModels,
  getAssistantThread,
  getGoals,
  peek,
} from '../../lib/api';
import { assistantSession, useAssistantSession } from '../../lib/assistantSession';
import { DRAFTS_CLEARED } from '../../lib/drafts';
import { continued } from '../../lib/model';
import { agreeToVoice, canListen, canSpeak, speakable, useListening, useSpeaking, voiceAgreed } from '../../lib/speech';
import { Answer, useFigureWords } from './Answer';
import { CheckFigures } from './CheckFigures';
import { Proposals } from './Proposals';
import { type Have, suggestionKeys } from './suggestions';

/**
 * The question box's words while the chat isn't shown: memory only, never browser storage, gone with the tab, and
 * forgotten on signing out, changing server, erasing or restoring (with every other draft).
 */
let keptQuestion = '';
if (typeof window !== 'undefined') {
  window.addEventListener(DRAFTS_CLEARED, () => {
    keptQuestion = '';
    // A question waiting to be asked is a draft too.
    assistantSession.take();
  });
}

/** One conversation with the assistant: its messages, the answer being written and the question box. */
export function AssistantChat({
  setup,
  view = null,
}: {
  setup: AiProviders | null;
  /** What the person is looking at beside the chat, offered as the question's context. */
  view?: ViewContext | null;
}) {
  const { t } = useTranslation('assistant');
  const { navigate } = useRoute();
  const session = useAssistantSession();
  const threadId = session.threadId;
  // Another conversation chosen in the list, or New chat, is shown when either differs.
  const shown = useRef<string | null>(threadId);
  const visit = useRef(session.visit);
  const nameThread = (id: string | null) => {
    shown.current = id;
    assistantSession.nameThread(id);
  };
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  // What's typed outlives closing the panel or looking at the conversations, in this tab's memory only.
  const [question, setQuestion] = useState(() => keptQuestion);
  useEffect(() => {
    keptQuestion = question;
  }, [question]);
  // The view goes with the next question unless the person takes it off (until the view changes).
  const [dropped, setDropped] = useState<string | null>(null);
  const about = view && view.label !== dropped ? view.label : null;
  const [busy, setBusy] = useState(false);
  // What went wrong, in words, with a way on: try again, and for a key or an address, the settings.
  // What to try again is kept as data, so it runs with the question box as it is then.
  const [failure, setFailure] = useState<{
    text: string;
    retry:
      | { load: string }
      | { question: string; again: { provider: string } | null; focus?: string; fromBox: boolean; edit: boolean };
    settings?: boolean;
  } | null>(null);
  // A saved conversation being opened, or that couldn't be: until it is, nothing is asked or edited in it (its history
  // is unseen here). Kept apart from the failure line, which closes on its own terms.
  // One chosen before the panel opened is opening from the first render (its load starts just after), so a question
  // handed over meanwhile waits for it.
  const [opening, setOpening] = useState<string | null>(() => threadId);
  const unloaded = opening !== null;
  // Said once an answer has come in (not while its words stream), for a screen reader.
  const [answered, setAnswered] = useState(false);
  // The answer being written: tools read so far and the current turn's text.
  const [draft, setDraft] = useState<{ tools: string[]; text: string }>({ tools: [], text: '' });
  const end = useRef<HTMLDivElement>(null);
  // Whether the reader is at the end of the conversation: only then do new words carry the view down with them.
  const following = useRef(true);
  const [below, setBelow] = useState(false);
  const toEnd = () => {
    following.current = true;
    setBelow(false);
    end.current?.scrollIntoView({ block: 'end' });
  };
  const box = useRef<HTMLTextAreaElement>(null);
  // The model for the next question: any provider set up, remembered on this device; the default one otherwise.
  const [chosen, setChosen] = useState<string | null>(readChosen);
  const [writing, setWriting] = useState<{ provider: string | null; model: string | null } | null>(null);
  // Stops the answer being written; the words so far are kept, here and on the server.
  const stopper = useRef<AbortController | null>(null);
  // The last question is being edited in the question box; sending replaces it and its answers.
  const [editing, setEditing] = useState(false);
  // Suggestions applied, dismissed or undone in this conversation: goal cards read again what they would follow.
  const [decisions, setDecisions] = useState(0);
  // Voice: the browser transcribes (after a notice saying where that happens) into the question box, after what's
  // typed there, to be checked and sent like a typed question. Nothing is recorded or kept.
  const [voiceNotice, setVoiceNotice] = useState(false);
  const typedBefore = useRef('');
  const { speaking, speak, silence } = useSpeaking(appLocale());
  // With amounts hidden the conversation is covered: questions, answers, suggestions and next questions can all carry
  // figures, and free text can't be masked reliably word by word. Shown again only for the conversation asked about, in
  // memory, until amounts are hidden again (decided in the same render, so nothing shows in between).
  const { hidden, currency } = usePreferences();
  // A headline figure read aloud as the page shows it.
  const { spoken: say } = useFigureWords();
  const [revealedFor, setRevealedFor] = useState<string | null>(null);
  const [hiddenBefore, setHiddenBefore] = useState(hidden);
  if (hidden !== hiddenBefore) {
    setHiddenBefore(hidden);
    setRevealedFor(null);
  }
  const covered = hidden && (hidden !== hiddenBefore || revealedFor !== (threadId ?? ''));
  const coveredNow = useRef(covered);
  coveredNow.current = covered;
  const coverButton = useRef<HTMLButtonElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const wasCovered = useRef(covered);
  useEffect(() => {
    if (wasCovered.current === covered) return;
    wasCovered.current = covered;
    // Nor is it read aloud, or a question of it left open for editing in the box.
    if (covered) {
      silence();
      if (editing) cancelEdit();
    }
    // A control that went with the change leaves focus nowhere: it goes to what took its place.
    if (!document.activeElement || document.activeElement === document.body) {
      (covered ? coverButton.current : log.current)?.focus();
    }
  }, [covered]); // eslint-disable-line react-hooks/exhaustive-deps
  const listen = useListening(appLocale(), (words, final) => {
    const before = typedBefore.current.trimEnd();
    const text = before && words.trim() ? `${before} ${words.trim()}` : before || words.trim();
    setQuestion(text);
    if (final) {
      // Ready to check: the caret at the end, so a word can be fixed or Ask pressed.
      requestAnimationFrame(() => {
        const el = box.current;
        if (!el) return;
        el.focus({ preventScroll: true });
        el.setSelectionRange(el.value.length, el.value.length);
      });
    }
  });
  const startListening = () => {
    if (!voiceAgreed()) {
      setVoiceNotice(true);
      return;
    }
    silence();
    typedBefore.current = question;
    listen.start();
  };
  // A phone's own keyboard (touch only, no mouse or trackpad): Return starts a new line, as in a messages app, and the
  // Ask button sends. With a keyboard and pointer, Enter sends.
  const onScreenKeys = useOnScreenKeys();
  // Opened beside a page, the panel is for asking: the question box takes the focus. On a touch screen, coming back to
  // a conversation is for reading it: the keyboard stays down until the box is tapped.
  useEffect(() => {
    const touch = window.matchMedia('(pointer: coarse)').matches;
    if (!(touch && assistantSession.get().threadId)) box.current?.focus();
  }, []);
  // The question box grows with what's typed, up to about six lines, then scrolls.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [question]);

  // A question handed over from the search palette is asked once providers are known; with none ready it waits in the
  // question box. While a conversation is still opening (or failed to) it stays handed over, for once it's open.
  useEffect(() => {
    if (!session.pending || !setup || busy || unloaded) return;
    const handed = assistantSession.take();
    if (!handed) return;
    // Asked about a card: the view with that card is what the question is about.
    const focus = handed.focus ? (view ? `${view.label}, ${handed.focus}` : handed.focus) : undefined;
    if (setup.providers.some(p => p.ready)) void send(handed.question, null, focus);
    else setQuestion(handed.question);
  }, [session.pending, setup, busy, unloaded]); // eslint-disable-line react-hooks/exhaustive-deps
  // A conversation chosen elsewhere is loaded here; none means a new one. The session is read as it is now:
  // a question handed over just above has already begun a visit this render doesn't know of.
  useEffect(() => {
    const now = assistantSession.get();
    if (now.threadId === shown.current && now.visit === visit.current) {
      if (now.threadId && !messages.length) void load(now.threadId);
      return;
    }
    shown.current = now.threadId;
    visit.current = now.visit;
    // An answer still being written belongs to the conversation left; it is finished and kept there.
    stopper.current = null;
    setBusy(false);
    setWriting(null);
    setAnswered(false);
    setEditing(false);
    setFailure(null);
    setOpening(null);
    // The conversation left isn't shown while the next one opens: nothing of it can be edited or asked into the next.
    setMessages([]);
    if (now.threadId) void load(now.threadId);
  }, [threadId, session.visit]); // eslint-disable-line react-hooks/exhaustive-deps
  async function load(id: string) {
    const at = visit.current;
    setFailure(null);
    setOpening(id);
    let gone = false;
    const found = await getAssistantThread(id).catch((e: unknown) => {
      gone = (e as { status?: number })?.status === 404;
      return null;
    });
    if (shown.current !== id || visit.current !== at) return;
    if (found) {
      setMessages(found.messages);
      setOpening(null);
    } else if (gone) {
      // Deleted elsewhere: a new conversation instead.
      setOpening(null);
      nameThread(null);
    } else {
      // Not reached: it stays chosen, to be tried again.
      setFailure({ text: t('failure.load'), retry: { load: id } });
    }
  }
  // Braces matter: newer browsers return a promise from scrollIntoView, which must not be taken for a cleanup.
  // Only a conversation scrolls to its end; the welcome stays at its top.
  // Someone reading further up keeps their place; a small button says there is more below.
  useEffect(() => {
    if (!messages.length && !busy) return;
    if (following.current) {
      end.current?.scrollIntoView({ block: 'end' });
    } else {
      setBelow(true);
    }
  }, [messages, busy, draft]);

  /** The failed step once more: the conversation's opening, or the question (from the box, where it's back). */
  function retry() {
    const step = failure?.retry;
    if (!step) return;
    if ('load' in step) void load(step.load);
    // Begun or ended editing since: that question's step is no longer the one on screen.
    else if (step.edit !== editing) setFailure(null);
    else void send(step.fromBox ? question : step.question, step.again, step.focus, step.fromBox);
  }

  /** Ask a question, or with `again` have another provider answer the last one. */
  async function send(
    text = question,
    again: { provider: string } | null = null,
    focus?: string,
    // Whether the words are the question box's: a suggestion or follow-up leaves what's typed there as it is.
    fromBox = text === question,
  ) {
    const q = text.trim();
    // What it's about: a card asked about, else the view beside the panel (unless taken off).
    const asked = focus ?? about;
    // A saved conversation that couldn't be opened takes nothing more until it is: its history is unseen here.
    if ((!q && !again) || busy || unloaded) return;
    const provider = again?.provider ?? current?.id ?? null;
    // Answering again with the same provider keeps the first answer's model; another provider uses its own.
    const firstAnswer = again
      ? messages.slice(lastQuestion + 1).find(m => m.role === 'assistant' && m.provider === provider)
      : null;
    const model = again ? (firstAnswer?.model ?? null) : (currentModel ?? null);
    // Editing the last question replaces it and its answers: here once sent, on the server once answered; an error
    // puts them back.
    const edit = editing && !again && lastQuestion !== -1;
    const kept = messages;
    setEditing(false);
    following.current = true;
    setBelow(false);
    setBusy(true);
    setAnswered(false);
    setFailure(null);
    setWriting({ provider, model: model ?? ready.find(p => p.id === provider)?.model ?? null });
    if (!again) {
      if (fromBox) setQuestion('');
      setMessages(m => [
        ...(edit ? m.slice(0, lastQuestion) : m),
        { role: 'user', text: q, at: new Date().toISOString(), ...(asked ? { context: asked } : {}) },
      ]);
    }
    setDraft({ tools: [], text: '' });
    let written = '';
    const asking = assistantSession.startVisit();
    visit.current = asking;
    const here = () => mounted.current && visit.current === asking;
    const controller = new AbortController();
    stopper.current = controller;
    // A new conversation's id arrives first; it's only used if the answer is stopped (an error saves nothing).
    let started = threadId;
    const tools: string[] = [];
    try {
      const input = again
        ? { threadId, provider, model, currency, again: true }
        : {
            threadId,
            question: q,
            provider,
            model,
            currency,
            ...(edit ? { edit: true } : {}),
            ...(asked ? { context: asked } : {}),
          };
      const answer = await askAssistantStream(
        input,
        event => {
          if (event.type === 'thread') {
            started = event.threadId;
            return;
          }
          // A tool call starts a new turn: words written before it were thinking aloud, not the answer.
          if (event.type === 'tool') tools.push(event.name);
          written = event.type === 'tool' ? '' : written + event.delta;
          if (!here()) return;
          setDraft(d =>
            event.type === 'tool'
              ? { tools: [...d.tools, event.name], text: '' }
              : { ...d, text: d.text + event.delta },
          );
        },
        controller.signal,
      );
      assistantSession.threadsChanged();
      if (!here()) {
        // Another conversation is open: this one is read whole when it is opened. If nothing else was opened (the panel
        // was closed, or the list shown), or this one is open again, it is shown with its answer.
        const now = assistantSession.get();
        if (now.visit === asking || now.threadId === answer.threadId) assistantSession.setThread(answer.threadId);
        return;
      }
      nameThread(answer.threadId);
      setMessages(m => [...m, answer.reply]);
      setAnswered(true);
    } catch (e) {
      if (!here()) return;
      if (controller.signal.aborted) {
        // Stopped: the words so far stay, as the server keeps them.
        const at = new Date().toISOString();
        // The model this question went to, as the server saved it.
        const answeredBy = model ?? ready.find(p => p.id === provider)?.model;
        nameThread(started);
        setMessages(m => [
          ...m,
          {
            role: 'assistant',
            text: written.trim(),
            at,
            tools: [...new Set(tools)],
            ...(provider ? { provider } : {}),
            ...(answeredBy ? { model: answeredBy } : {}),
            ...(again ? { again: true } : {}),
            stopped: true,
          },
        ]);
        // The server saves the stopped answer as the request ends; the list catches up a moment later.
        setTimeout(() => assistantSession.threadsChanged(), 500);
      } else {
        const { code, detail } = (e ?? {}) as { code?: string; detail?: string };
        setFailure({
          text: failureText(t, code, detail, e instanceof Error ? e.message : t('failed')),
          retry: { question: q, again, focus, fromBox, edit: editing },
          settings: code === 'refused' || code === 'unreachable',
        });
        if (!again) {
          if (fromBox) setQuestion(q);
          setMessages(edit ? kept : m => m.slice(0, -1));
          if (edit) setEditing(true);
        }
      }
    } finally {
      if (here()) {
        stopper.current = null;
        setBusy(false);
        setWriting(null);
      }
    }
  }
  const stop = () => stopper.current?.abort();
  // While an answer is written, Escape anywhere in the assistant stops it first; pressed again it closes the panel.
  useEffect(() => {
    if (!busy) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('.dialog')) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest('.assistant-panel')) return;
      event.preventDefault();
      stopper.current?.abort();
    }
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [busy]);
  const ready = setup?.providers.filter(p => p.ready) ?? [];
  const active = setup?.providers.find(p => p.id === setup.active) ?? ready[0];
  // Format "provider|model" ("anthropic|claude-sonnet-5-6"); a provider alone means its saved model.
  const [chosenId, chosenModel] = (chosen ?? '').split('|');
  const current = ready.find(p => p.id === chosenId) ?? active;
  const currentModel = current && current.id === chosenId && chosenModel ? chosenModel : current?.model;
  const choose = (value: string) => {
    setChosen(value);
    saveChosen(value);
  };
  // Each provider's model list (the server caches them a while).
  const readyIds = ready.map(p => p.id).join(',');
  const ids = readyIds ? readyIds.split(',') : [];
  const models = useRead<Record<string, { id: string; name: string }[] | null>>(
    () =>
      Promise.all(
        ids.map(id =>
          getAiModels(id)
            .then(found => [id, listOf(found)] as const)
            .catch(() => [id, null] as const),
        ),
      ).then(found => Object.fromEntries(found)),
    [readyIds],
    () => {
      const kept: [string, { id: string; name: string }[] | null][] = [];
      for (const id of ids) {
        const listed = peek<AiModels>('assistant/models', { id });
        if (!listed) return null;
        kept.push([id, listOf(listed)]);
      }
      return Object.fromEntries(kept);
    },
  );
  const offers = models.data ?? {};
  // Each provider's saved model, and the one chosen for this device when it is another.
  const yours: [AiProvider, string][] = ready.flatMap(p => (p.model ? [[p, p.model] as [AiProvider, string]] : []));
  if (current && currentModel && !yours.some(([p, m]) => p.id === current.id && m === currentModel)) {
    yours.push([current, currentModel]);
  }
  const inYours = new Set(yours.map(([p, m]) => `${p.id}|${m}`));
  const providerLabel = (id?: string, model?: string) => {
    const known = setup?.providers.find(p => p.id === id);
    const name = known ? providerName(t, known) : (id ?? '');
    return model ? t('providerModel', { provider: name, model }) : name;
  };
  const lastQuestion = messages.map(m => m.role).lastIndexOf('user');
  const startEdit = () => {
    if (unloaded) return;
    setFailure(null);
    setEditing(true);
    setQuestion(messages[lastQuestion]?.text ?? '');
    box.current?.focus();
  };
  const cancelEdit = () => {
    setFailure(null);
    setEditing(false);
    setQuestion('');
  };
  // Another answer can be asked for while the conversation's last message is an answer.
  const lastAnswer = messages.length > 0 && messages.at(-1)?.role === 'assistant' ? messages.length - 1 : -1;
  // Messages in turns: a question alone, an answer alone, or several answers in a row to the same question.
  const turns: number[][] = [];
  messages.forEach((m, i) => {
    const last = turns.at(-1);
    if (m.role === 'assistant' && m.again && last && messages[last[0]].role === 'assistant') last.push(i);
    else turns.push([i]);
  });
  /** One message; answers carry their model, tools, copy, and on the last one, another model and next questions. */
  const renderMessage = (i: number) => {
    const m = messages[i];
    return m.role === 'user' ? (
      <div key={i} className={`assistant-message user${editing && i === lastQuestion ? ' editing' : ''}`}>
        <p>{m.text}</p>
        {m.context && <small className="assistant-about">{t('context.asked', { view: m.context })}</small>}
        {i === lastQuestion && !busy && !editing && threadId && (
          <button
            type="button"
            className="icon-btn assistant-edit"
            aria-label={t('editQuestion')}
            title={t('editQuestion')}
            onClick={startEdit}
          >
            <Pencil size={13} />
          </button>
        )}
      </div>
    ) : (
      <div key={i} className={`assistant-message assistant${m.again ? ' again' : ''}`}>
        <span className="assistant-avatar" aria-hidden="true">
          <Sparkles size={14} />
        </span>
        <div className="assistant-body">
          {/* A second answer to compare says whose it is up front; an only answer says it quietly, at its foot. */}
          {m.provider && m.again && (
            <span className="assistant-from">{t('alsoFrom', { name: providerLabel(m.provider, m.model) })}</span>
          )}
          {m.text || !m.stopped ? (
            <Answer text={m.text} stopped={m.stopped} />
          ) : (
            <p className="muted">{t('stoppedEarly')}</p>
          )}
          {m.proposals && m.proposals.length > 0 && threadId && (
            <Proposals
              threadId={threadId}
              decisions={decisions}
              onDecided={() => setDecisions(n => n + 1)}
              proposals={m.proposals}
              onChange={next =>
                setMessages(list =>
                  list.map((x, j) =>
                    j === i ? { ...x, proposals: x.proposals?.map(p => (p.id === next.id ? next : p)) } : x,
                  ),
                )
              }
            />
          )}
          <div className="assistant-meta">
            {/* Whose answer and what it looked at, as one quiet line. */}
            {((m.provider && !m.again) || (m.tools && m.tools.length > 0)) && (
              <small
                className="muted assistant-byline"
                title={m.provider && !m.again ? providerLabel(m.provider, m.model) : undefined}
              >
                {[
                  // The model is enough here; its provider is in the tooltip and under the question box.
                  m.provider && !m.again ? (m.model ?? providerLabel(m.provider)) : '',
                  m.tools && m.tools.length > 0
                    ? t('usedTools', { tools: m.tools.map(name => toolName(t, name)).join(', ') })
                    : '',
                ]
                  .filter(Boolean)
                  .map((part, n) => (n ? continued(part) : part))
                  .join(', ')}
              </small>
            )}
            {m.receipts && m.receipts.length > 0 && <CheckButton receipts={m.receipts} />}
            {m.stopped && <small className="assistant-stopped">{t('stopped')}</small>}
            {m.text && <CopyButton text={m.text} />}
            {m.text && canSpeak() && (
              <button
                type="button"
                className="icon-btn assistant-copy"
                aria-label={speaking === m.at ? t('voice.silence') : t('voice.readAloud')}
                title={speaking === m.at ? t('voice.silence') : t('voice.readAloud')}
                aria-pressed={speaking === m.at}
                onClick={() => (speaking === m.at ? silence() : speak(m.at, speakable(m.text, say)))}
              >
                {speaking === m.at ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
            )}
            {i === lastAnswer && !busy && !editing && threadId && ready.length > 0 && (
              <AskAnother providers={ready} onPick={id => void send('', { provider: id })} />
            )}
          </div>
          {i === lastAnswer && !busy && !editing && m.followups && m.followups.length > 0 && (
            <div className="assistant-followups" role="group" aria-label={t('followups')}>
              {m.followups.map(f => (
                <button key={f} type="button" className="assistant-followup" onClick={() => void send(f)}>
                  <CornerDownRight size={13} aria-hidden />
                  <span>{f}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };
  return (
    <>
      {/* The conversation reads as a log, not announced as it streams; what it is doing is said once, below. */}
      <div
        ref={log}
        tabIndex={-1}
        className="assistant-scroll"
        role="log"
        aria-live="off"
        aria-label={t('transcript')}
        onScroll={event => {
          const el = event.currentTarget;
          following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
          if (following.current) setBelow(false);
        }}
      >
        {!messages.length && !busy && !unloaded && (
          <div className="assistant-welcome compact">
            <span className="assistant-avatar large" aria-hidden="true">
              <Sparkles size={22} />
            </span>
            <h2>{t('welcome')}</h2>
            <p className="muted">{t('intro')}</p>
            <Suggestions view={view} onPick={example => void send(example)} />
          </div>
        )}
        {covered && (messages.length > 0 || busy) ? (
          <p className="assistant-covered">
            <EyeOff size={16} aria-hidden />
            <span>{t('covered')}</span>
            <button
              ref={coverButton}
              type="button"
              className="text-button"
              onClick={() => setRevealedFor(threadId ?? '')}
            >
              {t('showConversation')}
            </button>
          </p>
        ) : (
          <>
            {turns.map(turn =>
              turn.length === 1 ? (
                renderMessage(turn[0])
              ) : (
                // Several answers to one question sit side by side on wide screens, to compare.
                <div
                  key={turn[0]}
                  className="assistant-compare"
                  role="group"
                  aria-label={t('compare', { count: turn.length })}
                >
                  {turn.map(renderMessage)}
                </div>
              ),
            )}
            {busy && (
              <div className="assistant-message assistant writing">
                <span className="assistant-avatar" aria-hidden="true">
                  <Sparkles size={14} />
                </span>
                <div className="assistant-body">
                  {writing && (
                    <span className="assistant-from">
                      {providerLabel(writing.provider ?? undefined, writing.model ?? undefined)}
                    </span>
                  )}
                  {draft.text ? (
                    <Answer text={draft.text} />
                  ) : (
                    <p className="assistant-thinking">
                      <span className="assistant-dots" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                      </span>
                      {lookingAt(t, [...new Set(draft.tools)])}
                    </p>
                  )}
                </div>
              </div>
            )}
          </>
        )}
        <div ref={end} />
      </div>
      {below && (
        <button type="button" className="assistant-below" onClick={toEnd}>
          <ArrowDown size={14} aria-hidden /> {t('newBelow')}
        </button>
      )}
      <p className="sr-only" role="status">
        {busy ? lookingAt(t, [...new Set(draft.tools)]) : answered ? t('answerReady') : ''}
      </p>
      <div className="assistant-compose">
        {failure && (
          <div className="alert error assistant-failure" role="alert">
            <p>{failure.text}</p>
            <div className="assistant-failure-actions">
              <Button size="sm" onClick={retry}>
                <RotateCcw size={14} aria-hidden /> {t('failure.retry')}
              </Button>
              {failure.settings && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    assistantSession.setOpen(false);
                    navigate('settings', 'assistant');
                  }}
                >
                  {t('failure.settings')}
                </Button>
              )}
            </div>
          </div>
        )}
        {listen.error && (
          <p className="alert error" role="alert">
            {t(
              listen.error === 'insecure-context'
                ? 'voice.insecure'
                : listen.error === 'service-not-allowed' || listen.error === 'unavailable'
                  ? 'voice.serviceUnavailable'
                  : listen.error === 'not-allowed'
                    ? 'voice.blocked'
                    : listen.error === 'no-speech'
                      ? 'voice.noSpeech'
                      : 'voice.failed',
            )}
          </p>
        )}
        {listen.listening && (
          <p className="assistant-listening" role="status">
            <span className="assistant-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            {t('voice.listening')}
          </p>
        )}
        {editing && (
          <p className="assistant-editing" role="status">
            <Pencil size={13} aria-hidden />
            <span>{t('editingQuestion')}</span>
            <button type="button" className="text-button" onClick={cancelEdit}>
              {t('cancelEdit')}
            </button>
          </p>
        )}
        {about && (
          <p className="assistant-context">
            <Eye size={13} aria-hidden />
            <span>{t('context.about', { view: about })}</span>
            <button
              type="button"
              className="icon-btn"
              aria-label={t('context.drop', { view: about })}
              title={t('context.drop', { view: about })}
              onClick={() => setDropped(about)}
            >
              <X size={13} />
            </button>
          </p>
        )}
        {/* Taken off, it can be put back: a quiet chip saying what would be added. */}
        {!about && view && dropped === view.label && (
          <p className="assistant-context off">
            <button type="button" className="text-button" onClick={() => setDropped(null)}>
              <Plus size={13} aria-hidden /> {t('context.add', { view: view.label })}
            </button>
          </p>
        )}
        <form
          className="assistant-ask"
          onSubmit={e => {
            e.preventDefault();
            void send();
          }}
        >
          <textarea
            ref={box}
            aria-label={t('question')}
            title={onScreenKeys ? undefined : t('enterHint')}
            enterKeyHint={onScreenKeys ? 'enter' : 'send'}
            placeholder={t('placeholderShort')}
            value={question}
            rows={1}
            onChange={e => setQuestion(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape' && busy) {
                e.preventDefault();
                stop();
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !onScreenKeys) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div className="assistant-tools">
            {canListen() && !busy && (
              <button
                type="button"
                className={`icon-btn assistant-mic${listen.listening ? ' listening' : ''}`}
                aria-label={listen.listening ? t('voice.stopListening') : t('voice.speak')}
                title={listen.listening ? t('voice.stopListening') : t('voice.speak')}
                aria-pressed={listen.listening}
                onClick={() => (listen.listening ? listen.stop() : startListening())}
              >
                <Mic size={17} />
              </button>
            )}
            {busy ? (
              <button
                className="assistant-send stop"
                type="button"
                onClick={stop}
                aria-label={t('stop')}
                title={t('stop')}
              >
                <Square size={14} fill="currentColor" />
              </button>
            ) : (
              <button
                className="assistant-send"
                type="submit"
                disabled={!question.trim()}
                aria-label={t('ask')}
                title={t('ask')}
              >
                <ArrowUp size={18} />
              </button>
            )}
          </div>
        </form>
        {/* Where a question goes and which model answers it, together under the box. */}
        <div className="assistant-foot">
          {current && (
            <small className="muted assistant-privacy" title={t('privacy', { provider: providerName(t, current) })}>
              <ShieldCheck size={12} aria-hidden /> {t('privacyShort', { provider: providerName(t, current) })}
            </small>
          )}
          {current && (
            <label className="assistant-model">
              <span className="sr-only">{t('model')}</span>
              <select
                value={`${current.id}|${currentModel ?? ''}`}
                onChange={e => {
                  if (e.target.value !== SET_UP) return choose(e.target.value);
                  assistantSession.setOpen(false);
                  navigate('settings', 'assistant');
                }}
              >
                {/* The models set up (and the one chosen) first; then the rest each provider offers. */}
                <optgroup label={t('modelsYours')}>
                  {yours.map(([p, m]) => (
                    <option key={`${p.id}|${m}`} value={`${p.id}|${m}`} title={providerLabel(p.id, m)}>
                      {/* With more than one provider, each says where the question goes. */}
                      {ready.length === 1 ? m : providerLabel(p.id, m)}
                    </option>
                  ))}
                </optgroup>
                {ready.map(p => {
                  const rest = (offers[p.id] ?? []).filter(m => !inYours.has(`${p.id}|${m.id}`));
                  if (!rest.length && offers[p.id] !== null) return null;
                  return (
                    <optgroup key={p.id} label={providerName(t, p)}>
                      {rest.map(m => (
                        <option key={m.id} value={`${p.id}|${m.id}`} title={providerLabel(p.id, m.id)}>
                          {m.id}
                        </option>
                      ))}
                      {offers[p.id] === null && <option disabled>{t('modelsUnlisted')}</option>}
                    </optgroup>
                  );
                })}
                <option value={SET_UP}>{t('addModel')}</option>
              </select>
              <ChevronDown size={14} aria-hidden />
            </label>
          )}
        </div>
      </div>
      {voiceNotice && (
        <Dialog title={t('voice.noticeTitle')} onClose={() => setVoiceNotice(false)}>
          <div className="assistant-voice-notice">
            <p>{t('voice.notice')}</p>
            <p className="muted">{t('voice.noticeKept')}</p>
          </div>
          <div className="form-actions">
            <Button variant="secondary" onClick={() => setVoiceNotice(false)}>
              {t('voice.notNow')}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                agreeToVoice();
                setVoiceNotice(false);
                typedBefore.current = question;
                silence();
                listen.start();
              }}
            >
              {t('voice.agree')}
            </Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

/** Touch only, with no mouse or trackpad: followed as one is attached or taken away. */
function useOnScreenKeys() {
  return useSyncExternalStore(
    notify => {
      const queries = [window.matchMedia('(pointer: coarse)'), window.matchMedia('(any-pointer: fine)')];
      for (const q of queries) q.addEventListener('change', notify);
      return () => {
        for (const q of queries) q.removeEventListener('change', notify);
      };
    },
    () => window.matchMedia('(pointer: coarse)').matches && !window.matchMedia('(any-pointer: fine)').matches,
  );
}

/** A failed question in the person's language: by its code where the server gave one, else the server's words. */
function failureText(
  t: TFunction<'assistant'>,
  code: string | undefined,
  detail: string | undefined,
  fallback: string,
) {
  if (code === 'refused') return t('failure.refused');
  if (code === 'rate-limited') return t('failure.rateLimited');
  if (code === 'unreachable') return t('failure.unreachable');
  if (code === 'timeout') return t('failure.timeout');
  if (code === 'busy') return t('failure.busy');
  if (code === 'provider') return detail ? t('failure.provider', { detail }) : t('failure.providerBlank');
  return fallback;
}

/** What the answer is being worked out from: the first two sources by name, then how many more. */
function lookingAt(t: TFunction<'assistant'>, tools: string[]) {
  if (!tools.length) return t('thinking');
  const names = tools.map(name => toolName(t, name));
  if (names.length <= 2) return t('looking', { tools: names.join(', ') });
  return t('lookingMore', { tools: names.slice(0, 2).join(', '), count: names.length - 2 });
}
const EXAMPLE_ICONS = [TrendingUp, Wallet, PieChart, Target];
const SET_UP = '__set-up__';
const CHOSEN_KEY = 'olvos-assistant-provider';
/** The provider picked for questions on this device; only a convenience, so it may be missing. */
function readChosen(): string | null {
  try {
    return localStorage.getItem(CHOSEN_KEY); // convention: allow storage
  } catch {
    return null;
  }
}
/** A model list that couldn't be read (the request failed, or the provider didn't answer) is null, so the picker can say
 * so rather than look empty. */
const listOf = (found: AiModels) => (found.reason && !found.models.length ? null : found.models);

function saveChosen(id: string) {
  try {
    localStorage.setItem(CHOSEN_KEY, id); // convention: allow storage
  } catch {
    // Private windows and blocked storage: the default provider answers next time.
  }
}

/** Have another provider (or the same one) answer the last question again, to compare answers. */
function AskAnother({ providers, onPick }: { providers: AiProvider[]; onPick: (id: string) => void }) {
  const { t } = useTranslation('assistant');
  // With one model there is nothing to choose: the same model answers again.
  if (providers.length === 1) {
    return (
      <button type="button" className="assistant-another" onClick={() => onPick(providers[0].id)}>
        <Repeat size={13} aria-hidden /> {t('answerAgain')}
      </button>
    );
  }
  return (
    <label className="assistant-another">
      <Repeat size={13} aria-hidden />
      <select aria-label={t('askAnother')} value="" onChange={e => e.target.value && onPick(e.target.value)}>
        <option value="">{t('askAnother')}</option>
        {providers.map(p => (
          <option key={p.id} value={p.id}>
            {t('answerWith', {
              name: p.model ? t('providerModel', { provider: providerName(t, p), model: p.model }) : providerName(t, p),
            })}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Opens what an answer read, to check its figures against. */
function CheckButton({ receipts }: { receipts: AssistantReceipt[] }) {
  const { t } = useTranslation('assistant');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <ListChecks size={14} aria-hidden /> {t('check.title')}
      </Button>
      {open && <CheckFigures receipts={receipts} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Copies an answer's text, and says so for a moment. */
function CopyButton({ text }: { text: string }) {
  const { t } = useTranslation('assistant');
  const { copied: isCopied, failed, copy } = useCopy(1500);
  const copied = isCopied(text);
  return (
    <>
      <button
        type="button"
        className="icon-btn assistant-copy"
        aria-label={copied ? t('copied') : t('copy')}
        title={copied ? t('copied') : t('copy')}
        onClick={() => void copy(text)}
      >
        {copied ? <Check size={14} /> : <Copy size={14} />}
      </button>
      {failed && (
        <span className="form-error" role="alert">
          {failed}
        </span>
      )}
    </>
  );
}

/**
 * The first questions to ask: about the page in view, or the general ones, and only about what the workspace holds
 * (read here while the conversation is empty; goals from the copy kept in memory when there is one).
 */
function Suggestions({ view, onPick }: { view: ViewContext | null; onPick: (question: string) => void }) {
  const { t } = useTranslation('assistant');
  const { workspace, revision } = useData();
  const goals = useRead(
    () => getGoals().then(data => data.goals.length > 0),
    [],
    () => {
      const kept = peek<{ goals: unknown[] }>('goals', {});
      return kept ? kept.goals.length > 0 : null;
    },
    [revision],
  );
  const accounts = workspace?.accounts ?? [];
  const have: Have = {
    holdings: accounts.some(a => a.kind === 'Investments' || a.kind === 'Crypto'),
    spending: Boolean(workspace?.transactionCount),
    goals: goals.data === true,
    debts: accounts.some(a => a.kind === 'Debt'),
  };
  // Overview and planning take the picked questions whatever is open on them; accounts only when none is.
  const general =
    !view || view.kind === 'overview' || view.kind === 'planning' || (view.kind === 'assets' && !view.name);
  const examples = general
    ? suggestionKeys(view ? (view.kind as 'overview' | 'planning' | 'assets') : 'general', have).map(key =>
        t(`suggest.${key}`),
      )
    : (t(`context.examples.${(view.name ? `${view.kind}Named` : view.kind) as 'investments'}`, {
        returnObjects: true,
        name: view.name ?? '',
      }) as unknown as string[]);
  return (
    <div className="assistant-examples">
      {examples.map((example, i) => {
        const Icon = EXAMPLE_ICONS[i % EXAMPLE_ICONS.length];
        return (
          <button key={example} className="assistant-example" onClick={() => onPick(example)}>
            <Icon size={16} aria-hidden />
            <span>{example}</span>
          </button>
        );
      })}
    </div>
  );
}
