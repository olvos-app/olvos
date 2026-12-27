// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Copying a text (a code, a link, a key): it says "copied" only once it was. The clipboard isn't there on a plain http
// address, such as a server at home, so a copy that can't be made says to select the text instead.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

/** `keep`: how long a text counts as copied, in milliseconds; without it, until another is. */
export function useCopy(keep?: number) {
  const { t } = useTranslation('common');
  const [last, setLast] = useState<string | null>(null);
  const [failed, setFailed] = useState('');
  async function copy(text: string) {
    let done = false;
    try {
      await navigator.clipboard.writeText(text);
      done = true;
    } catch {
      // Said below: there is no clipboard, or the browser refused.
    }
    setLast(done ? text : null);
    setFailed(done ? '' : t('errors.notCopied'));
    if (done && keep) window.setTimeout(() => setLast(null), keep);
    return done;
  }
  return { copied: (text: string) => last === text, failed, copy };
}
