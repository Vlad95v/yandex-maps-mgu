// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Unit tests for the maintenance calculation engine (specification 18.1).
 *   node tools/test_calc.js
 */
const assert = require('assert');
const calc = require('../src/calc.js');
const { createDefaultState } = require('../src/model.js');

let checks = 0;
function eq(got, want, msg) {
    checks += 1;
    assert.deepStrictEqual(got, want, msg);
}
function ok(cond, msg) {
    checks += 1;
    assert(cond, msg);
}

function stateWithItem(overrides, itemPatch) {
    const state = createDefaultState();
    const item = state.items.find((i) => i.item_id === overrides.item_id);
    Object.assign(item, overrides.item || {});
    if (itemPatch) Object.assign(item, itemPatch);
    return state;
}

/* ---- date arithmetic ---- */
eq(calc.addMonths('2026-12-16', 12), '2027-12-16', '12 months from 16 December 2026');
eq(calc.addMonths('2024-01-31', 1), '2024-02-29', 'leap-year month clamp');
eq(calc.addMonths('2023-01-31', 1), '2023-02-28', 'non-leap month clamp');
eq(calc.addMonths('2024-02-29', 12), '2025-02-28', '29 February + 1 year clamps');
eq(calc.addTimeInterval('2026-12-16', 365, 'days'), '2027-12-16', 'days interval');
eq(calc.addTimeInterval('2026-12-16', 1, 'years'), '2027-12-16', 'years interval');
eq(calc.diffDays('2026-12-16', '2027-12-16'), 365, 'day difference');
eq(calc.isValidDate('2026-02-29'), false, '2026-02-29 is not a date');
eq(calc.isValidDate('2024-02-29'), true, '2024-02-29 is a date');

/* ---- interval validation ---- */
ok(calc.validateInterval(-1, 'Mileage').ok === false, 'negative interval rejected');
ok(calc.validateInterval(1.5, 'Mileage').ok === false, 'fractional interval rejected');
ok(calc.validateInterval(0, 'Mileage').ok === true, 'zero means not set');
ok(calc.validateInterval(10000, 'Mileage').ok === true, 'positive integer accepted');

/* ---- scheduled item tests 1-3 (specification 18.1) ---- */
function scheduledCase(currentMileage, today) {
    const state = createDefaultState();
    const item = state.items.find((i) => i.item_id === 'engine_oil');
    item.mileage_interval = 10000;
    item.time_interval = 12;
    item.time_interval_unit = 'months';
    state.vehicle.current_mileage = currentMileage;
    state.vehicle.mileage_updated_at = today || '2026-12-16';
    state.records.push({
        record_id: 'rec_000001', visit_id: 'visit_000001', item_id: 'engine_oil',
        operation_type: 'replacement', service_date: '2026-12-16', mileage: 76500,
        recorded_mileage_interval: 10000, recorded_time_interval: 12,
        recorded_time_interval_unit: 'months'
    });
    return calc.computeAll(state, today || '2026-12-16').byId.engine_oil;
}
const t1 = scheduledCase(81000);
eq(t1.next_service_mileage, 86500, 'Test 1: next service mileage');
eq(t1.remaining_km, 5500, 'Test 1: remaining mileage');
eq(t1.status, 'normal', 'Test 1: Normal status');
eq(t1.status_label, 'Normal', 'Test 1: label');
eq(t1.next_service_date, '2027-12-16', 'Test 4: time-based next service date');

const t2 = scheduledCase(85000);
eq(t2.remaining_km, 1500, 'Test 2: remaining mileage');
eq(t2.status, 'upcoming', 'Test 2: Upcoming status');

const t3 = scheduledCase(87000);
eq(t3.overdue_km, 500, 'Test 3: overdue by 500 km');
eq(t3.status, 'overdue', 'Test 3: Overdue status');
eq(t3.status_label, 'Overdue', 'Test 3: label');

/* not marked overdue while interval has not been reached */
ok(t2.remaining_km > 0 && t2.status !== 'overdue', 'not overdue before interval reached');

