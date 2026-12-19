// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Generates src/locales.js and the RHMI text files from locales/*.json:
 *   { "hmiLanguages": ["RUSSISCH"],
 *     "rhmiTexts": ["ru_RU"],
 *     "words": { "<English>": "<translation>" } }
 * English is always available as the fallback and writes en_GB.json /
 * en_US.json.
 */
const fs = require('fs');
const path = require('path');

const HERE = path.join(__dirname, '..');
const DIR = path.join(HERE, 'locales');
const OUT = path.join(HERE, 'src', 'locales.js');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(HERE, 'mgu-app.json'), 'utf8'));
const TEXTS = path.join(HERE, MANIFEST.tree, 'rhmiData', 'variantGroups', 'Common', 'texts');

const RHMI_TEXTS = {
    SID_BMW_MAINT_TITLE: 'BMW Maintenance'
};
const ENGLISH = ['en_GB', 'en_US'];

function read() {
    const files = fs.readdirSync(DIR).filter((n) => /\.json$/.test(n)).sort();
    return files.map((n) => {
        const l = JSON.parse(fs.readFileSync(path.join(DIR, n), 'utf8').replace(/^\uFEFF/, ''));
        if (!/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(n.slice(0, -5)) || !Array.isArray(l.hmiLanguages) ||
            !Array.isArray(l.rhmiTexts) || !l.words || typeof l.words !== 'object') {
            throw new Error(`locales/${n}: not a locale (hmiLanguages, rhmiTexts, words)`);
        }
        return Object.assign({ code: n.slice(0, -5) }, l);
    });
}

function source() {
    return "'use strict';\n/* The app's languages, written by tools/gen_locales.js from locales/*.json. */\n" +
        `module.exports = ${JSON.stringify(read(), null, 1)};\n`;
}

function texts() {
    const out = {};
    ENGLISH.forEach((n) => { out[`${n}.json`] = RHMI_TEXTS; });
    read().forEach((l) => {
        if (l.code === 'en') return;
        const file = {};
        Object.keys(RHMI_TEXTS).forEach((id) => {
            const en = RHMI_TEXTS[id];
            file[id] = Object.prototype.hasOwnProperty.call(l.words, en) ? l.words[en] : en;
        });
        l.rhmiTexts.forEach((n) => { out[`${n}.json`] = file; });
    });
    return out;
}

function write() {
    fs.writeFileSync(OUT, source());
    const files = texts();
    fs.mkdirSync(TEXTS, { recursive: true });
    Object.keys(files).forEach((n) => fs.writeFileSync(path.join(TEXTS, n), JSON.stringify(files[n], null, 2) + '\n'));
}

if (require.main === module) {
    write();
    console.log(`wrote ${path.relative(process.cwd(), OUT)} and ${Object.keys(texts()).length} RHMI text files`);
}

module.exports = { read, source, texts, write, RHMI_TEXTS, OUT };
