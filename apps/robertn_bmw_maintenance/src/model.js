// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Data model: default state, schema validation, migrations and catalog
 * upgrades. All persistent state lives in one JSON document; the store
 * keeps history in separate arrays and never overwrites old records.
 */
const { cloneCatalog, CATEGORIES, ITEMS, TRACKING_TYPES, INTERVAL_KINDS } = require('./catalog.js');
const {
    CONDITIONS, TIME_UNITS, isValidDate, validateMileage, validateInterval
} = require('./calc.js');
const { DATE_FORMATS, DISTANCE_UNITS } = require('./format.js');

const SCHEMA_VERSION = 1;
const BACKUP_FORMAT = 'bmw_maintenance_backup';
const APP_ID = 'bmw_maintenance';
const APP_VERSION = '0.1.0';

function createDefaultState(now) {
    const catalog = cloneCatalog();
    return {
        schemaVersion: SCHEMA_VERSION,
        app: APP_ID,
        vehicle: {
            vehicle_id: 'veh_1',
            model: 'BMW G30 LCI 530i',
            chassis: 'G30',
            production_year: 2021,
            engine: 'B46D',
            drivetrain: 'Rear-Wheel Drive',
            transmission: '8-speed Automatic',
            vin: '',
            current_mileage: 0,
            mileage_updated_at: null,
            notes: ''
        },
        settings: {
            odometer_unit: 'km',
            date_format: 'DD MMM YYYY',
            upcoming_threshold_pct: 20,
            dashboard_limit: 6,
            show_condition_unknown: true,
            mileage_stale_days: 30,
            default_time_interval_unit: 'months'
        },
        categories: catalog.categories,
        items: catalog.items,
        visits: [],
        records: [],
        inspections: [],
        tire_sets: [],
        tires: [],
        batteries: [],
        mileage_history: [],
        counters: {
            visit: 0,
            record: 0,
            inspection: 0,
            tire_set: 0,
            tire: 0,
            battery: 0,
            mileage: 0,
            item: 0
        },
        meta: {
            created_at: now || null,
            updated_at: now || null
        }
    };
}

function isObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isNonNegInt(v) {
    return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

function isNumOrNull(v) {
    return v === null || v === undefined || (typeof v === 'number' && Number.isFinite(v));
}

function validateState(state) {
    const errors = [];
    const err = (msg) => { if (errors.length < 40) errors.push(msg); };
    if (!isObject(state)) {
        return { ok: false, errors: ['State must be an object'] };
    }
    if (state.schemaVersion !== SCHEMA_VERSION) {
        err(`Unsupported schema version: ${state.schemaVersion}`);
    }
    const v = state.vehicle;
    if (!isObject(v)) {
        err('vehicle is missing');
    } else {
        ['vehicle_id', 'model', 'chassis', 'engine', 'drivetrain', 'transmission'].forEach((k) => {
            if (typeof v[k] !== 'string') err(`vehicle.${k} must be text`);
        });
        if (!Number.isInteger(v.production_year)) err('vehicle.production_year must be a year');
        if (typeof v.vin !== 'string') err('vehicle.vin must be text');
        if (!isNonNegInt(v.current_mileage)) err('vehicle.current_mileage must be a non-negative number');
        if (v.mileage_updated_at !== null && v.mileage_updated_at !== '' && !isValidDate(v.mileage_updated_at)) {
            err('vehicle.mileage_updated_at must be a date or null');
        }
        if (typeof v.notes !== 'string') err('vehicle.notes must be text');
    }
    const s = state.settings;
    if (!isObject(s)) {
        err('settings is missing');
    } else {
        if (DISTANCE_UNITS.indexOf(s.odometer_unit) < 0) err('settings.odometer_unit is invalid');
        if (DATE_FORMATS.indexOf(s.date_format) < 0) err('settings.date_format is invalid');
        if (typeof s.upcoming_threshold_pct !== 'number' || !Number.isFinite(s.upcoming_threshold_pct) ||
            s.upcoming_threshold_pct < 0 || s.upcoming_threshold_pct > 100) {
            err('settings.upcoming_threshold_pct must be 0 to 100');
        }
        if (!Number.isInteger(s.dashboard_limit) || s.dashboard_limit < 1 || s.dashboard_limit > 8) {
            err('settings.dashboard_limit must be 1 to 8');
        }
        if (typeof s.show_condition_unknown !== 'boolean') err('settings.show_condition_unknown must be true or false');
        if (!Number.isInteger(s.mileage_stale_days) || s.mileage_stale_days < 1 || s.mileage_stale_days > 365) {
            err('settings.mileage_stale_days must be 1 to 365');
        }
        if (TIME_UNITS.indexOf(s.default_time_interval_unit) < 0) err('settings.default_time_interval_unit is invalid');
    }
    ['categories', 'items', 'visits', 'records', 'inspections', 'tire_sets', 'tires', 'batteries', 'mileage_history']
        .forEach((k) => { if (!Array.isArray(state[k])) err(`${k} must be an array`); });
    if (errors.length) {
        return { ok: false, errors };
    }

    const categoryIds = new Set();
    state.categories.forEach((c, i) => {
        if (!isObject(c) || typeof c.category_id !== 'string' || typeof c.category_name !== 'string') {
            err(`categories[${i}] is invalid`);
        } else if (categoryIds.has(c.category_id)) {
            err(`duplicate category ${c.category_id}`);
        } else {
            categoryIds.add(c.category_id);
        }
    });
    const itemIds = new Set();
    state.items.forEach((it, i) => {
        if (!isObject(it) || typeof it.item_id !== 'string' || typeof it.item_name !== 'string' ||
            typeof it.category_id !== 'string' || TRACKING_TYPES.indexOf(it.tracking_type) < 0) {
            err(`items[${i}] is invalid`);
            return;
        }
        if (itemIds.has(it.item_id)) {
            err(`duplicate item ${it.item_id}`);
        }
        itemIds.add(it.item_id);
        if (!categoryIds.has(it.category_id)) err(`item ${it.item_id}: unknown category`);
        if (INTERVAL_KINDS.indexOf(it.interval_kind) < 0) err(`item ${it.item_id}: invalid interval kind`);
        const mi = validateInterval(it.mileage_interval, 'Mileage interval');
        if (!mi.ok) err(`item ${it.item_id}: ${mi.error}`);
        const ti = validateInterval(it.time_interval, 'Time interval');
        if (!ti.ok) err(`item ${it.item_id}: ${ti.error}`);
        if (TIME_UNITS.indexOf(it.time_interval_unit) < 0) err(`item ${it.item_id}: invalid time unit`);
        if (it.linked_to !== null && it.linked_to !== undefined && typeof it.linked_to !== 'string') {
            err(`item ${it.item_id}: invalid linked item`);
        }
        if (typeof it.is_active !== 'boolean' || typeof it.archived !== 'boolean' || typeof it.custom_item !== 'boolean') {
            err(`item ${it.item_id}: invalid flags`);
        }
        if (it.notes !== undefined && typeof it.notes !== 'string') err(`item ${it.item_id}: notes must be text`);
    });
    state.items.forEach((it) => {
        if (it.linked_to && !itemIds.has(it.linked_to)) {
            err(`item ${it.item_id}: linked item ${it.linked_to} is missing`);
        }
    });
    const visitIds = new Set();
    state.visits.forEach((vs, i) => {
        if (!isObject(vs) || typeof vs.visit_id !== 'string' || !isValidDate(vs.service_date) ||
            !isNonNegInt(vs.mileage) || !isNumOrNull(vs.labor_cost) || !isNumOrNull(vs.parts_cost) ||
            !isNumOrNull(vs.total_cost)) {
            err(`visits[${i}] is invalid`);
            return;
        }
        if (visitIds.has(vs.visit_id)) err(`duplicate visit ${vs.visit_id}`);
        visitIds.add(vs.visit_id);
    });
    const recordIds = new Set();
    state.records.forEach((r, i) => {
        if (!isObject(r) || typeof r.record_id !== 'string' || !itemIds.has(r.item_id) ||
            !isValidDate(r.service_date) || !isNonNegInt(r.mileage) || !isNumOrNull(r.labor_cost) ||
            !isNumOrNull(r.parts_cost) || (r.visit_id != null && !visitIds.has(r.visit_id))) {
            err(`records[${i}] is invalid (or refers to a missing item/visit)`);
            return;
        }
        if (recordIds.has(r.record_id)) err(`duplicate record ${r.record_id}`);
        recordIds.add(r.record_id);
        ['recorded_mileage_interval', 'recorded_time_interval'].forEach((k) => {
            if (r[k] != null) {
                const c = validateInterval(r[k], k);
                if (!c.ok) err(`record ${r.record_id}: ${c.error}`);
            }
        });
    });
    const inspIds = new Set();
    state.inspections.forEach((r, i) => {
        if (!isObject(r) || typeof r.inspection_id !== 'string' || !itemIds.has(r.item_id) ||
            !isValidDate(r.inspection_date) || !isNonNegInt(r.mileage) ||
            !isNumOrNull(r.measurement_value) || !isNumOrNull(r.minimum_value) ||
            CONDITIONS.indexOf(r.condition) < 0) {
            err(`inspections[${i}] is invalid (or refers to a missing item)`);
            return;
        }
        if (inspIds.has(r.inspection_id)) err(`duplicate inspection ${r.inspection_id}`);
        inspIds.add(r.inspection_id);
    });
    const setIds = new Set();
    state.tire_sets.forEach((ts, i) => {
        if (!isObject(ts) || typeof ts.tire_set_id !== 'string' || typeof ts.name !== 'string') {
            err(`tire_sets[${i}] is invalid`);
            return;
        }
        if (setIds.has(ts.tire_set_id)) err(`duplicate tire set ${ts.tire_set_id}`);
        setIds.add(ts.tire_set_id);
        if (typeof ts.season !== 'string') err(`tire set ${ts.tire_set_id}: season must be text`);
        if (typeof ts.active !== 'boolean') err(`tire set ${ts.tire_set_id}: active must be true or false`);
    });
    const tireIds = new Set();
    state.tires.forEach((t, i) => {
        if (!isObject(t) || typeof t.tire_id !== 'string' || !setIds.has(t.tire_set_id) ||
            typeof t.wheel_position !== 'string' || (t.dot_date != null && t.dot_date !== '' && !isValidDate(t.dot_date)) ||
            (t.installation_date != null && t.installation_date !== '' && !isValidDate(t.installation_date)) ||
            (t.removal_date != null && t.removal_date !== '' && !isValidDate(t.removal_date)) ||
            !isNumOrNull(t.installation_mileage) || !isNumOrNull(t.removal_mileage) || !isNumOrNull(t.tread_depth)) {
            err(`tires[${i}] is invalid`);
            return;
        }
        if (tireIds.has(t.tire_id)) err(`duplicate tire ${t.tire_id}`);
        tireIds.add(t.tire_id);
        if (t.usage_history !== undefined && !Array.isArray(t.usage_history)) err(`tire ${t.tire_id}: usage_history must be an array`);
    });
    const batteryIds = new Set();
    state.batteries.forEach((b, i) => {
        if (!isObject(b) || typeof b.battery_id !== 'string' ||
            (b.installation_date != null && b.installation_date !== '' && !isValidDate(b.installation_date)) ||
            !isNumOrNull(b.capacity) || !isNumOrNull(b.installation_mileage) || !isNumOrNull(b.voltage)) {
            err(`batteries[${i}] is invalid`);
            return;
        }
        if (batteryIds.has(b.battery_id)) err(`duplicate battery ${b.battery_id}`);
        batteryIds.add(b.battery_id);
    });
    const milIds = new Set();
    state.mileage_history.forEach((m, i) => {
        if (!isObject(m) || typeof m.mileage_record_id !== 'string' || !isNonNegInt(m.mileage) || !isValidDate(m.recorded_at)) {
            err(`mileage_history[${i}] is invalid`);
            return;
        }
        if (milIds.has(m.mileage_record_id)) err(`duplicate mileage record ${m.mileage_record_id}`);
        milIds.add(m.mileage_record_id);
    });
    return { ok: errors.length === 0, errors };
}

/* Adds any predefined catalog category/item that a stored state lacks; keeps
 * the owner's intervals, notes and custom items untouched. */
function ensureCatalog(state) {
    const categoryIds = new Set(state.categories.map((c) => c.category_id));
    CATEGORIES.forEach((c) => {
        if (!categoryIds.has(c.category_id)) {
            state.categories.push(Object.assign({}, c));
        }
    });
    const itemById = {};
    state.items.forEach((i) => { itemById[i.item_id] = i; });
    ITEMS.forEach((base) => {
        if (!itemById[base.item_id]) {
            state.items.push(Object.assign({}, base));
            return;
        }
        /* fill fields introduced later without overwriting owner settings */
        const current = itemById[base.item_id];
        Object.keys(base).forEach((k) => {
            if (current[k] === undefined) {
                current[k] = base[k];
            }
        });
    });
    state.categories.sort((a, b) => (a.display_order || 0) - (b.display_order || 0));
    return state;
}

function migrate(raw) {
    if (!isObject(raw)) {
        throw new Error('Backup data is not a JSON object');
    }
    if (raw.schemaVersion === undefined) {
        throw new Error('Backup has no schema version');
    }
    if (raw.schemaVersion > SCHEMA_VERSION) {
        throw new Error(`Backup version ${raw.schemaVersion} is newer than this app supports (${SCHEMA_VERSION})`);
    }
    if (raw.schemaVersion < SCHEMA_VERSION) {
        /* Future migrations go here, one step per version. */
        throw new Error(`Backup version ${raw.schemaVersion} is not supported`);
    }
    return raw;
}

function normalizeLoaded(state) {
    const base = createDefaultState();
    const out = Object.assign({}, base, state);
    out.vehicle = Object.assign({}, base.vehicle, state.vehicle || {});
    out.settings = Object.assign({}, base.settings, state.settings || {});
    out.counters = Object.assign({}, base.counters, state.counters || {});
    out.meta = Object.assign({}, base.meta, state.meta || {});
    ['categories', 'items', 'visits', 'records', 'inspections', 'tire_sets', 'tires', 'batteries', 'mileage_history']
        .forEach((k) => { if (!Array.isArray(out[k])) out[k] = []; });
    if (!out.counters || typeof out.counters !== 'object') out.counters = base.counters;
    Object.keys(base.counters).forEach((k) => {
        if (!Number.isInteger(out.counters[k]) || out.counters[k] < 0) out.counters[k] = 0;
    });
    ensureCatalog(out);
    return out;
}

module.exports = {
    SCHEMA_VERSION,
    BACKUP_FORMAT,
    APP_ID,
    APP_VERSION,
    createDefaultState,
    validateState,
    ensureCatalog,
    migrate,
    normalizeLoaded
};
