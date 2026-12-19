// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Storage, history, interval-history, tire, battery, inspection and backup
 * integrity tests (specification 18.2).
 *   node tools/test_store.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { MaintenanceManager } = require('../src/maintenance.js');
const { Storage } = require('../src/storage.js');
const { serializeBackup, parseBackup } = require('../src/backup.js');

let checks = 0;
function ok(cond, msg) { checks += 1; assert(cond, msg); }
function eq(a, b, msg) { checks += 1; assert.deepStrictEqual(a, b, msg); }

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bmw-maint-test-'));
let dirCounter = 0;
function freshDir() {
    dirCounter += 1;
    return path.join(ROOT, `d${dirCounter}`);
}

function makeManager(dir, nowRef) {
    return new MaintenanceManager({
        dataDir: dir,
        clock: () => new Date(`${nowRef.now}T12:00:00`)
    });
}

(async function main() {
    const nowRef = { now: '2026-12-16' };
    const dir = freshDir();
    const m = makeManager(dir, nowRef);

    /* defaults: no invented intervals and no invented mileage */
    eq(m.getVehicle().current_mileage, 0, 'initial mileage 0');
    eq(m.getVehicle().mileage_updated_at, null, 'mileage not marked as updated');
    const oil = m.getItem('engine_oil');
    eq(oil.mileage_interval, 0, 'engine oil interval starts unset');
    ok(m.summary().byId.engine_oil.status === 'condition_unknown', 'no status invented without interval/data');

    /* ---- mileage update and lower-reading warning ---- */
    let r = m.updateMileage(81000);
    eq(r.warning, '', 'no warning for first mileage');
    eq(m.getVehicle().current_mileage, 81000, 'mileage updated');
    eq(m.getVehicle().mileage_updated_at, '2026-12-16', 'mileage date stored');
    r = m.updateMileage(80000);
    ok(r.warning.indexOf('lower') >= 0, 'lower mileage warns');
    eq(m.getVehicle().current_mileage, 80000, 'correction allowed and stored');
    eq(m.state.mileage_history.length, 2, 'mileage history keeps every update');
    m.updateMileage(81000);

    /* ---- intervals, validation and historical interval preservation ---- */
    m.updateIntervals('engine_oil', { mileage_interval: 10000, time_interval: 12, time_interval_unit: 'months' });
    eq(m.getItem('engine_oil').mileage_interval, 10000, 'interval saved');
    let negativeRejected = false;
    try { m.updateIntervals('engine_oil', { mileage_interval: -5 }); } catch (e) { negativeRejected = true; }
    ok(negativeRejected, 'negative interval rejected');
    negativeRejected = false;
    try { m.updateIntervals('engine_oil', { mileage_interval: 1.5 }); } catch (e) { negativeRejected = true; }
    ok(negativeRejected, 'fractional interval rejected');
    let wearRejected = false;
    try { m.updateIntervals('front_brake_pads', { mileage_interval: 10000 }); } catch (e) { wearRejected = true; }
    ok(wearRejected, 'wear item cannot get an invented interval');

    /* ---- service visit with multiple linked/separate operations ---- */
    const res1 = m.addService({
        item_id: 'engine_oil', service_date: '2026-12-16', mileage: 76500,
        workshop: 'BMW Service', parts_used: 'Mobil 1 0W-20', part_number: '83215A2A1F0',
        labor_cost: 80, parts_cost: 120, notes: 'Oil service', add_linked: true
    });
    eq(res1.records.length, 2, 'engine oil + linked oil filter create two separate records');
    eq(res1.records.map((x) => x.item_id).sort(), ['engine_oil', 'oil_filter'], 'separate catalog records retained');
    eq(res1.records[0].visit_id, res1.records[1].visit_id, 'both linked to one visit');
    eq(res1.records[0].recorded_mileage_interval, 10000, 'record snapshot stores the interval of the moment');
    eq(res1.records[1].recorded_mileage_interval, 10000, 'linked record snapshot uses parent interval');
    eq(m.getVisit(res1.visit.visit_id).total_cost, 200, 'visit total = labor + parts');
    eq(res1.visit.workshop, 'BMW Service', 'workshop stored on visit');

    m.addService({
        item_id: 'engine_air_filter', service_date: '2026-12-16', mileage: 76500,
        visit_id: res1.visit.visit_id, workshop: 'BMW Service', parts_cost: 45
    });
    eq(m.state.records.filter((x) => x.visit_id === res1.visit.visit_id).length, 3, 'shared visit holds several operations');
    eq(m.getVisit(res1.visit.visit_id).total_cost, 245, 'shared visit totals updated');

    /* status after service */
    let summary = m.summary();
    eq(summary.byId.engine_oil.next_service_mileage, 86500, 'next service = 76500 + 10000');
    eq(summary.byId.engine_oil.remaining_km, 5500, 'remaining 5500 km');
    eq(summary.byId.engine_oil.status, 'normal', 'Normal after oil service');
    eq(summary.byId.oil_filter.status, 'normal', 'linked oil filter Normal');
    eq(summary.byId.oil_filter.last_service_date, '2026-12-16', 'oil filter history exists');

    /* adding a new replacement never overwrites the previous record */
    m.updateMileage(86700);
    const res2 = m.addService({ item_id: 'engine_oil', service_date: '2026-12-18', mileage: 86700, workshop: 'Quick Service' });
    eq(m.getRecordsForItem('engine_oil').length, 2, 'two engine oil replacement records kept');
    ok(m.getRecord(res1.records[0].record_id), 'first record still exists');
    eq(m.summary().byId.engine_oil.status, 'normal', 'latest replacement resets schedule');
    eq(m.summary().byId.engine_oil.next_service_mileage, 96700, 'new next service from latest replacement');

    /* editing interval does not modify previous service records */
    m.updateIntervals('engine_oil', { mileage_interval: 15000 });
    eq(m.getRecord(res1.records[0].record_id).recorded_mileage_interval, 10000, 'old record keeps historical interval');
    eq(m.getRecord(res2.records[0].record_id).recorded_mileage_interval, 10000, 'second old record keeps snapshot');
    const res3 = m.addService({ item_id: 'engine_oil', service_date: '2026-12-20', mileage: 88000 });
    eq(m.getRecord(res3.records[0].record_id).recorded_mileage_interval, 15000, 'new record snapshots new interval');
    eq(m.getItem('engine_oil').mileage_interval, 15000, 'item interval changed');
    const histIntervals = m.listHistory({ item_id: 'engine_oil' }).filter((e) => e.kind === 'record')
        .map((e) => e.recorded_mileage_interval).sort();
    eq(histIntervals, [10000, 10000, 15000], 'history retains all historical interval values');

    /* editing a record changes only that record */
    const beforeCount = m.state.records.length;
    m.updateRecord(res2.records[0].record_id, { notes: 'Edited note' });
    eq(m.state.records.length, beforeCount, 'editing does not create or overwrite other records');
    eq(m.getRecord(res2.records[0].record_id).notes, 'Edited note', 'record edited');
    eq(m.getRecord(res1.records[0].record_id).notes, 'Oil service', 'other record unchanged');

    /* ---- custom catalog item creation ---- */
    const custom = m.addCustomItem({ category_id: 'engine', item_name: 'Oil Catch Can', tracking_type: 'scheduled' });
    ok(custom.custom_item && custom.item_id.indexOf('custom_') === 0, 'custom item created');
    ok(custom.allows_mileage_interval && custom.allows_time_interval, 'custom scheduled item supports intervals');
    m.updateIntervals(custom.item_id, { mileage_interval: 20000 });
    m.addService({ item_id: custom.item_id, service_date: '2026-12-16', mileage: 76500 });
    ok(m.getRecordsForItem(custom.item_id).length === 1, 'service on custom item recorded');

    /* ---- archiving preserves history ---- */
    m.archiveItem('engine_air_filter', true);
    ok(m.getItem('engine_air_filter').archived, 'item archived');
    ok(m.getRecordsForItem('engine_air_filter').length >= 1, 'archived item history kept');
    ok(m.listHistory({ item_id: 'engine_air_filter' }).length >= 1, 'history list still returns archived item records');
    ok(!m.summary().activeSorted.some((s) => s.item_id === 'engine_air_filter'), 'archived item not in dashboard');
    m.archiveItem('engine_air_filter', false);
    ok(!m.getItem('engine_air_filter').archived, 'item restored');

    /* ---- service history filters and search ---- */
    eq(m.listHistory({ category_id: 'engine' }).length >= 4, true, 'filter by category');
    eq(m.listHistory({ workshop: 'BMW Service' }).every((e) => e.workshop === 'BMW Service'), true, 'filter by workshop');
    ok(m.listHistory({ date_from: '2026-12-18' }).every((e) => e.date >= '2026-12-18'), 'filter by date');
    ok(m.listHistory({ mileage_min: 87000 }).every((e) => e.mileage >= 87000), 'filter by mileage');
    ok(m.listHistory({ item_id: 'engine_oil' }).every((e) => e.item_id === 'engine_oil'), 'filter by item');
    ok(m.listHistory({ search: 'Mobil' }).some((e) => e.parts_used === 'Mobil 1 0W-20'), 'search parts and fluids');
    ok(m.listHistory({ search: 'BMW Service' }).length >= 2, 'search workshop');
    m.addService({
        item_id: 'engine_air_filter',
        service_date: '2026-12-16', mileage: 76600, brand: 'Mann', specification: 'C 28 001'
    });
    ok(m.listHistory({ search: 'Mann' }).some((e) => e.brand === 'Mann' && e.specification === 'C 28 001'),
        'brand and specification stored and searchable');

    /* ---- inspections linked to correct item ---- */
    m.addInspection({
        item_id: 'front_brake_pads', inspection_date: '2026-12-15', mileage: 86000,
        measurement_value: 7, measurement_unit: 'mm', minimum_value: 3,
        condition: 'ok', recommended_action: 'Recheck next service', notes: 'Front pads measured'
    });
    m.addInspection({
        item_id: 'rear_brake_pads', inspection_date: '2026-12-15', mileage: 86000,
        measurement_value: 2.5, measurement_unit: 'mm', minimum_value: 3,
        condition: 'replace', recommended_action: 'Replace rear pads'
    });
    eq(m.getInspectionsForItem('front_brake_pads').length, 1, 'front pad inspection linked');
    eq(m.getInspectionsForItem('rear_brake_pads').length, 1, 'rear pad inspection linked');
    summary = m.summary();
    eq(summary.byId.front_brake_pads.status, 'normal', 'front pads measured normal');
    eq(summary.byId.rear_brake_pads.status, 'overdue', 'rear pads below minimum overdue');
    eq(summary.byId.front_brake_pads.remaining_km, null, 'no invented remaining life');

    /* ---- tire sets: install, remove, reinstall with history ---- */
    const set1 = m.addTireSet({ name: 'Summer Set', season: 'Summer' });
    eq(m.getTires(set1.tire_set_id).length, 4, 'four tires per set');
    const fl = m.getTires(set1.tire_set_id).find((t) => t.wheel_position === 'FL');
    m.updateTire(fl.tire_id, {
        brand: 'Michelin', model: 'Pilot Sport 4', dimensions: '245/45 R18',
        dot_date: '2024-05-01', season: 'Summer', tread_depth: 7.5
    });
    m.installTireSet(set1.tire_set_id, { date: '2026-04-01', mileage: 70000 });
    eq(m.getTireSet(set1.tire_set_id).active, true, 'set installed');
    eq(m.getTire(fl.tire_id).installation_mileage, 70000, 'installation mileage recorded');
    m.removeTireSet(set1.tire_set_id, { date: '2026-11-01', mileage: 82000 });
    eq(m.getTireSet(set1.tire_set_id).active, false, 'set removed');
    eq(m.getTire(fl.tire_id).removal_mileage, 82000, 'removal mileage recorded');
    eq(m.getTire(fl.tire_id).usage_history.length, 1, 'removal history kept');
    m.installTireSet(set1.tire_set_id, { date: '2026-11-05', mileage: 82500 });
    eq(m.getTireSet(set1.tire_set_id).active, true, 'previously used set reinstalled');
    eq(m.getTire(fl.tire_id).usage_history.length, 1, 'reinstall does not delete earlier usage');
    const set2 = m.addTireSet({ name: 'Winter Set', season: 'Winter' });
    m.installTireSet(set2.tire_set_id, { date: '2026-12-01', mileage: 85000 });
    eq(m.getTireSet(set1.tire_set_id).active, false, 'installing another set removes the previous one');
    eq(m.getTire(fl.tire_id).usage_history.length, 2, 'removed set keeps both usage cycles');
    eq(m.getTireSet(set1.tire_set_id).name, 'Summer Set', 'set still available to reinstall');
    eq(m.getTire(fl.tire_id).brand, 'Michelin', 'tire details preserved');

    /* ---- battery records ---- */
    const b1 = m.addBattery({
        manufacturer: 'Varta', model: 'AGM 90Ah', battery_type: 'AGM', capacity: 90,
        installation_date: '2024-03-01', installation_mileage: 40000,
        registration_status: 'registered', test_results: 'SOH 92%', voltage: 12.6
    });
    const b2 = m.addBattery({
        manufacturer: 'Bosch', model: 'S5 A08', battery_type: 'AGM', capacity: 80,
        installation_date: '2026-12-01', installation_mileage: 85000,
        registration_status: 'not_registered', test_results: 'New battery', voltage: 12.8
    });
    eq(m.getBatteries().length, 2, 'battery replacement records remain available');
    eq(m.getBattery(b1.battery_id).manufacturer, 'Varta', 'first battery record kept');
    eq(m.getBattery(b2.battery_id).registration_status, 'not_registered', 'registration status saved');
    m.updateBattery(b2.battery_id, { registration_status: 'registered' });
    eq(m.getBattery(b2.battery_id).registration_status, 'registered', 'battery record editable');
    eq(m.getBattery(b1.battery_id).registration_status, 'registered', 'old battery unaffected');

    /* ---- settings ---- */
    m.updateSettings({ odometer_unit: 'mi', date_format: 'YYYY-MM-DD', upcoming_threshold_pct: 25, dashboard_limit: 5 });
    eq(m.getSettings().odometer_unit, 'mi', 'unit setting saved');
    let badSetting = false;
    try { m.updateSettings({ upcoming_threshold_pct: 150 }); } catch (e) { badSetting = true; }
    ok(badSetting, 'invalid threshold rejected');

    /* ---- restart persistence ---- */
    const beforeRestart = {
        records: m.state.records.length,
        visits: m.state.visits.length,
        inspections: m.state.inspections.length,
        tires: m.state.tires.length,
        batteries: m.state.batteries.length,
        mileage: m.getVehicle().current_mileage,
        interval: m.getItem('engine_oil').mileage_interval
    };
    const m2 = makeManager(dir, nowRef);
    eq({
        records: m2.state.records.length,
        visits: m2.state.visits.length,
        inspections: m2.state.inspections.length,
        tires: m2.state.tires.length,
        batteries: m2.state.batteries.length,
        mileage: m2.getVehicle().current_mileage,
        interval: m2.getItem('engine_oil').mileage_interval
    }, beforeRestart, 'data survives application restart');
    eq(m2.getVehicle().vin, '', 'VIN stays optional');
    eq(m2.listHistory({ item_id: 'engine_oil' }).length, 3, 'history survives restart');

    /* ---- backup export / parse / import ---- */
    const exported = m2.exportBackup(new Date('2026-12-16T12:00:00Z'));
    ok(fs.existsSync(path.join(dir, exported.file)), 'backup file written');
    const backupText = fs.readFileSync(path.join(dir, exported.file), 'utf8');
    const doc = JSON.parse(backupText);
    eq(doc.format, 'bmw_maintenance_backup', 'backup format marker');
    eq(doc.schemaVersion, 1, 'backup schema version');
    const parsed = parseBackup(backupText);
    ok(parsed.ok, 'own backup parses');
    eq(parsed.state.records.length, beforeRestart.records, 'backup holds all records');

    /* modify after export, then restore and verify exact restoration */
    m2.updateMileage(90000);
    m2.addService({ item_id: 'engine_oil', service_date: '2026-12-20', mileage: 90000 });
    ok(m2.state.records.length === beforeRestart.records + 1, 'new record added after export');
    const cannotRead = m2.stageRestore();
    ok(!cannotRead.ok, 'import fails without restore.json');
    eq(m2.state.records.length, beforeRestart.records + 1, 'failed import keeps existing records');

    fs.writeFileSync(path.join(dir, 'restore.json'), backupText);
    const staged = m2.stageRestore();
    ok(staged.ok, 'restore.json validates');
    m2.applyImportedState(staged.state);
    eq(m2.state.records.length, beforeRestart.records, 'import replaces state with backup');
    eq(m2.getVehicle().current_mileage, beforeRestart.mileage, 'imported mileage');
    eq(m2.getItem('engine_oil').mileage_interval, beforeRestart.interval, 'imported interval');

    /* incompatible and invalid backups rejected, existing data intact */
    const intactRecords = m2.state.records.length;
    const future = JSON.parse(backupText);
    future.schemaVersion = 99;
    const futureRes = parseBackup(JSON.stringify(future));
    ok(!futureRes.ok && /version/i.test(futureRes.error), 'incompatible newer backup detected');
    const wrongFormat = JSON.parse(backupText);
    wrongFormat.format = 'other';
    ok(!parseBackup(JSON.stringify(wrongFormat)).ok, 'foreign JSON rejected');
    ok(!parseBackup('not json').ok, 'broken JSON rejected');
    const badData = JSON.parse(backupText);
    badData.data.records.push({ record_id: 'bad', item_id: 'missing_item', service_date: 'not-a-date', mileage: -1 });
    ok(!parseBackup(JSON.stringify(badData)).ok, 'invalid record data rejected');
    const badImport = m2.importBackupText(JSON.stringify(badData));
    ok(!badImport.ok, 'invalid import refused');
    eq(m2.state.records.length, intactRecords, 'failed import did not corrupt records');

    fs.writeFileSync(path.join(dir, 'restore.json'), '{ broken');
    ok(!m2.stageRestore().ok, 'broken restore.json rejected');
    fs.writeFileSync(path.join(dir, 'restore.json'), JSON.stringify(future));
    const stagedBad = m2.stageRestore();
    ok(!stagedBad.ok, 'incompatible restore.json rejected');
    eq(m2.state.records.length, intactRecords, 'records still intact after invalid restore.json');

    /* ---- serialization helpers ---- */
    const text = serializeBackup(m2.state, { exportedAt: '2026-12-16T12:00:00Z' });
    ok(parseBackup(text).ok, 'serializeBackup round trip');

    /* ---- storage fallback from .bak and corrupt preservation ---- */
    const s = new Storage({ dataDir: dir });
    const mainFile = path.join(dir, 'maintenance.json');
    const good = fs.readFileSync(mainFile, 'utf8');
    s.save(JSON.parse(good)); /* writes the current document; .bak holds previous valid doc too */
    fs.writeFileSync(mainFile, '{ corrupted');
    const loaded = s.load();
    ok(loaded.source === 'bak' && loaded.state && Array.isArray(loaded.state.records),
        'unreadable main file falls back to .bak');
    const m3 = new MaintenanceManager({ dataDir: dir, clock: () => new Date(`${nowRef.now}T12:00:00`) });
    eq(m3.state.records.length, intactRecords, 'manager recovers data from backup copy');
    eq(m3.loadInfo.warnings.length > 0, true, 'recovery warning reported');

    console.log(`ok   store: ${checks} checks passed`);
})().catch((err) => {
    console.error(err);
    process.exitCode = 1;
}).then(() => {
    try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (e) { /* ignore */ }
});
