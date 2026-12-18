// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Backup and restore manager. Exports a versioned JSON document and
 * validates an imported document completely before anything is replaced: a
 * failed import never modifies the existing data.
 */
const {
    BACKUP_FORMAT, SCHEMA_VERSION, APP_VERSION, migrate, validateState, normalizeLoaded
} = require('./model.js');

function pad2(n) {
    return n < 10 ? `0${n}` : String(n);
}

function backupFileName(now) {
    const d = now instanceof Date ? now : new Date(now || Date.now());
    return `backup-${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-` +
        `${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}.json`;
}

function createBackupDocument(state, options) {
    const o = options || {};
    return {
        format: BACKUP_FORMAT,
        schemaVersion: SCHEMA_VERSION,
        appVersion: o.appVersion || APP_VERSION,
        exportedAt: o.exportedAt || new Date().toISOString(),
        data: state
    };
}

function serializeBackup(state, options) {
    return `${JSON.stringify(createBackupDocument(state, options), null, 2)}\n`;
}

function parseBackup(input) {
    let doc;
    if (typeof input === 'string') {
        try {
            doc = JSON.parse(input);
        } catch (e) {
            return { ok: false, error: `Backup is not valid JSON: ${e.message}` };
        }
    } else {
        doc = input;
    }
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
        return { ok: false, error: 'Backup is not a JSON object' };
    }
    if (doc.format !== BACKUP_FORMAT) {
        return { ok: false, error: 'This file is not a BMW Maintenance backup' };
    }
    if (doc.schemaVersion === undefined) {
        return { ok: false, error: 'Backup has no schema version' };
    }
    if (doc.schemaVersion > SCHEMA_VERSION) {
        return { ok: false, error: `Incompatible backup version ${doc.schemaVersion}: newer than this app (${SCHEMA_VERSION})` };
    }
    if (!doc.data || typeof doc.data !== 'object') {
        return { ok: false, error: 'Backup has no application data' };
    }
    let migrated;
    try {
        migrated = migrate(doc.data);
    } catch (e) {
        return { ok: false, error: e.message };
    }
    const check = validateState(migrated);
    if (!check.ok) {
        return { ok: false, error: `Backup data is invalid: ${check.errors.slice(0, 5).join('; ')}` };
    }
    return { ok: true, state: normalizeLoaded(migrated) };
}

class BackupManager {
    constructor(options) {
        const o = options || {};
        this.storage = o.storage;
        this.log = o.log || (() => {});
        this.appVersion = o.appVersion || APP_VERSION;
    }

    exportToFile(state, now) {
        const name = backupFileName(now);
        const text = serializeBackup(state, {
            appVersion: this.appVersion,
            exportedAt: (now instanceof Date ? now : new Date(now || Date.now())).toISOString()
        });
        const target = this.storage.writeText(name, text);
        this.log(`backup exported: ${target}`);
        return { file: name, path: target };
    }

    /* Reads restore.json from the data folder and validates it. The current
     * state is not touched. */
    readRestore() {
        let text;
        try {
            text = this.storage.readText('restore.json');
        } catch (e) {
            return { ok: false, error: 'Put a backup file named restore.json in the data folder first' };
        }
        return parseBackup(text);
    }
}

module.exports = {
    BackupManager,
    createBackupDocument,
    serializeBackup,
    parseBackup,
    backupFileName,
    FORMAT: BACKUP_FORMAT,
    SCHEMA_VERSION
};
