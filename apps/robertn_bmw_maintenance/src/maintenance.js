// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Domain manager: service visits and records, inspections, mileage, tire
 * sets, battery records, settings and backup apply. It owns the persistent
 * state and writes it through the Storage layer after every change.
 * Previous replacements are never overwritten: adding a replacement always
 * creates a new record; editing an interval never touches historic records.
 */
const { Storage } = require('./storage.js');
const {
    createDefaultState, validateState, migrate, normalizeLoaded, APP_VERSION
} = require('./model.js');
const { BackupManager, parseBackup } = require('./backup.js');
const {
    dateOnly, isValidDate, validateInterval, validateMileage, diffDays,
    CONDITIONS, TIME_UNITS
} = require('./calc.js');
const { DISTANCE_UNITS, DATE_FORMATS, parseNumberText } = require('./format.js');
const { ITEMS } = require('./catalog.js');

function clone(v) {
    return JSON.parse(JSON.stringify(v));
}

function slugify(text) {
    return String(text).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'item';
}

function numberOrNull(value, label) {
    if (value === null || value === undefined || value === '') {
        return null;
    }
    let n = value;
    if (typeof value === 'string') {
        const p = parseNumberText(value);
        if (!p.ok) {
            throw new Error(`${label} must be a number`);
        }
        n = p.value;
    }
    if (typeof n !== 'number' || !Number.isFinite(n)) {
        throw new Error(`${label} must be a number`);
    }
    if (n < 0) {
        throw new Error(`${label} cannot be negative`);
    }
    return n;
}

function costOrNull(value, label) {
    return numberOrNull(value, label);
}

class MaintenanceManager {
    constructor(options) {
        const o = options || {};
        this.log = o.log || (() => {});
        this.clock = o.clock || (() => new Date());
        this.storage = o.storage || new Storage({ dataDir: o.dataDir, log: this.log });
        this.backup = new BackupManager({ storage: this.storage, log: this.log, appVersion: APP_VERSION });
        this.loadInfo = null;
        this._load();
    }

    _load() {
        const res = this.storage.load();
        let state = null;
        const info = { source: res.source, error: res.error || null, warnings: [] };
        if (res.state) {
            try {
                const migrated = migrate(res.state);
                const check = validateState(migrated);
                if (!check.ok) {
                    throw new Error(check.errors.join('; '));
                }
                state = normalizeLoaded(migrated);
                if (res.source === 'bak') {
                    info.warnings.push('The main file was unreadable; the last backup copy was loaded.');
                }
            } catch (e) {
                info.error = e.message;
                info.warnings.push(`Stored data could not be loaded: ${e.message}`);
            }
        } else if (res.source === 'corrupt') {
            info.warnings.push('Stored data was unreadable; a fresh database was started and the old file was kept.');
        }
        if (!state) {
            if (info.error) {
                const kept = this.storage.quarantineCorrupt();
                if (kept) {
                    info.quarantined = kept;
                }
            }
            state = createDefaultState(this._nowIso());
        }
        this.state = state;
        this.loadInfo = info;
    }

    _now() {
        const d = this.clock();
        return d instanceof Date ? d : new Date(d);
    }

    _nowIso() {
        return this._now().toISOString();
    }

    today() {
        return dateOnly(this._now());
    }

    _save() {
        this.state.meta = this.state.meta || {};
        this.state.meta.updated_at = this._nowIso();
        try {
            this.storage.save(this.state);
        } catch (e) {
            this.log(`save failed: ${e.message}`);
            throw e;
        }
    }

    _touchAndSave() {
        this._save();
    }

    _nextId(prefix, counterKey, array, key) {
        this.state.counters = this.state.counters || {};
        let n = Number(this.state.counters[counterKey] || 0);
        const exists = (id) => array.some((x) => x[key] === id);
        let id;
        do {
            n += 1;
            id = `${prefix}_${String(n).padStart(6, '0')}`;
        } while (exists(id));
        this.state.counters[counterKey] = n;
        return id;
    }

    summary(today) {
        const calc = require('./calc.js');
        return calc.computeAll(this.state, today || this.today());
    }

    /* ---- vehicle and mileage ---- */
    getVehicle() {
        return this.state.vehicle;
    }

