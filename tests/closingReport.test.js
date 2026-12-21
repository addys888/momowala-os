// Guards the closing submission wiring.
//
// app_submit_closing_checked recomputes the expected remaining stock and refuses any
// submission prepared against a different figure. app_closing_stock_check never
// returns null, so sending p_expected:null makes every submission raise
// "Stock changed" — which is how closing silently stopped working in November.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const closing=readFileSync(new URL('../src/components/ClosingWorkflow.jsx',import.meta.url),'utf8');
const tracker=readFileSync(new URL('../src/components/DailyTrackerReport.jsx',import.meta.url),'utf8');

test('the closing form reads the expected stock before submitting',()=>{
 assert.match(closing,/app_closing_stock_check/);
 assert.match(closing,/p_expected:expected/);
 assert.doesNotMatch(closing,/p_expected:null/);
});

test('the closing form sends the plates sold',()=>{
 assert.match(closing,/p_plates:/);
 assert.match(closing,/platesDraft/);
});

test('plates sold are prefilled from punched orders, by menu category',()=>{
 assert.match(closing,/platesFromOrders/);
 assert.match(closing,/menuIndex/);
 // The residual category is worked out from stock movement, never typed in.
 assert.match(closing,/cat===residual\)continue/);
});

test('the tracker prefers the counted plates over the order-derived guess',()=>{
 assert.match(tracker,/plate_counts/);
 assert.match(tracker,/overrides: day\.counted/);
 assert.match(tracker,/overrides: e\.counted/);
});
