// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Every kind of value people save, whole in one place: each module below names its own as it loads (lib/kept.mjs), and
// the ones whose shape is shared with the app are named here. The store imports this, so what is guarded and what a
// backup says never depend on what else happens to be loaded.
import './access/accesstokens.mjs';
import './access/agreement.mjs';
import './operations/alerts.mjs';
import './investments/allocation.mjs';
import './assistant/assistant.mjs';
import './cashflow/autocategory.mjs';
import './access/beneficiaries.mjs';
import './cashflow/budgets.mjs';
import './cashflow/categorization.mjs';
import './storage/changes.mjs';
import './investments/classifications.mjs';
import './planning/decisions.mjs';
import './cashflow/events.mjs';
import './sources/fileimport.mjs';
import './planning/goals.mjs';
import './operations/inbox.mjs';
import './investments/instruments.mjs';
import './planning/lifeevents.mjs';
import './investments/limits.mjs';
import './planning/monthlyplan.mjs';
import './cashflow/monthreview.mjs';
import './operations/notifications.mjs';
import './access/people.mjs';
import './cashflow/plannedtransfers.mjs';
import './planning/planningprofile.mjs';
import './planning/planningscenarios.mjs';
import './markets/pricefeeds.mjs';
import './markets/prices.mjs';
import './planning/projection.mjs';
import './markets/providers.mjs';
import './cashflow/receipts.mjs';
import './cashflow/recurring.mjs';
import './cashflow/reports.mjs';
import './investments/rules.mjs';
import './assistant/signalchat.mjs';
import './accounts/snapshots.mjs';
import './investments/strategies.mjs';
import './investments/tax.mjs';
import './accounts/timelinenotes.mjs';
import './markets/watchlist.mjs';

import { PREFERENCES_KEY } from '../shared/app/preferences.mjs';
import { HOLDING_NOTES_KEY, validateHoldingNotes } from '../shared/investments/holdingnotes.mjs';
import { CHART_DRAWINGS_KEY } from '../shared/markets/chartdrawings.mjs';
import { isObject, isRecords, kept } from './lib/kept.mjs';

kept(HOLDING_NOTES_KEY, 'holdingNotes', validateHoldingNotes);
kept(PREFERENCES_KEY, 'preferences', v => isObject(v) && isObject(v.values));
kept(
  CHART_DRAWINGS_KEY,
  'drawings',
  v =>
    isObject(v) && isObject(v.listings) && Object.values(v.listings).every(l => isObject(l) && isRecords(l.drawings)),
);