    updateVehicle(patch) {
        const v = this.state.vehicle;
        const p = patch || {};
        const next = Object.assign({}, v);
        ['model', 'chassis', 'engine', 'drivetrain', 'transmission'].forEach((k) => {
            if (p[k] !== undefined) {
                const val = String(p[k]).trim();
                if (!val) {
                    throw new Error(`${k} cannot be empty`);
                }
                next[k] = val;
            }
        });
        if (p.production_year !== undefined) {
            const y = Number(p.production_year);
            if (!Number.isInteger(y) || y < 1900 || y > 2100) {
                throw new Error('Production year is invalid');
            }
            next.production_year = y;
        }
        if (p.vin !== undefined) {
            const vin = String(p.vin).trim().toUpperCase();
            if (vin && !/^[A-Z0-9]{17}$/.test(vin)) {
                throw new Error('VIN must be 17 letters/digits or left empty');
            }
            next.vin = vin;
        }
        if (p.notes !== undefined) {
            next.notes = String(p.notes);
        }
        this.state.vehicle = next;
        this._touchAndSave();
        return next;
    }

    mileageWarning(mileage) {
        const current = this.state.vehicle.current_mileage;
        const known = !!this.state.vehicle.mileage_updated_at;
        if (known && mileage < current) {
            return `Entered mileage is lower than the previous reading (${current} km). It will be recorded as a correction.`;
        }
        return '';
    }

    updateMileage(mileage, options) {
        const check = validateMileage(mileage);
        if (!check.ok) {
            throw new Error(check.error);
        }
        const o = options || {};
        const date = o.date || this.today();
        if (!isValidDate(date)) {
            throw new Error('Mileage update date is invalid');
        }
        const warning = this.mileageWarning(mileage);
        const previous = this.state.vehicle.current_mileage;
        const rec = {
            mileage_record_id: this._nextId('mil', 'mileage', this.state.mileage_history, 'mileage_record_id'),
            mileage,
            recorded_at: date,
            source: o.source || 'manual',
            notes: o.notes || '',
            previous_mileage: this.state.vehicle.mileage_updated_at ? previous : null
        };
        this.state.mileage_history.push(rec);
        this.state.vehicle.current_mileage = mileage;
        this.state.vehicle.mileage_updated_at = date;
        this._touchAndSave();
        return { warning, record: rec };
    }

    /* ---- maintenance catalog items and intervals ---- */
    getCategories() {
        return this.state.categories.slice().sort((a, b) => (a.display_order || 0) - (b.display_order || 0));
    }

    getItems() {
        return this.state.items;
    }

    getItem(itemId) {
        return this.state.items.find((i) => i.item_id === itemId) || null;
    }

    getLinkedItems(item) {
        if (!item) return [];
        const linked = [];
        this.state.items.forEach((other) => {
            if (other.linked_to === item.item_id && !other.archived) {
                linked.push(other);
            }
        });
        if (item.linked_to) {
            const parent = this.getItem(item.linked_to);
            if (parent && !parent.archived) {
                linked.push(parent);
            }
        }
        return linked;
    }

    updateIntervals(itemId, patch) {
        const item = this.getItem(itemId);
        if (!item) {
            throw new Error('Maintenance item not found');
        }
        const p = patch || {};
        const next = Object.assign({}, item);
        if (p.mileage_interval !== undefined) {
            const c = validateInterval(p.mileage_interval, 'Mileage interval');
            if (!c.ok) throw new Error(c.error);
            if (!item.allows_mileage_interval && p.mileage_interval > 0) {
                throw new Error('This item does not use a mileage interval');
            }
            next.mileage_interval = p.mileage_interval;
        }
        if (p.time_interval !== undefined) {
            const c = validateInterval(p.time_interval, 'Time interval');
            if (!c.ok) throw new Error(c.error);
            if (!item.allows_time_interval && p.time_interval > 0) {
                throw new Error('This item does not use a time interval');
            }
            next.time_interval = p.time_interval;
        }
        if (p.time_interval_unit !== undefined) {
            if (TIME_UNITS.indexOf(p.time_interval_unit) < 0) {
                throw new Error('Time interval unit is invalid');
            }
            next.time_interval_unit = p.time_interval_unit;
        }
        this.state.items = this.state.items.map((i) => (i.item_id === itemId ? next : i));
        this._touchAndSave();
        return next;
    }

    archiveItem(itemId, archived) {
        const item = this.getItem(itemId);
        if (!item) {
            throw new Error('Maintenance item not found');
        }
        item.archived = !!archived;
        item.is_active = archived ? false : true;
        this._touchAndSave();
        return item;
    }

