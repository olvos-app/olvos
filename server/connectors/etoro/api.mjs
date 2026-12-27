// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Authenticated GET requests to the eToro public API (read-only keys).
import { randomUUID } from 'node:crypto';

import { readText } from '../../lib/http.mjs';
import { ConnectorError } from '../sdk.mjs';
export async function getEtoro(path, { credentials, fetchImpl = fetch }) {
  let response;
  try {
    response = await fetchImpl(`https://public-api.etoro.com/api/v1${path}`, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: {
        Accept: 'application/json',
        'x-api-key': credentials.apiKey,
        'x-user-key': credentials.userKey,
        'x-request-id': randomUUID(),
      },
    });
  } catch {
    throw new ConnectorError('network', 'Could not reach eToro. Check your connection and try again.');
  }
  if (!response.ok) {
    const messages = {
      401: ['authentication', 'eToro rejected the keys. Check that both belong to the same Real, Read-only key pair.'],
      403: ['permission', 'eToro denied access. Check Read permissions, key expiry and IP restrictions.'],
      429: ['rate_limit', 'eToro is limiting requests. Wait at least a minute before refreshing.'],
    };
    const [code, message] = messages[response.status] || [
      'provider',
      `eToro could not return this data (HTTP ${response.status}).`,
    ];
    throw new ConnectorError(code, message, undefined, { passing: response.status >= 500 || undefined });
  }
  try {
    return JSON.parse(await readText(response, 8_000_000));
  } catch {
    throw new ConnectorError('invalid_response', 'eToro returned an unsupported data response. Nothing was imported.');
  }
}
