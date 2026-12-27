// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Calls into the phone app's shell (Capacitor plugins under mobile/); a browser has none.
import { APP } from './server';

export type NativeCall = (
  plugin: string,
  method: string,
  options?: Record<string, unknown>,
) => Promise<Record<string, unknown>>;

/** The shell's call, or undefined in a browser. */
export const native = (): NativeCall | undefined =>
  APP ? (window as unknown as { Capacitor?: { nativePromise?: NativeCall } }).Capacitor?.nativePromise : undefined;
