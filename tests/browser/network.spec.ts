// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The suite's own promise: a page can't reach any address but the test server.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { expect, test } from './clock';

test('a request to another address never leaves the browser', async ({ page, otherBrowser }) => {
  const reached: string[] = [];
  const listener = createServer((request, response) => {
    reached.push(request.url ?? '');
    response.end('reached');
  });
  await new Promise<void>(resolve => listener.listen(0, '127.0.0.1', resolve));
  try {
    // A name every browser may look up, but not the test server's address.
    const address = `http://elsewhere.localhost:${(listener.address() as AddressInfo).port}/`;
    const other = await (await otherBrowser()).newPage();
    for (const tab of [page, other]) await expect(tab.goto(address)).rejects.toThrow();
    expect(reached).toEqual([]);
  } finally {
    listener.close();
  }
});
