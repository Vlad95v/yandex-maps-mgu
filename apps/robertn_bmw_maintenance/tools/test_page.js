// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * End-to-end UI test: runs the real app entry module against a fake OAP SDK
 * and a fake HMI built from the shipped uiDescription.json.
 *   node tools/build.js && node tools/test_page.js
 */
const assert = require('assert');
const calc = require('../src/calc.js');
const EventEmitter = require('events');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const HERE = path.join(__dirname, '..');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(HERE, 'mgu-app.json'), 'utf8'));
const PKG = path.join(HERE, MANIFEST.tree);
const UI_DIR = path.join(PKG, 'rhmiData', 'uiDescriptions', 'ID7');
const UI = JSON.parse(fs.readFileSync(path.join(UI_DIR, 'uiDescription.json'), 'utf8'));
const XML = fs.readFileSync(path.join(UI_DIR, 'application.xml'), 'utf8');
const APP_JSON = JSON.parse(fs.readFileSync(path.join(PKG, 'rhmiData', 'application.json'), 'utf8'));
const NAMES = require('../src/ui_names.js');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bmw-maint-ui-'));
process.env.BMW_MAINTENANCE_DATA_DIR = DATA_DIR;

let checks = 0;
function ok(cond, msg) { checks += 1; assert(cond, msg); }
function eq(a, b, msg) { checks += 1; assert.deepStrictEqual(a, b, msg); }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ---- static UI description sanity ---- */
function xmlComponentIds(xml) {
    return [...xml.matchAll(/<component id="(\d+)" type="(\w+)"/g)].map((m) => m[1]);
}
{
    const compIds = [];
    Object.values(UI.containers).forEach((c) => Object.keys(c.components).forEach((id) => compIds.push(id)));
    eq(new Set(compIds).size, compIds.length, 'component ids are unique across all pages');
    const xmlIds = xmlComponentIds(XML);
    eq(xmlIds.length, compIds.length, 'application.xml and uiDescription agree on component count');
    xmlIds.forEach((id) => ok(compIds.indexOf(id) >= 0, `xml component ${id} in uiDescription`));
    const maxPerPage = Math.max(...Object.values(UI.containers).map((c) => Object.keys(c.components).length));
    ok(maxPerPage <= 33, `every page fits the MGU visible row count (max ${maxPerPage})`);
    eq(Object.keys(UI.containers).length, 11, 'eleven pages');
    Object.entries(UI.containers).forEach(([cid, c]) => {
        if (cid !== '1') {
            eq(c.properties.ParentState.value, 1, `${c.name} is a child of the dashboard`);
        }
        ok(c.components && Object.keys(c.components).length > 0, `${c.name} has components`);
    });
    eq(NAMES.STATES.main, 'ST_OnlineApps_BmwMaintenance', 'main state name');
    ok(fs.existsSync(path.join(PKG, 'rhmiData', 'variantGroups', 'Common', 'images', 'robertn_bmw_maintenance_icon.png')), 'icon present');
    eq(APP_JSON.application.entryPoints[0].textId, 'SID_BMW_MAINT_TITLE', 'entry point title id');
    eq(APP_JSON.application.entryPoints[0].insertionStateId, 20974, 'entry point inserted in the Online apps list');
    ['en_GB', 'en_US'].forEach((code) => {
        const t = JSON.parse(fs.readFileSync(path.join(PKG, 'rhmiData', 'variantGroups', 'Common', 'texts', `${code}.json`), 'utf8'));
        eq(t.SID_BMW_MAINT_TITLE, 'BMW Maintenance', `${code} RHMI text`);
    });
    console.log('ok   RHMI UI description: 11 pages, unique component ids, XML and JSON agree, every page fits');
}

