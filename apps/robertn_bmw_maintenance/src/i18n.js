// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * The app's words in the head unit's display language. The English text is
 * the key: t('Status: {0}', value) returns its translation, or the English
 * key when the active language has no translation. English is the fallback
 * until HMIContext reports a matching language and when it is unavailable.
 */
const LOCALES = require('./locales.js');

let current = null;

function codes() {
    return LOCALES.map((l) => l.code);
}

/* Returns whether the language changed. */
function setHmiLanguage(value) {
    const next = LOCALES.find((l) => typeof value === 'string' && l.hmiLanguages.indexOf(value) >= 0) || null;
    if (next === current) {
        return false;
    }
    current = next;
    return true;
}

function language() {
    return current ? current.code : 'en';
}

function has(key) {
    return !!(current && current.words && Object.prototype.hasOwnProperty.call(current.words, key));
}

function t(key, ...args) {
    const words = current && current.words;
    const text = words && Object.prototype.hasOwnProperty.call(words, key) && typeof words[key] === 'string'
        ? words[key] : key;
    return String(text).replace(/\{(\d+)\}/g, (match, i) =>
        (Number(i) < args.length ? String(args[i]) : match));
}

module.exports = { codes, setHmiLanguage, language, has, t };