    setItemActive(itemId, active) {
        const item = this.getItem(itemId);
        if (!item) {
            throw new Error('Maintenance item not found');
        }
        item.is_active = !!active;
        this._touchAndSave();
        return item;
    }

    addCustomItem(input) {
        const p = input || {};
        const category = this.state.categories.find((c) => c.category_id === p.category_id);
        if (!category) {
            throw new Error('Choose a category');
        }
        const name = String(p.item_name || '').trim();
        if (!name) {
            throw new Error('Item name cannot be empty');
        }
        if (name.length > 80) {
            throw new Error('Item name is too long');
        }
        const allowed = ['scheduled', 'wear', 'condition', 'periodic', 'inspection', 'service'];
        const tracking = p.tracking_type || 'condition';
        if (allowed.indexOf(tracking) < 0) {
            throw new Error('Choose a tracking type');
        }
        const base = `custom_${slugify(name)}`;
        let id = base;
        let suffix = 2;
        while (this.getItem(id)) {
            id = `${base}_${suffix}`;
            suffix += 1;
        }
        const canInterval = tracking === 'scheduled' || tracking === 'periodic';
        const item = {
            item_id: id,
            category_id: category.category_id,
            item_name: name,
            tracking_type: tracking,
            tracking_note: 'Custom item',
            interval_kind: canInterval ? 'mileage_time' : 'none',
            allows_mileage_interval: canInterval,
            allows_time_interval: canInterval,
            linked_to: null,
            composite_group: null,
            mileage_interval: 0,
            time_interval: 0,
            time_interval_unit: 'months',
            measurement_unit: tracking === 'wear' ? 'mm' : null,
            is_active: true,
            custom_item: true,
            archived: false,
            optional: false,
            applicability_unverified: false,
            notes: ''
        };
        this.state.items.push(item);
        this._touchAndSave();
        return item;
    }

    /* ---- service visits and records ---- */
    _checkDate(date, label) {
        if (!isValidDate(date)) {
            throw new Error(`${label} is invalid (use YYYY-MM-DD)`);
        }
    }

    _recordSnapshot(item) {
        const source = item.linked_to ? (this.getItem(item.linked_to) || item) : item;
        return {
            recorded_mileage_interval: source.allows_mileage_interval ? Number(source.mileage_interval || 0) : 0,
            recorded_time_interval: source.allows_time_interval ? Number(source.time_interval || 0) : 0,
            recorded_time_interval_unit: source.time_interval_unit || 'months'
        };
    }

    _createVisit(input) {
        const labor = costOrNull(input.labor_cost, 'Labor cost') || 0;
        const parts = costOrNull(input.parts_cost, 'Parts cost') || 0;
        const visit = {
            visit_id: this._nextId('visit', 'visit', this.state.visits, 'visit_id'),
            service_date: input.service_date,
            mileage: input.mileage,
            workshop: input.workshop || '',
            labor_cost: labor,
            parts_cost: parts,
            total_cost: labor + parts,
            notes: input.notes || '',
            created_at: this._nowIso()
        };
        this.state.visits.push(visit);
        return visit;
    }

    _recalcVisit(visitId) {
        const visit = this.state.visits.find((v) => v.visit_id === visitId);
        if (!visit) return null;
        const recs = this.state.records.filter((r) => r.visit_id === visitId);
        if (!recs.length) {
            return visit;
        }
        let labor = 0;
        let parts = 0;
        recs.forEach((r) => {
            labor += Number(r.labor_cost) || 0;
            parts += Number(r.parts_cost) || 0;
        });
        visit.labor_cost = Math.round(labor * 100) / 100;
        visit.parts_cost = Math.round(parts * 100) / 100;
        visit.total_cost = Math.round((labor + parts) * 100) / 100;
        return visit;
    }

    _defaultOperationType(item) {
        if (['scheduled', 'linked', 'wear', 'periodic'].indexOf(item.tracking_type) >= 0) {
            return 'replacement';
        }
        return 'service';
    }