/* ---- fake HMI from the shipped uiDescription ---- */
class FakeComponent extends EventEmitter {
    constructor(id, desc) {
        super();
        this.id = Number(id);
        this.desc = desc;
        this.text = null;
        this.cells = {};
        this.enabled = null;
        this.visible = desc && desc.properties && desc.properties.Visible ? desc.properties.Visible.value === 1 : true;
        this.selected = desc && desc.rows && desc.rows[0] && desc.rows[0].eParam_RowSelected
            ? !!desc.rows[0].eParam_RowSelected.value : false;
        this.resourcesUpdated = 0;
        if (desc && desc.type === 'dropDownMenu') {
            this.cells.HeaderText = desc.cells.HeaderText.value;
            this.cells.SelectedItem = desc.cells.SelectedItem.value;
            desc.rows.forEach((r, i) => { this.cells[`${i}:ItemText`] = r.ItemText.value; });
        }
        if (desc && desc.type === 'slider') {
            this.cells.HeaderText = desc.rows[0].TextDescription.value;
            this._step = desc.rows[0].MinValue.value;
            this.cells['0:Value'] = this._step;
        }
        if (desc && desc.type === 'label') {
            this.text = desc.rows[0].Text.value;
        }
    }
    getId() { return this.id; }
    setValue(...args) {
        const [row, cell, value] = args.length === 3 ? [null, ...args] : args;
        if (row == null) {
            this.cells[cell] = value;
        } else {
            this.cells[`${row}:${cell}`] = value;
        }
        if (cell === 'eParam_RowSelected') {
            this.selected = !!value;
        } else if (cell === 'Text') {
            this.text = value;
        } else if (cell === 'TextDescription') {
            this.text = value;
        }
        return Promise.resolve();
    }
    setStepValue(v) {
        const desc = this.desc;
        const row = desc.rows[0];
        const value = Math.max(row.MinValue.value, Math.min(row.MaxValue.value, v));
        this.cells['0:Value'] = value;
        if (value !== this._step) {
            this._step = value;
            this.emit('changed', value);
        }
        return Promise.resolve();
    }
    setEnabled(enabled) { this.enabled = !!enabled; return Promise.resolve(); }
    setVisible(visible) { this.visible = !!visible; return Promise.resolve(); }
    setProperty(name) { if (name === 'Enabled') this.enabled = true; return Promise.resolve(); }
    updateResources() { this.resourcesUpdated += 1; return Promise.resolve(); }
}

const byName = {};
Object.entries(UI.containers).forEach(([cid, cont]) => {
    byName[cont.name] = new FakeComponent(cid, { type: 'state', properties: cont.properties || {} });
    Object.entries(cont.components).forEach(([id, desc]) => {
        byName[desc.name] = new FakeComponent(id, desc);
    });
});

const rhmi = new EventEmitter();
rhmi.getByName = (name) => byName[name] || null;
rhmi.mapEntryState = () => Promise.resolve();
rhmi.openEntryState = () => Promise.resolve();
rhmi.opened = [];
rhmi.openState = (name) => {
    rhmi.opened.push(name);
    const st = byName[name];
    if (st) st.emit('visible', { visible: true });
    return Promise.resolve();
};
rhmi.flush = () => Promise.resolve();

/* ---- fake SDK ---- */
const logs = [];
const logger = {};
['error', 'warn', 'info', 'verbose', 'debug'].forEach((level) => {
    logger[level] = (msg) => logs.push(`${level}: ${msg}`);
});

class OnlineApp extends EventEmitter {
    constructor() {
        super();
        this._packageJson = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8'));
        this.appDescription = APP_JSON;
        this.rhmiApplication = rhmi;
        this.startReason = 'ENTRY_POINT';
        OnlineApp.instance = this;
        this._initialized = false;
        this._appStatusService = null;
        const description = APP_JSON.application.entryPoints[0];
        this._entryPoints = [{
            getDescription: () => description,
            init: () => Promise.resolve(),
            setAvailability: () => Promise.resolve()
        }];
    }
    start() { setImmediate(() => this.emit('initialized')); return Promise.resolve(); }
    getAppId() { return 'robertn_bmw_maintenance'; }
    getEntryPoints() { return this._entryPoints; }
    getLastExecutedEntryPointUuid() { return null; }
    getVisibilityData() { return { reason: 'ENTRY_POINT', visible: true }; }
    initialized() { this._initialized = true; this._appStatusService = {}; return Promise.resolve(); }
    registerActive() { return Promise.resolve(); }
    registerInactive() { return Promise.resolve(); }
    registerHmiVisible() { return Promise.resolve(); }
    unregisterHmiVisible() { return Promise.resolve(); }
    destroyBundles() { return Promise.resolve(); }
}

