// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
export async function closeTestContext(context, timeout = 5000) {
  let timer;
  let phase = 'route removal';
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Browser context cleanup exceeded ${timeout}ms during ${phase}.`)),
      timeout,
    );
  });
  try {
    try {
      await Promise.race([
        Promise.all([
          ...context.pages().map(page => page.unrouteAll({ behavior: 'ignoreErrors' })),
          context.unrouteAll({ behavior: 'ignoreErrors' }),
        ]),
        deadline,
      ]);
    } finally {
      phase = 'context.close';
      await Promise.race([
        context.close({ reason: 'Browser test finished; cancel requests and live streams.' }),
        deadline,
      ]);
    }
  } finally {
    clearTimeout(timer);
  }
}