    addService(input) {
        const p = input || {};
        const item = this.getItem(p.item_id);
        if (!item) {
            throw new Error('Choose a maintenance item');
        }
        if (item.archived) {
            throw new Error('This maintenance item is archived');
        }
        const serviceDate = p.service_date || this.today();
        this._checkDate(serviceDate, 'Service date');
        const mc = validateMileage(p.mileage);
        if (!mc.ok) {
            throw new Error(mc.error);
        }
        const mileage = p.mileage;
        const labor = costOrNull(p.labor_cost, 'Labor cost');
        const parts = costOrNull(p.parts_cost, 'Parts cost');
        const warnings = [];
        if (this.state.vehicle.mileage_updated_at && mileage > this.state.vehicle.current_mileage) {
            warnings.push(`Service mileage is higher than current mileage (${this.state.vehicle.current_mileage} km). Update the vehicle mileage if needed.`);
        }
        let visit = null;
        if (p.visit_id) {
            visit = this.state.visits.find((v) => v.visit_id === p.visit_id);
            if (!visit) {
                throw new Error('Service visit not found');
            }
            if (p.workshop && !visit.workshop) {
                visit.workshop = String(p.workshop);
            }
        } else {
            visit = this._createVisit({
                service_date: serviceDate,
                mileage,
                workshop: p.workshop || '',
                labor_cost: labor,
                parts_cost: parts,
                notes: p.notes || ''
            });
        }
        const snapshot = this._recordSnapshot(item);
        const record = {
            record_id: this._nextId('rec', 'record', this.state.records, 'record_id'),
            visit_id: visit.visit_id,
            item_id: item.item_id,
            operation_type: p.operation_type || this._defaultOperationType(item),
            service_date: serviceDate,
            mileage,
            parts_used: p.parts_used || '',
            part_number: p.part_number || '',
            brand: p.brand || '',
            specification: p.specification || '',
            recorded_mileage_interval: snapshot.recorded_mileage_interval,
            recorded_time_interval: snapshot.recorded_time_interval,
            recorded_time_interval_unit: snapshot.recorded_time_interval_unit,
            labor_cost: labor,
            parts_cost: parts,
            notes: p.notes || '',
            created_at: this._nowIso()
        };
        this.state.records.push(record);
        const records = [record];
        if (p.add_linked) {
            const linked = this.getLinkedItems(item).filter((other) => other.is_active !== false);
            linked.forEach((other) => {
                if (records.some((r) => r.item_id === other.item_id)) {
                    return;
                }
                const snap = this._recordSnapshot(other);
                const linkedRecord = {
                    record_id: this._nextId('rec', 'record', this.state.records, 'record_id'),
                    visit_id: visit.visit_id,
                    item_id: other.item_id,
                    operation_type: 'linked',
                    service_date: serviceDate,
                    mileage,
                    parts_used: '',
                    part_number: '',
                    brand: '',
                    specification: '',
                    recorded_mileage_interval: snap.recorded_mileage_interval,
                    recorded_time_interval: snap.recorded_time_interval,
                    recorded_time_interval_unit: snap.recorded_time_interval_unit,
                    labor_cost: null,
                    parts_cost: null,
                    notes: `Linked to ${item.item_name}`,
                    created_at: this._nowIso()
                };
                this.state.records.push(linkedRecord);
                records.push(linkedRecord);
            });
        }
        this._recalcVisit(visit.visit_id);
        this._touchAndSave();
        return { visit, records, warnings };
    }

    getRecord(recordId) {
        return this.state.records.find((r) => r.record_id === recordId) || null;
    }

    updateRecord(recordId, patch) {
        const rec = this.getRecord(recordId);
        if (!rec) {
            throw new Error('Service record not found');
        }
        const p = patch || {};
        const next = Object.assign({}, rec);
        if (p.item_id !== undefined && p.item_id !== rec.item_id) {
            const item = this.getItem(p.item_id);
            if (!item) throw new Error('Maintenance item not found');
            next.item_id = item.item_id;
            Object.assign(next, this._recordSnapshot(item));
        }
        if (p.service_date !== undefined) {
            this._checkDate(p.service_date, 'Service date');
            next.service_date = p.service_date;
        }
        if (p.mileage !== undefined) {
            const c = validateMileage(p.mileage);
            if (!c.ok) throw new Error(c.error);
            next.mileage = p.mileage;
        }
        if (p.labor_cost !== undefined) next.labor_cost = costOrNull(p.labor_cost, 'Labor cost');
        if (p.parts_cost !== undefined) next.parts_cost = costOrNull(p.parts_cost, 'Parts cost');
        ['operation_type', 'parts_used', 'part_number', 'brand', 'specification', 'notes'].forEach((k) => {
            if (p[k] !== undefined) next[k] = String(p[k]);
        });
        this.state.records = this.state.records.map((r) => (r.record_id === recordId ? next : r));
        if (next.visit_id) {
            const visit = this.state.visits.find((v) => v.visit_id === next.visit_id);
            if (visit) {
                if (p.workshop !== undefined) visit.workshop = String(p.workshop || '');
                /* Keep the visit's date and mileage: editing one operation in
                 * a multi-operation visit must not rewrite its other records. */
            }
            this._recalcVisit(next.visit_id);
        }
        this._touchAndSave();
        return next;
    }

