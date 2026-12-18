// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Formatting helpers shared by the UI and the managers. Internal distances
 * are stored in kilometres; display units are converted here only. Dates,
 * units and plural words follow the active HMI language from i18n.js.
 */
const { parseDate, pad2 } = require('./calc.js');
const { t, language } = require('./i18n.js');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_RU = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль',
    'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const MONTHS_RU_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля',
    'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MONTHS_RU_SHORT = ['янв.', 'февр.', 'мар.', 'апр.', 'мая', 'июн.', 'июл.',
    'авг.', 'сент.', 'окт.', 'нояб.', 'дек.'];

const DATE_FORMATS = ['DD MMM YYYY', 'YYYY-MM-DD', 'DD.MM.YYYY'];
const DISTANCE_UNITS = ['km', 'mi'];

function isRu() {
    return language() === 'ru';
}

function monthNames() {
    return isRu() ? MONTHS_RU.slice() : MONTHS.slice();
}

function monthNamesGenitive() {
    return isRu() ? MONTHS_RU_GEN.slice() : MONTHS.slice();
}

function monthNamesShort() {
    return isRu() ? MONTHS_RU_SHORT.slice() : MONTHS_SHORT.slice();
}

function pluralRu(n, forms) {
    const abs = Math.abs(Number(n) || 0);
    const mod100 = abs % 100;
    const mod10 = abs % 10;
    if (mod100 >= 11 && mod100 <= 14) return forms[2];
    if (mod10 === 1) return forms[0];
    if (mod10 >= 2 && mod10 <= 4) return forms[1];
    return forms[2];
}

function dayWordRu(n) {
    return pluralRu(n, ['день', 'дня', 'дней']);
}

function timeWordRu(n, unit) {
    if (unit === 'days') return pluralRu(n, ['день', 'дня', 'дней']);
    if (unit === 'years') return pluralRu(n, ['год', 'года', 'лет']);
    return pluralRu(n, ['месяц', 'месяца', 'месяцев']);
}

function formatDate(iso, style) {
    const p = parseDate(iso);
    if (!p) {
        return '—';
    }
    switch (style) {
    case 'YYYY-MM-DD':
        return iso;
    case 'DD.MM.YYYY':
        return `${pad2(p.d)}.${pad2(p.m)}.${p.y}`;
    case 'DD MMM YYYY':
    default:
        return `${p.d} ${monthNamesGenitive()[p.m - 1]} ${p.y}`;
    }
}

function formatDateShort(iso, style) {
    const p = parseDate(iso);
    if (!p) {
        return '—';
    }
    switch (style) {
    case 'YYYY-MM-DD':
        return iso;
    case 'DD.MM.YYYY':
        return `${pad2(p.d)}.${pad2(p.m)}.${p.y}`;
    case 'DD MMM YYYY':
    default:
        return `${p.d} ${monthNamesShort()[p.m - 1]} ${p.y}`;
    }
}

function groupThousands(n) {
    const sign = n < 0 ? '-' : '';
    const sep = isRu() ? '\u00a0' : ',';
    const digits = String(Math.abs(Math.round(n)));
    let out = '';
    for (let i = 0; i < digits.length; i += 1) {
        if (i > 0 && (digits.length - i) % 3 === 0) {
            out += sep;
        }
        out += digits[i];
    }
    return sign + out;
}

function kmToDisplay(km, unit) {
    if (unit === 'mi') {
        return km * 0.621371;
    }
    return km;
}

function displayToKm(value, unit) {
    if (unit === 'mi') {
        return value / 0.621371;
    }
    return value;
}

function formatDistance(km, unit) {
    if (km == null || !Number.isFinite(Number(km))) {
        return '—';
    }
    const u = unit === 'mi' ? 'mi' : 'km';
    return `${groupThousands(kmToDisplay(Number(km), u))} ${t(u)}`;
}

function formatDistanceValue(km, unit) {
    if (km == null || !Number.isFinite(Number(km))) {
        return 0;
    }
    return Math.round(kmToDisplay(Number(km), unit));
}