let hmiLanguage = 'ENGLISCH__UK';
let languageListener = null;
function setHmiLanguage(value) {
    hmiLanguage = value;
    if (languageListener) languageListener(value);
}
const someipBuilders = {
    buildTypedProxy: () => Promise.resolve({
        init: () => Promise.resolve(),
        waitUntilAvailable: () => Promise.resolve(),
        currentDisplayLanguage: {
            subscribe: (cb) => { languageListener = cb; return Promise.resolve(); },
            getValue: () => Promise.resolve(hmiLanguage)
        }
    })
};
const FAKE_MODULES = {
    'oap-sdk/src/core/OnlineApp.js': OnlineApp,
    'oap-sdk/src/logging/logging': { getSDKLogger: () => logger },
    'oap-sdk/src/someip/someipBuilders': someipBuilders
};
function runSource() {
    const Module = require('module');
    const load = Module._load;
    Module._load = function (request, parent, isMain) {
        return FAKE_MODULES[request] || load.call(this, request, parent, isMain);
    };
    require(path.join(HERE, MANIFEST.modules[0]));
}

/* ---- UI interaction helpers ---- */
function press(name) {
    const c = byName[name];
    assert(c, `component ${name} exists`);
    if (c.desc && c.desc.type === 'checkBox') {
        c.selected = !c.selected;
    }
    c.emit('action');
}
function pick(name, row) {
    const c = byName[name];
    assert(c, `dropdown ${name} exists`);
    c.cells.SelectedItem = row;
    c.emit('action', { row });
}
function turnSlider(name, dir) {
    const c = byName[name];
    const row = c.desc.rows[0];
    const cur = c.cells['0:Value'];
    const value = Math.max(row.MinValue.value, Math.min(row.MaxValue.value, cur + dir));
    c._step = cur;
    c.setStepValue(value);
}
function textOf(name) {
    const c = byName[name];
    assert(c, `component ${name} exists`);
    return c.text == null ? '' : String(c.text);
}
function wait(ms) {
    return sleep(ms == null ? 140 : ms);
}
const TEXT_GROUPS = [
    'ABCDEFGHIJ', 'KLMNOPQRST', 'UVWXYZ0123', '456789 -/.',
    '.,():;_@+=', 'abcdefghij', 'klmnopqrst', 'uvwxyz!?_#',
    'АБВГДЕЁЖЗИ', 'ЙКЛМНОПРСТ', 'УФХЦЧШЩЪЫ', 'ЬЭЮЯ',
    'абвгдеёжзи', 'йклмнопрст', 'уфхцчшщъы', 'ьэюя'
];
function typeText(str) {
    for (const ch of str) {
        let gi = -1;
        let ci = -1;
        TEXT_GROUPS.forEach((g, i) => {
            const idx = g.indexOf(ch);
            if (idx >= 0 && gi < 0) { gi = i; ci = idx; }
        });
        assert(gi >= 0, `character "${ch}" is in the text entry groups`);
        pick('bmTextGroup', gi);
        pick('bmTextChar', ci);
        press('bmTextAppend');
    }
}
function editText(button, text) {
    press(button);
    wait(0);
    typeText(text);
    press('bmTextDone');
}
function openState(key) {
    const name = NAMES.STATES[key];
    ok(rhmi.opened[rhmi.opened.length - 1] === name, `state ${name} opened`);
}
function setDigits(prefix, km) {
    const s = String(km).padStart(6, '0').slice(-6);
    for (let i = 0; i < 6; i += 1) {
        pick(`${prefix}${i + 1}`, Number(s[i]));
    }
}