    deleteRecord(recordId) {
        const rec = this.getRecord(recordId);
        if (!rec) {
            throw new Error('Service record not found');
        }
        this.state.records = this.state.records.filter((r) => r.record_id !== recordId);
        if (rec.visit_id) {
            const remaining = this.state.records.filter((r) => r.visit_id === rec.visit_id);
            if (!remaining.length) {
                this.state.visits = this.state.visits.filter((v) => v.visit_id !== rec.visit_id);
            } else {
                this._recalcVisit(rec.visit_id);
            }
        }
        this._touchAndSave();
        return rec;
    }

    getVisit(visitId) {
        return this.state.visits.find((v) => v.visit_id === visitId) || null;
    }

    getRecordsForItem(itemId) {
        return this.state.records.filter((r) => r.item_id === itemId);
    }

    getInspectionsForItem(itemId) {
        return this.state.inspections.filter((r) => r.item_id === itemId);
    }

    /* All service records and inspections as one chronological list. */
    listHistory(filters) {
        const f = filters || {};
        const itemById = {};
        this.state.items.forEach((i) => { itemById[i.item_id] = i; });
        const visitById = {};
        this.state.visits.forEach((v) => { visitById[v.visit_id] = v; });
        const entries = [];
        this.state.records.forEach((r) => {
            const item = itemById[r.item_id];
            const visit = visitById[r.visit_id] || null;
            if (!item) return;
            entries.push({
                kind: 'record',
                id: r.record_id,
                record_id: r.record_id,
                item_id: r.item_id,
                item_name: item.item_name,
                category_id: item.category_id,
                date: r.service_date,
                service_date: r.service_date,
                mileage: r.mileage,
                workshop: visit ? visit.workshop || '' : '',
                operation_type: r.operation_type,
                parts_used: r.parts_used || '',
                brand: r.brand || '',
                specification: r.specification || '',
                part_number: r.part_number || '',
                notes: r.notes || '',
                labor_cost: r.labor_cost,
                parts_cost: r.parts_cost,
                recorded_mileage_interval: r.recorded_mileage_interval,
                recorded_time_interval: r.recorded_time_interval,
                recorded_time_interval_unit: r.recorded_time_interval_unit,
                visit_id: r.visit_id
            });
        });
        this.state.inspections.forEach((r) => {
            const item = itemById[r.item_id];
            if (!item) return;
            entries.push({
                kind: 'inspection',
                id: r.inspection_id,
                inspection_id: r.inspection_id,
                item_id: r.item_id,
                item_name: item.item_name,
                category_id: item.category_id,
                date: r.inspection_date,
                inspection_date: r.inspection_date,
                mileage: r.mileage,
                workshop: '',
                measurement_value: r.measurement_value,
                measurement_unit: r.measurement_unit,
                minimum_value: r.minimum_value,
                condition: r.condition,
                recommended_action: r.recommended_action || '',
                notes: r.notes || '',
                result: r.result || ''
            });
        });
        let out = entries.filter((e) => {
            if (f.category_id && e.category_id !== f.category_id) return false;
            if (f.item_id && e.item_id !== f.item_id) return false;
            if (f.kind && e.kind !== f.kind) return false;
            if (f.date_from && e.date < f.date_from) return false;
            if (f.date_to && e.date > f.date_to) return false;
            if (f.mileage_min != null && e.mileage < f.mileage_min) return false;
            if (f.mileage_max != null && e.mileage > f.mileage_max) return false;
            if (f.workshop && String(e.workshop).toLowerCase().indexOf(String(f.workshop).toLowerCase()) < 0) return false;
            if (f.search) {
                const q = String(f.search).toLowerCase();
                const hay = [e.item_name, e.workshop, e.parts_used, e.brand, e.specification, e.part_number,
                    e.notes, e.recommended_action, e.result].join(' ').toLowerCase();
                if (hay.indexOf(q) < 0) return false;
            }
            return true;
        });
        out.sort((a, b) => {
            if (a.date !== b.date) return a.date < b.date ? 1 : -1;
            if (a.mileage !== b.mileage) return b.mileage - a.mileage;
            return String(b.id).localeCompare(String(a.id));
        });
        return out;
    }

