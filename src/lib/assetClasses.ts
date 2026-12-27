// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Asset classes are data (shared/investments/assets.mjs keys such as Stock or ETF); their names are interface text, in the common
// catalogue under assetClasses. A class Olvos doesn't know shows as its source wrote it.
import { ASSET_CLASSES } from '../../shared/investments/assets.mjs';
import { i18n } from '../i18n';

export function assetClassName(code: string) {
  return Object.hasOwn(ASSET_CLASSES, code) ? i18n.t(`assetClasses.${code as keyof typeof ASSET_CLASSES}`) : code;
}