function formatRemaining(remainingKm, unit) {
    if (remainingKm == null) {
        return '—';
    }
    const n = Number(remainingKm);
    if (n < 0) {
        return isRu()
            ? `просрочено на ${formatDistance(Math.abs(n), unit)}`
            : `${formatDistance(Math.abs(n), unit)} overdue`;
    }
    return isRu()
        ? `${formatDistance(n, unit)} осталось`
        : `${formatDistance(n, unit)} remaining`;
}

function formatDays(days) {
    if (days == null) {
        return '—';
    }
    const n = Number(days);
    if (isRu()) {
        return n < 0
            ? `просрочено на ${Math.abs(n)} ${dayWordRu(n)}`
            : `${n} ${dayWordRu(n)}`;
    }
    if (n < 0) {
        return `${Math.abs(n)} day${Math.abs(n) === 1 ? '' : 's'} overdue`;
    }
    return `${n} day${n === 1 ? '' : 's'}`;
}

function formatTimeRemaining(days) {
    if (days == null) {
        return '—';
    }
    const n = Number(days);
    if (isRu()) {
        return n < 0
            ? `просрочено на ${Math.abs(n)} ${dayWordRu(n)}`
            : `осталось ${n} ${dayWordRu(n)}`;
    }
    if (n < 0) {
        return `${Math.abs(n)} day${Math.abs(n) === 1 ? '' : 's'} overdue`;
    }
    return `${n} day${n === 1 ? '' : 's'} remaining`;
}

function formatInterval(mileage, time, timeUnit) {
    const parts = [];
    if (mileage > 0) {
        parts.push(`${groupThousands(mileage)} ${t('km')}`);
    }
    if (time > 0) {
        if (isRu()) {
            parts.push(`${time} ${timeWordRu(time, timeUnit)}`);
        } else {
            const unit = timeUnit === 'days' ? (time === 1 ? 'day' : 'days')
                : timeUnit === 'years' ? (time === 1 ? 'year' : 'years')
                    : (time === 1 ? 'month' : 'months');
            parts.push(`${time} ${unit}`);
        }
    }
    return parts.length ? parts.join(' · ') : t('Not set');
}

function formatCost(value) {
    if (value === null || value === undefined || value === '') {
        return '—';
    }
    const n = Number(value);
    if (!Number.isFinite(n)) {
        return '—';
    }
    const fixed = n.toFixed(2);
    return isRu() ? fixed.replace('.', ',') : fixed;
}

function formatCostPair(labor, parts) {
    const total = (Number(labor) || 0) + (Number(parts) || 0);
    return `${formatCost(total)} total (${formatCost(labor)} labour + ${formatCost(parts)} parts)`;
}

function parseNumberText(text) {
    if (text === null || text === undefined) {
        return { ok: false, error: 'Enter a number' };
    }
    const s = String(text).trim().replace(',', '.');
    if (!/^-?\d+(?:\.\d+)?$/.test(s)) {
        return { ok: false, error: 'Enter a number' };
    }
    const n = Number(s);
    if (!Number.isFinite(n)) {
        return { ok: false, error: 'Enter a number' };
    }
    return { ok: true, value: n };
}

function formatDateFromParts(day, month, year) {
    const d = Number(day);
    const m = Number(month);
    const y = Number(year);
    if (!Number.isInteger(d) || !Number.isInteger(m) || !Number.isInteger(y)) {
        return null;
    }
    const iso = `${y}-${pad2(m)}-${pad2(d)}`;
    return parseDate(iso) ? iso : null;
}

function dateParts(iso) {
    const p = parseDate(iso);
    return p ? { day: p.d, month: p.m, year: p.y } : null;
}

module.exports = {
    MONTHS,
    MONTHS_SHORT,
    monthNames,
    monthNamesGenitive,
    monthNamesShort,
    DATE_FORMATS,
    DISTANCE_UNITS,
    formatDate,
    formatDateShort,
    formatDistance,
    formatDistanceValue,
    formatRemaining,
    formatDays,
    formatTimeRemaining,
    formatInterval,
    formatCost,
    formatCostPair,
    parseNumberText,
    formatDateFromParts,
    dateParts,
    kmToDisplay,
    displayToKm,
    groupThousands
};