    /* ---- inspections and condition records ---- */
    _cleanInspectionInput(input, existing) {
        const p = input || {};
        const next = existing ? Object.assign({}, existing) : {
            inspection_id: this._nextId('insp', 'inspection', this.state.inspections, 'inspection_id'),
            item_id: null,
            inspection_date: null,
            mileage: 0,
            measurement_value: null,
            measurement_unit: 'mm',
            minimum_value: null,
            condition: 'unknown',
            recommended_action: '',
            replacement_status: '',
            result: '',
            notes: ''
        };
        if (p.item_id !== undefined || !existing) {
            const item = this.getItem(p.item_id || next.item_id);
            if (!item) throw new Error('Choose a maintenance item');
            next.item_id = item.item_id;
            if (!existing && !p.measurement_unit && item.measurement_unit) {
                next.measurement_unit = item.measurement_unit;
            }
        }
        if (p.inspection_date !== undefined || !existing) {
            const date = p.inspection_date || this.today();
            this._checkDate(date, 'Inspection date');
            next.inspection_date = date;
        }
        if (p.mileage !== undefined || !existing) {
            const c = validateMileage(p.mileage);
            if (!c.ok) throw new Error(c.error);
            next.mileage = p.mileage;
        }
        if (p.measurement_value !== undefined) next.measurement_value = numberOrNull(p.measurement_value, 'Measured value');
        if (p.minimum_value !== undefined) next.minimum_value = numberOrNull(p.minimum_value, 'Minimum value');
        if (p.measurement_unit !== undefined) next.measurement_unit = String(p.measurement_unit || '');
        if (p.condition !== undefined) {
            if (CONDITIONS.indexOf(p.condition) < 0) throw new Error('Condition is invalid');
            next.condition = p.condition;
        }
        ['recommended_action', 'replacement_status', 'result', 'notes'].forEach((k) => {
            if (p[k] !== undefined) next[k] = String(p[k] || '');
        });
        return next;
    }

    addInspection(input) {
        const p = input || {};
        const insp = this._cleanInspectionInput(p, null);
        this.state.inspections.push(insp);
        this._touchAndSave();
        return insp;
    }

    getInspection(inspectionId) {
        return this.state.inspections.find((i) => i.inspection_id === inspectionId) || null;
    }

    updateInspection(inspectionId, patch) {
        const existing = this.getInspection(inspectionId);
        if (!existing) throw new Error('Inspection record not found');
        const next = this._cleanInspectionInput(patch, existing);
        this.state.inspections = this.state.inspections.map((i) => (i.inspection_id === inspectionId ? next : i));
        this._touchAndSave();
        return next;
    }

    deleteInspection(inspectionId) {
        const existing = this.getInspection(inspectionId);
        if (!existing) throw new Error('Inspection record not found');
        this.state.inspections = this.state.inspections.filter((i) => i.inspection_id !== inspectionId);
        this._touchAndSave();
        return existing;
    }

    /* ---- tire sets ---- */
    getTireSets() {
        return this.state.tire_sets;
    }

    getTireSet(setId) {
        return this.state.tire_sets.find((s) => s.tire_set_id === setId) || null;
    }

    getTires(setId) {
        return this.state.tires.filter((t) => t.tire_set_id === setId);
    }

    addTireSet(input) {
        const p = input || {};
        const season = p.season || 'Summer';
        const id = this._nextId('set', 'tire_set', this.state.tire_sets, 'tire_set_id');
        const n = this.state.tire_sets.length + 1;
        const name = String(p.name || `${season} Set ${n}`).trim() || `${season} Set ${n}`;
        const set = { tire_set_id: id, name, season, active: !!p.active, notes: p.notes || '', created_at: this._nowIso() };
        this.state.tire_sets.push(set);
        ['FL', 'FR', 'RL', 'RR'].forEach((pos) => {
            this.state.tires.push({
                tire_id: this._nextId('tire', 'tire', this.state.tires, 'tire_id'),
                tire_set_id: id,
                brand: '',
                model: '',
                dimensions: '',
                dot_date: '',
                season,
                wheel_position: pos,
                installation_date: null,
                installation_mileage: null,
                removal_date: null,
                removal_mileage: null,
                tread_depth: null,
                notes: '',
                usage_history: []
            });
        });
        this._touchAndSave();
        return set;
    }

