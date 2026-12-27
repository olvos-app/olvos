// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Charts in an assistant answer are drawn only when well formed and true; anything else stays text.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { chartPartial, parseAnswerChart, parseAnswerFigure } from '../../src/lib/answerChart.mjs';

test('a well-formed chart is kept, trimmed to what can be drawn', () => {
  const chart = parseAnswerChart(
    JSON.stringify({
      type: 'line',
      title: 'Net worth',
      unit: 'EUR',
      labels: ['2026-08', '2026-09', '2026-10'],
      series: [{ name: 'Net worth', values: [1000, null, 1200] }],
    }),
  );
  assert.deepEqual(chart, {
    type: 'line',
    title: 'Net worth',
    unit: 'EUR',
    labels: ['2026-08', '2026-09', '2026-10'],
    series: [{ name: 'Net worth', values: [1000, null, 1200] }],
  });
  const share = parseAnswerChart(
    JSON.stringify({
      type: 'share',
      labels: ['Rent', 'Food'],
      series: [
        { name: 'Spent', values: [900, 300] },
        { name: 'x', values: [1, 2] },
      ],
    }),
  );
  assert.equal(share.series.length, 1, 'a split has one series');
});

test('anything that would draw something untrue stays text', () => {
  for (const bad of [
    'not json',
    '[]',
    JSON.stringify({ type: 'pie', labels: ['a'], series: [{ values: [1] }] }),
    JSON.stringify({ type: 'line', labels: ['a'], series: [{ values: [1] }] }),
    JSON.stringify({ type: 'line', labels: ['a', 'b'], series: [{ values: [1] }] }),
    JSON.stringify({ type: 'line', labels: ['a', 'b'], series: [{ values: [null, null] }] }),
    JSON.stringify({ type: 'line', labels: ['a', 'b'], series: [] }),
    JSON.stringify({ type: 'share', labels: ['a', 'b'], series: [{ values: [5, -1] }] }),
    JSON.stringify({
      type: 'line',
      labels: Array.from({ length: 61 }, (_, i) => String(i)),
      series: [{ values: Array(61).fill(1) }],
    }),
  ]) {
    assert.equal(parseAnswerChart(bad), null, bad);
  }
  assert.deepEqual(
    parseAnswerChart(JSON.stringify({ type: 'line', labels: ['a', 'b'], series: [{ values: ['3', 2] }] })).series[0]
      .values,
    [null, 2],
  );
});

test('a headline figure is kept when it has a name and an amount; the rest is optional and trimmed', () => {
  assert.deepEqual(
    parseAnswerFigure(
      JSON.stringify({
        label: 'Net worth',
        value: 1520.5,
        unit: 'EUR',
        period: '31 Oct 2026',
        change: { value: -20, vs: '30 Sep 2026' },
        note: 'One holding has no price',
      }),
    ),
    {
      label: 'Net worth',
      value: 1520.5,
      unit: 'EUR',
      period: '31 Oct 2026',
      note: 'One holding has no price',
      change: { value: -20, vs: '30 Sep 2026' },
    },
  );
  assert.deepEqual(parseAnswerFigure('{"label":"Savings rate","value":12.5,"unit":"%","change":{"value":"lots"}}'), {
    label: 'Savings rate',
    value: 12.5,
    unit: '%',
    period: '',
    note: '',
    change: null,
  });
  for (const bad of ['', 'not json', '[]', '{"label":"X"}', '{"value":3}', '{"label":"X","value":"3"}']) {
    assert.equal(parseAnswerFigure(bad), null, bad);
  }
});

test('a chart with unknown values is marked as leaving them out', () => {
  const chart = parseAnswerChart('{"type":"line","labels":["a","b"],"series":[{"name":"x","values":[1,null]}]}');
  assert.equal(chartPartial(chart), true);
  assert.equal(
    chartPartial(parseAnswerChart('{"type":"line","labels":["a","b"],"series":[{"name":"x","values":[1,2]}]}')),
    false,
  );
});
