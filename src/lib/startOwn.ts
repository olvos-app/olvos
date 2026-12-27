// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Asks the shell to open "Start with my own data" from anywhere, such as a sheet the sample can't save into.

const listeners = new Set<() => void>();

/** Opens "Start with my own data" (the shell listens). */
export function requestStartOwn() {
  for (const listener of listeners) listener();
}

/** Called when something asks for "Start with my own data"; returns the way to stop listening. */
export function onStartOwn(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