    updateTireSet(setId, patch) {
        const set = this.getTireSet(setId);
        if (!set) throw new Error('Tire set not found');
        const p = patch || {};
        if (p.name !== undefined) {
            const name = String(p.name).trim();
            if (!name) throw new Error('Set name cannot be empty');
            set.name = name;
        }
        if (p.season !== undefined) set.season = String(p.season);
        if (p.notes !== undefined) set.notes = String(p.notes);
        this._touchAndSave();
        return set;
    }

    getTire(tireId) {
        return this.state.tires.find((t) => t.tire_id === tireId) || null;
    }

    updateTire(tireId, patch) {
        const tire = this.getTire(tireId);
        if (!tire) throw new Error('Tire not found');
        const p = patch || {};
        if (p.brand !== undefined) tire.brand = String(p.brand);
        if (p.model !== undefined) tire.model = String(p.model);
        if (p.dimensions !== undefined) tire.dimensions = String(p.dimensions);
        if (p.notes !== undefined) tire.notes = String(p.notes);
        if (p.season !== undefined) tire.season = String(p.season);
        if (p.dot_date !== undefined) {
            const d = String(p.dot_date || '');
            if (d && !isValidDate(d)) throw new Error('DOT date must be a date (YYYY-MM-DD) or empty');
            tire.dot_date = d;
        }
        if (p.tread_depth !== undefined) {
            tire.tread_depth = numberOrNull(p.tread_depth, 'Tread depth');
        }
        if (p.installation_date !== undefined) {
            const d = p.installation_date || null;
            if (d && !isValidDate(d)) throw new Error('Installation date is invalid');
            tire.installation_date = d;
        }
        if (p.installation_mileage !== undefined) {
            if (p.installation_mileage !== null) {
                const c = validateMileage(p.installation_mileage);
                if (!c.ok) throw new Error(c.error);
            }
            tire.installation_mileage = p.installation_mileage;
        }
        if (p.removal_date !== undefined) {
            const d = p.removal_date || null;
            if (d && !isValidDate(d)) throw new Error('Removal date is invalid');
            tire.removal_date = d;
        }
        if (p.removal_mileage !== undefined) {
            if (p.removal_mileage !== null) {
                const c = validateMileage(p.removal_mileage);
                if (!c.ok) throw new Error(c.error);
            }
            tire.removal_mileage = p.removal_mileage;
        }
        this._touchAndSave();
        return tire;
    }

    installTireSet(setId, options) {
        const set = this.getTireSet(setId);
        if (!set) throw new Error('Tire set not found');
        const o = options || {};
        const date = o.date || this.today();
        this._checkDate(date, 'Installation date');
        const mc = validateMileage(o.mileage);
        if (!mc.ok) throw new Error(mc.error);
        const active = this.state.tire_sets.find((s) => s.active && s.tire_set_id !== setId);
        if (active) {
            this.removeTireSet(active.tire_set_id, { date, mileage: o.mileage, quiet: true });
        }
        set.active = true;
        this.getTires(setId).forEach((tire) => {
            tire.installation_date = date;
            tire.installation_mileage = o.mileage;
            tire.removal_date = null;
            tire.removal_mileage = null;
            if (!Array.isArray(tire.usage_history)) tire.usage_history = [];
        });
        this._touchAndSave();
        return set;
    }

    removeTireSet(setId, options) {
        const set = this.getTireSet(setId);
        if (!set) throw new Error('Tire set not found');
        const o = options || {};
        const date = o.date || this.today();
        this._checkDate(date, 'Removal date');
        const mc = validateMileage(o.mileage);
        if (!mc.ok) throw new Error(mc.error);
        set.active = false;
        this.getTires(setId).forEach((tire) => {
            if (!Array.isArray(tire.usage_history)) tire.usage_history = [];
            if (tire.installation_date) {
                tire.usage_history.push({
                    installation_date: tire.installation_date,
                    installation_mileage: tire.installation_mileage,
                    removal_date: date,
                    removal_mileage: o.mileage
                });
            }
            tire.removal_date = date;
            tire.removal_mileage = o.mileage;
        });
        this._touchAndSave();
        return set;
    }

    /* ---- battery records ---- */
    getBatteries() {
        return this.state.batteries;
    }

    getBattery(batteryId) {
        return this.state.batteries.find((b) => b.battery_id === batteryId) || null;
    }