/* combined intervals: either threshold triggers maintenance */
{
    const state = createDefaultState();
    const item = state.items.find((i) => i.item_id === 'engine_oil');
    item.mileage_interval = 10000;
    item.time_interval = 12;
    state.vehicle.current_mileage = 78000;
    state.vehicle.mileage_updated_at = '2026-12-16';
    state.records.push({
        record_id: 'rec_1', visit_id: 'v1', item_id: 'engine_oil',
        service_date: '2026-12-16', mileage: 76500
    });
    const soonDate = calc.computeAll(state, '2027-12-01', { thresholdPct: 20 }).byId.engine_oil;
    eq(soonDate.remaining_km, 8500, 'combined: mileage far away');
    eq(soonDate.remaining_days, 15, 'combined: 15 days remaining');
    eq(soonDate.status, 'upcoming', 'combined: time threshold triggers upcoming');
    state.vehicle.mileage_updated_at = '2026-12-16';
    const late = calc.computeAll(state, '2027-12-20', { thresholdPct: 20 }).byId.engine_oil;
    eq(late.status, 'overdue', 'combined: time overdue');
    ok(late.overdue_days === 4, 'combined: overdue by 4 days');
}

/* configurable threshold */
{
    const state = createDefaultState();
    const item = state.items.find((i) => i.item_id === 'engine_oil');
    item.mileage_interval = 10000;
    state.vehicle.current_mileage = 82500;
    state.vehicle.mileage_updated_at = '2026-12-16';
    state.records.push({ record_id: 'r', visit_id: 'v', item_id: 'engine_oil', service_date: '2026-01-01', mileage: 75000 });
    eq(calc.computeAll(state, '2026-12-16', { thresholdPct: 20 }).byId.engine_oil.status, 'normal', '25% remaining is Normal at 20%');
    eq(calc.computeAll(state, '2026-12-16', { thresholdPct: 30 }).byId.engine_oil.status, 'upcoming', '25% remaining is Upcoming at 30%');
}

/* mileage-only item with unknown current mileage is Condition Unknown */
{
    const state = createDefaultState();
    const item = state.items.find((i) => i.item_id === 'engine_oil');
    item.mileage_interval = 10000;
    state.records.push({ record_id: 'r', visit_id: 'v', item_id: 'engine_oil', service_date: '2026-01-01', mileage: 75000 });
    const st = calc.computeAll(state, '2026-12-16').byId.engine_oil;
    eq(st.status, 'condition_unknown', 'unknown mileage does not invent remaining km');
    eq(st.remaining_km, null, 'no remaining km while mileage unknown');
}

/* no interval configured -> Condition Unknown, no invented countdown */
{
    const state = createDefaultState();
    state.vehicle.current_mileage = 81000;
    state.vehicle.mileage_updated_at = '2026-12-16';
    const st = calc.computeAll(state, '2026-12-16').byId.engine_oil;
    eq(st.status, 'condition_unknown', 'no interval -> Condition Unknown');
    eq(st.remaining_km, null, 'no countdown without interval');
    eq(st.next_service_mileage, null, 'no next mileage without interval');
}

/* linked item follows its parent schedule */
{
    const state = createDefaultState();
    const oil = state.items.find((i) => i.item_id === 'engine_oil');
    oil.mileage_interval = 10000;
    state.vehicle.current_mileage = 87000;
    state.vehicle.mileage_updated_at = '2026-12-16';
    state.records.push({ record_id: 'r1', visit_id: 'v1', item_id: 'engine_oil', service_date: '2026-12-16', mileage: 76500 });
    state.records.push({ record_id: 'r2', visit_id: 'v1', item_id: 'oil_filter', service_date: '2026-12-16', mileage: 76500 });
    const status = calc.computeAll(state, '2026-12-16').byId;
    eq(status.oil_filter.status, 'overdue', 'linked filter follows engine oil');
    eq(status.oil_filter.overdue_km, 500, 'linked filter overdue by same distance');
}

