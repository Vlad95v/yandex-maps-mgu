// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Maintenance calculation engine. Pure functions only: no UI, no storage,
 * no clock of its own (the caller passes today's date). All dates are
 * calendar dates in YYYY-MM-DD form; arithmetic is done in UTC to avoid
 * daylight-saving and local-time drift.
 */

const STATUSES = ['normal', 'upcoming', 'due', 'overdue', 'inspection_required', 'condition_unknown'];
const STATUS_LABELS = {
    normal: 'Normal',
    upcoming: 'Upcoming',
    due: 'Due',
    overdue: 'Overdue',
    inspection_required: 'Inspection Required',
    condition_unknown: 'Condition Unknown'
};
/* Dashboard order: overdue, due, upcoming, inspection required, normal, unknown. */
const STATUS_PRIORITY = {
    overdue: 0,
    due: 1,
    upcoming: 2,
    inspection_required: 3,
    normal: 4,
    condition_unknown: 5
};
const CONDITIONS = ['unknown', 'ok', 'monitor', 'attention', 'replace', 'inspect'];
const TIME_UNITS = ['days', 'months', 'years'];

const DAY_MS = 86400000;

function pad2(n) {
    return n < 10 ? `0${n}` : String(n);
}

/* YYYY-MM-DD of a Date, in local calendar fields. */
function dateOnly(date) {
    const d = date instanceof Date ? date : new Date(date);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function parseDate(iso) {
    if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
        return null;
    }
    const y = Number(iso.slice(0, 4));
    const m = Number(iso.slice(5, 7));
    const d = Number(iso.slice(8, 10));
    if (m < 1 || m > 12 || d < 1 || d > 31) {
        return null;
    }
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
        return null;
    }
    return { y, m, d };
}

function isValidDate(iso) {
    return parseDate(iso) !== null;
}

function utcMs(iso) {
    const p = parseDate(iso);
    return p ? Date.UTC(p.y, p.m - 1, p.d) : NaN;
}

function addDays(iso, days) {
    const p = parseDate(iso);
    if (!p || !Number.isInteger(days)) {
        return null;
    }
    const dt = new Date(Date.UTC(p.y, p.m - 1, p.d + days));
    return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function daysInMonth(year, month) {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/* Adds calendar months, clamping the day to the end of the target month
 * (31 January + 1 month = 28/29 February). */
function addMonths(iso, months) {
    const p = parseDate(iso);
    if (!p || !Number.isInteger(months)) {
        return null;
    }
    const total = p.y * 12 + (p.m - 1) + months;
    const y = Math.floor(total / 12);
    const m = (total % 12 + 12) % 12 + 1;
    const d = Math.min(p.d, daysInMonth(y, m));
    return `${y}-${pad2(m)}-${pad2(d)}`;
}

function addTimeInterval(iso, amount, unit) {
    if (!Number.isInteger(amount) || amount <= 0) {
        return null;
    }
    if (unit === 'days') {
        return addDays(iso, amount);
    }
    if (unit === 'months') {
        return addMonths(iso, amount);
    }
    if (unit === 'years') {
        return addMonths(iso, amount * 12);
    }
    return null;
}

function diffDays(fromIso, toIso) {
    const a = utcMs(fromIso);
    const b = utcMs(toIso);
    if (Number.isNaN(a) || Number.isNaN(b)) {
        return null;
    }
    return Math.round((b - a) / DAY_MS);
}

/* Positive integer or 0 ("not set"). Returns { ok, error }. */
function validateInterval(value, label) {
    const name = label || 'Interval';
    if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
        return { ok: false, error: `${name} must be a whole number` };
    }
    if (value < 0) {
        return { ok: false, error: `${name} cannot be negative` };
    }
    return { ok: true };
}

function validateMileage(value) {
    if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
        return { ok: false, error: 'Mileage must be a whole number' };
    }
    if (value < 0) {
        return { ok: false, error: 'Mileage cannot be negative' };
    }
    if (value > 2000000) {
        return { ok: false, error: 'Mileage is out of range' };
    }
    return { ok: true };
}

function mileageIsStale(updatedAtIso, todayIso, staleDays) {
    if (!updatedAtIso) {
        return true;
    }
    const days = diffDays(updatedAtIso, todayIso);
    if (days === null) {
        return true;
    }
    return days > (staleDays || 30);
}