    _cleanBattery(input, existing) {
        const p = input || {};
        const next = existing ? Object.assign({}, existing) : {
            battery_id: this._nextId('bat', 'battery', this.state.batteries, 'battery_id'),
            manufacturer: '',
            model: '',
            battery_type: 'AGM',
            capacity: null,
            installation_date: this.today(),
            installation_mileage: null,
            registration_status: 'unknown',
            test_results: '',
            voltage: null,
            notes: ''
        };
        ['manufacturer', 'model', 'battery_type', 'registration_status', 'test_results', 'notes'].forEach((k) => {
            if (p[k] !== undefined) next[k] = String(p[k]);
        });
        if (p.capacity !== undefined) next.capacity = numberOrNull(p.capacity, 'Capacity');
        if (p.voltage !== undefined) next.voltage = numberOrNull(p.voltage, 'Voltage');
        if (p.installation_date !== undefined) {
            const d = p.installation_date || '';
            if (d && !isValidDate(d)) throw new Error('Installation date is invalid');
            next.installation_date = d;
        }
        if (p.installation_mileage !== undefined) {
            if (p.installation_mileage !== null) {
                const c = validateMileage(p.installation_mileage);
                if (!c.ok) throw new Error(c.error);
            }
            next.installation_mileage = p.installation_mileage;
        }
        return next;
    }

    addBattery(input) {
        const b = this._cleanBattery(input, null);
        this.state.batteries.push(b);
        this._touchAndSave();
        return b;
    }

    updateBattery(batteryId, patch) {
        const existing = this.getBattery(batteryId);
        if (!existing) throw new Error('Battery record not found');
        const next = this._cleanBattery(patch, existing);
        this.state.batteries = this.state.batteries.map((b) => (b.battery_id === batteryId ? next : b));
        this._touchAndSave();
        return next;
    }

    /* ---- settings ---- */
    getSettings() {
        return this.state.settings;
    }

    updateSettings(patch) {
        const p = patch || {};
        const next = Object.assign({}, this.state.settings);
        if (p.odometer_unit !== undefined) {
            if (DISTANCE_UNITS.indexOf(p.odometer_unit) < 0) throw new Error('Mileage unit is invalid');
            next.odometer_unit = p.odometer_unit;
        }
        if (p.date_format !== undefined) {
            if (DATE_FORMATS.indexOf(p.date_format) < 0) throw new Error('Date format is invalid');
            next.date_format = p.date_format;
        }
        if (p.upcoming_threshold_pct !== undefined) {
            const n = Number(p.upcoming_threshold_pct);
            if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error('Upcoming threshold must be 0 to 100 %');
            next.upcoming_threshold_pct = Math.round(n);
        }
        if (p.dashboard_limit !== undefined) {
            const n = Number(p.dashboard_limit);
            if (!Number.isInteger(n) || n < 1 || n > 8) throw new Error('Dashboard items must be 1 to 8');
            next.dashboard_limit = n;
        }
        if (p.show_condition_unknown !== undefined) next.show_condition_unknown = !!p.show_condition_unknown;
        if (p.mileage_stale_days !== undefined) {
            const n = Number(p.mileage_stale_days);
            if (!Number.isInteger(n) || n < 1 || n > 365) throw new Error('Mileage warning days must be 1 to 365');
            next.mileage_stale_days = n;
        }
        if (p.default_time_interval_unit !== undefined) {
            if (TIME_UNITS.indexOf(p.default_time_interval_unit) < 0) throw new Error('Default time unit is invalid');
            next.default_time_interval_unit = p.default_time_interval_unit;
        }
        this.state.settings = next;
        this._touchAndSave();
        return next;
    }

    /* ---- backup and restore ---- */
    exportBackup(now) {
        return this.backup.exportToFile(this.state, now || this._now());
    }

    stageRestore() {
        return this.backup.readRestore();
    }

    applyImportedState(importedState) {
        const check = validateState(importedState);
        if (!check.ok) {
            throw new Error(`Imported data is invalid: ${check.errors.slice(0, 3).join('; ')}`);
        }
        const previous = this.state;
        try {
            this.state = normalizeLoaded(importedState);
            this._save();
        } catch (e) {
            this.state = previous;
            throw e;
        }
        return this.state;
    }

    importBackupText(text) {
        const parsed = parseBackup(text);
        if (!parsed.ok) {
            return parsed;
        }
        try {
            this.applyImportedState(parsed.state);
        } catch (e) {
            return { ok: false, error: e.message };
        }
        return { ok: true, state: this.state };
    }

    snapshot() {
        return clone(this.state);
    }
}

module.exports = { MaintenanceManager, ITEMS };
