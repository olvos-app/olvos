// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Browser speech recognition and synthesis, nothing kept by Olvos. Where recognition runs depends on the browser,
// hence the notice first.
import { useEffect, useRef, useState } from 'react';

import { parseAnswerFigure } from './answerChart.mjs';
import { APP } from './server';

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type RecognitionClass = new () => Recognition;

const recognitionClass = (): RecognitionClass | null => {
  const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};
// The phone app's web view names speech recognition but never hears anything; the phone keyboard's own dictation works.
export const canListen = () =>
  !APP && typeof window !== 'undefined' && (!window.isSecureContext || recognitionClass() !== null);
export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

const AGREED_KEY = 'olvos-voice-agreed';
/** Whether the person agreed, on this device, to the notice about where speech recognition runs. */
export function voiceAgreed(): boolean {
  try {
    return localStorage.getItem(AGREED_KEY) === '1'; // convention: allow storage
  } catch {
    return false;
  }
}
export function agreeToVoice() {
  try {
    localStorage.setItem(AGREED_KEY, '1'); // convention: allow storage
  } catch {
    // Blocked storage: the notice is shown again next time, which is the safe side.
  }
}

/**
 * Listen once: words as they're heard go to `onText` (the whole phrase so far), and listening ends by itself after a
 * pause, or with `stop`. `error` names what went wrong in the browser's own terms (not-allowed, no-speech, network).
 */
export function useListening(lang: string, onText: (text: string, final: boolean) => void) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useRef<Recognition | null>(null);
  const handler = useRef(onText);
  handler.current = onText;
  useEffect(() => () => current.current?.abort(), []);
  function start() {
    if (current.current) return;
    setError(null);
    if (!window.isSecureContext) {
      setError('insecure-context');
      return;
    }
    const Class = recognitionClass();
    if (!Class) {
      setError('unavailable');
      return;
    }
    let recognition: Recognition;
    try {
      recognition = new Class();
    } catch (reason) {
      setError(reason instanceof DOMException && reason.name === 'NotAllowedError' ? 'not-allowed' : 'failed');
      return;
    }
    recognition.lang = lang;
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.onresult = event => {
      const results = Array.from(event.results);
      handler.current(
        results.map(r => r[0]?.transcript ?? '').join(''),
        results.every(r => r.isFinal),
      );
    };
    recognition.onerror = event => setError(event.error === 'aborted' ? null : event.error);
    recognition.onend = () => {
      current.current = null;
      setListening(false);
    };
    setError(null);
    current.current = recognition;
    setListening(true);
    try {
      recognition.start();
    } catch (reason) {
      current.current = null;
      setListening(false);
      setError(reason instanceof DOMException && reason.name === 'NotAllowedError' ? 'not-allowed' : 'failed');
    }
  }
  const stop = () => current.current?.stop();
  return { listening, error, start, stop };
}

/** Reads text aloud on the device; `speaking` names what is being read, so its button can stop it. */
export function useSpeaking(lang: string) {
  const [speaking, setSpeaking] = useState<string | null>(null);
  useEffect(() => () => window.speechSynthesis?.cancel(), []);
  function speak(id: string, text: string) {
    if (!canSpeak()) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = lang;
    utterance.onend = () => setSpeaking(s => (s === id ? null : s));
    utterance.onerror = () => setSpeaking(s => (s === id ? null : s));
    setSpeaking(id);
    window.speechSynthesis.speak(utterance);
  }
  const silence = () => {
    window.speechSynthesis?.cancel();
    setSpeaking(null);
  };
  return { speaking, speak, silence };
}

type AnswerFigure = NonNullable<ReturnType<typeof parseAnswerFigure>>;

/**
 * An answer as words to say: tables, charts and code are skipped, list marks and bold dropped. A headline figure is
 * said in full by `say` (its amount, date, change and what it leaves out).
 */
export function speakable(
  answer: string,
  say: (figure: AnswerFigure) => string = f => `${f.label}: ${f.value} ${f.unit}.`,
): string {
  const out: string[] = [];
  let fence: string | null = null;
  let body: string[] = [];
  for (const line of answer.split('\n')) {
    if (/^\s*```/.test(line)) {
      if (fence === null) {
        fence = line.trim().slice(3).trim().toLowerCase();
        body = [];
      } else {
        const figure = fence === 'figure' ? parseAnswerFigure(body.join('\n')) : null;
        if (figure) out.push(say(figure));
        fence = null;
      }
      continue;
    }
    if (fence !== null) {
      body.push(line);
      continue;
    }
    if (/^\s*\|/.test(line)) continue;
    out.push(line.replace(/^\s*(?:[-*]|#{1,4})\s+/, '').replace(/\*\*/g, ''));
  }
  return out.join(' ').replace(/\s+/g, ' ').trim();
}

/** What was said, as a search: the words around a command ("open", "show me", "my", "please") left out. */
export function spokenSearch(words: string): string {
  const cleaned = words
    .toLowerCase()
    .replace(/[.!?]+$/g, '')
    .replace(
      /^(?:please\s+)?(?:(?:can you|could you)\s+)?(?:open|show(?: me)?|go to|take me to|find|search(?: for)?)\s+/,
      '',
    )
    .replace(/\b(?:the|my|please)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || words.trim();
}