function makeResult(item, fields) {
    return Object.assign({
        item_id: item.item_id,
        item_name: item.item_name,
        category_id: item.category_id,
        tracking_type: item.tracking_type,
        status: 'condition_unknown',
        status_label: STATUS_LABELS.condition_unknown,
        tracking_note: item.tracking_note || '',
        last_service_date: null,
        last_service_mileage: null,
        last_inspection_date: null,
        last_inspection_mileage: null,
        measurement_value: null,
        measurement_unit: item.measurement_unit || null,
        minimum_value: null,
        condition: null,
        recommended_action: null,
        next_service_mileage: null,
        next_service_date: null,
        remaining_km: null,
        remaining_days: null,
        mileage_interval: 0,
        time_interval: 0,
        time_interval_unit: 'months',
        overdue_km: null,
        overdue_days: null,
        interval_configured: false,
        archived: !!item.archived,
        is_active: item.is_active !== false,
        notes: item.notes || ''
    }, fields || {});
}

function sortByDateDesc(list, dateKey) {
    return list.slice().sort((a, b) => {
        const da = a[dateKey] || '';
        const db = b[dateKey] || '';
        if (da !== db) {
            return da < db ? 1 : -1;
        }
        const ma = Number(a.mileage || 0);
        const mb = Number(b.mileage || 0);
        if (ma !== mb) {
            return mb - ma;
        }
        return String(b.record_id || b.inspection_id || '').localeCompare(String(a.record_id || a.inspection_id || ''));
    });
}

function latestOf(list, dateKey) {
    if (!list || !list.length) {
        return null;
    }
    return sortByDateDesc(list, dateKey)[0];
}

function combineStatus(a, b) {
    if (!a) return b;
    if (!b) return a;
    return STATUS_PRIORITY[b] < STATUS_PRIORITY[a] ? b : a;
}

function conditionToStatus(condition) {
    switch (condition) {
    case 'ok': return 'normal';
    case 'monitor': return 'upcoming';
    case 'attention': return 'upcoming';
    case 'replace': return 'due';
    case 'inspect': return 'inspection_required';
    default: return 'condition_unknown';
    }
}

function measurementStatus(insp) {
    if (!insp || insp.measurement_value == null || insp.minimum_value == null) {
        return null;
    }
    const v = Number(insp.measurement_value);
    const min = Number(insp.minimum_value);
    if (!Number.isFinite(v) || !Number.isFinite(min)) {
        return null;
    }
    if (v < min) {
        return 'overdue';
    }
    if (v === min) {
        return 'due';
    }
    return null;
}

function computeScheduled(item, ctx, sourceItem, sourceRecords) {
    const effective = sourceItem || item;
    const mileageInterval = effective.allows_mileage_interval ? Number(effective.mileage_interval || 0) : 0;
    const timeInterval = effective.allows_time_interval ? Number(effective.time_interval || 0) : 0;
    const timeUnit = effective.time_interval_unit || 'months';
    const base = makeResult(item, {
        mileage_interval: mileageInterval,
        time_interval: timeInterval,
        time_interval_unit: timeUnit,
        interval_configured: mileageInterval > 0 || timeInterval > 0
    });
    const ownRecords = ctx.recordsByItem.get(item.item_id) || [];
    const ownLatest = latestOf(ownRecords, 'service_date');
    const sourceLatest = latestOf(sourceRecords || ownRecords, 'service_date');
    if (ownLatest) {
        base.last_service_date = ownLatest.service_date;
        base.last_service_mileage = ownLatest.mileage;
    } else if (sourceLatest) {
        base.last_service_date = sourceLatest.service_date;
        base.last_service_mileage = sourceLatest.mileage;
    }
    if (!base.interval_configured) {
        return base;
    }
    const baseline = sourceLatest || ownLatest;
    if (!baseline) {
        return base;
    }
    let status = 'normal';
    let remainingKm = null;
    let remainingDays = null;
    let nextMileage = null;
    let nextDate = null;
    let overdueKm = null;
    let overdueDays = null;

    if (mileageInterval > 0) {
        nextMileage = Number(baseline.mileage) + mileageInterval;
        base.next_service_mileage = nextMileage;
        if (ctx.currentMileageKnown && Number.isFinite(Number(ctx.currentMileage))) {
            remainingKm = nextMileage - Number(ctx.currentMileage);
            base.remaining_km = remainingKm;
            if (remainingKm < 0) {
                overdueKm = Math.abs(remainingKm);
                status = combineStatus(status, 'overdue');
            } else if (remainingKm === 0) {
                status = combineStatus(status, 'due');
            } else if (remainingKm / mileageInterval <= ctx.thresholdPct / 100) {
                status = combineStatus(status, 'upcoming');
            }
        }
    }
    if (timeInterval > 0) {
        nextDate = addTimeInterval(baseline.service_date, timeInterval, timeUnit);
        base.next_service_date = nextDate;
        if (nextDate) {
            const totalDays = diffDays(baseline.service_date, nextDate);
            remainingDays = diffDays(ctx.today, nextDate);
            base.remaining_days = remainingDays;
            if (remainingDays < 0) {
                overdueDays = Math.abs(remainingDays);
                status = combineStatus(status, 'overdue');
            } else if (remainingDays === 0) {
                status = combineStatus(status, 'due');
            } else if (totalDays > 0 && remainingDays / totalDays <= ctx.thresholdPct / 100) {
                status = combineStatus(status, 'upcoming');
            }
        }
    }
    /* A mileage-only schedule cannot be judged while the current mileage is
     * unknown: never assume that the last recorded mileage is current. */
    if (mileageInterval > 0 && timeInterval === 0 && !ctx.currentMileageKnown) {
        status = 'condition_unknown';
        base.remaining_km = null;
    }
    base.status = status;
    base.status_label = STATUS_LABELS[status];
    base.overdue_km = overdueKm;
    base.overdue_days = overdueDays;
    return base;
}

