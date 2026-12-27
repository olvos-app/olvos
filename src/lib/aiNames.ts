// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Names the server sends in English, shown in the page's language: a provider's name (brands stay as they are) and a
// read tool's name (net_worth → Net worth).
import type { TFunction } from 'i18next';

export const providerName = (t: TFunction<'assistant'>, provider: { id: string; name: string }) =>
  t(`providerNames.${provider.id}` as 'providerNames.ollama', { defaultValue: provider.name });

export function toolName(t: TFunction<'assistant'>, name: string) {
  const words = name.replace(/_/g, ' ');
  return t(`toolNames.${name}` as 'toolNames.net_worth', {
    defaultValue: words.charAt(0).toUpperCase() + words.slice(1),
  });
}
