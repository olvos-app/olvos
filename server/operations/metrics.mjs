// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Prometheus metrics, off unless a token is set. They describe the server, never the money in it: no amounts, balances,
// account names, merchants or counts of anything personal. Nothing here leaves the machine unless you scrape it.
import { createHash, timingSafeEqual } from 'node:crypto';

const BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
const label = value => String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ');
const labels = pairs => {
  const text = Object.entries(pairs)
    .map(([k, v]) => `${k}="${label(v)}"`)
    .join(',');
  return text ? `{${text}}` : '';
};
const digest = text => createHash('sha256').update(String(text)).digest();

/** Does this request carry the metrics token? Compared in constant time, and over hashes so length doesn't show. */
export function metricsAllowed(token, header) {
  if (!token) return false;
  const given = /^Bearer\s+(\S.*)$/i.exec(header ?? '')?.[1];
  return !!given && timingSafeEqual(digest(given), digest(token));
}

export function createMetrics({ version = 'unknown', now = () => Date.now(), started = now() } = {}) {
  const requests = new Map();
  const durations = new Map();
  const syncs = new Map();
  const lastSync = new Map();
  let failures = 0;
  const add = (map, key, by = 1) => map.set(key, (map.get(key) ?? 0) + by);
  return {
    /** One finished request. `route` is the fixed route pattern, so no value from a request becomes a label. */
    request({ method, route, status, seconds }) {
      add(requests, JSON.stringify({ method, route, status }));
      const key = JSON.stringify({ route });
      const row = durations.get(key) ?? { count: 0, sum: 0, buckets: BUCKETS.map(() => 0) };
      row.count += 1;
      row.sum += seconds;
      BUCKETS.forEach((limit, i) => {
        if (seconds <= limit) row.buckets[i] += 1;
      });
      durations.set(key, row);
    },
    sync({ provider, result }) {
      add(syncs, JSON.stringify({ provider, result }));
      if (result === 'synced') lastSync.set(provider, now() / 1000);
    },
    backgroundFailure() {
      failures += 1;
    },
    /** The Prometheus text format, with whatever the caller measures at scrape time in `gauges`. */
    render(gauges = {}) {
      const out = [];
      const metric = (name, type, help, rows) => {
        out.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`, ...rows);
      };
      metric('olvos_build_info', 'gauge', 'Version running; always 1.', [`olvos_build_info${labels({ version })} 1`]);
      metric('olvos_uptime_seconds', 'gauge', 'Seconds since the server started.', [
        `olvos_uptime_seconds ${Math.round((now() - started) / 1000)}`,
      ]);
      metric(
        'olvos_http_requests_total',
        'counter',
        'Requests handled, by route pattern and status.',
        [...requests].map(([key, value]) => `olvos_http_requests_total${labels(JSON.parse(key))} ${value}`),
      );
      metric(
        'olvos_http_request_duration_seconds',
        'histogram',
        'Request duration by route pattern.',
        [...durations].flatMap(([key, row]) => {
          const { route } = JSON.parse(key);
          return [
            ...BUCKETS.map(
              (limit, i) =>
                `olvos_http_request_duration_seconds_bucket${labels({ route, le: limit })} ${row.buckets[i]}`,
            ),
            `olvos_http_request_duration_seconds_bucket${labels({ route, le: '+Inf' })} ${row.count}`,
            `olvos_http_request_duration_seconds_sum${labels({ route })} ${row.sum.toFixed(6)}`,
            `olvos_http_request_duration_seconds_count${labels({ route })} ${row.count}`,
          ];
        }),
      );
      metric(
        'olvos_source_syncs_total',
        'counter',
        'Background syncs, by provider and result.',
        [...syncs].map(([key, value]) => `olvos_source_syncs_total${labels(JSON.parse(key))} ${value}`),
      );
      metric(
        'olvos_source_last_sync_timestamp_seconds',
        'gauge',
        'When a provider last synced successfully.',
        [...lastSync].map(
          ([provider, value]) => `olvos_source_last_sync_timestamp_seconds${labels({ provider })} ${Math.round(value)}`,
        ),
      );
      metric('olvos_background_failures_total', 'counter', 'Failed background tasks such as price updates.', [
        `olvos_background_failures_total ${failures}`,
      ]);
      for (const [name, { help, value }] of Object.entries(gauges)) metric(name, 'gauge', help, [`${name} ${value}`]);
      return `${out.join('\n')}\n`;
    },
  };
}