function applyInspectionResult(base, insp, isWear) {
    base.condition = insp.condition || 'unknown';
    base.measurement_value = insp.measurement_value != null ? insp.measurement_value : null;
    base.measurement_unit = insp.measurement_unit || base.measurement_unit;
    base.minimum_value = insp.minimum_value != null ? insp.minimum_value : null;
    base.recommended_action = insp.recommended_action || null;
    base.last_inspection_date = insp.inspection_date;
    base.last_inspection_mileage = insp.mileage;
    let status = conditionToStatus(base.condition);
    const measured = measurementStatus(insp);
    if (measured) {
        status = combineStatus(status, measured);
    }
    if (status === 'condition_unknown' && isWear) {
        /* A measurement without a condition is still data, but no condition
         * conclusion is invented from it unless a minimum is known. */
        status = 'normal';
    }
    base.status = status;
    base.status_label = STATUS_LABELS[status];
    return base;
}

function computeWearOrCondition(item, ctx) {
    const base = makeResult(item, { measurement_unit: item.measurement_unit || null });
    const records = ctx.recordsByItem.get(item.item_id) || [];
    const inspections = ctx.inspectionsByItem.get(item.item_id) || [];
    const latestRecord = latestOf(records, 'service_date');
    const latestInsp = latestOf(inspections, 'inspection_date');
    if (latestRecord) {
        base.last_service_date = latestRecord.service_date;
        base.last_service_mileage = latestRecord.mileage;
    }
    if (!latestInsp) {
        if (latestRecord) {
            base.status = 'normal';
            base.status_label = STATUS_LABELS.normal;
            base.condition = 'ok';
            return base;
        }
        base.status = 'condition_unknown';
        base.status_label = STATUS_LABELS.condition_unknown;
        return base;
    }
    applyInspectionResult(base, latestInsp, item.tracking_type === 'wear');
    if (latestRecord && (!latestInsp.inspection_date || latestRecord.service_date > latestInsp.inspection_date)) {
        /* Replaced after the last measurement: the condition is known to be
         * reset, but no new measurement is fabricated. */
        base.status = 'normal';
        base.status_label = STATUS_LABELS.normal;
        base.condition = 'ok';
        base.last_inspection_date = latestInsp.inspection_date;
        base.last_inspection_mileage = latestInsp.mileage;
        base.measurement_value = latestInsp.measurement_value != null ? latestInsp.measurement_value : null;
        base.minimum_value = latestInsp.minimum_value != null ? latestInsp.minimum_value : null;
    }
    return base;
}