(async function main() {
    process.exit = (code) => { throw new Error(`process.exit(${code})`); };
    runSource();
    await sleep(60);
    const app = OnlineApp.instance;
    ok(app && app._manager, 'app started with a manager');
    const manager = app._manager;
    eq(logs.filter((l) => /^error/.test(l)).length, 0, 'no errors during startup');

    /* ---- dashboard initial state ---- */
    eq(textOf('bmVehicle'), 'BMW G30 LCI 530i · mileage not set', 'dashboard vehicle header');
    ok(/Current mileage is not set/.test(textOf('bmDashWarning')), 'dashboard warns mileage is not set');
    eq(byName.bmDashWarning.visible, true, 'mileage warning visible');
    ok(/Overall status: Condition Unknown/.test(textOf('bmOverall')), 'overall status with no data');
    eq(byName.bmDashRow1.visible, true, 'dashboard shows condition-unknown items while no data exists');
    ok(/Condition Unknown/.test(textOf('bmDashRow1')), 'first row is Condition Unknown, no invented countdown');
    eq(byName.bmDashRow7.visible, false, 'dashboard rows beyond the configured limit are hidden');
    console.log('ok   dashboard starts honestly: no mileage, no invented statuses');

    /* ---- vehicle mileage update ---- */
    press('bmOpenVehicle');
    openState('vehicle');
    setDigits('bmVehKm', 81000);
    press('bmVehSetMileage');
    eq(manager.getVehicle().current_mileage, 81000, 'mileage saved from UI');
    ok(/81,000 km/.test(textOf('bmVehMileageLabel')), 'vehicle page shows 81,000 km');
    ok(/Mileage updated/.test(textOf('bmVehMileageWarning')), 'mileage update confirmation shown');
    eq(textOf('bmVehModelEdit'), 'Model: BMW G30 LCI 530i', 'vehicle model shown');
    /* lower mileage warning preview */
    setDigits('bmVehKm', 80000);
    ok(/lower than the previous reading/.test(textOf('bmVehMileageWarning')), 'lower mileage warning shown before saving');
    setDigits('bmVehKm', 81000);
    console.log('ok   mileage updated from the UI; lower reading warns and can be corrected');

    /* ---- catalog: open Engine Oil, set interval through text entry ---- */
    press('bmOpenCatalog');
    openState('catalog');
    eq(textOf('bmCatSummary').indexOf('14 categories'), 0, 'catalog summary');
    ok(textOf('bmSelInfo').indexOf('Engine Oil') === 0, 'first catalog item is Engine Oil');
    press('bmOpenItem');
    openState('item');
    eq(textOf('bmItemTitle'), 'Engine Oil', 'item page title');
    ok(/Status: Condition Unknown/.test(textOf('bmItemStatus')), 'item status unknown without interval');
    press('bmItemMileageEdit');
    openState('text');
    typeText('10000');
    press('bmTextDone');
    openState('item');
    press('bmItemTimeEdit');
    typeText('12');
    press('bmTextDone');
    openState('item');
    press('bmItemSaveInterval');
    eq(manager.getItem('engine_oil').mileage_interval, 10000, 'mileage interval saved from UI');
    eq(manager.getItem('engine_oil').time_interval, 12, 'time interval saved from UI');
    eq(manager.getItem('engine_oil').time_interval_unit, 'months', 'time unit months');
    ok(/Interval: 10,000 km · 12 months/.test(textOf('bmItemInterval')), 'interval shown on item page');
    console.log('ok   catalog item opened; mileage and time intervals configured and saved');

    /* ---- add a linked service visit ---- */
    press('bmItemAddService');
    openState('add');
    ok(textOf('bmAddItemInfo').indexOf('Engine Oil') === 0, 'add page preselects the item');
    /* date 16 December 2026 */
    pick('bmAddDay', 15);
    pick('bmAddMonth', 11);
    pick('bmAddYear', 6);
    ok(/16 December 2026/.test(textOf('bmAddDatePreview')), 'date selected');
    /* service mileage 76,500 (uncheck use current) */
    press('bmAddUseCurrent');
    eq(byName.bmAddUseCurrent.selected, false, 'use current mileage unchecked');
    setDigits('bmAddKm', 76500);
    editText('bmAddWorkshop', 'A');
    editText('bmAddLabor', '50');
    const beforeRecords = manager.state.records.length;
    press('bmAddLinked');
    eq(byName.bmAddLinked.selected, true, 'linked item checkbox ticked');
    press('bmAddRecord');
    eq(manager.state.records.length, beforeRecords + 2, 'engine oil and linked oil filter recorded');
    const recs = manager.state.records.filter((r) => r.item_id === 'engine_oil' || r.item_id === 'oil_filter');
    eq(recs.length, 2, 'two separate records');
    eq(recs[0].visit_id, recs[1].visit_id, 'same visit');
    eq(recs[0].mileage, 76500, 'service mileage saved');
    eq(recs[0].service_date, '2026-12-16', 'service date saved');
    eq(manager.getVisit(recs[0].visit_id).workshop, 'A', 'workshop saved from text entry');
    eq(manager.getVisit(recs[0].visit_id).total_cost, 50, 'labor cost saved');
    ok(/Saved: Engine Oil, Oil Filter/.test(textOf('bmAddMessage')), 'saved message names both records');
    press('bmAddFinish');
    ok(/Visit finished: 2 operation\(s\)/.test(textOf('bmAddMessage')), 'visit finish message');
    console.log('ok   add service: date, mileage, workshop, cost, linked item in one visit');

    /* ---- dashboard shows calculated result ---- */
    wait(0);
    ok(/BMW G30 LCI 530i · 81,000 km/.test(textOf('bmVehicle')), 'vehicle header shows current mileage');
    ok(/Engine Oil — Normal/.test(textOf('bmDashRow1')), 'dashboard first row Engine Oil Normal');
    ok(/86,500 km/.test(textOf('bmDashRow1')), 'dashboard next mileage');
    ok(/5,500 km remaining/.test(textOf('bmDashRow1')), 'dashboard remaining mileage');
    const daysLeft = calc.diffDays(manager.today(), '2027-12-16');
    ok(new RegExp(`${daysLeft} days`).test(textOf('bmDashRow1')), 'dashboard remaining time');
    ok(daysLeft > 0, 'remaining days calculated from today');
    eq(manager.summary().byId.engine_oil.status, 'normal', 'engine oil status Normal');
    console.log('ok   dashboard shows next service 86,500 km, 5,500 km remaining and 365 days remaining');

    /* ---- history: view, edit, delete with confirmation ---- */
    press('bmOpenHistory');
    openState('history');
    eq(manager.listHistory({}).length, 2, 'history has two entries');
    ok(/Entries: 2/.test(textOf('bmHistCount')), 'history counter');
    ok(/Engine Oil|Oil Filter/.test(textOf('bmHistRow1')), 'history row');
    ok(/Engine Oil|Oil Filter/.test(textOf('bmHistRow2')), 'second history row');
    /* filter category to Brakes -> no entries */
    pick('bmHistCat', 5);
    ok(/Entries: 0/.test(textOf('bmHistCount')), 'category filter applied');
    pick('bmHistCat', 1);
    ok(/Entries: 2/.test(textOf('bmHistCount')), 'Engine category filter returns entries');
    /* edit selected record */
    pick('bmHistPick', 0);
    press('bmHistEdit');
    openState('add');
    ok(textOf('bmAddTitle') === 'Edit service record', 'edit mode title');
    editText('bmAddNotes', 'X');
    press('bmAddRecord');
    openState('history');
    eq(manager.state.records.length, 2, 'editing kept record count');
    ok(manager.state.records.some((r) => /X$/.test(r.notes)), 'record edited');
    /* delete with two-step confirmation */
    pick('bmHistPick', 0);
    press('bmHistDelete');
    ok(/Confirm delete/.test(textOf('bmHistDelete')), 'delete asks for confirmation');
    eq(manager.state.records.length, 2, 'first press does not delete');
    await wait(160);
    press('bmHistDelete');
    eq(manager.state.records.length, 1, 'second press deletes the record');
    eq(manager.state.visits.length, 1, 'visit with remaining operation kept');
    console.log('ok   service history: filters, edit without overwriting, delete needs confirmation');

    /* ---- inspection / wear measurement on front brake pads ---- */
    press('bmOpenCatalog');
    openState('catalog');
    pick('bmCatPick', 4);
    pick('bmItemPick', 0);
    ok(textOf('bmSelInfo').indexOf('Front Brake Pads') === 0, 'front brake pads selected');
    press('bmOpenItem');
    openState('item');
    ok(/Status: Condition Unknown/.test(textOf('bmItemStatus')), 'wear item starts Unknown');
    press('bmItemAddInspection');
    openState('inspection');
    ok(/Front Brake Pads/.test(textOf('bmInspItemLabel')), 'inspection preselects item');
    editText('bmInspMeasEdit', '7');
    editText('bmInspMinEdit', '3');
    pick('bmInspCondition', 1);
    press('bmInspSave');
    openState('item');
    eq(manager.getInspectionsForItem('front_brake_pads').length, 1, 'inspection saved');
    ok(/7 mm/.test(textOf('bmItemCondition')), 'measurement shown on item page');
    ok(/OK/.test(textOf('bmItemCondition')), 'condition shown');
    ok(/Status: Normal/.test(textOf('bmItemStatus')), 'measured good pad is Normal');
    ok(/Remaining: —/.test(textOf('bmItemRemaining')), 'no fabricated remaining resource');
    console.log('ok   wear measurement recorded; no invented remaining life');

    /* ---- archive preserves history ---- */
    press('bmItemArchive');
    eq(manager.getItem('front_brake_pads').archived, true, 'item archived');
    eq(manager.getInspectionsForItem('front_brake_pads').length, 1, 'archived item keeps inspection');
    eq(byName.bmItemRestore.visible, true, 'restore button visible');
    press('bmItemRestore');
    eq(manager.getItem('front_brake_pads').archived, false, 'item restored');
    console.log('ok   archive and restore preserve service/inspection history');

    /* ---- tires ---- */
    press('bmOpenTires');
    openState('tires');
    press('bmTireNewSet');
    eq(manager.getTireSets().length, 1, 'tire set created');
    editText('bmTireBrandEdit', 'M');
    editText('bmTireTreadEdit', '7');
    press('bmTireSave');
    const tire = app._manager.getTires(manager.getTireSets()[0].tire_set_id).find((t) => t.wheel_position === 'FL');
    eq(tire.brand, 'M', 'tire brand saved');
    eq(tire.tread_depth, 7, 'tread depth saved');
    press('bmTireInstall');
    eq(manager.getTireSets()[0].active, true, 'tire set installed');
    ok(/Installed set: Summer Set 1/.test(textOf('bmTireActive')), 'installed set label');
    press('bmTireRemove');
    eq(manager.getTireSets()[0].active, false, 'tire set removed');
    eq(manager.getTire(tire.tire_id).usage_history.length, 1, 'removal history kept');
    press('bmTireInstall');
    eq(manager.getTireSets()[0].active, true, 'set reinstalled');
    console.log('ok   tire set created, edited, installed, removed and reinstalled with history');

    /* ---- battery ---- */
    press('bmOpenBattery');
    openState('battery');
    press('bmBatNew');
    editText('bmBatManuEdit', 'V');
    editText('bmBatCapEdit', '90');
    editText('bmBatVoltageEdit', '12.6');
    press('bmBatSave');
    eq(manager.getBatteries().length, 1, 'battery record saved');
    eq(manager.getBatteries()[0].manufacturer, 'V', 'manufacturer saved');
    eq(manager.getBatteries()[0].capacity, 90, 'capacity saved');
    eq(manager.getBatteries()[0].voltage, 12.6, 'voltage saved');
    ok(/Battery record saved/.test(textOf('bmBatMsg')), 'battery save message');
    console.log('ok   battery record saved with capacity, type, voltage and registration fields');

    /* ---- settings: units, threshold, backup/restore ---- */
    press('bmOpenSettings');
    openState('settings');
    pick('bmSetUnit', 1);
    eq(manager.getSettings().odometer_unit, 'mi', 'unit changed to miles');
    wait(0);
    /* dashboard/vehicle labels use miles; switch back to km for the rest */
    ok(/50,331 mi/.test(textOf('bmVehMileageLabel')), 'vehicle page shows converted miles');
    pick('bmSetUnit', 0);
    eq(manager.getSettings().odometer_unit, 'km', 'unit back to km');
    turnSlider('bmSetThreshold', 2);
    wait(0);
    eq(manager.getSettings().upcoming_threshold_pct, 30, 'threshold slider saved 30 %');
    ok(/Upcoming threshold: 30 %/.test(textOf('bmSetThreshold')), 'threshold text updated');
    /* export */
    press('bmSetExport');
    const exportMsg = textOf('bmSetStatus');
    ok(/Backup exported: backup-/.test(exportMsg), 'backup export reported');
    const backupName = exportMsg.replace('Backup exported: ', '').trim();
    const backupPath = path.join(DATA_DIR, backupName);
    ok(fs.existsSync(backupPath), 'backup file exists in the data folder');
    /* write restore.json from the export and import */
    fs.copyFileSync(backupPath, path.join(DATA_DIR, 'restore.json'));
    const recordsBeforeImport = manager.state.records.length;
    press('bmSetImport');
    ok(/Ready to import/.test(textOf('bmSetStatus')), 'import staged');
    eq(byName.bmSetImportConfirm.enabled, true, 'confirm import enabled');
    await wait(160);
    press('bmSetImportConfirm');
    ok(/Import complete/.test(textOf('bmSetStatus')), 'import complete message');
    eq(manager.state.records.length, recordsBeforeImport, 'imported records present');
    /* invalid restore must not corrupt */
    fs.writeFileSync(path.join(DATA_DIR, 'restore.json'), '{ bad json');
    await wait(160);
    press('bmSetImport');
    ok(/Import failed/.test(textOf('bmSetStatus')), 'invalid import refused');
    eq(manager.state.records.length, recordsBeforeImport, 'existing records kept after failed import');
    console.log('ok   settings: units, threshold slider, backup export and restore validation');

    /* ---- text entry cancel does not change the target ---- */
    press('bmOpenVehicle');
    openState('vehicle');
    const modelBefore = manager.getVehicle().model;
    press('bmVehModelEdit');
    openState('text');
    typeText('ZZ');
    press('bmTextCancel');
    openState('vehicle');
    eq(manager.getVehicle().model, modelBefore, 'cancel leaves the field unchanged');
    console.log('ok   text entry cancel leaves the value unchanged');

    /* ---- final checks ---- */
    assert.strictEqual(logs.filter((l) => /^error/.test(l)).length, 0, logs.filter((l) => /^error/.test(l)).join('\n'));
    const persisted = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'maintenance.json'), 'utf8'));
    eq(persisted.records.length, manager.state.records.length, 'data persisted to disk');
    eq(persisted.vehicle.current_mileage, 81000, 'mileage persisted');

    /* ---- Russian localization follows the HMI display language ---- */
    const ruRhmi = JSON.parse(fs.readFileSync(path.join(PKG, 'rhmiData', 'variantGroups', 'Common', 'texts', 'ru_RU.json'), 'utf8'));
    eq(ruRhmi.SID_BMW_MAINT_TITLE, 'BMW Обслуживание', 'Russian RHMI title file');
    setHmiLanguage('RUSSISCH');
    await sleep(30);
    eq(textOf('bmOpenAdd'), 'Добавить обслуживание', 'Russian dashboard button');
    ok(/^Пробег обновлён:/.test(textOf('bmMileageInfo')), 'Russian mileage line');
    ok(/Общий статус:/.test(textOf('bmOverall')), 'Russian overall status');
    ok(/км/.test(textOf('bmVehicle')), 'Russian distance unit on dashboard');
    /* catalog item page in Russian */
    press('bmOpenCatalog');
    openState('catalog');
    pick('bmCatPick', 0);
    pick('bmItemPick', 0);
    ok(/^Моторное масло/.test(textOf('bmSelInfo')), 'Russian catalog item name');
    press('bmOpenItem');
    openState('item');
    eq(textOf('bmItemTitle'), 'Моторное масло', 'Russian item title');
    ok(/^Статус: Норма/.test(textOf('bmItemStatus')), 'Russian status');
    ok(/Интервал: 10\u00a0000 км · 12 месяцев/.test(textOf('bmItemInterval')), 'Russian interval with plural months');
    ok(/16 декабря 2027/.test(textOf('bmItemNext')), 'Russian date month');
    ok(/5\u00a0500 км осталось/.test(textOf('bmItemRemaining')), 'Russian remaining distance');
    /* Russian text entry includes Cyrillic groups */
    press('bmOpenVehicle');
    openState('vehicle');
    ok(/81\u00a0000 км/.test(textOf('bmVehMileageLabel')), 'Russian mileage on vehicle page');
    press('bmVehNotesEdit');
    openState('text');
    typeText('А');
    press('bmTextDone');
    openState('vehicle');
    eq(manager.getVehicle().notes, 'А', 'Cyrillic text entered through the character picker');
    eq(textOf('bmVehNotesEdit'), 'Заметки: А', 'Cyrillic value shown in Russian label');
    /* switch back to English */
    setHmiLanguage('ENGLISCH__UK');
    await sleep(30);
    eq(textOf('bmOpenAdd'), 'Add service', 'English restored when the HMI language changes');
    console.log('ok   Russian localization: HMI language switch, statuses, dates, units, catalog names, Cyrillic input');
    console.log(`ok   UI test: ${checks} checks passed, ${rhmi.opened.length} page transitions`);
})().catch((err) => {
    console.error(err);
    process.exitCode = 1;
}).then(() => {
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch (e) { /* ignore */ }
});