/* wear-based components: measured values, no invented remaining resource */
{
    const state = createDefaultState();
    state.vehicle.current_mileage = 81000;
    state.vehicle.mileage_updated_at = '2026-12-16';
    const before = calc.computeAll(state, '2026-12-16').byId.front_brake_pads;
    eq(before.status, 'condition_unknown', 'wear item without inspection is Condition Unknown');
    eq(before.remaining_km, null, 'wear item has no invented mileage countdown');
    state.inspections.push({
        inspection_id: 'insp_1', item_id: 'front_brake_pads', inspection_date: '2026-12-10',
        mileage: 80500, measurement_value: 7, measurement_unit: 'mm', minimum_value: 3, condition: 'ok'
    });
    const good = calc.computeAll(state, '2026-12-16').byId.front_brake_pads;
    eq(good.status, 'normal', 'brake pad 7 mm above 3 mm minimum is Normal');
    eq(good.measurement_value, 7, 'measurement shown');
    eq(good.remaining_km, null, 'no mileage life estimate from measurement alone');
    state.inspections.push({
        inspection_id: 'insp_2', item_id: 'front_brake_pads', inspection_date: '2026-12-15',
        mileage: 80900, measurement_value: 2.5, measurement_unit: 'mm', minimum_value: 3, condition: 'ok'
    });
    const low = calc.computeAll(state, '2026-12-16').byId.front_brake_pads;
    ok(low.status === 'overdue' || low.status === 'due', 'measurement below minimum is due/overdue');
    eq(low.status, 'overdue', 'below minimum is Overdue');
}

/* condition item inspection condition mapping */
{
    const state = createDefaultState();
    state.inspections.push({
        inspection_id: 'i1', item_id: 'coolant_pump', inspection_date: '2026-12-01',
        mileage: 80000, condition: 'inspect', recommended_action: 'Check for seepage'
    });
    const st = calc.computeAll(state, '2026-12-16').byId.coolant_pump;
    eq(st.status, 'inspection_required', 'condition inspect maps to Inspection Required');
}

/* priority order: overdue, due, upcoming, inspection required, normal, unknown */
{
    const state = createDefaultState();
    state.vehicle.current_mileage = 81000;
    state.vehicle.mileage_updated_at = '2026-12-16';
    const oil = state.items.find((i) => i.item_id === 'engine_oil');
    oil.mileage_interval = 10000;
    state.records.push({ record_id: 'r1', visit_id: 'v1', item_id: 'engine_oil', service_date: '2026-12-16', mileage: 72500 });
    const air = state.items.find((i) => i.item_id === 'engine_air_filter');
    air.mileage_interval = 10000;
    state.records.push({ record_id: 'r2', visit_id: 'v1', item_id: 'engine_air_filter', service_date: '2026-12-16', mileage: 70000 });
    const spark = state.items.find((i) => i.item_id === 'spark_plugs');
    spark.mileage_interval = 10000;
    state.records.push({ record_id: 'r3', visit_id: 'v1', item_id: 'spark_plugs', service_date: '2026-12-16', mileage: 71000 });
    state.inspections.push({ inspection_id: 'i1', item_id: 'coolant_pump', inspection_date: '2026-12-10', mileage: 80000, condition: 'inspect' });
    const summary = calc.computeAll(state, '2026-12-16');
    const order = summary.activeSorted.slice(0, 4).map((r) => r.item_id);
    eq(order, ['engine_air_filter', 'spark_plugs', 'engine_oil', 'oil_filter'],
        'priority order overdue, due, upcoming (linked oil filter follows engine oil)');
    ok(summary.activeSorted.findIndex((r) => r.item_id === 'coolant_pump') <
        summary.activeSorted.findIndex((r) => r.status === 'condition_unknown'), 'inspection required before condition unknown');
    eq(summary.overall, 'overdue', 'overall status follows worst');
}

/* archived / inactive items do not count in dashboard summary */
{
    const state = createDefaultState();
    const item = state.items.find((i) => i.item_id === 'engine_oil');
    item.archived = true;
    const summary = calc.computeAll(state, '2026-12-16');
    ok(!summary.activeSorted.some((r) => r.item_id === 'engine_oil'), 'archived item not in active list');
    ok(summary.byId.engine_oil, 'archived item still has status for history view');
}

console.log(`ok   calc: ${checks} checks passed`);