function computeItemStatus(item, ctx) {
    if (!item) {
        return null;
    }
    if (item.tracking_type === 'scheduled' || item.tracking_type === 'periodic' || item.tracking_type === 'linked') {
        let source = item;
        let sourceRecords;
        if (item.linked_to && ctx.itemsById[item.linked_to]) {
            source = ctx.itemsById[item.linked_to];
            sourceRecords = ctx.recordsByItem.get(source.item_id) || [];
        }
        return computeScheduled(item, ctx, source, sourceRecords);
    }
    return computeWearOrCondition(item, ctx);
}

function buildContext(state, todayIso, ctxOptions) {
    const o = ctxOptions || {};
    const recordsByItem = new Map();
    (state.records || []).forEach((r) => {
        if (!recordsByItem.has(r.item_id)) {
            recordsByItem.set(r.item_id, []);
        }
        recordsByItem.get(r.item_id).push(r);
    });
    const inspectionsByItem = new Map();
    (state.inspections || []).forEach((r) => {
        if (!inspectionsByItem.has(r.item_id)) {
            inspectionsByItem.set(r.item_id, []);
        }
        inspectionsByItem.get(r.item_id).push(r);
    });
    const itemsById = {};
    (state.items || []).forEach((i) => { itemsById[i.item_id] = i; });
    const vehicle = state.vehicle || {};
    const currentMileageKnown = vehicle.mileage_updated_at != null && vehicle.mileage_updated_at !== '';
    const thresholdPct = o.thresholdPct != null ? o.thresholdPct
        : (state.settings && Number.isFinite(Number(state.settings.upcoming_threshold_pct))
            ? Number(state.settings.upcoming_threshold_pct) : 20);
    return {
        recordsByItem,
        inspectionsByItem,
        itemsById,
        currentMileage: vehicle.current_mileage != null ? Number(vehicle.current_mileage) : 0,
        currentMileageKnown,
        today: todayIso || dateOnly(new Date()),
        thresholdPct
    };
}

function compareStatuses(a, b) {
    const pa = STATUS_PRIORITY[a.status] !== undefined ? STATUS_PRIORITY[a.status] : 99;
    const pb = STATUS_PRIORITY[b.status] !== undefined ? STATUS_PRIORITY[b.status] : 99;
    if (pa !== pb) {
        return pa - pb;
    }
    const ka = a.remaining_km != null ? a.remaining_km : Number.MAX_SAFE_INTEGER;
    const kb = b.remaining_km != null ? b.remaining_km : Number.MAX_SAFE_INTEGER;
    if (ka !== kb) {
        return ka - kb;
    }
    const da = a.remaining_days != null ? a.remaining_days : Number.MAX_SAFE_INTEGER;
    const db = b.remaining_days != null ? b.remaining_days : Number.MAX_SAFE_INTEGER;
    if (da !== db) {
        return da - db;
    }
    return String(a.item_name).localeCompare(String(b.item_name));
}

function computeAll(state, todayIso, ctxOptions) {
    const ctx = buildContext(state, todayIso, ctxOptions);
    const byId = {};
    const all = [];
    (state.items || []).forEach((item) => {
        const result = computeItemStatus(item, ctx);
        byId[item.item_id] = result;
        all.push(result);
    });
    const activeItems = (state.items || []).filter((i) => !i.archived && i.is_active !== false);
    const activeSorted = activeItems.map((i) => byId[i.item_id]).filter(Boolean).sort(compareStatuses);
    const counts = {};
    STATUSES.forEach((s) => { counts[s] = 0; });
    activeSorted.forEach((r) => { counts[r.status] = (counts[r.status] || 0) + 1; });
    const overall = activeSorted.length ? activeSorted[0].status : 'normal';
    return {
        today: ctx.today,
        byId,
        all,
        activeSorted,
        counts,
        overall,
        overall_label: STATUS_LABELS[overall],
        threshold_pct: ctx.thresholdPct,
        current_mileage_known: ctx.currentMileageKnown
    };
}

module.exports = {
    STATUSES,
    STATUS_LABELS,
    STATUS_PRIORITY,
    CONDITIONS,
    TIME_UNITS,
    pad2,
    dateOnly,
    parseDate,
    isValidDate,
    addDays,
    addMonths,
    addTimeInterval,
    diffDays,
    daysInMonth,
    validateInterval,
    validateMileage,
    mileageIsStale,
    computeItemStatus,
    computeAll,
    compareStatuses,
    buildContext,
    conditionToStatus,
    STATUS_ORDER: STATUSES
};
