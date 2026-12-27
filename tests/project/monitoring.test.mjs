// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The Grafana dashboard asks for metrics the server has.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const KNOWN = [
  'olvos_build_info',
  'olvos_uptime_seconds',
  'olvos_sources_connected',
  'olvos_database_bytes',
  'olvos_memory_rss_bytes',
  'olvos_background_failures_total',
  'olvos_http_requests_total',
  'olvos_http_request_duration_seconds_bucket',
  'olvos_source_syncs_total',
  'olvos_source_last_sync_timestamp_seconds',
];

test('the Grafana dashboard asks only for metrics the server exports', () => {
  const dashboard = JSON.parse(
    readFileSync(new URL('../../deploy/monitoring/grafana-dashboard.json', import.meta.url), 'utf8'),
  );
  assert.equal(dashboard.uid, 'olvos');
  const exprs = dashboard.panels.flatMap(p => p.targets.map(t => t.expr));
  assert.ok(exprs.length >= 10);
  const source =
    readFileSync(new URL('../../server/operations/metrics.mjs', import.meta.url), 'utf8') +
    readFileSync(new URL('../../server/http/handler.mjs', import.meta.url), 'utf8');
  for (const name of new Set(exprs.flatMap(e => e.match(/olvos_[a-z_]+/g) ?? []))) {
    assert.ok(KNOWN.includes(name), `${name} is listed`);
    assert.ok(source.includes(name.replace(/_bucket$/, '')), `${name} is exported`);
  }
  // Panels don't overlap on the grid.
  const cells = new Set();
  for (const { gridPos: g } of dashboard.panels) {
    for (let x = g.x; x < g.x + g.w; x++) {
      for (let y = g.y; y < g.y + g.h; y++) {
        assert.ok(!cells.has(`${x},${y}`), `overlap at ${x},${y}`);
        cells.add(`${x},${y}`);
      }
    }
  }
});
