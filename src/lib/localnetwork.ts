// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// From Android 17 the phone app needs the person's permission to reach a server on a local network; native side in
// LocalNetworkPlugin.java under mobile/. An iPhone asks by itself, and a browser needs nothing.
import { native } from './native';

/** Asks for it when `address` is a local one. True when the phone blocks that address. */
export async function localNetworkBlocked(address: string): Promise<boolean> {
  const call = native();
  if (!call) return false;
  try {
    return (await call('LocalNetwork', 'allow', { host: new URL(address).hostname })).blocked === true;
  } catch {
    // An iPhone, or a shell without the plugin: connecting says what is wrong.
    return false;
  }
}
