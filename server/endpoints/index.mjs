// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Every endpoint of the app's API, by area. Each area takes the services it needs and answers reads (`get`, given the
// query and request) and changes (`post`, given the JSON body and request). Access rules live in server/http/routes.mjs.
import { assistantEndpoints } from './assistant.mjs';
import { cashflowEndpoints } from './cashflow.mjs';
import { investmentsEndpoints } from './investments.mjs';
import { marketsEndpoints } from './markets.mjs';
import { planningEndpoints } from './planning.mjs';
import { reportsEndpoints } from './reports.mjs';
import { settingsEndpoints } from './settings.mjs';
import { sourcesEndpoints } from './sources.mjs';

export const AREAS = [
  assistantEndpoints,
  cashflowEndpoints,
  investmentsEndpoints,
  marketsEndpoints,
  planningEndpoints,
  reportsEndpoints,
  settingsEndpoints,
  sourcesEndpoints,
];

/**
 * All areas' endpoints in one GET and one POST map. An address served by two areas is a mistake, so it stops the
 * server from starting rather than one silently replacing the other.
 * @param {import('../services.mjs').Services} services
 */
export function endpointsFor(services) {
  const get = {};
  const post = {};
  for (const area of AREAS) {
    const endpoints = area(services);
    for (const [method, into] of [
      ['get', get],
      ['post', post],
    ]) {
      for (const [path, handler] of Object.entries(endpoints[method])) {
        if (path in into) throw new Error(`${method.toUpperCase()} ${path} is served twice.`);
        into[path] = handler;
      }
    }
  }
  return { get, post };
}
