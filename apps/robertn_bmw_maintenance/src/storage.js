// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Local persistent storage. One JSON document in the app's private data
 * folder, written atomically: a temporary file is written and flushed, the
 * previous document is kept as a .bak copy, and the temporary file is then
 * renamed over the document. A failed write leaves the previous document
 * untouched.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const MAIN_FILE = 'maintenance.json';
const BACKUP_SUFFIX = '.bak';

function mkdirp(dir) {
    if (fs.existsSync(dir)) {
        return;
    }
    const parent = path.dirname(dir);
    if (parent && parent !== dir) {
        mkdirp(parent);
    }
    try {
        fs.mkdirSync(dir);
    } catch (e) {
        if (!fs.existsSync(dir)) {
            throw e;
        }
    }
}

function isWritableDir(dir) {
    try {
        mkdirp(dir);
        const probe = path.join(dir, `.write-test-${process.pid}`);
        fs.writeFileSync(probe, 'ok');
        fs.unlinkSync(probe);
        return true;
    } catch (e) {
        return false;
    }
}

function readRunnerConfig(configPath) {
    try {
        const raw = fs.readFileSync(configPath, 'utf8');
        const cfg = JSON.parse(raw);
        if (cfg && typeof cfg.DATA_RELATIVE_PATH === 'string') {
            return path.resolve(path.dirname(configPath), cfg.DATA_RELATIVE_PATH);
        }
    } catch (e) {
        /* no runnerConfig beside this bundle */
    }
    return null;
}

/* Picks the app's private data folder: an explicit override (used by tests),
 * the head unit runner's data folder from runnerConfig.json, or a local
 * fallback for desktop runs. */
function resolveDataDir(explicit) {
    if (explicit) {
        return explicit;
    }
    if (process.env.BMW_MAINTENANCE_DATA_DIR) {
        return process.env.BMW_MAINTENANCE_DATA_DIR;
    }
    const candidates = [];
    const addFromDir = (dir) => {
        if (!dir) return;
        const cfg = readRunnerConfig(path.join(dir, 'runnerConfig.json'));
        if (cfg) {
            candidates.push(cfg);
        }
        const jsCfg = readRunnerConfig(path.join(dir, 'javascript', 'runnerConfig.json'));
        if (jsCfg) {
            candidates.push(jsCfg);
        }
        /* Standard layout: <app>/javascript/runner.js -> <app>/data */
        candidates.push(path.resolve(dir, '..', '..', 'data'));
        candidates.push(path.resolve(dir, '..', 'data'));
        candidates.push(path.resolve(dir, 'data'));
    };
    try {
        if (typeof __dirname === 'string') {
            addFromDir(__dirname);
        }
    } catch (e) {
        /* __dirname may be absent inside the linked bundle */
    }
    try {
        const mainFile = (process.mainModule && process.mainModule.filename) ||
            (Array.isArray(process.argv) && process.argv[1]);
        if (mainFile) {
            addFromDir(path.dirname(mainFile));
        }
    } catch (e) {
        /* ignore */
    }
    try {
        addFromDir(process.cwd());
    } catch (e) {
        /* ignore */
    }
    candidates.push(path.join(os.homedir(), '.bmw_maintenance'));
    for (let i = 0; i < candidates.length; i += 1) {
        if (isWritableDir(candidates[i])) {
            return candidates[i];
        }
    }
    const fallback = path.join(os.tmpdir(), 'bmw_maintenance');
    mkdirp(fallback);
    return fallback;
}

class Storage {
    constructor(options) {
        const o = options || {};
        this.dataDir = resolveDataDir(o.dataDir);
        this.fileName = o.fileName || MAIN_FILE;
        this.file = path.join(this.dataDir, this.fileName);
        this.backupFile = `${this.file}${BACKUP_SUFFIX}`;
        this.log = o.log || (() => {});
        mkdirp(this.dataDir);
    }

    exists() {
        return fs.existsSync(this.file);
    }

    /* Returns { state, source, error } or { state: null, source: 'new' }.
     * A corrupt document is never silently discarded: the .bak copy is tried
     * first, and a corrupt file with no usable backup is reported. */
    load() {
        if (!fs.existsSync(this.file)) {
            return { state: null, source: 'new' };
        }
        try {
            const state = JSON.parse(fs.readFileSync(this.file, 'utf8'));
            return { state, source: 'main' };
        } catch (mainError) {
            this.log(`storage: ${this.fileName} is unreadable: ${mainError.message}`);
            if (fs.existsSync(this.backupFile)) {
                try {
                    const state = JSON.parse(fs.readFileSync(this.backupFile, 'utf8'));
                    this.log(`storage: restored ${this.fileName} from its .bak copy`);
                    return { state, source: 'bak', error: mainError.message };
                } catch (bakError) {
                    this.log(`storage: ${this.fileName}.bak is unreadable: ${bakError.message}`);
                }
            }
            return { state: null, source: 'corrupt', error: mainError.message };
        }
    }

    /* Keeps a copy of an unreadable document before a fresh one is created. */
    quarantineCorrupt() {
        if (!fs.existsSync(this.file)) {
            return null;
        }
        const target = path.join(this.dataDir, `maintenance.corrupt-${Date.now()}.json`);
        try {
            fs.copyFileSync(this.file, target);
            return target;
        } catch (e) {
            this.log(`storage: could not preserve corrupt file: ${e.message}`);
            return null;
        }
    }

    save(state) {
        const json = `${JSON.stringify(state, null, 2)}\n`;
        const tmp = `${this.file}.tmp`;
        mkdirp(this.dataDir);
        if (fs.existsSync(this.file)) {
            try {
                fs.copyFileSync(this.file, this.backupFile);
            } catch (e) {
                this.log(`storage: backup copy failed: ${e.message}`);
            }
        }
        let fd = null;
        try {
            fd = fs.openSync(tmp, 'w');
            fs.writeSync(fd, json);
            fs.fsyncSync(fd);
            fs.closeSync(fd);
            fd = null;
            try {
                fs.renameSync(tmp, this.file);
            } catch (renameError) {
                /* Windows can refuse replacing an open file; preserve the
                 * old data by removing the destination and renaming. */
                fs.unlinkSync(this.file);
                fs.renameSync(tmp, this.file);
            }
        } catch (e) {
            if (fd !== null) {
                try { fs.closeSync(fd); } catch (closeError) { /* ignore */ }
            }
            try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch (cleanupError) { /* ignore */ }
            throw e;
        }
    }

    /* Writes a text file in the data folder (backup exports, restore input).
     * Only a plain file name is accepted, never a path outside the folder. */
    writeText(name, text) {
        if (path.basename(name) !== name || name.includes('..')) {
            throw new Error('Invalid file name');
        }
        const target = path.join(this.dataDir, name);
        const tmp = `${target}.tmp`;
        fs.writeFileSync(tmp, text);
        fs.renameSync(tmp, target);
        return target;
    }

    readText(name) {
        if (path.basename(name) !== name || name.includes('..')) {
            throw new Error('Invalid file name');
        }
        const target = path.join(this.dataDir, name);
        return fs.readFileSync(target, 'utf8');
    }
}

module.exports = { Storage, resolveDataDir, MAIN_FILE };
