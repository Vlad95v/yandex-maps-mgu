// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * BMW Maintenance Manager - standalone MGU (iDrive 7) maintenance logbook.
 *
 * Data and calculations live in maintenance.js, calc.js, catalog.js and
 * model.js; this module is the RHMI view/controller. Every page is a child
 * state of the dashboard; the generated ui_names.js is the contract with the
 * RHMI description (tools/gen_ui.js).
 */
const OnlineApp = require('oap-sdk/src/core/OnlineApp.js');
const logging = require('oap-sdk/src/logging/logging');
const someipBuilders = require('oap-sdk/src/someip/someipBuilders');
const i18n = require('./i18n.js');
const { t } = i18n;
const { STATES, COMPONENTS, DROPDOWN_ROWS } = require('./ui_names.js');
const { MaintenanceManager } = require('./maintenance.js');
const calc = require('./calc.js');
const fmt = require('./format.js');
const { APP_VERSION } = require('./model.js');

const logger = logging.getSDKLogger();

const PRESS_DEDUPE_MS = 120;
const ROW_CHARS = 92;
const HMI_CONTEXT = ['de.bmw.infotainment.hmi.hmicontext.HMIContext', 'HMI_CID'];
const YEAR_START = 2020;
const YEAR_COUNT = 16;
const VEHICLE_YEAR_START = 2015;

const TRACKING_LABELS = {
    scheduled: 'Scheduled',
    linked: 'Linked',
    wear: 'Wear-based',
    condition: 'Condition-based',
    periodic: 'Periodic check',
    inspection: 'Inspection',
    service: 'Service record'
};
const TYPE_OPTIONS = [
    ['scheduled', 'Scheduled (mileage + time)'],
    ['wear', 'Wear-based (measured wear)'],
    ['condition', 'Condition-based / repair'],
    ['periodic', 'Periodic check'],
    ['inspection', 'General inspection'],
    ['service', 'Service record only']
];
const DRIVE_OPTIONS = ['Rear-Wheel Drive', 'All-Wheel Drive (xDrive)', 'Front-Wheel Drive'];
const TRANS_OPTIONS = ['8-speed Automatic', '8-speed Sport Automatic', '6-speed Manual', '7-speed Dual-Clutch'];
const TIRE_POSITIONS = ['FL', 'FR', 'RL', 'RR'];
const TIRE_POSITION_NAMES = ['Front Left', 'Front Right', 'Rear Left', 'Rear Right'];
const TIRE_SEASONS = ['Summer', 'Winter', 'All-season'];
const BATTERY_TYPES = ['AGM', 'EFB', 'Standard', 'Lithium'];
const BATTERY_REG = [['registered', 'Registered'], ['not_registered', 'Not registered'], ['unknown', 'Unknown']];
const INSP_UNITS = ['mm', 'V', 'Ah', '%'];
const INSP_CONDITION_LABELS = ['Unknown', 'OK', 'Monitor', 'Attention', 'Replace', 'Inspect'];
const CONDITION_LABELS = {
    unknown: 'Unknown', ok: 'OK', monitor: 'Monitor', attention: 'Attention',
    replace: 'Replace', inspect: 'Inspect'
};
const HISTORY_RANGES = ['All time', 'Last 12 months', 'Last 24 months', 'Last 36 months'];
const HISTORY_RANGE_MONTHS = [0, 12, 24, 36];
const HISTORY_KM_LABELS = ['All mileage', 'Last 10,000 km', 'Last 30,000 km', 'Last 60,000 km'];
const HISTORY_KM_STEPS = [0, 10000, 30000, 60000];
const STALE_DAYS_OPTIONS = [7, 14, 30, 60, 90];
const TIME_UNIT_LABELS = ['Days', 'Months', 'Years'];
const TEXT_GROUPS = [
    { label: 'A - J', chars: 'ABCDEFGHIJ' },
    { label: 'K - T', chars: 'KLMNOPQRST' },
    { label: 'U - Z, 0 - 3', chars: 'UVWXYZ0123' },
    { label: '4 - 9, space - / .', chars: '456789 -/.' },
    { label: 'symbols . , ( ) : ; _ @ + =', chars: '.,():;_@+=' },
    { label: 'a - j', chars: 'abcdefghij' },
    { label: 'k - t', chars: 'klmnopqrst' },
    { label: 'u - z, ! ? _ #', chars: 'uvwxyz!?_#' },
    { label: 'А–И (Cyrillic)', chars: 'АБВГДЕЁЖЗИ' },
    { label: 'Й–Т (Cyrillic)', chars: 'ЙКЛМНОПРСТ' },
    { label: 'У–Ы (Cyrillic)', chars: 'УФХЦЧШЩЪЫ' },
    { label: 'Ь–Я (Cyrillic)', chars: 'ЬЭЮЯ' },
    { label: 'а–и (Cyrillic)', chars: 'абвгдеёжзи' },
    { label: 'й–т (Cyrillic)', chars: 'йклмнопрст' },
    { label: 'у–ы (Cyrillic)', chars: 'уфхцчшщъы' },
    { label: 'ь–я (Cyrillic)', chars: 'ьэюя' }
];

function oneRow(text) {
    const flat = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    return flat.length > ROW_CHARS ? `${flat.slice(0, ROW_CHARS - 1)}…` : flat;
}

function isTrue(raw) {
    return raw === true || raw === 'true' || raw === 1 || raw === '1';
}

function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
}

function pad6(n) {
    const s = String(Math.max(0, Math.min(999999, Math.round(Number(n) || 0))));
    const padded = s.length >= 6 ? s.slice(-6) : '000000'.slice(0, 6 - s.length) + s;
    return padded.split('').map(Number);
}

class BmwMaintenanceApp extends OnlineApp {
    constructor() {
        super();
        this._manager = new MaintenanceManager({ log: (msg) => logger.info(String(msg)) });
        this._summary = null;
        this._states = {};
        this._components = {};
        this._actionById = {};
        this._lastComponent = {};
        this._lastRaw = {};
        this._written = {};
        this._visible = false;
        this._pagesVisible = {};
        this._shownPage = 'main';
        this._sawForeground = false;
        this._shutdownPromise = null;
        this._itemEntries = [];
        this._historyEntries = [];
        this._historyPageEntries = [];
        this._historyWorkshops = [];
        this._initUi();

        this.on('initialized', () => {
            this._appInitialized().catch((err) => logger.error(`bmw_maintenance init failed: ${err && err.message}`));
        });
        this.on('shutdown', (reason) => this._handleShutdown(reason));
        this.on('error', (err) => logger.warn(`OnlineApp error: ${err && err.message}`));
        this.on('entryPointExecute', (uuid) => this._onEntryPointExecute(uuid));
        this.on('changeVisibility', (data) => {
            if (data && data.visible === false) {
                this._setVisible(false);
            }
        });
    }

    /* ---- initial UI state ---- */
    _nowDateParts() {
        const today = this._manager.today();
        const p = fmt.dateParts(today);
        return p || { day: 1, month: 1, year: 2026 };
    }

    _uiDateDefaults() {
        const p = this._nowDateParts();
        return { day: p.day - 1, month: p.month - 1, year: clamp(p.year - YEAR_START, 0, YEAR_COUNT - 1) };
    }

    _initUi(keepStatus) {
        const dateDefaults = this._uiDateDefaults();
        const vehicle = this._manager.getVehicle();
        const settings = this._manager.getSettings();
        const unit = settings.odometer_unit;
        const known = !!vehicle.mileage_updated_at;
        const digits = pad6(fmt.formatDistanceValue(vehicle.current_mileage, unit));
        this._ui = {
            catalog: { catIndex: 0, itemIndex: 0, typeIndex: 0, msg: '' },
            item: { itemId: null, recSelected: 0, deleteConfirm: null, msg: '',
                intervalMileage: 0, intervalTime: 0, intervalUnitIndex: 0, draftLoaded: false },
            add: Object.assign({
                editRecordId: null, visitId: null, catIndex: 0, itemIndex: 0,
                useCurrent: known, kmDigits: digits.slice(), linked: false,
                workshop: '', parts: '', brand: '', specification: '', partNo: '', notes: '',
                labor: '', partsCost: '', msg: '', returnState: STATES.main
            }, dateDefaults),
            history: { catIndex: 0, itemIndex: 0, rangeIndex: 0, kmIndex: 0, workshopIndex: 0, page: 0,
                pickIndex: 0, deleteConfirm: null, search: '', msg: '' },
            vehicle: { kmDigits: digits.slice(), warning: '' },
            settings: { pendingImport: null, status: keepStatus || '' },
            inspection: Object.assign({
                editId: null, catIndex: 0, itemIndex: 0,
                useCurrent: known, kmDigits: digits.slice(), measured: '', minimum: '',
                unitIndex: 0, conditionIndex: 0, action: '', notes: '', msg: '',
                returnState: STATES.main
            }, dateDefaults),
            tires: { setId: null, tireIndex: 0, draft: null, msg: '', initialized: false },
            battery: Object.assign({
                initialized: false, isNew: true, batteryId: null, draft: null,
                useCurrent: known, kmDigits: digits.slice(), msg: ''
            }, dateDefaults),
            text: { target: null, label: '', value: '', groupIndex: 0, charIndex: 0, returnState: STATES.main }
        };
    }

    /* ---- lifecycle ---- */
    _appInitialized() {
        logger.info(`bmw_maintenance ${APP_VERSION} starting (data: ${this._manager.storage.dataDir})`);
        if (this._manager.loadInfo && this._manager.loadInfo.warnings.length) {
            logger.warn(`storage warnings: ${this._manager.loadInfo.warnings.join('; ')}`);
        }
        if (!this.rhmiApplication) {
            return Promise.resolve(this.initialized());
        }
        const foregroundStart = this._startedForeground();
        return this._setupRhmi()
            .then(() => {
                this._setupLanguage();
                return this._registerEntryPoints();
            })
            .then(() => {
                if (foregroundStart) {
                    this.registerActive();
                }
                return this.initialized();
            })
            .then(() => {
                if (foregroundStart) {
                    this._sawForeground = true;
                    this._setVisible(true);
                }
                const lastUuid = this.getLastExecutedEntryPointUuid && this.getLastExecutedEntryPointUuid();
                return lastUuid ? this._onEntryPointExecute(lastUuid) : undefined;
            });
    }

    _startedForeground() {
        const reasons = ['ENTRY_POINT', 'LUM', 'BOOKMARK', 'START_WIDGET', 'TRIGGER_HMI', 'SPEECH_COMMAND'];
        const data = this.getVisibilityData && this.getVisibilityData();
        const reason = (data && data.reason) || this.startReason;
        return reasons.indexOf(reason) >= 0;
    }

    /* Follows the HMI display language (HMIContext); English until it is
     * read and whenever the HMI language has no locale. Never blocks start. */
    _setupLanguage() {
        const iface = HMI_CONTEXT[0];
        const instance = HMI_CONTEXT[1];
        let proxy;
        Promise.resolve()
            .then(() => someipBuilders.buildTypedProxy(iface, instance))
            .then((p) => { proxy = p; return proxy.init(); })
            .then(() => proxy.waitUntilAvailable())
            .then(() => proxy.currentDisplayLanguage.subscribe((v) => this._displayLanguage(v)))
            .then(() => proxy.currentDisplayLanguage.getValue())
            .then((v) => this._displayLanguage(v))
            .catch((err) => logger.warn(`display language unavailable from ${iface}: ${err && err.message}`));
    }

    _displayLanguage(value) {
        if (i18n.setHmiLanguage(value)) {
            logger.info(`display language ${value}: ${i18n.language()}`);
            this._written = {};
            if (this._states && this._states.main) {
                this._changed();
            }
        }
    }

    /* ---- localized catalog labels and terms ---- */
    _itemName(item) {
        if (!item) return '';
        const key = `item_${item.item_id}`;
        const tr = t(key);
        return tr === key ? item.item_name : tr;
    }

    _itemNameById(itemId, fallback) {
        const item = this._manager.getItem(itemId);
        return item ? this._itemName(item) : (fallback || itemId);
    }

    _catName(cat) {
        if (!cat) return '';
        const key = `cat_${cat.category_id}`;
        const tr = t(key);
        return tr === key ? cat.category_name : tr;
    }

    _itemNotes(item) {
        if (!item || !item.notes) return '';
        const key = `note_${item.item_id}`;
        const tr = t(key);
        return tr === key ? item.notes : tr;
    }

    _trackingLabel(type) {
        return t(TRACKING_LABELS[type] || type);
    }

    _statusLabel(status) {
        return t(calc.STATUS_LABELS[status] || status);
    }

    _conditionLabel(condition) {
        return t(CONDITION_LABELS[condition] || condition || 'Unknown');
    }

    _opLabel(op) {
        return t(op || 'service');
    }

    _trackingNote(item) {
        return t(item.tracking_note || '');
    }

    _setupRhmi() {
        const rhmi = this.rhmiApplication;
        const missingStates = [];
        Object.keys(STATES).forEach((key) => {
            const name = STATES[key];
            this._states[key] = rhmi.getByName(name);
            if (!this._states[key]) {
                missingStates.push(name);
            }
        });
        if (missingStates.length) {
            return Promise.reject(new Error(`uiDescription lacks state ${missingStates.join(', ')}`));
        }
        const missing = [];
        COMPONENTS.forEach((name) => {
            const comp = rhmi.getByName(name);
            if (!comp) {
                missing.push(name);
            }
            this._components[name] = comp;
        });
        if (missing.length) {
            return Promise.reject(new Error(`uiDescription lacks ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? '…' : ''}`));
        }
        this._bindAll();
        rhmi.on('userEvent', (ev) => {
            const entry = ev && ev.eventType === 'ACTION' && this._actionById[Number(ev.sourceId)];
            if (entry) {
                this._rawPress(entry.name, entry.handler, entry.arg);
            }
        });
        rhmi.on('applicationStackChanged', (stack) => {
            const keys = stack && typeof stack === 'object' ? Object.keys(stack) : [];
            if (!keys.length) {
                return;
            }
            if (Object.prototype.hasOwnProperty.call(stack, 'ROOT_APP')) {
                this._sawForeground = true;
                this._setVisible(true);
            } else if (this._sawForeground) {
                this._setVisible(false);
            }
        });
        rhmi.on('restoreHmi', () => {
            logger.info('RESTORE_HMI: re-pushing page content');
            this._written = {};
            this._changed();
        });
        Object.keys(STATES).forEach((key) => {
            this._states[key].on('visible', (event) => this._pageVisible(key, isTrue(event && event.visible)));
        });
        const updates = Object.keys(STATES).map((key) => {
            const st = this._states[key];
            return st.updateResources ? Promise.resolve(st.updateResources()) : Promise.resolve();
        });
        logger.info(`RHMI: ${COMPONENTS.length} components, ${Object.keys(STATES).length} pages`);
        return Promise.all(updates).then(() => {
            logger.info('RHMI resources updated; page ready');
            this._renderAll();
        });
    }

    _registerEntryPoints() {
        const descriptions = (this.appDescription && this.appDescription.application.entryPoints) || [];
        const ours = this.getEntryPoints().find(
            (ep) => descriptions.some((d) => d.uuid === ep.getDescription().uuid));
        if (!ours) {
            return Promise.reject(new Error('no entry point handed over by the manager'));
        }
        const description = ours.getDescription();
        return ours.init()
            .then(() => this.rhmiApplication.mapEntryState(description.uuid, this._states.main))
            .then(() => ours.setAvailability('ENABLED'))
            .then(() => logger.info(`entry point ${description.name} ENABLED`));
    }

    _onEntryPointExecute(uuid) {
        if (this._shutdownPromise || !this.rhmiApplication || !uuid) {
            return Promise.resolve();
        }
        this._sawForeground = true;
        this._shownPage = 'main';
        this._setVisible(true);
        return Promise.resolve(this.rhmiApplication.openEntryState(uuid))
            .catch((err) => logger.warn(`openEntryState failed: ${err && err.message}`));
    }

    /* ---- visibility ---- */
    _pageVisible(key, visible) {
        if (this._shutdownPromise) {
            return;
        }
        this._pagesVisible[key] = visible;
        if (visible) {
            this._shownPage = key;
            this._sawForeground = true;
            this._setVisible(true);
            this._summary = null;
            if (this._states.main) {
                this._renderAll();
            }
        }
    }

    _setVisible(visible) {
        if (!visible) {
            this._pagesVisible = {};
        }
        if (this._shutdownPromise || this._visible === visible) {
            return;
        }
        this._visible = visible;
        logger.info(`page ${visible ? 'visible' : 'hidden'}`);
        this._reportVisibilityStatus(visible);
        if (visible) {
            this._summary = null;
            if (this._states.main) {
                this._renderAll();
            }
        }
    }

    _reportVisibilityStatus(visible) {
        if (!this._initialized || !this._appStatusService) {
            return;
        }
        const reports = visible
            ? [this.registerActive(), this.registerHmiVisible()]
            : [this.unregisterHmiVisible(), this.registerInactive()];
        reports.forEach((r) => Promise.resolve(r).catch((err) => logger.warn(`app status report failed: ${err && err.message}`)));
    }

    /* ---- input plumbing ---- */
    _bindButton(name, handler) {
        this._bindAction(name, () => handler());
    }

    _bindDrop(name, handler) {
        const comp = this._components[name];
        if (!comp) {
            logger.warn(`bind: missing component ${name}`);
            return;
        }
        /* Drop-down selections arrive from the component action only: the
         * raw userEvent path carries no row and is not registered for them. */
        comp.on('action', (ev) => {
            const row = ev && ev.row !== undefined ? Number(ev.row) : 0;
            try {
                handler(row);
            } catch (err) {
                logger.warn(`${name} failed: ${err && err.message}`);
                this._pageMessage(this._shownPage, t(err && err.message ? err.message : String(err)));
                this._changed();
            }
        });
    }

    _bindAction(name, handler) {
        const comp = this._components[name];
        if (!comp) {
            logger.warn(`bind: missing component ${name}`);
            return;
        }
        let id = null;
        try {
            id = comp.getId();
        } catch (e) {
            id = null;
        }
        if (id !== null) {
            this._actionById[Number(id)] = { name, handler };
        }
        comp.on('action', (ev) => this._componentPress(name, handler, ev));
    }

    /* Component actions are the primary path and are never throttled, so
     * rapid repeats (typing with the character picker, fast list changes)
     * all arrive. A raw userEvent for the same press is ignored. */
    _componentPress(name, handler, ev) {
        const now = Date.now();
        if (this._lastRaw[name] && now - this._lastRaw[name] < PRESS_DEDUPE_MS) {
            return;
        }
        this._lastComponent[name] = now;
        this._runHandler(name, handler, ev);
    }

    /* Fallback path: raw userEvent. It runs only when the component action
     * for this press did not already run. */
    _rawPress(name, handler, ev) {
        const now = Date.now();
        if ((this._lastComponent[name] && now - this._lastComponent[name] < PRESS_DEDUPE_MS) ||
            (this._lastRaw[name] && now - this._lastRaw[name] < PRESS_DEDUPE_MS)) {
            return;
        }
        this._lastRaw[name] = now;
        this._runHandler(name, handler, ev);
    }

    _runHandler(name, handler, ev) {
        try {
            handler(ev);
        } catch (err) {
            logger.warn(`${name} failed: ${err && err.message}`);
            this._pageMessage(this._shownPage, t(err && err.message ? err.message : String(err)));
            this._changed();
        }
    }

    _pageMessage(pageKey, text) {
        switch (pageKey) {
        case 'main': this._ui.catalog.msg = this._ui.catalog.msg || ''; this._ui.vehicle.warning = text; break;
        case 'catalog': this._ui.catalog.msg = text; break;
        case 'item': this._ui.item.msg = text; break;
        case 'add': this._ui.add.msg = text; break;
        case 'history': this._ui.history.msg = text; break;
        case 'vehicle': this._ui.vehicle.warning = text; break;
        case 'settings': this._ui.settings.status = text; break;
        case 'inspection': this._ui.inspection.msg = text; break;
        case 'tires': this._ui.tires.msg = text; break;
        case 'battery': this._ui.battery.msg = text; break;
        default: break;
        }
    }

    _bindAll() {
        /* ---- dashboard ---- */
        this._bindButton('bmOpenAdd', () => this._openAdd(null));
        this._bindButton('bmOpenCatalog', () => { this._ui.catalog.msg = ''; this._openState('catalog'); this._changed(); });
        this._bindButton('bmOpenHistory', () => { this._ui.history.msg = ''; this._openState('history'); this._changed(); });
        this._bindButton('bmOpenVehicle', () => { this._syncVehicleDigits(); this._ui.vehicle.warning = ''; this._openState('vehicle'); this._changed(); });
        this._bindButton('bmOpenSettings', () => { this._ui.settings.status = ''; this._openState('settings'); this._changed(); });
        this._bindButton('bmOpenInspection', () => this._openInspection(null, null, STATES.main));
        this._bindButton('bmOpenTires', () => this._openTires());
        this._bindButton('bmOpenBattery', () => this._openBattery());

        /* ---- catalog ---- */
        this._bindDrop('bmCatPick', (row) => {
            this._ui.catalog.catIndex = row;
            this._ui.catalog.itemIndex = 0;
            this._ui.catalog.msg = '';
            this._changed();
        });
        this._bindDrop('bmItemPick', (row) => {
            this._ui.catalog.itemIndex = row;
            this._ui.catalog.msg = '';
            this._changed();
        });
        this._bindDrop('bmCatTypePick', (row) => {
            this._ui.catalog.typeIndex = clamp(row, 0, TYPE_OPTIONS.length - 1);
            this._changed();
        });
        this._bindButton('bmOpenItem', () => {
            const sel = this._selectedCatalog();
            if (!sel.item) {
                this._ui.catalog.msg = t('Choose a maintenance item');
                this._changed();
                return;
            }
            this._openItem(sel.item.item_id);
        });
        this._bindButton('bmCustomNew', () => this._startNewCustomItem());
        this._bindButton('bmArchiveToggle', () => this._toggleCatalogArchive());

        /* ---- item detail ---- */
        this._bindButton('bmItemSaveInterval', () => this._saveItemInterval());
        this._bindButton('bmItemAddService', () => {
            const item = this._currentItem();
            if (!item) return;
            if (item.archived) {
                this._ui.item.msg = t('Restore this item before adding a service.');
                this._changed();
                return;
            }
            this._openAdd(item.item_id);
        });
        this._bindButton('bmItemAddInspection', () => {
            const item = this._currentItem();
            if (!item) return;
            this._openInspection(item.item_id, null, STATES.item);
        });
        this._bindButton('bmItemMileageEdit', () => this._editItemInterval('mileage'));
        this._bindButton('bmItemTimeEdit', () => this._editItemInterval('time'));
        this._bindDrop('bmItemTimeUnitPick', (row) => {
            this._ui.item.intervalUnitIndex = clamp(row, 0, 2);
            if (this._currentItem()) {
                this._ui.item.msg = t('Press Save interval to store the unit.');
            }
            this._changed();
        });
        this._bindDrop('bmItemRecPick', (row) => {
            this._ui.item.recSelected = row;
            this._ui.item.deleteConfirm = null;
            this._ui.item.msg = '';
            this._changed();
        });
        this._bindButton('bmItemEditRec', () => this._editSelectedItemEntry());
        this._bindButton('bmItemDeleteRec', () => this._deleteSelectedItemEntry());
        this._bindButton('bmItemActivate', () => {
            const item = this._currentItem();
            if (!item || !item.optional) return;
            const next = this._manager.setItemActive(item.item_id, !item.is_active);
            this._ui.item.msg = next.is_active ? t('Optional item enabled.') : t('Optional item disabled.');
            this._changed();
        });
        this._bindButton('bmItemArchive', () => {
            const item = this._currentItem();
            if (!item) return;
            this._manager.archiveItem(item.item_id, true);
            this._ui.item.msg = t('Item archived. Its service history is preserved.');
            this._summary = null;
            this._changed();
        });
        this._bindButton('bmItemRestore', () => {
            const item = this._currentItem();
            if (!item) return;
            this._manager.archiveItem(item.item_id, false);
            this._ui.item.msg = t('Item restored.');
            this._summary = null;
            this._changed();
        });

        /* ---- add service ---- */
        this._bindDrop('bmAddCat', (row) => {
            this._ui.add.catIndex = row;
            this._ui.add.itemIndex = 0;
            this._ui.add.linked = false;
            this._ui.add.msg = '';
            this._changed();
        });
        this._bindDrop('bmAddItem', (row) => {
            this._ui.add.itemIndex = row;
            this._ui.add.linked = false;
            this._ui.add.msg = '';
            this._changed();
        });
        this._bindCheckBox('bmAddLinked', () => {
            const item = this._selectedActive('add', null);
            const linked = item.item ? this._manager.getLinkedItems(item.item) : [];
            if (!linked.length) return;
            this._ui.add.linked = !this._ui.add.linked;
            this._changed();
        });
        this._bindCheckBox('bmAddUseCurrent', () => {
            this._ui.add.useCurrent = !this._ui.add.useCurrent;
            this._changed();
        });
        this._bindDateDrops('add', 'bmAddDay', 'bmAddMonth', 'bmAddYear');
        this._bindDigitDrops('bmAddKm', this._ui.add, () => this._ui.add);
        ['bmAddWorkshop', 'bmAddParts', 'bmAddBrand', 'bmAddSpec', 'bmAddPartNo', 'bmAddNotes', 'bmAddLabor', 'bmAddPartsCost']
            .forEach((name) => this._bindButton(name, () => this._addTextField(name)));
        this._bindButton('bmAddRecord', () => this._saveAdd());
        this._bindButton('bmAddFinish', () => this._finishVisit());

        /* ---- history ---- */
        this._bindDrop('bmHistCat', (row) => { this._ui.history.catIndex = row; this._ui.history.itemIndex = 0; this._resetHistoryPage(); this._changed(); });
        this._bindDrop('bmHistItem', (row) => { this._ui.history.itemIndex = row; this._resetHistoryPage(); this._changed(); });
        this._bindDrop('bmHistRange', (row) => { this._ui.history.rangeIndex = clamp(row, 0, 3); this._resetHistoryPage(); this._changed(); });
        this._bindDrop('bmHistKm', (row) => { this._ui.history.kmIndex = clamp(row, 0, 3); this._resetHistoryPage(); this._changed(); });
        this._bindDrop('bmHistWorkshop', (row) => { this._ui.history.workshopIndex = row; this._resetHistoryPage(); this._changed(); });
        this._bindDrop('bmHistPick', (row) => {
            this._ui.history.pickIndex = row;
            this._ui.history.deleteConfirm = null;
            this._ui.history.msg = '';
            this._changed();
        });
        this._bindButton('bmHistSearch', () => {
            this._openText(this._textEdit(t('Search history (empty clears)'), this._ui.history.search, 40, (value) => {
                this._ui.history.search = String(value).trim();
                this._resetHistoryPage();
            }), STATES.history);
        });
        this._bindButton('bmHistApply', () => { this._resetHistoryPage(); this._changed(); });
        this._bindButton('bmHistPrev', () => {
            this._ui.history.page = Math.max(0, this._ui.history.page - 1);
            this._ui.history.pickIndex = 0;
            this._ui.history.deleteConfirm = null;
            this._changed();
        });
        this._bindButton('bmHistNext', () => {
            this._ui.history.page += 1;
            this._ui.history.pickIndex = 0;
            this._ui.history.deleteConfirm = null;
            this._changed();
        });
        this._bindButton('bmHistEdit', () => this._editSelectedHistoryEntry());
        this._bindButton('bmHistDelete', () => this._deleteSelectedHistoryEntry());

        /* ---- vehicle ---- */
        ['bmVehModelEdit', 'bmVehChassisEdit', 'bmVehEngineEdit', 'bmVehVinEdit', 'bmVehNotesEdit']
            .forEach((name) => this._bindButton(name, () => this._vehicleTextField(name)));
        this._bindDrop('bmVehYear', (row) => {
            try {
                const year = VEHICLE_YEAR_START + clamp(row, 0, 11);
                this._manager.updateVehicle({ production_year: year });
                this._ui.vehicle.warning = '';
            } catch (e) {
                this._ui.vehicle.warning = t(e.message);
            }
            this._summary = null;
            this._changed();
        });
        this._bindDrop('bmVehDrive', (row) => {
            try {
                this._manager.updateVehicle({ drivetrain: DRIVE_OPTIONS[clamp(row, 0, DRIVE_OPTIONS.length - 1)] });
                this._ui.vehicle.warning = '';
            } catch (e) {
                this._ui.vehicle.warning = t(e.message);
            }
            this._changed();
        });
        this._bindDrop('bmVehTrans', (row) => {
            try {
                this._manager.updateVehicle({ transmission: TRANS_OPTIONS[clamp(row, 0, TRANS_OPTIONS.length - 1)] });
                this._ui.vehicle.warning = '';
            } catch (e) {
                this._ui.vehicle.warning = t(e.message);
            }
            this._changed();
        });
        this._bindDigitDrops('bmVehKm', this._ui.vehicle, () => this._ui.vehicle);
        this._bindButton('bmVehSetMileage', () => this._setVehicleMileage());

        /* ---- settings ---- */
        this._bindDrop('bmSetUnit', (row) => {
            try {
                this._manager.updateSettings({ odometer_unit: fmt.DISTANCE_UNITS[clamp(row, 0, 1)] });
                this._syncVehicleDigits();
                this._ui.settings.status = t('Mileage unit changed.');
            } catch (e) {
                this._ui.settings.status = t(e.message);
            }
            this._summary = null;
            this._changed();
        });
        this._bindDrop('bmSetDate', (row) => {
            try {
                this._manager.updateSettings({ date_format: fmt.DATE_FORMATS[clamp(row, 0, fmt.DATE_FORMATS.length - 1)] });
                this._ui.settings.status = t('Date format changed.');
            } catch (e) {
                this._ui.settings.status = t(e.message);
            }
            this._changed();
        });
        this._components.bmSetThreshold.on('changed', (step) => {
            const pct = clamp(Number(step) * 5, 0, 50);
            const current = this._manager.getSettings().upcoming_threshold_pct;
            if (pct === current) {
                return;
            }
            try {
                this._manager.updateSettings({ upcoming_threshold_pct: pct });
                this._ui.settings.status = t('Upcoming threshold: {0} %.', pct);
            } catch (e) {
                this._ui.settings.status = t(e.message);
            }
            this._summary = null;
            this._changed();
        });
        this._bindDrop('bmSetDashLimit', (row) => {
            try {
                this._manager.updateSettings({ dashboard_limit: 3 + clamp(row, 0, 5) });
                this._ui.settings.status = t('Dashboard items changed.');
            } catch (e) {
                this._ui.settings.status = t(e.message);
            }
            this._changed();
        });
        this._bindCheckBox('bmSetShowUnknown', () => {
            const cur = this._manager.getSettings().show_condition_unknown;
            try {
                this._manager.updateSettings({ show_condition_unknown: !cur });
            } catch (e) {
                this._ui.settings.status = t(e.message);
            }
            this._changed();
        });
        this._bindDrop('bmSetStaleDays', (row) => {
            try {
                this._manager.updateSettings({ mileage_stale_days: STALE_DAYS_OPTIONS[clamp(row, 0, STALE_DAYS_OPTIONS.length - 1)] });
                this._ui.settings.status = t('Mileage warning interval changed.');
            } catch (e) {
                this._ui.settings.status = t(e.message);
            }
            this._changed();
        });
        this._bindButton('bmSetExport', () => this._exportBackup());
        this._bindButton('bmSetImport', () => this._stageImport());
        this._bindButton('bmSetImportConfirm', () => this._confirmImport());

        /* ---- inspection ---- */
        this._bindDrop('bmInspCat', (row) => { this._ui.inspection.catIndex = row; this._ui.inspection.itemIndex = 0; this._ui.inspection.msg = ''; this._changed(); });
        this._bindDrop('bmInspItem', (row) => { this._ui.inspection.itemIndex = row; this._ui.inspection.msg = ''; this._changed(); });
        this._bindCheckBox('bmInspUseCurrent', () => { this._ui.inspection.useCurrent = !this._ui.inspection.useCurrent; this._changed(); });
        this._bindDateDrops('inspection', 'bmInspDay', 'bmInspMonth', 'bmInspYear');
        this._bindDigitDrops('bmInspKm', this._ui.inspection, () => this._ui.inspection);
        ['bmInspMeasEdit', 'bmInspMinEdit', 'bmInspActionEdit', 'bmInspNotesEdit']
            .forEach((name) => this._bindButton(name, () => this._inspectionTextField(name)));
        this._bindDrop('bmInspUnit', (row) => { this._ui.inspection.unitIndex = clamp(row, 0, INSP_UNITS.length - 1); this._changed(); });
        this._bindDrop('bmInspCondition', (row) => { this._ui.inspection.conditionIndex = clamp(row, 0, INSP_CONDITION_LABELS.length - 1); this._changed(); });
        this._bindButton('bmInspSave', () => this._saveInspection());

        /* ---- tires ---- */
        this._bindDrop('bmTireSetPick', (row) => {
            const sets = this._manager.getTireSets().slice(0, 8);
            const set = sets[row];
            if (!set) return;
            this._ui.tires.setId = set.tire_set_id;
            this._ui.tires.tireIndex = 0;
            this._loadTireDraft();
            this._ui.tires.msg = '';
            this._changed();
        });
        this._bindButton('bmTireNewSet', () => this._newTireSet());
        this._bindButton('bmTireSetNameEdit', () => this._editTireSetName());
        this._bindDrop('bmTireTirePick', (row) => {
            this._ui.tires.tireIndex = clamp(row, 0, 3);
            this._loadTireDraft();
            this._changed();
        });
        this._bindDrop('bmTireSeason', (row) => {
            if (this._ui.tires.draft) {
                this._ui.tires.draft.season = TIRE_SEASONS[clamp(row, 0, TIRE_SEASONS.length - 1)];
            }
            this._changed();
        });
        ['bmTireBrandEdit', 'bmTireModelEdit', 'bmTireDimEdit', 'bmTireDotEdit', 'bmTireTreadEdit', 'bmTireNotesEdit']
            .forEach((name) => this._bindButton(name, () => this._tireTextField(name)));
        this._bindButton('bmTireSave', () => this._saveTire());
        this._bindButton('bmTireInstall', () => this._installTireSet());
        this._bindButton('bmTireRemove', () => this._removeTireSet());

        /* ---- battery ---- */
        this._bindDrop('bmBatPick', (row) => {
            const list = this._manager.getBatteries().slice(0, 8);
            const b = list[row];
            if (!b) return;
            this._ui.battery.isNew = false;
            this._ui.battery.batteryId = b.battery_id;
            this._loadBatteryDraft(b);
            this._ui.battery.msg = '';
            this._changed();
        });
        this._bindButton('bmBatNew', () => this._newBattery());
        ['bmBatManuEdit', 'bmBatModelEdit', 'bmBatCapEdit', 'bmBatTestEdit', 'bmBatVoltageEdit', 'bmBatNotesEdit']
            .forEach((name) => this._bindButton(name, () => this._batteryTextField(name)));
        this._bindDrop('bmBatType', (row) => {
            if (this._ui.battery.draft) this._ui.battery.draft.battery_type = BATTERY_TYPES[clamp(row, 0, BATTERY_TYPES.length - 1)];
            this._changed();
        });
        this._bindDrop('bmBatReg', (row) => {
            if (this._ui.battery.draft) this._ui.battery.draft.registration_status = BATTERY_REG[clamp(row, 0, BATTERY_REG.length - 1)][0];
            this._changed();
        });
        this._bindCheckBox('bmBatUseCurrent', () => { this._ui.battery.useCurrent = !this._ui.battery.useCurrent; this._changed(); });
        this._bindDateDrops('battery', 'bmBatDay', 'bmBatMonth', 'bmBatYear');
        this._bindDigitDrops('bmBatKm', this._ui.battery, () => this._ui.battery);
        this._bindButton('bmBatSave', () => this._saveBattery());

        /* ---- text entry ---- */
        this._bindDrop('bmTextGroup', (row) => {
            this._ui.text.groupIndex = clamp(row, 0, TEXT_GROUPS.length - 1);
            this._ui.text.charIndex = 0;
            this._changed();
        });
        this._bindDrop('bmTextChar', (row) => { this._ui.text.charIndex = clamp(row, 0, 9); this._changed(); });
        this._bindButton('bmTextAppend', () => this._textAppend());
        this._bindButton('bmTextBackspace', () => this._textBackspace());
        this._bindButton('bmTextClear', () => { this._ui.text.value = ''; this._changed(); });
        this._bindButton('bmTextDone', () => this._textDone());
        this._bindButton('bmTextCancel', () => this._textCancel());
    }

    _bindCheckBox(name, handler) {
        this._bindAction(name, () => handler());
    }

    _bindDateDrops(prefix, dayName, monthName, yearName) {
        this._bindDrop(dayName, (row) => { this._ui[prefix].day = clamp(row, 0, 30); this._changed(); });
        this._bindDrop(monthName, (row) => { this._ui[prefix].month = clamp(row, 0, 11); this._changed(); });
        this._bindDrop(yearName, (row) => { this._ui[prefix].year = clamp(row, 0, YEAR_COUNT - 1); this._changed(); });
    }

    _bindDigitDrops(prefix, stateGetter, getUi) {
        for (let i = 0; i < 6; i += 1) {
            this._bindDrop(`${prefix}${i + 1}`, (row) => {
                const uiObj = typeof getUi === 'function' ? getUi() : stateGetter;
                uiObj.kmDigits[i] = clamp(row, 0, 9);
                if (this._ui.vehicle.warning && this._shownPage === 'vehicle') {
                    this._ui.vehicle.warning = '';
                }
                this._changed();
            });
        }
    }

    /* ---- navigation ---- */
    _openState(key) {
        const stateName = STATES[key] || key;
        if (!this.rhmiApplication || !this.rhmiApplication.openState) {
            return Promise.resolve();
        }
        return Promise.resolve(this.rhmiApplication.openState(stateName))
            .catch((err) => logger.warn(`openState ${stateName} failed: ${err && err.message}`));
    }

    _openItem(itemId) {
        const item = this._manager.getItem(itemId);
        if (!item) {
            return;
        }
        this._ui.item.itemId = itemId;
        this._ui.item.recSelected = 0;
        this._ui.item.deleteConfirm = null;
        this._ui.item.msg = '';
        this._ui.item.intervalMileage = Number(item.mileage_interval || 0);
        this._ui.item.intervalTime = Number(item.time_interval || 0);
        this._ui.item.intervalUnitIndex = Math.max(0, calc.TIME_UNITS.indexOf(item.time_interval_unit || 'months'));
        this._ui.item.draftLoaded = true;
        this._openState('item');
        this._changed();
    }

    _currentItem() {
        return this._ui.item.itemId ? this._manager.getItem(this._ui.item.itemId) : null;
    }

    _openAdd(itemId) {
        const ui = this._ui.add;
        const vehicle = this._manager.getVehicle();
        const known = !!vehicle.mileage_updated_at;
        const unit = this._manager.getSettings().odometer_unit;
        const dateDefaults = this._uiDateDefaults();
        Object.assign(ui, {
            editRecordId: null, visitId: ui.visitId || null,
            day: dateDefaults.day, month: dateDefaults.month, year: dateDefaults.year,
            useCurrent: known, kmDigits: pad6(fmt.formatDistanceValue(vehicle.current_mileage, unit)),
            linked: false, workshop: '', parts: '', brand: '', specification: '', partNo: '', notes: '',
            labor: '', partsCost: '', msg: '', returnState: STATES.main
        });
        this._selectItemInCategory('add', itemId, 'active');
        this._openState('add');
        this._changed();
    }

    _openEditRecord(recordId, returnState) {
        const rec = this._manager.getRecord(recordId);
        if (!rec) {
            return;
        }
        const ui = this._ui.add;
        const vehicle = this._manager.getVehicle();
        const unit = this._manager.getSettings().odometer_unit;
        const visit = this._manager.getVisit(rec.visit_id);
        const d = fmt.dateParts(rec.service_date) || this._nowDateParts();
        Object.assign(ui, {
            editRecordId: recordId, visitId: null,
            day: d.day - 1, month: d.month - 1, year: clamp(d.year - YEAR_START, 0, YEAR_COUNT - 1),
            useCurrent: false, kmDigits: pad6(fmt.formatDistanceValue(rec.mileage, unit)),
            linked: false,
            workshop: visit && visit.workshop ? visit.workshop : '',
            parts: rec.parts_used || '', brand: rec.brand || '', specification: rec.specification || '',
            partNo: rec.part_number || '', notes: rec.notes || '',
            labor: rec.labor_cost != null ? String(rec.labor_cost) : '',
            partsCost: rec.parts_cost != null ? String(rec.parts_cost) : '',
            msg: '', returnState: returnState || STATES.main
        });
        this._selectItemInCategory('add', rec.item_id, 'active');
        this._openState('add');
        this._changed();
    }

    _selectItemInCategory(uiKey, itemId, mode) {
        const item = this._manager.getItem(itemId);
        if (!item) {
            return;
        }
        const cats = this._manager.getCategories();
        const catIndex = Math.max(0, cats.findIndex((c) => c.category_id === item.category_id));
        const items = this._itemsInCategory(item.category_id, mode, item.item_id);
        const itemIndex = Math.max(0, items.findIndex((i) => i.item_id === item.item_id));
        this._ui[uiKey].catIndex = catIndex;
        this._ui[uiKey].itemIndex = itemIndex;
    }

    _openInspection(itemId, editId, returnState) {
        const ui = this._ui.inspection;
        const vehicle = this._manager.getVehicle();
        const known = !!vehicle.mileage_updated_at;
        const unit = this._manager.getSettings().odometer_unit;
        const dateDefaults = this._uiDateDefaults();
        let item = itemId ? this._manager.getItem(itemId) : null;
        const insp = editId ? this._manager.getInspection(editId) : null;
        if (insp) {
            item = this._manager.getItem(insp.item_id);
        }
        Object.assign(ui, {
            editId: editId || null,
            day: dateDefaults.day, month: dateDefaults.month, year: dateDefaults.year,
            useCurrent: known, kmDigits: pad6(fmt.formatDistanceValue(vehicle.current_mileage, unit)),
            measured: '', minimum: '', unitIndex: 0, conditionIndex: 0, action: '', notes: '',
            msg: '', returnState: returnState || STATES.main
        });
        if (item) {
            this._selectItemInCategory('inspection', item.item_id, 'active');
        }
        if (insp) {
            const d = fmt.dateParts(insp.inspection_date) || this._nowDateParts();
            Object.assign(ui, {
                day: d.day - 1, month: d.month - 1, year: clamp(d.year - YEAR_START, 0, YEAR_COUNT - 1),
                useCurrent: false, kmDigits: pad6(fmt.formatDistanceValue(insp.mileage, unit)),
                measured: insp.measurement_value != null ? String(insp.measurement_value) : '',
                minimum: insp.minimum_value != null ? String(insp.minimum_value) : '',
                unitIndex: Math.max(0, INSP_UNITS.indexOf(insp.measurement_unit || 'mm')),
                conditionIndex: Math.max(0, calc.CONDITIONS.indexOf(insp.condition || 'unknown')),
                action: insp.recommended_action || '', notes: insp.notes || ''
            });
        } else if (item) {
            const idx = INSP_UNITS.indexOf(item.measurement_unit || 'mm');
            ui.unitIndex = idx >= 0 ? idx : 0;
        }
        this._openState('inspection');
        this._changed();
    }

    _openTires() {
        if (!this._ui.tires.initialized) {
            const sets = this._manager.getTireSets();
            const active = sets.find((s) => s.active) || sets[0] || null;
            this._ui.tires.setId = active ? active.tire_set_id : null;
            this._ui.tires.tireIndex = 0;
            this._loadTireDraft();
            this._ui.tires.initialized = true;
        }
        this._openState('tires');
        this._changed();
    }

    _openBattery() {
        if (!this._ui.battery.initialized) {
            const list = this._manager.getBatteries();
            if (list.length) {
                this._ui.battery.isNew = false;
                this._ui.battery.batteryId = list[list.length - 1].battery_id;
                this._loadBatteryDraft(list[list.length - 1]);
            } else {
                this._ui.battery.isNew = true;
                this._ui.battery.batteryId = null;
                this._loadBatteryDraft(null);
            }
            this._ui.battery.initialized = true;
        }
        this._ui.battery.msg = '';
        this._openState('battery');
        this._changed();
    }

    /* ---- text entry ---- */
    _textEdit(label, value, maxLength, onDone) {
        return { label, value: String(value == null ? '' : value), maxLength: maxLength || 60, onDone };
    }

    _openText(target, returnState) {
        this._ui.text = {
            target,
            label: target.label,
            value: target.value || '',
            groupIndex: 0,
            charIndex: 0,
            returnState: returnState || STATES.main
        };
        this._openState('text');
        this._changed();
    }

    _textAppend() {
        const ui = this._ui.text;
        const group = TEXT_GROUPS[ui.groupIndex] || TEXT_GROUPS[0];
        const ch = group.chars[ui.charIndex];
        if (ch === undefined) return;
        const max = (ui.target && ui.target.maxLength) || 64;
        if (ui.value.length >= max) {
            return;
        }
        ui.value += ch;
        this._changed();
    }

    _textBackspace() {
        const ui = this._ui.text;
        if (ui.value.length) {
            ui.value = ui.value.slice(0, -1);
        }
        this._changed();
    }

    _textDone() {
        const target = this._ui.text.target;
        const value = this._ui.text.value;
        const returnState = this._ui.text.returnState || STATES.main;
        this._ui.text.target = null;
        if (target && typeof target.onDone === 'function') {
            try {
                target.onDone(value);
            } catch (e) {
                logger.warn(`text entry target failed: ${e.message}`);
            }
        }
        this._openState(returnState);
        this._changed();
    }

    _textCancel() {
        const returnState = this._ui.text.returnState || STATES.main;
        this._ui.text.target = null;
        this._openState(returnState);
        this._changed();
    }

    /* ---- quantity helpers ---- */
    _dateFromUi(uiDate) {
        return fmt.formatDateFromParts(uiDate.day + 1, uiDate.month + 1, YEAR_START + uiDate.year);
    }

    _digitsValue(digits) {
        return Number((digits || [0, 0, 0, 0, 0, 0]).join(''));
    }

    _digitsToKm(digits, unit) {
        return Math.round(fmt.displayToKm(this._digitsValue(digits), unit || 'km'));
    }

    _kmToDigits(km, unit) {
        return pad6(fmt.formatDistanceValue(km, unit || 'km'));
    }

    _settings() {
        return this._manager.getSettings();
    }

    _unit() {
        return this._settings().odometer_unit;
    }

    _fmtDate(iso) {
        return fmt.formatDate(iso, this._settings().date_format);
    }

    _fmtDateShort(iso) {
        return fmt.formatDateShort(iso, this._settings().date_format);
    }

    _fmtDist(km) {
        return fmt.formatDistance(km, this._unit());
    }

    _fmtRemaining(km) {
        return fmt.formatRemaining(km, this._unit());
    }

    _syncVehicleDigits() {
        const vehicle = this._manager.getVehicle();
        this._ui.vehicle.kmDigits = this._kmToDigits(vehicle.current_mileage, this._unit());
    }

    /* ---- selection helpers ---- */
    _itemsInCategory(categoryId, mode, includeId) {
        return this._manager.getItems().filter((i) => {
            if (i.category_id !== categoryId) return false;
            if (mode === 'catalog') return true;
            if (i.item_id === includeId) return true;
            return !i.archived && i.is_active !== false;
        });
    }

    _selectedCatalog() {
        const cats = this._manager.getCategories();
        const ui = this._ui.catalog;
        ui.catIndex = clamp(ui.catIndex, 0, Math.max(0, cats.length - 1));
        const cat = cats[ui.catIndex] || null;
        const items = cat ? this._itemsInCategory(cat.category_id, 'catalog') : [];
        ui.itemIndex = clamp(ui.itemIndex, 0, Math.max(0, items.length - 1));
        const item = items[ui.itemIndex] || null;
        return { cats, cat, items, item };
    }

    _selectedActive(uiKey, includeId) {
        const ui = this._ui[uiKey];
        const cats = this._manager.getCategories();
        ui.catIndex = clamp(ui.catIndex, 0, Math.max(0, cats.length - 1));
        const cat = cats[ui.catIndex] || null;
        const items = cat ? this._itemsInCategory(cat.category_id, 'active', includeId) : [];
        ui.itemIndex = clamp(ui.itemIndex, 0, Math.max(0, items.length - 1));
        const item = items[ui.itemIndex] || null;
        return { cats, cat, items, item };
    }

    /* ---- summary ---- */
    _summaryData() {
        if (!this._summary) {
            this._summary = this._manager.summary();
        }
        return this._summary;
    }

    /* ---- rendering primitives ---- */
    _write(name, text) {
        const value = String(text == null ? '' : text);
        if (this._written[name] !== value) {
            this._written[name] = value;
            const comp = this._components[name];
            if (comp && comp.setValue) {
                Promise.resolve(comp.setValue(0, 'Text', value, 'Text'))
                    .catch((err) => logger.warn(`${name} render failed: ${err && err.message}`));
            }
        }
    }

    _sendCell(name, cell, value, type, row) {
        const comp = this._components[name];
        if (!comp || !comp.setValue) return;
        try {
            Promise.resolve(row == null ? comp.setValue(cell, value, type) : comp.setValue(row, cell, value, type))
                .catch((err) => logger.warn(`${name} ${cell} failed: ${err && err.message}`));
        } catch (e) {
            logger.warn(`${name} ${cell} failed: ${e.message}`);
        }
    }

    _writeDropdown(name, header, items, selectedIndex) {
        const rows = DROPDOWN_ROWS[name] || Math.max(items.length, 1);
        const texts = [];
        for (let i = 0; i < rows; i += 1) {
            texts.push(i < items.length ? String(items[i]) : '—');
        }
        const sel = items.length ? clamp(selectedIndex == null ? 0 : selectedIndex, 0, items.length - 1) : 0;
        const sig = `${header}\u0001${texts.join('\u0001')}\u0001${sel}`;
        const key = `drop:${name}`;
        if (this._written[key] === sig) {
            return;
        }
        this._written[key] = sig;
        this._sendCell(name, 'HeaderText', header, 'Text', null);
        for (let i = 0; i < rows; i += 1) {
            this._sendCell(name, 'ItemText', texts[i], 'Text', i);
        }
        this._sendCell(name, 'SelectedItem', sel, 'UInt', null);
    }

    _writeSlider(name, text, step) {
        const sig = `${text}|${step}`;
        const key = `slider:${name}`;
        if (this._written[key] === sig) {
            return;
        }
        this._written[key] = sig;
        const comp = this._components[name];
        this._sendCell(name, 'TextDescription', text, 'Text', 0);
        try {
            if (comp && comp.setStepValue) {
                Promise.resolve(comp.setStepValue(step)).catch((err) => logger.warn(`${name} step failed: ${err && err.message}`));
            } else {
                this._sendCell(name, 'Value', step, 'SInt', 0);
            }
        } catch (e) {
            logger.warn(`${name} step failed: ${e.message}`);
        }
    }

    _setEnabled(name, enabled) {
        const key = `enabled:${name}`;
        const val = !!enabled;
        if (this._written[key] !== val) {
            this._written[key] = val;
            const comp = this._components[name];
            try {
                Promise.resolve(comp && comp.setEnabled ? comp.setEnabled(val)
                    : comp && comp.setProperty('Enabled', val ? 1 : 0, 'UInt'))
                    .catch((err) => logger.warn(`${name} enable failed: ${err && err.message}`));
            } catch (e) {
                logger.warn(`${name} enable failed: ${e.message}`);
            }
        }
    }

    _setVisibleComp(name, visible) {
        const key = `visible:${name}`;
        const val = !!visible;
        if (this._written[key] !== val) {
            this._written[key] = val;
            const comp = this._components[name];
            if (comp && comp.setVisible) {
                Promise.resolve(comp.setVisible(val))
                    .catch((err) => logger.warn(`${name} visibility failed: ${err && err.message}`));
            }
        }
    }

    _setSelected(name, selected) {
        const key = `selected:${name}`;
        const val = !!selected;
        if (this._written[key] !== val) {
            this._written[key] = val;
            this._sendCell(name, 'eParam_RowSelected', val, 'Bool', 0);
        }
    }

    _changed() {
        this._summary = null;
        this._renderAll();
    }

    _renderAll() {
        if (!this._states || !this._states.main || this._shutdownPromise) {
            return;
        }
        try {
            this._renderMain();
            this._renderCatalog();
            this._renderItem();
            this._renderAdd();
            this._renderHistory();
            this._renderVehicle();
            this._renderSettings();
            this._renderInspection();
            this._renderTires();
            this._renderBattery();
            this._renderText();
        } catch (e) {
            logger.error(`render failed: ${e && e.stack ? e.stack : e}`);
        }
    }

    /* ---- dashboard ---- */
    _renderMain() {
        const summary = this._summaryData();
        const vehicle = this._manager.getVehicle();
        const settings = this._settings();
        const known = !!vehicle.mileage_updated_at;
        this._write('bmVehicle', `${vehicle.model} · ${known ? this._fmtDist(vehicle.current_mileage) : t('mileage not set')}`);
        let mileageText = known ? t('Mileage updated: {0}', this._fmtDate(vehicle.mileage_updated_at)) : t('Mileage updated: not set');
        const stale = !known || calc.mileageIsStale(vehicle.mileage_updated_at, this._manager.today(), settings.mileage_stale_days);
        if (known && stale) {
            mileageText += ` · ${t('outdated, please update')}`;
        }
        this._write('bmMileageInfo', mileageText);
        this._write('bmOverall', t('Overall status: {0} · {1} active items', this._statusLabel(summary.overall), summary.activeSorted.length));
        this._write('bmHeadOverview', t('Maintenance overview'));

        const warnings = [];
        if (!known) {
            warnings.push(t('Current mileage is not set. Update it in Vehicle information.'));
        } else if (stale) {
            const days = calc.diffDays(vehicle.mileage_updated_at, this._manager.today());
            warnings.push(t('Mileage data is outdated (last updated {0} days ago). Update it in Vehicle information.', days));
        }
        if (this._manager.loadInfo && this._manager.loadInfo.warnings.length) {
            warnings.push(this._manager.loadInfo.warnings[0]);
        }
        const warnText = warnings.join(' ');
        this._write('bmDashWarning', warnText);
        this._setVisibleComp('bmDashWarning', warnText !== '');

        let rows = summary.activeSorted;
        if (!settings.show_condition_unknown) {
            rows = rows.filter((r) => r.status !== 'condition_unknown');
        }
        const limit = clamp(Number(settings.dashboard_limit) || 6, 1, 8);
        for (let i = 0; i < 8; i += 1) {
            const name = `bmDashRow${i + 1}`;
            const item = rows[i];
            if (i < limit && item) {
                let text = `${i + 1}. ${this._itemNameById(item.item_id, item.item_name)} — ${this._statusLabel(item.status)}`;
                const nextParts = [];
                if (item.next_service_date != null) nextParts.push(this._fmtDateShort(item.next_service_date));
                if (item.next_service_mileage != null) nextParts.push(this._fmtDist(item.next_service_mileage));
                if (nextParts.length) text += ` · ${t('next')} ${nextParts.join(' / ')}`;
                if (item.remaining_km != null) {
                    text += ` · ${this._fmtRemaining(item.remaining_km)}`;
                }
                if (item.remaining_days != null) {
                    text += ` · ${fmt.formatDays(item.remaining_days)}`;
                }
                if (item.measurement_value != null) text += ` · ${item.measurement_value} ${t(item.measurement_unit || '')}`;
                this._write(name, oneRow(text));
                this._setVisibleComp(name, true);
            } else {
                this._write(name, '—');
                this._setVisibleComp(name, false);
            }
        }
        this._write('bmHeadActions', t('Actions'));
        this._write('bmOpenAdd', t('Add service'));
        this._write('bmOpenCatalog', t('Maintenance'));
        this._write('bmOpenHistory', t('Service history'));
        this._write('bmOpenVehicle', t('Vehicle information'));
        this._write('bmOpenSettings', t('Settings'));
        this._write('bmOpenInspection', t('Add inspection'));
        this._write('bmOpenTires', t('Tires and wheels'));
        this._write('bmOpenBattery', t('Battery'));
    }

    /* ---- catalog ---- */
    _renderCatalog() {
        const sel = this._selectedCatalog();
        const allItems = this._manager.getItems();
        const cats = sel.cats;
        this._write('bmCatTitle', t('Maintenance'));
        this._write('bmCatSummary', t('{0} categories · {1} maintenance items · {2} custom',
            cats.length, allItems.length, allItems.filter((i) => i.custom_item).length));
        this._writeDropdown('bmCatPick', t('Category'), cats.map((c) => this._catName(c)), this._ui.catalog.catIndex);
        const itemLabels = sel.items.map((i) => {
            let s = this._itemName(i);
            if (i.archived) s += ` ${t('[archived]')}`;
            else if (i.is_active === false) s += ` ${t('[optional, off]')}`;
            if (i.custom_item) s += ' *';
            return s;
        });
        this._writeDropdown('bmItemPick', t('Maintenance item'), itemLabels, this._ui.catalog.itemIndex);
        this._writeDropdown('bmCatTypePick', t('New custom item type'), TYPE_OPTIONS.map((o) => t(o[1])), this._ui.catalog.typeIndex);
        if (sel.item) {
            const status = this._summaryData().byId[sel.item.item_id];
            let info = `${this._itemName(sel.item)} · ${this._trackingLabel(sel.item.tracking_type)} (${this._trackingNote(sel.item)})`;
            if (sel.item.linked_to) {
                const parent = this._manager.getItem(sel.item.linked_to);
                info += ` · ${t('Linked to {0}', parent ? this._itemName(parent) : sel.item.linked_to)}`;
            }
            if (sel.item.allows_mileage_interval || sel.item.allows_time_interval) {
                info += ` · ${t('Interval: {0}', fmt.formatInterval(sel.item.mileage_interval, sel.item.time_interval, sel.item.time_interval_unit))}`;
            } else {
                info += ` · ${t('No automatic interval')}`;
            }
            if (status) info += ` · ${this._statusLabel(status.status)}`;
            const notes = this._itemNotes(sel.item);
            if (notes) info += ` · ${notes}`;
            this._write('bmSelInfo', oneRow(info));
            this._write('bmArchiveToggle', sel.item.archived ? t('Restore selected item') : t('Archive selected item'));
            this._setEnabled('bmArchiveToggle', true);
            this._setEnabled('bmOpenItem', true);
        } else {
            this._write('bmSelInfo', t('No maintenance item in this category.'));
            this._setEnabled('bmArchiveToggle', false);
            this._setEnabled('bmOpenItem', false);
            this._write('bmArchiveToggle', t('Archive selected item'));
        }
        this._write('bmCustomInfo', this._ui.catalog.msg);
        this._setVisibleComp('bmCustomInfo', this._ui.catalog.msg !== '');
        this._write('bmOpenItem', t('Open item'));
        this._write('bmCustomNew', t('New custom item'));
    }

    _selectedCatalogItemOrMsg() {
        const sel = this._selectedCatalog();
        if (!sel.item) {
            this._ui.catalog.msg = t('Choose a maintenance item');
            this._changed();
            return null;
        }
        return sel.item;
    }

    _startNewCustomItem() {
        const sel = this._selectedCatalog();
        if (!sel.cat) return;
        const type = TYPE_OPTIONS[clamp(this._ui.catalog.typeIndex, 0, TYPE_OPTIONS.length - 1)][0];
        const categoryId = sel.cat.category_id;
        this._openText(this._textEdit(t('New custom item name'), '', 60, (value) => {
            try {
                const item = this._manager.addCustomItem({
                    category_id: categoryId,
                    item_name: value,
                    tracking_type: type
                });
                const items = this._itemsInCategory(categoryId, 'catalog');
                this._ui.catalog.itemIndex = Math.max(0, items.findIndex((i) => i.item_id === item.item_id));
                this._ui.catalog.msg = t('Custom item created: {0}', item.item_name);
                this._summary = null;
            } catch (e) {
                this._ui.catalog.msg = t(e.message);
            }
            this._changed();
        }), STATES.catalog);
    }

    _toggleCatalogArchive() {
        const item = this._selectedCatalogItemOrMsg();
        if (!item) return;
        const wasArchived = !!item.archived;
        this._manager.archiveItem(item.item_id, !wasArchived);
        this._ui.catalog.msg = wasArchived ? t('Item restored.') : t('Item archived. History is preserved.');
        this._summary = null;
        this._changed();
    }

    /* ---- item detail ---- */
    _itemHistoryList(itemId) {
        return this._manager.listHistory({ item_id: itemId });
    }

    _renderItem() {
        const item = this._currentItem();
        if (!item) {
            this._write('bmItemTitle', t('Maintenance item'));
            this._write('bmItemStatus', t('Open an item from Maintenance.'));
            return;
        }
        const summary = this._summaryData();
        const st = summary.byId[item.item_id];
        this._write('bmItemTitle', this._itemName(item));
        let statusText = t('Status: {0}', st ? this._statusLabel(st.status) : this._statusLabel('condition_unknown'));
        if (item.archived) statusText += ` · ${t('Archived')}`;
        else if (item.is_active === false) statusText += ` · ${t('Optional (disabled)')}`;
        statusText += ` · ${this._trackingLabel(item.tracking_type)}`;
        this._write('bmItemStatus', oneRow(statusText));

        if (st && st.last_service_date) {
            this._write('bmItemLast', t('Last service: {0} · {1}', this._fmtDate(st.last_service_date), this._fmtDist(st.last_service_mileage)));
        } else {
            this._write('bmItemLast', t('Last service: None recorded'));
        }
        if (item.tracking_type === 'linked' && item.linked_to) {
            const parent = this._manager.getItem(item.linked_to);
            this._write('bmItemInterval', t('Interval: follows {0}', parent ? this._itemName(parent) : item.linked_to));
        } else if (item.allows_mileage_interval || item.allows_time_interval) {
            this._write('bmItemInterval', t('Interval: {0}', fmt.formatInterval(item.mileage_interval, item.time_interval, item.time_interval_unit)));
        } else {
            this._write('bmItemInterval', t('Interval: not applicable ({0})', this._trackingNote(item) || this._trackingLabel(item.tracking_type)));
        }
        if (st && (st.next_service_mileage != null || st.next_service_date != null)) {
            const parts = [];
            if (st.next_service_date != null) parts.push(this._fmtDate(st.next_service_date));
            if (st.next_service_mileage != null) parts.push(this._fmtDist(st.next_service_mileage));
            this._write('bmItemNext', t('Next service: {0}', parts.join(' · ')));
        } else {
            this._write('bmItemNext', t('Next service: not calculated'));
        }
        if (st && (st.remaining_km != null || st.remaining_days != null)) {
            const parts = [];
            if (st.remaining_km != null) parts.push(this._fmtRemaining(st.remaining_km));
            if (st.remaining_days != null) parts.push(fmt.formatTimeRemaining(st.remaining_days));
            this._write('bmItemRemaining', t('Remaining: {0}', parts.join(' · ')));
        } else {
            this._write('bmItemRemaining', t('Remaining: —'));
        }
        if (st && (st.measurement_value != null || st.condition || st.last_inspection_date)) {
            const parts = [];
            if (st.measurement_value != null) {
                parts.push(`${st.measurement_value}${st.measurement_unit ? ` ${t(st.measurement_unit)}` : ''}`);
            }
            if (st.minimum_value != null) parts.push(t('min {0} {1}', st.minimum_value, t(st.measurement_unit || '')).trim());
            if (st.condition) parts.push(this._conditionLabel(st.condition));
            if (st.last_inspection_date) parts.push(this._fmtDate(st.last_inspection_date));
            if (st.recommended_action) parts.push(t('action: {0}', st.recommended_action));
            this._write('bmItemCondition', oneRow(t('Condition: {0}', parts.join(' · '))));
        } else {
            this._write('bmItemCondition', t('Condition: no inspection or measurement recorded'));
        }

        const entries = this._itemHistoryList(item.item_id);
        this._itemEntries = entries;
        const latestRec = entries.find((e) => e.kind === 'record');
        if (latestRec) {
            const details = [];
            if (latestRec.brand) details.push(t('brand {0}', latestRec.brand));
            if (latestRec.specification) details.push(t('spec {0}', latestRec.specification));
            if (latestRec.parts_used) details.push(latestRec.parts_used);
            if (latestRec.part_number) details.push(t('PN {0}', latestRec.part_number));
            if (latestRec.labor_cost != null || latestRec.parts_cost != null) {
                details.push(t('cost {0}', fmt.formatCost((Number(latestRec.labor_cost) || 0) + (Number(latestRec.parts_cost) || 0))));
            }
            if (latestRec.notes) details.push(latestRec.notes);
            this._write('bmItemLatestDetails', oneRow(t('Latest details: {0}', details.length ? details.join(' · ') : '—')));
        } else {
            this._write('bmItemLatestDetails', t('Latest details: —'));
        }
        for (let i = 0; i < 4; i += 1) {
            const e = entries[i];
            if (e) {
                let text = `${this._fmtDateShort(e.date)} · ${this._fmtDist(e.mileage)} · `;
                if (e.kind === 'inspection') {
                    text += t('Inspection');
                    if (e.measurement_value != null) text += ` ${e.measurement_value} ${t(e.measurement_unit || '')}`.trim();
                    if (e.condition) text += ` · ${this._conditionLabel(e.condition)}`;
                } else {
                    text += this._opLabel(e.operation_type || 'service');
                    if (e.parts_used) text += ` · ${e.parts_used}`;
                    if (e.labor_cost != null || e.parts_cost != null) {
                        text += ` · ${t('cost {0}', fmt.formatCost((Number(e.labor_cost) || 0) + (Number(e.parts_cost) || 0)))}`;
                    }
                }
                this._write(`bmItemHist${i + 1}`, oneRow(text));
                this._setVisibleComp(`bmItemHist${i + 1}`, true);
            } else {
                this._write(`bmItemHist${i + 1}`, '—');
                this._setVisibleComp(`bmItemHist${i + 1}`, false);
            }
        }
        const recLabels = entries.slice(0, 12).map((e) => {
            const kind = e.kind === 'inspection' ? t('Inspection') : this._opLabel(e.operation_type || 'service');
            return `${this._fmtDateShort(e.date)} · ${this._fmtDist(e.mileage)} · ${kind}`;
        });
        this._ui.item.recSelected = clamp(this._ui.item.recSelected, 0, Math.max(0, Math.min(entries.length, 12) - 1));
        this._writeDropdown('bmItemRecPick', t('Select history entry'), recLabels, this._ui.item.recSelected);

        if (!this._ui.item.draftLoaded) {
            this._ui.item.intervalMileage = Number(item.mileage_interval || 0);
            this._ui.item.intervalTime = Number(item.time_interval || 0);
            this._ui.item.intervalUnitIndex = Math.max(0, calc.TIME_UNITS.indexOf(item.time_interval_unit || 'months'));
            this._ui.item.draftLoaded = true;
        }
        const intM = this._ui.item.intervalMileage;
        const intT = this._ui.item.intervalTime;
        const unit = calc.TIME_UNITS[clamp(this._ui.item.intervalUnitIndex, 0, 2)] || 'months';
        if (item.tracking_type === 'linked' && item.linked_to) {
            const parent = this._manager.getItem(item.linked_to);
            const src = parent || item;
            this._write('bmItemMileageEdit', t('Mileage interval: follows {0}', this._itemName(src)));
            this._write('bmItemTimeEdit', t('Time interval: follows {0}', this._itemName(src)));
            this._setEnabled('bmItemMileageEdit', false);
            this._setEnabled('bmItemTimeEdit', false);
            this._setEnabled('bmItemTimeUnitPick', false);
            this._setEnabled('bmItemSaveInterval', false);
        } else {
            this._write('bmItemMileageEdit', item.allows_mileage_interval
                ? t('Mileage interval: {0}', intM > 0 ? this._fmtDist(intM) : t('Not set'))
                : t('Mileage interval: not applicable'));
            this._write('bmItemTimeEdit', item.allows_time_interval
                ? t('Time interval: {0}', intT > 0 ? fmt.formatInterval(0, intT, unit) : t('Not set'))
                : t('Time interval: not applicable'));
            this._setEnabled('bmItemMileageEdit', !!item.allows_mileage_interval);
            this._setEnabled('bmItemTimeEdit', !!item.allows_time_interval);
            this._setEnabled('bmItemTimeUnitPick', !!item.allows_time_interval);
            this._setEnabled('bmItemSaveInterval', !!(item.allows_mileage_interval || item.allows_time_interval));
        }
        this._writeDropdown('bmItemTimeUnitPick', t('Time unit'), TIME_UNIT_LABELS.map((x) => t(x)), this._ui.item.intervalUnitIndex);

        this._write('bmItemSaveInterval', t('Save interval'));
        this._write('bmItemAddService', t('Add replacement / service'));
        this._write('bmItemAddInspection', t('Add inspection / condition'));
        this._write('bmItemEditRec', t('Edit selected entry'));
        const selected = entries[this._ui.item.recSelected];
        const confirm = selected && this._ui.item.deleteConfirm === selected.id;
        this._write('bmItemDeleteRec', confirm ? t('Confirm delete') : t('Delete selected entry'));
        this._setEnabled('bmItemEditRec', !!selected);
        this._setEnabled('bmItemDeleteRec', !!selected);
        this._write('bmItemSavedMsg', this._ui.item.msg);
        this._setVisibleComp('bmItemSavedMsg', this._ui.item.msg !== '');
        this._write('bmItemActivate', item.is_active === false ? t('Enable optional item') : t('Disable optional item'));
        this._setVisibleComp('bmItemActivate', !!item.optional);
        this._setEnabled('bmItemActivate', !!item.optional);
        this._write('bmItemArchive', t('Archive item'));
        this._write('bmItemRestore', t('Restore item'));
        this._setVisibleComp('bmItemArchive', !item.archived);
        this._setVisibleComp('bmItemRestore', !!item.archived);
    }

    _saveItemInterval() {
        const item = this._currentItem();
        if (!item) return;
        if (!item.allows_mileage_interval && !item.allows_time_interval) {
            this._ui.item.msg = t('This item has no configurable interval.');
            this._changed();
            return;
        }
        const patch = {};
        if (item.allows_mileage_interval) {
            patch.mileage_interval = this._ui.item.intervalMileage;
        }
        if (item.allows_time_interval) {
            patch.time_interval = this._ui.item.intervalTime;
            patch.time_interval_unit = calc.TIME_UNITS[clamp(this._ui.item.intervalUnitIndex, 0, 2)];
        }
        const updated = this._manager.updateIntervals(item.item_id, patch);
        this._ui.item.intervalMileage = Number(updated.mileage_interval || 0);
        this._ui.item.intervalTime = Number(updated.time_interval || 0);
        this._ui.item.intervalUnitIndex = Math.max(0, calc.TIME_UNITS.indexOf(updated.time_interval_unit || 'months'));
        this._ui.item.msg = t('Interval saved. Previous service records keep their historical intervals.');
        this._summary = null;
        this._changed();
    }

    _editItemInterval(kind) {
        const item = this._currentItem();
        if (!item) return;
        const allowed = kind === 'mileage' ? item.allows_mileage_interval : item.allows_time_interval;
        if (!allowed) {
            this._ui.item.msg = kind === 'mileage'
                ? t('This item does not use a mileage interval.')
                : t('This item does not use a time interval.');
            this._changed();
            return;
        }
        const current = kind === 'mileage' ? this._ui.item.intervalMileage : this._ui.item.intervalTime;
        const label = kind === 'mileage' ? t('Mileage interval in km (0 = not set)') : t('Time interval (0 = not set)');
        this._openText(this._textEdit(label, current > 0 ? String(current) : '', 7, (value) => {
            const s = String(value).trim();
            if (s === '') {
                if (kind === 'mileage') this._ui.item.intervalMileage = 0;
                else this._ui.item.intervalTime = 0;
                this._ui.item.msg = t('Interval cleared. Press Save interval to store it.');
                return;
            }
            const parsed = fmt.parseNumberText(s);
            if (!parsed.ok || !Number.isInteger(parsed.value) || parsed.value < 0) {
                this._ui.item.msg = t('Interval must be a whole number of 0 or more.');
                return;
            }
            if (kind === 'mileage') this._ui.item.intervalMileage = parsed.value;
            else this._ui.item.intervalTime = parsed.value;
            this._ui.item.msg = t('Press Save interval to store the new interval.');
        }), STATES.item);
    }

    _editSelectedItemEntry() {
        const item = this._currentItem();
        if (!item) return;
        const entry = this._itemEntries[this._ui.item.recSelected];
        if (!entry) {
            this._ui.item.msg = t('Select a history entry first.');
            this._changed();
            return;
        }
        if (entry.kind === 'record') {
            this._openEditRecord(entry.id, STATES.item);
        } else {
            this._openInspection(null, entry.id, STATES.item);
        }
    }

    _deleteSelectedItemEntry() {
        const item = this._currentItem();
        if (!item) return;
        const entry = this._itemEntries[this._ui.item.recSelected];
        if (!entry) {
            this._ui.item.msg = t('Select a history entry first.');
            this._changed();
            return;
        }
        if (this._ui.item.deleteConfirm !== entry.id) {
            this._ui.item.deleteConfirm = entry.id;
            this._ui.item.msg = t('Press Confirm delete to delete the selected entry.');
            this._changed();
            return;
        }
        if (entry.kind === 'record') {
            this._manager.deleteRecord(entry.id);
        } else {
            this._manager.deleteInspection(entry.id);
        }
        this._ui.item.deleteConfirm = null;
        this._ui.item.msg = t('History entry deleted.');
        this._summary = null;
        this._changed();
    }

    /* ---- add service ---- */
    _addTextField(name) {
        const ui = this._ui.add;
        const map = {
            bmAddWorkshop: ['workshop', 'Workshop', 60, false],
            bmAddParts: ['parts', 'Parts and fluids used', 60, false],
            bmAddBrand: ['brand', 'Brand', 40, false],
            bmAddSpec: ['specification', 'Specification', 40, false],
            bmAddPartNo: ['partNo', 'Part number', 40, false],
            bmAddNotes: ['notes', 'Notes', 64, false],
            bmAddLabor: ['labor', 'Labor cost', 10, true],
            bmAddPartsCost: ['partsCost', 'Parts cost', 10, true]
        };
        const def = map[name];
        if (!def) return;
        const key = def[0];
        const numeric = def[3];
        this._openText(this._textEdit(t(def[1]), ui[key], def[2], (value) => {
            if (numeric) {
                const s = String(value).trim();
                if (s === '') {
                    ui[key] = '';
                    ui.msg = t('Enter a number of 0 or more.');
                    return;
                }
                const p = fmt.parseNumberText(s);
                if (!p.ok || p.value < 0) {
                    ui.msg = t('{0} must be a number of 0 or more.', t(def[1]));
                    return;
                }
                ui[key] = String(p.value);
            } else {
                ui[key] = String(value);
            }
            ui.msg = '';
        }), STATES.add);
    }

    _selectedAddItem() {
        return this._selectedActive('add', this._ui.add.editRecordId ? (this._manager.getRecord(this._ui.add.editRecordId) || {}).item_id : null);
    }

    _saveAdd() {
        const ui = this._ui.add;
        const sel = this._selectedAddItem();
        const item = sel.item;
        if (!item) {
            ui.msg = t('Choose a maintenance item.');
            this._changed();
            return;
        }
        const date = this._dateFromUi(ui);
        if (!date) {
            ui.msg = t('The selected date does not exist. Check day, month and year.');
            this._changed();
            return;
        }
        const unit = this._unit();
        const mileage = ui.useCurrent
            ? this._manager.getVehicle().current_mileage
            : this._digitsToKm(ui.kmDigits, unit);
        const parseCost = (s, label) => {
            if (s === '' || s == null) return null;
            const p = fmt.parseNumberText(s);
            if (!p.ok || p.value < 0) throw new Error(t('{0} must be a number of 0 or more.', t(label)));
            return p.value;
        };
        let labor;
        let partsCost;
        try {
            labor = parseCost(ui.labor, 'Labor cost');
            partsCost = parseCost(ui.partsCost, 'Parts cost');
        } catch (e) {
            ui.msg = e.message;
            this._changed();
            return;
        }
        if (ui.editRecordId) {
            this._manager.updateRecord(ui.editRecordId, {
                item_id: item.item_id,
                service_date: date,
                mileage,
                labor_cost: labor,
                parts_cost: partsCost,
                parts_used: ui.parts,
                brand: ui.brand,
                specification: ui.specification,
                part_number: ui.partNo,
                notes: ui.notes,
                workshop: ui.workshop
            });
            const ret = ui.returnState || STATES.main;
            ui.editRecordId = null;
            ui.msg = t('Service record updated.');
            this._summary = null;
            if (ret === STATES.item) this._ui.item.msg = t('Service record updated.');
            else if (ret === STATES.history) this._ui.history.msg = t('Service record updated.');
            this._changed();
            this._openState(ret);
            return;
        }
        let visitId = ui.visitId;
        if (visitId) {
            const v = this._manager.getVisit(visitId);
            if (!v || v.service_date !== date || v.mileage !== mileage) {
                visitId = null;
            }
        }
        const res = this._manager.addService({
            item_id: item.item_id,
            service_date: date,
            mileage,
            visit_id: visitId || undefined,
            workshop: ui.workshop,
            parts_used: ui.parts,
            brand: ui.brand,
            specification: ui.specification,
            part_number: ui.partNo,
            notes: ui.notes,
            labor_cost: labor,
            parts_cost: partsCost,
            add_linked: ui.linked
        });
        ui.visitId = res.visit.visit_id;
        const names = res.records.map((r) => {
            const it = this._manager.getItem(r.item_id);
            return it ? this._itemName(it) : r.item_id;
        }).join(', ');
        const warnings = res.warnings.length
            ? ` ${t('Service mileage is higher than current mileage. Update the vehicle mileage if needed.')}` : '';
        ui.msg = t('Saved: {0}.{1}', names, warnings);
        ui.parts = '';
        ui.brand = '';
        ui.specification = '';
        ui.partNo = '';
        ui.notes = '';
        ui.labor = '';
        ui.partsCost = '';
        ui.linked = false;
        this._summary = null;
        this._changed();
    }

    _finishVisit() {
        const ui = this._ui.add;
        if (!ui.visitId) {
            ui.msg = t('No visit with saved operations to finish.');
            this._changed();
            return;
        }
        const visit = this._manager.getVisit(ui.visitId);
        ui.visitId = null;
        const count = visit ? this._manager.state.records.filter((r) => r.visit_id === visit.visit_id).length : 0;
        ui.msg = t('Visit finished: {0} operation(s) saved in service history.', count);
        this._changed();
    }

    _renderAdd() {
        const ui = this._ui.add;
        const sel = this._selectedAddItem();
        const editing = !!ui.editRecordId;
        this._write('bmAddTitle', editing ? t('Edit service record') : t('Add service'));
        const date = this._dateFromUi(ui);
        const unit = this._unit();
        const mileage = ui.useCurrent ? this._manager.getVehicle().current_mileage : this._digitsToKm(ui.kmDigits, unit);
        const invalidDate = t('invalid date');
        let visitText;
        if (editing) {
            visitText = t('Editing record {0}', ui.editRecordId);
        } else if (ui.visitId) {
            const v = this._manager.getVisit(ui.visitId);
            if (v && v.service_date === date && v.mileage === mileage) {
                const count = this._manager.state.records.filter((r) => r.visit_id === v.visit_id).length;
                visitText = t('Visit: {0} · {1} · {2} operation(s)', this._fmtDate(v.service_date), this._fmtDist(v.mileage), count);
            } else {
                visitText = t('New visit: {0} · {1}', date ? this._fmtDate(date) : invalidDate, this._fmtDist(mileage));
            }
        } else {
            visitText = t('New visit: {0} · {1}', date ? this._fmtDate(date) : invalidDate, this._fmtDist(mileage));
        }
        this._write('bmAddVisitInfo', oneRow(visitText));

        this._writeDropdown('bmAddCat', t('Category'), sel.cats.map((c) => this._catName(c)), ui.catIndex);
        this._writeDropdown('bmAddItem', t('Maintenance item'), sel.items.map((i) => this._itemName(i)), ui.itemIndex);
        if (sel.item) {
            let info = `${this._itemName(sel.item)} · ${this._trackingLabel(sel.item.tracking_type)} (${this._trackingNote(sel.item)})`;
            if (sel.item.allows_mileage_interval || sel.item.allows_time_interval) {
                info += ` · ${t('Current interval: {0}', fmt.formatInterval(sel.item.mileage_interval, sel.item.time_interval, sel.item.time_interval_unit))}`;
            } else if (sel.item.linked_to) {
                const parent = this._manager.getItem(sel.item.linked_to);
                info += ` · ${t('Linked to {0}', parent ? this._itemName(parent) : sel.item.linked_to)}`;
            }
            if (sel.item.archived) info += ` · ${t('archived')}`;
            this._write('bmAddItemInfo', oneRow(info));
        } else {
            this._write('bmAddItemInfo', t('No active maintenance item in this category.'));
        }
        const linked = sel.item ? this._manager.getLinkedItems(sel.item) : [];
        if (editing) {
            this._write('bmAddLinked', t('Linked items are not changed when editing'));
            this._setSelected('bmAddLinked', false);
            this._setEnabled('bmAddLinked', false);
        } else if (linked.length) {
            this._write('bmAddLinked', t('Also record: {0}', linked.map((i) => this._itemName(i)).join(', ')));
            this._setSelected('bmAddLinked', ui.linked);
            this._setEnabled('bmAddLinked', true);
        } else {
            this._write('bmAddLinked', t('No linked item for this operation'));
            this._setSelected('bmAddLinked', false);
            this._setEnabled('bmAddLinked', false);
        }

        this._writeDropdown('bmAddDay', t('Day'), Array.from({ length: 31 }, (_, i) => String(i + 1)), ui.day);
        this._writeDropdown('bmAddMonth', t('Month'), fmt.monthNames(), ui.month);
        this._writeDropdown('bmAddYear', t('Year'), Array.from({ length: YEAR_COUNT }, (_, i) => String(YEAR_START + i)), ui.year);
        this._write('bmAddDatePreview', t('Date: {0}', date ? this._fmtDate(date) : t('invalid')));
        this._write('bmAddUseCurrent', t('Use current mileage ({0})', this._fmtDist(this._manager.getVehicle().current_mileage)));
        this._setSelected('bmAddUseCurrent', ui.useCurrent);
        for (let i = 0; i < 6; i += 1) {
            const name = `bmAddKm${i + 1}`;
            this._writeDropdown(name, t('Mileage digit {0}', i + 1), ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'], ui.kmDigits[i]);
            this._setEnabled(name, !ui.useCurrent);
        }
        this._write('bmAddWorkshop', t('Workshop: {0}', ui.workshop || '—'));
        this._write('bmAddParts', t('Parts and fluids: {0}', ui.parts || '—'));
        this._write('bmAddBrand', t('Brand: {0}', ui.brand || '—'));
        this._write('bmAddSpec', t('Specification: {0}', ui.specification || '—'));
        this._write('bmAddPartNo', t('Part number: {0}', ui.partNo || '—'));
        this._write('bmAddNotes', t('Notes: {0}', ui.notes || '—'));
        const labor = this._parseCostOrNull(ui.labor);
        const partsCost = this._parseCostOrNull(ui.partsCost);
        const total = (labor || 0) + (partsCost || 0);
        this._write('bmAddLabor', t('Labor cost: {0}', fmt.formatCost(labor)));
        this._write('bmAddPartsCost', t('Parts cost: {0}', fmt.formatCost(partsCost)));
        this._write('bmAddTotal', t('Total cost: {0}', fmt.formatCost(total)));
        this._write('bmAddMessage', oneRow(ui.msg));
        this._setVisibleComp('bmAddMessage', ui.msg !== '');
        this._write('bmAddRecord', editing ? t('Update record') : t('Add to visit'));
        this._setEnabled('bmAddRecord', !!sel.item);
        this._write('bmAddFinish', t('Finish visit'));
        this._setVisibleComp('bmAddFinish', !editing);
        this._setEnabled('bmAddFinish', !editing && !!ui.visitId);
    }

    _parseCostOrNull(text) {
        if (text === '' || text == null) return null;
        const p = fmt.parseNumberText(text);
        return p.ok && p.value >= 0 ? p.value : null;
    }

    /* ---- history ---- */
    _resetHistoryPage() {
        const h = this._ui.history;
        h.page = 0;
        h.pickIndex = 0;
        h.deleteConfirm = null;
    }

    _historyFilterValues() {
        const h = this._ui.history;
        const cats = this._manager.getCategories();
        const catIndex = clamp(h.catIndex, 0, cats.length);
        const categoryId = catIndex === 0 ? null : cats[catIndex - 1].category_id;
        const items = categoryId
            ? this._manager.getItems().filter((i) => i.category_id === categoryId)
            : [];
        const itemIndex = clamp(h.itemIndex, 0, items.length);
        const itemId = itemIndex > 0 && items[itemIndex - 1] ? items[itemIndex - 1].item_id : null;
        const months = HISTORY_RANGE_MONTHS[clamp(h.rangeIndex, 0, 3)];
        const today = this._manager.today();
        const dateFrom = months > 0 ? calc.addMonths(today, -months) : null;
        const kmStep = HISTORY_KM_STEPS[clamp(h.kmIndex, 0, 3)];
        const vehicle = this._manager.getVehicle();
        const mileageMin = kmStep > 0 && vehicle.mileage_updated_at
            ? Math.max(0, Number(vehicle.current_mileage) - kmStep) : null;
        return { cats, catIndex, categoryId, items, itemIndex, itemId, dateFrom, mileageMin, search: h.search };
    }

    _historyWorkshopList() {
        const names = [];
        this._manager.state.visits.forEach((v) => {
            const w = String(v.workshop || '').trim();
            if (w && names.indexOf(w) < 0) names.push(w);
        });
        names.sort((a, b) => a.localeCompare(b));
        return [t('All workshops')].concat(names.slice(0, 9));
    }

    _historySelectedEntry() {
        return this._historyPageEntries[clamp(this._ui.history.pickIndex, 0, 7)] || null;
    }

    _renderHistory() {
        const h = this._ui.history;
        const f = this._historyFilterValues();
        const workshops = this._historyWorkshopList();
        this._historyWorkshops = workshops;
        h.workshopIndex = clamp(h.workshopIndex, 0, workshops.length - 1);
        const workshop = h.workshopIndex === 0 ? null : workshops[h.workshopIndex];
        const entries = this._manager.listHistory({
            category_id: f.categoryId || undefined,
            item_id: f.itemId || undefined,
            date_from: f.dateFrom || undefined,
            mileage_min: f.mileageMin != null ? f.mileageMin : undefined,
            workshop: workshop || undefined,
            search: f.search || undefined
        });
        this._historyEntries = entries;
        const pageSize = 8;
        const totalPages = Math.max(1, Math.ceil(entries.length / pageSize));
        h.page = clamp(h.page, 0, totalPages - 1);
        const start = h.page * pageSize;
        const pageEntries = entries.slice(start, start + pageSize);
        this._historyPageEntries = pageEntries;
        h.pickIndex = clamp(h.pickIndex, 0, 7);
        h.itemIndex = f.itemIndex;

        this._write('bmHistTitle', t('Service history'));
        this._writeDropdown('bmHistCat', t('Category'), [t('All categories')].concat(f.cats.map((c) => this._catName(c))), f.catIndex);
        this._writeDropdown('bmHistItem', t('Maintenance item'), [t('All items')].concat(f.items.map((i) => this._itemName(i))), f.itemIndex);
        this._writeDropdown('bmHistRange', t('Date range'), HISTORY_RANGES.map((x) => t(x)), h.rangeIndex);
        this._writeDropdown('bmHistKm', t('Mileage range'), HISTORY_KM_LABELS.map((x) => t(x)), h.kmIndex);
        this._writeDropdown('bmHistWorkshop', t('Workshop'), workshops, h.workshopIndex);
        this._write('bmHistSearch', t('Search: {0}', h.search || '—'));
        this._write('bmHistApply', t('Apply filters'));
        this._write('bmHistCount', t('Entries: {0} · showing {1}-{2}', entries.length,
            pageEntries.length ? start + 1 : 0, start + pageEntries.length));
        for (let i = 0; i < 8; i += 1) {
            const name = `bmHistRow${i + 1}`;
            const e = pageEntries[i];
            if (e) {
                let text = `${this._fmtDateShort(e.date)} · ${this._fmtDist(e.mileage)} · ${this._itemNameById(e.item_id, e.item_name)} · `;
                if (e.kind === 'inspection') {
                    text += t('Inspection');
                    if (e.measurement_value != null) text += ` ${e.measurement_value} ${t(e.measurement_unit || '')}`.trim();
                    if (e.condition) text += ` · ${this._conditionLabel(e.condition)}`;
                } else {
                    text += this._opLabel(e.operation_type || 'service');
                    if (e.labor_cost != null || e.parts_cost != null) {
                        const cost = (Number(e.labor_cost) || 0) + (Number(e.parts_cost) || 0);
                        if (cost > 0 || e.labor_cost != null || e.parts_cost != null) text += ` · ${fmt.formatCost(cost)}`;
                    }
                    if (e.workshop) text += ` · ${e.workshop}`;
                }
                this._write(name, oneRow(text));
                this._setVisibleComp(name, true);
            } else {
                this._write(name, '—');
                this._setVisibleComp(name, false);
            }
        }
        this._write('bmHistPage', t('Page {0}/{1}', h.page + 1, totalPages));
        this._write('bmHistPrev', t('Previous page'));
        this._setEnabled('bmHistPrev', h.page > 0);
        this._write('bmHistNext', t('Next page'));
        this._setEnabled('bmHistNext', h.page < totalPages - 1);
        const pickLabels = pageEntries.map((e) => `${this._fmtDateShort(e.date)} · ${this._itemNameById(e.item_id, e.item_name)} · ${e.kind === 'inspection' ? t('inspection') : this._opLabel(e.operation_type || 'service')}`);
        this._writeDropdown('bmHistPick', t('Select entry'), pickLabels, h.pickIndex);
        const selected = this._historySelectedEntry();
        this._write('bmHistEdit', t('Edit selected entry'));
        this._setEnabled('bmHistEdit', !!selected);
        const confirm = selected && h.deleteConfirm === selected.id;
        this._write('bmHistDelete', confirm ? t('Confirm delete') : t('Delete selected entry'));
        this._setEnabled('bmHistDelete', !!selected);
        this._write('bmHistMsg', oneRow(h.msg));
        this._setVisibleComp('bmHistMsg', h.msg !== '');
    }

    _editSelectedHistoryEntry() {
        const entry = this._historySelectedEntry();
        if (!entry) {
            this._ui.history.msg = t('Select an entry first.');
            this._changed();
            return;
        }
        if (entry.kind === 'record') {
            this._openEditRecord(entry.id, STATES.history);
        } else {
            this._openInspection(null, entry.id, STATES.history);
        }
    }

    _deleteSelectedHistoryEntry() {
        const h = this._ui.history;
        const entry = this._historySelectedEntry();
        if (!entry) {
            h.msg = t('Select an entry first.');
            this._changed();
            return;
        }
        if (h.deleteConfirm !== entry.id) {
            h.deleteConfirm = entry.id;
            h.msg = t('Press Confirm delete to delete the selected entry.');
            this._changed();
            return;
        }
        if (entry.kind === 'record') {
            this._manager.deleteRecord(entry.id);
        } else {
            this._manager.deleteInspection(entry.id);
        }
        h.deleteConfirm = null;
        h.msg = t('Entry deleted.');
        this._summary = null;
        this._changed();
    }

    /* ---- vehicle ---- */
    _vehicleTextField(name) {
        const map = {
            bmVehModelEdit: ['model', 'Vehicle model', 40],
            bmVehChassisEdit: ['chassis', 'Chassis generation', 20],
            bmVehEngineEdit: ['engine', 'Engine designation', 20],
            bmVehVinEdit: ['vin', 'VIN (17 characters, optional, leave empty to clear)', 17],
            bmVehNotesEdit: ['notes', 'Vehicle notes', 64]
        };
        const def = map[name];
        if (!def) return;
        const vehicle = this._manager.getVehicle();
        this._openText(this._textEdit(t(def[1]), vehicle[def[0]] || '', def[2], (value) => {
            try {
                const patch = {};
                patch[def[0]] = value;
                this._manager.updateVehicle(patch);
                this._ui.vehicle.warning = '';
            } catch (e) {
                this._ui.vehicle.warning = t(e.message);
            }
        }), STATES.vehicle);
    }

    _renderVehicle() {
        const v = this._manager.getVehicle();
        const unit = this._unit();
        this._write('bmVehTitle', t('Vehicle information'));
        this._write('bmVehModelEdit', t('Model: {0}', v.model));
        this._write('bmVehChassisEdit', t('Chassis: {0}', v.chassis));
        this._write('bmVehEngineEdit', t('Engine: {0}', v.engine));
        this._write('bmVehVinEdit', t('VIN: {0}', v.vin || '—'));
        this._write('bmVehNotesEdit', t('Notes: {0}', v.notes || '—'));
        const years = Array.from({ length: 12 }, (_, i) => String(VEHICLE_YEAR_START + i));
        let yearIndex = clamp(v.production_year - VEHICLE_YEAR_START, 0, 11);
        this._writeDropdown('bmVehYear', t('Production year'), years, yearIndex);
        let driveIndex = DRIVE_OPTIONS.indexOf(v.drivetrain);
        if (driveIndex < 0) driveIndex = 0;
        this._writeDropdown('bmVehDrive', t('Drivetrain'), DRIVE_OPTIONS.map((x) => t(x)), driveIndex);
        let transIndex = TRANS_OPTIONS.indexOf(v.transmission);
        if (transIndex < 0) transIndex = 0;
        this._writeDropdown('bmVehTrans', t('Transmission'), TRANS_OPTIONS.map((x) => t(x)), transIndex);
        const known = !!v.mileage_updated_at;
        this._write('bmVehMileageLabel', t('Current mileage: {0}', known ? this._fmtDist(v.current_mileage) : t('not set')));
        let dateText = known ? t('Mileage updated: {0}', this._fmtDate(v.mileage_updated_at)) : t('Mileage updated: not set');
        if (known && calc.mileageIsStale(v.mileage_updated_at, this._manager.today(), this._settings().mileage_stale_days)) {
            dateText += ` ${t('(outdated)')}`;
        }
        this._write('bmVehMileageDate', dateText);

        const previewKm = this._digitsToKm(this._ui.vehicle.kmDigits, unit);
        let warn = this._ui.vehicle.warning;
        if (!warn && known && previewKm < v.current_mileage) {
            warn = t('Entered mileage is lower than the previous reading ({0}). It will be recorded as a correction.', this._fmtDist(v.current_mileage));
        }
        this._write('bmVehMileageWarning', oneRow(warn));
        this._setVisibleComp('bmVehMileageWarning', warn !== '');
        for (let i = 0; i < 6; i += 1) {
            this._writeDropdown(`bmVehKm${i + 1}`, t('Mileage digit {0}', i + 1), ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'], this._ui.vehicle.kmDigits[i]);
        }
        this._write('bmVehSetMileage', t('Update mileage'));
        const hist = this._manager.state.mileage_history.slice().sort((a, b) => {
            if (a.recorded_at !== b.recorded_at) return a.recorded_at < b.recorded_at ? 1 : -1;
            return String(b.mileage_record_id).localeCompare(String(a.mileage_record_id));
        }).slice(0, 3);
        const histText = hist.length
            ? hist.map((h) => `${this._fmtDateShort(h.recorded_at)}: ${this._fmtDist(h.mileage)} (${t(h.source || 'manual')})`).join(' · ')
            : '—';
        this._write('bmVehMileageHistory', oneRow(t('Recent mileage updates: {0}', histText)));
    }

    _setVehicleMileage() {
        const km = this._digitsToKm(this._ui.vehicle.kmDigits, this._unit());
        const previous = Number(this._manager.getVehicle().current_mileage) || 0;
        const res = this._manager.updateMileage(km);
        this._ui.vehicle.warning = res.warning
            ? t('Entered mileage is lower than the previous reading ({0}). It will be recorded as a correction.',
                this._fmtDist(previous))
            : t('Mileage updated to {0}.', this._fmtDist(km));
        this._summary = null;
        this._changed();
    }

    /* ---- settings ---- */
    _renderSettings() {
        const s = this._settings();
        const ui = this._ui.settings;
        this._write('bmSetTitle', t('Settings'));
        const unitIndex = fmt.DISTANCE_UNITS.indexOf(s.odometer_unit);
        this._writeDropdown('bmSetUnit', t('Mileage unit'), [t('Kilometres (km)'), t('Miles (mi)')], unitIndex < 0 ? 0 : unitIndex);
        const dateIndex = fmt.DATE_FORMATS.indexOf(s.date_format);
        this._writeDropdown('bmSetDate', t('Date format'), fmt.DATE_FORMATS, dateIndex < 0 ? 0 : dateIndex);
        const step = clamp(Math.round(Number(s.upcoming_threshold_pct) / 5), 0, 10);
        this._writeSlider('bmSetThreshold', t('Upcoming threshold: {0} %', s.upcoming_threshold_pct), step);
        this._writeDropdown('bmSetDashLimit', t('Dashboard items'),
            [3, 4, 5, 6, 7, 8].map((n) => t('{0} items', n)), clamp(s.dashboard_limit - 3, 0, 5));
        this._write('bmSetShowUnknown', t('Show condition unknown items'));
        this._setSelected('bmSetShowUnknown', !!s.show_condition_unknown);
        const staleIndex = Math.max(0, STALE_DAYS_OPTIONS.indexOf(s.mileage_stale_days));
        this._writeDropdown('bmSetStaleDays', t('Mileage warning after'),
            STALE_DAYS_OPTIONS.map((d) => fmt.formatDays(d)), staleIndex);
        this._write('bmSetBackupInfo', oneRow(t('Data folder: {0}', this._manager.storage.dataDir)));
        this._write('bmSetExport', t('Export backup'));
        this._write('bmSetImport', t('Import restore.json'));
        this._write('bmSetImportConfirm', t('Confirm import (replaces data)'));
        this._setEnabled('bmSetImportConfirm', !!ui.pendingImport);
        this._write('bmSetStatus', oneRow(ui.status));
        this._setVisibleComp('bmSetStatus', ui.status !== '');
        this._write('bmSetAppInfo', t('BMW Maintenance Manager {0} · offline · schema {1}', APP_VERSION, this._manager.state.schemaVersion));
    }

    _exportBackup() {
        try {
            const r = this._manager.exportBackup();
            this._ui.settings.status = t('Backup exported: {0}', r.file);
        } catch (e) {
            this._ui.settings.status = t('Export failed: {0}', t(e.message));
        }
        this._changed();
    }

    _stageImport() {
        const res = this._manager.stageRestore();
        if (!res.ok) {
            this._ui.settings.pendingImport = null;
            this._ui.settings.status = t('Import failed: {0}', t(res.error));
            this._changed();
            return;
        }
        this._ui.settings.pendingImport = res.state;
        this._ui.settings.status = t('Ready to import: {0} records, {1} visits. Press Confirm import to replace all data.',
            res.state.records.length, res.state.visits.length);
        this._changed();
    }

    _confirmImport() {
        const pending = this._ui.settings.pendingImport;
        if (!pending) {
            this._ui.settings.status = t('No import is staged. Put restore.json in the data folder and press Import restore.json first.');
            this._changed();
            return;
        }
        try {
            this._manager.applyImportedState(pending);
        } catch (e) {
            this._ui.settings.status = t('Import failed, existing data kept: {0}', t(e.message));
            this._ui.settings.pendingImport = null;
            this._changed();
            return;
        }
        this._initUi(t('Import complete. Existing data was replaced by the backup.'));
        this._ui.tires.initialized = false;
        this._ui.battery.initialized = false;
        this._itemEntries = [];
        this._summary = null;
        this._changed();
    }

    /* ---- inspection ---- */
    _currentInspectionItem() {
        const ui = this._ui.inspection;
        const include = ui.editId ? (this._manager.getInspection(ui.editId) || {}).item_id : null;
        return this._selectedActive('inspection', include).item;
    }

    _inspectionTextField(name) {
        const ui = this._ui.inspection;
        const map = {
            bmInspMeasEdit: ['measured', 'Measured value', 12],
            bmInspMinEdit: ['minimum', 'Minimum acceptable value', 12],
            bmInspActionEdit: ['action', 'Recommended action', 64],
            bmInspNotesEdit: ['notes', 'Notes', 64]
        };
        const def = map[name];
        if (!def) return;
        const numeric = name === 'bmInspMeasEdit' || name === 'bmInspMinEdit';
        this._openText(this._textEdit(t(def[1]), ui[def[0]], def[2], (value) => {
            if (numeric) {
                const s = String(value).trim();
                if (s === '') {
                    ui[def[0]] = '';
                    ui.msg = '';
                    return;
                }
                const p = fmt.parseNumberText(s);
                if (!p.ok || p.value < 0) {
                    ui.msg = t('{0} must be a number of 0 or more.', t(def[1]));
                    return;
                }
                ui[def[0]] = String(p.value);
            } else {
                ui[def[0]] = String(value);
            }
            ui.msg = '';
        }), STATES.inspection);
    }

    _saveInspection() {
        const ui = this._ui.inspection;
        const item = this._currentInspectionItem();
        if (!item) {
            ui.msg = t('Choose a maintenance item.');
            this._changed();
            return;
        }
        const date = this._dateFromUi(ui);
        if (!date) {
            ui.msg = t('The selected date does not exist. Check day, month and year.');
            this._changed();
            return;
        }
        const unit = this._unit();
        const mileage = ui.useCurrent
            ? this._manager.getVehicle().current_mileage
            : this._digitsToKm(ui.kmDigits, unit);
        const parseOpt = (s, label) => {
            if (s === '' || s == null) return null;
            const p = fmt.parseNumberText(s);
            if (!p.ok || p.value < 0) throw new Error(t('{0} must be a number of 0 or more.', t(label)));
            return p.value;
        };
        let measured;
        let minimum;
        try {
            measured = parseOpt(ui.measured, 'Measured value');
            minimum = parseOpt(ui.minimum, 'Minimum value');
        } catch (e) {
            ui.msg = e.message;
            this._changed();
            return;
        }
        const input = {
            item_id: item.item_id,
            inspection_date: date,
            mileage,
            measurement_value: measured,
            minimum_value: minimum,
            measurement_unit: INSP_UNITS[clamp(ui.unitIndex, 0, INSP_UNITS.length - 1)],
            condition: calc.CONDITIONS[clamp(ui.conditionIndex, 0, calc.CONDITIONS.length - 1)],
            recommended_action: ui.action,
            notes: ui.notes
        };
        if (ui.editId) {
            this._manager.updateInspection(ui.editId, input);
            ui.editId = null;
            ui.msg = t('Inspection updated.');
        } else {
            this._manager.addInspection(input);
            ui.msg = t('Inspection saved.');
        }
        this._summary = null;
        const ret = ui.returnState || STATES.main;
        if (ret === STATES.item) {
            this._ui.item.itemId = item.item_id;
            this._ui.item.msg = ui.msg;
            this._changed();
            this._openState('item');
        } else if (ret === STATES.history) {
            this._ui.history.msg = ui.msg;
            this._changed();
            this._openState('history');
        } else {
            this._changed();
        }
    }

    _renderInspection() {
        const ui = this._ui.inspection;
        const sel = this._selectedActive('inspection', ui.editId ? (this._manager.getInspection(ui.editId) || {}).item_id : null);
        this._write('bmInspTitle', ui.editId ? t('Edit inspection / condition') : t('Inspection / condition'));
        this._writeDropdown('bmInspCat', t('Category'), sel.cats.map((c) => this._catName(c)), ui.catIndex);
        this._writeDropdown('bmInspItem', t('Maintenance item'), sel.items.map((i) => this._itemName(i)), ui.itemIndex);
        this._write('bmInspItemLabel', sel.item ? t('Item: {0}', this._itemName(sel.item)) : t('Item: none selected'));
        const date = this._dateFromUi(ui);
        this._writeDropdown('bmInspDay', t('Day'), Array.from({ length: 31 }, (_, i) => String(i + 1)), ui.day);
        this._writeDropdown('bmInspMonth', t('Month'), fmt.monthNames(), ui.month);
        this._writeDropdown('bmInspYear', t('Year'), Array.from({ length: YEAR_COUNT }, (_, i) => String(YEAR_START + i)), ui.year);
        this._write('bmInspDatePreview', t('Date: {0}', date ? this._fmtDate(date) : t('invalid')));
        this._write('bmInspUseCurrent', t('Use current mileage ({0})', this._fmtDist(this._manager.getVehicle().current_mileage)));
        this._setSelected('bmInspUseCurrent', ui.useCurrent);
        for (let i = 0; i < 6; i += 1) {
            const name = `bmInspKm${i + 1}`;
            this._writeDropdown(name, t('Mileage digit {0}', i + 1), ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'], ui.kmDigits[i]);
            this._setEnabled(name, !ui.useCurrent);
        }
        this._write('bmInspMeasEdit', t('Measured value: {0}', ui.measured || '—'));
        this._write('bmInspMinEdit', t('Minimum value: {0}', ui.minimum || '—'));
        this._writeDropdown('bmInspUnit', t('Unit'), INSP_UNITS, ui.unitIndex);
        this._writeDropdown('bmInspCondition', t('Condition'), INSP_CONDITION_LABELS.map((x) => t(x)), ui.conditionIndex);
        this._write('bmInspActionEdit', t('Recommended action: {0}', ui.action || '—'));
        this._write('bmInspNotesEdit', t('Notes: {0}', ui.notes || '—'));
        this._write('bmInspMessage', oneRow(ui.msg));
        this._setVisibleComp('bmInspMessage', ui.msg !== '');
        this._write('bmInspSave', ui.editId ? t('Update inspection') : t('Save inspection'));
        this._setEnabled('bmInspSave', !!sel.item);
    }

    /* ---- tires ---- */
    _loadTireDraft() {
        const ui = this._ui.tires;
        const set = ui.setId ? this._manager.getTireSet(ui.setId) : null;
        if (!set) {
            ui.draft = null;
            return;
        }
        const tires = this._tiresForSet(set.tire_set_id);
        const tire = tires[clamp(ui.tireIndex, 0, Math.max(0, tires.length - 1))] || null;
        ui.draft = tire ? {
            tire_id: tire.tire_id,
            brand: tire.brand || '',
            model: tire.model || '',
            dimensions: tire.dimensions || '',
            dot_date: tire.dot_date || '',
            season: tire.season || set.season || 'Summer',
            tread_depth: tire.tread_depth != null ? String(tire.tread_depth) : '',
            notes: tire.notes || ''
        } : null;
    }

    _tiresForSet(setId) {
        const order = { FL: 0, FR: 1, RL: 2, RR: 3 };
        return this._manager.getTires(setId).slice().sort((a, b) => (order[a.wheel_position] || 0) - (order[b.wheel_position] || 0));
    }

    _selectedTireSet() {
        const ui = this._ui.tires;
        return ui.setId ? this._manager.getTireSet(ui.setId) : null;
    }

    _selectedTire() {
        const set = this._selectedTireSet();
        if (!set) return null;
        return this._tiresForSet(set.tire_set_id)[clamp(this._ui.tires.tireIndex, 0, 3)] || null;
    }

    _renderTires() {
        const ui = this._ui.tires;
        if (!ui.initialized) {
            const sets = this._manager.getTireSets();
            const active = sets.find((s) => s.active) || sets[0] || null;
            ui.setId = active ? active.tire_set_id : null;
            ui.tireIndex = 0;
            this._loadTireDraft();
            ui.initialized = true;
        }
        const sets = this._manager.getTireSets();
        ui.setId = ui.setId || (sets[0] ? sets[0].tire_set_id : null);
        const set = this._selectedTireSet();
        const setLabels = sets.slice(0, 8).map((s) => `${s.name}${s.active ? ` ${t('(installed)')}` : ''}`);
        let setIndex = sets.slice(0, 8).findIndex((s) => set && s.tire_set_id === set.tire_set_id);
        if (setIndex < 0) setIndex = 0;
        this._write('bmTireTitle', t('Tires and wheels'));
        this._writeDropdown('bmTireSetPick', t('Tire set'), setLabels, setIndex);
        const activeSet = sets.find((s) => s.active) || null;
        this._write('bmTireActive', t('Installed set: {0}', activeSet ? activeSet.name : t('none')));
        const tires = set ? this._tiresForSet(set.tire_set_id) : [];
        for (let i = 0; i < 4; i += 1) {
            const name = `bmTirePos${i + 1}`;
            const tire = tires[i];
            if (tire) {
                const depth = tire.tread_depth != null ? `${tire.tread_depth} ${t('mm')}` : t('tread —');
                const fitted = tire.installation_date
                    ? t('installed {0}{1}', this._fmtDateShort(tire.installation_date),
                        tire.installation_mileage != null ? ` @ ${this._fmtDist(tire.installation_mileage)}` : '')
                    : t('not fitted');
                this._write(name, oneRow(`${t(TIRE_POSITIONS[i])} ${t(tire.wheel_position)}: ${[tire.brand, tire.model, tire.dimensions].filter(Boolean).join(' ') || '—'} · ${depth} · ${t(tire.season || set.season)} · ${fitted}`));
            } else {
                this._write(name, `${t(TIRE_POSITIONS[i])}: —`);
            }
        }
        this._write('bmTireSetInfo', set
            ? t('Set: {0} · {1} · {2} · {3} tires', set.name, t(set.season), set.active ? t('installed') : t('stored'), tires.length)
            : t('No tire set selected'));
        this._write('bmTireSetNameEdit', t('Set name: {0}', set ? set.name : '—'));
        this._setEnabled('bmTireSetNameEdit', !!set);
        this._write('bmTireNewSet', t('New tire set'));
        this._write('bmTireInstall', t('Install selected set'));
        this._setEnabled('bmTireInstall', !!set && !set.active);
        this._write('bmTireRemove', t('Remove selected set'));
        this._setEnabled('bmTireRemove', !!set && !!set.active);

        const tire = this._selectedTire();
        ui.tireIndex = clamp(ui.tireIndex, 0, 3);
        this._writeDropdown('bmTireTirePick', t('Wheel position'), TIRE_POSITION_NAMES.map((x) => t(x)), ui.tireIndex);
        const draft = ui.draft;
        this._write('bmTireBrandEdit', t('Brand: {0}', draft && draft.brand ? draft.brand : '—'));
        this._write('bmTireModelEdit', t('Model: {0}', draft && draft.model ? draft.model : '—'));
        this._write('bmTireDimEdit', t('Dimensions: {0}', draft && draft.dimensions ? draft.dimensions : '—'));
        this._write('bmTireDotEdit', t('DOT date: {0}', draft && draft.dot_date ? draft.dot_date : '—'));
        this._write('bmTireTreadEdit', t('Tread depth: {0}', draft && draft.tread_depth ? `${draft.tread_depth} ${t('mm')}` : '—'));
        this._write('bmTireNotesEdit', t('Notes: {0}', draft && draft.notes ? draft.notes : '—'));
        const season = draft ? draft.season : 'Summer';
        let seasonIndex = TIRE_SEASONS.indexOf(season);
        if (seasonIndex < 0) seasonIndex = 0;
        this._writeDropdown('bmTireSeason', t('Season'), TIRE_SEASONS.map((x) => t(x)), seasonIndex);
        this._write('bmTireSave', t('Save tire'));
        this._setEnabled('bmTireSave', !!tire);
        this._write('bmTireMsg', oneRow(ui.msg));
        this._setVisibleComp('bmTireMsg', ui.msg !== '');
        const usage = [];
        if (tire && Array.isArray(tire.usage_history)) {
            tire.usage_history.slice(-2).forEach((u) => {
                usage.push(`${this._fmtDateShort(u.installation_date)}–${this._fmtDateShort(u.removal_date)} · ${this._fmtDist(u.installation_mileage)}–${this._fmtDist(u.removal_mileage)}`);
            });
        }
        this._write('bmTireHistory', oneRow(t('Usage history: {0}', usage.length ? usage.join(' · ') : '—')));
    }

    _tireTextField(name) {
        const ui = this._ui.tires;
        if (!ui.draft) return;
        const map = {
            bmTireBrandEdit: ['brand', 'Tire brand', 30],
            bmTireModelEdit: ['model', 'Tire model', 30],
            bmTireDimEdit: ['dimensions', 'Tire dimensions', 30],
            bmTireDotEdit: ['dot_date', 'DOT manufacturing date', 10],
            bmTireTreadEdit: ['tread_depth', 'Tread depth in mm', 6],
            bmTireNotesEdit: ['notes', 'Tire notes', 64]
        };
        const def = map[name];
        if (!def) return;
        const numeric = def[0] === 'tread_depth';
        this._openText(this._textEdit(t(def[1]), ui.draft[def[0]], def[2], (value) => {
            if (numeric) {
                const s = String(value).trim();
                if (s === '') {
                    ui.draft.tread_depth = '';
                } else {
                    const p = fmt.parseNumberText(s);
                    if (!p.ok || p.value < 0) {
                        ui.msg = t('Tread depth must be a number of 0 or more.');
                        return;
                    }
                    ui.draft.tread_depth = String(p.value);
                }
            } else {
                ui.draft[def[0]] = String(value);
            }
            ui.msg = '';
        }), STATES.tires);
    }

    _newTireSet() {
        try {
            const n = this._manager.getTireSets().length + 1;
            const set = this._manager.addTireSet({
                name: t('{0} Set {1}', t('Summer'), n),
                season: 'Summer'
            });
            this._ui.tires.setId = set.tire_set_id;
            this._ui.tires.tireIndex = 0;
            this._loadTireDraft();
            this._ui.tires.msg = t('Tire set created. Select each wheel position, edit the fields and save the tire.');
        } catch (e) {
            this._ui.tires.msg = t(e.message);
        }
        this._changed();
    }

    _editTireSetName() {
        const set = this._selectedTireSet();
        if (!set) return;
        this._openText(this._textEdit(t('Tire set name'), set.name, 40, (value) => {
            try {
                this._manager.updateTireSet(set.tire_set_id, { name: value });
                this._ui.tires.msg = t('Tire set name saved.');
            } catch (e) {
                this._ui.tires.msg = t(e.message);
            }
        }), STATES.tires);
    }

    _saveTire() {
        const ui = this._ui.tires;
        const tire = this._selectedTire();
        const draft = ui.draft;
        if (!tire || !draft) {
            ui.msg = t('Choose a tire set and wheel position first.');
            this._changed();
            return;
        }
        let treadDepth = null;
        if (String(draft.tread_depth || '').trim() !== '') {
            const p = fmt.parseNumberText(draft.tread_depth);
            if (!p.ok || p.value < 0) {
                ui.msg = t('Tread depth must be a number of 0 or more.');
                this._changed();
                return;
            }
            treadDepth = p.value;
        }
        try {
            this._manager.updateTire(tire.tire_id, {
                brand: draft.brand,
                model: draft.model,
                dimensions: draft.dimensions,
                dot_date: draft.dot_date,
                season: draft.season,
                tread_depth: treadDepth,
                notes: draft.notes
            });
            ui.msg = t('Tire saved.');
            this._loadTireDraft();
        } catch (e) {
            ui.msg = t(e.message);
        }
        this._changed();
    }

    _installTireSet() {
        const ui = this._ui.tires;
        const set = this._selectedTireSet();
        if (!set) return;
        try {
            const v = this._manager.getVehicle();
            this._manager.installTireSet(set.tire_set_id, {
                date: this._manager.today(),
                mileage: Number(v.current_mileage) || 0
            });
            ui.msg = t('Set installed: {0}.', set.name);
            this._loadTireDraft();
        } catch (e) {
            ui.msg = t(e.message);
        }
        this._changed();
    }

    _removeTireSet() {
        const ui = this._ui.tires;
        const set = this._selectedTireSet();
        if (!set) return;
        try {
            const v = this._manager.getVehicle();
            this._manager.removeTireSet(set.tire_set_id, {
                date: this._manager.today(),
                mileage: Number(v.current_mileage) || 0
            });
            ui.msg = t('Set removed: {0}. Its history is kept.', set.name);
            this._loadTireDraft();
        } catch (e) {
            ui.msg = t(e.message);
        }
        this._changed();
    }

    /* ---- battery ---- */
    _loadBatteryDraft(battery) {
        const ui = this._ui.battery;
        const unit = this._unit();
        const vehicle = this._manager.getVehicle();
        const today = this._manager.today();
        const dateDefault = this._uiDateDefaults();
        if (battery) {
            const d = fmt.dateParts(battery.installation_date) || fmt.dateParts(today) || this._nowDateParts();
            ui.draft = {
                manufacturer: battery.manufacturer || '',
                model: battery.model || '',
                battery_type: battery.battery_type || 'AGM',
                capacity: battery.capacity != null ? String(battery.capacity) : '',
                registration_status: battery.registration_status || 'unknown',
                test_results: battery.test_results || '',
                voltage: battery.voltage != null ? String(battery.voltage) : '',
                notes: battery.notes || ''
            };
            ui.day = d.day - 1;
            ui.month = d.month - 1;
            ui.year = clamp(d.year - YEAR_START, 0, YEAR_COUNT - 1);
            ui.useCurrent = false;
            ui.kmDigits = pad6(fmt.formatDistanceValue(battery.installation_mileage != null ? battery.installation_mileage : vehicle.current_mileage, unit));
        } else {
            ui.draft = {
                manufacturer: '',
                model: '',
                battery_type: 'AGM',
                capacity: '',
                registration_status: 'unknown',
                test_results: '',
                voltage: '',
                notes: ''
            };
            ui.day = dateDefault.day;
            ui.month = dateDefault.month;
            ui.year = dateDefault.year;
            ui.useCurrent = !!vehicle.mileage_updated_at;
            ui.kmDigits = pad6(fmt.formatDistanceValue(vehicle.current_mileage, unit));
        }
    }

    _newBattery() {
        this._ui.battery.isNew = true;
        this._ui.battery.batteryId = null;
        this._loadBatteryDraft(null);
        this._ui.battery.msg = t('New battery record. Fill the fields and press Save battery.');
        this._changed();
    }

    _batteryTextField(name) {
        const ui = this._ui.battery;
        if (!ui.draft) return;
        const map = {
            bmBatManuEdit: ['manufacturer', 'Battery manufacturer', 30],
            bmBatModelEdit: ['model', 'Battery model', 30],
            bmBatCapEdit: ['capacity', 'Capacity in Ah', 8],
            bmBatTestEdit: ['test_results', 'Battery test results', 64],
            bmBatVoltageEdit: ['voltage', 'Voltage in V', 8],
            bmBatNotesEdit: ['notes', 'Battery notes', 64]
        };
        const def = map[name];
        if (!def) return;
        const numeric = def[0] === 'capacity' || def[0] === 'voltage';
        this._openText(this._textEdit(t(def[1]), ui.draft[def[0]], def[2], (value) => {
            if (numeric) {
                const s = String(value).trim();
                if (s === '') {
                    ui.draft[def[0]] = '';
                } else {
                    const p = fmt.parseNumberText(s);
                    if (!p.ok || p.value < 0) {
                        ui.msg = t('{0} must be a number of 0 or more.', t(def[1]));
                        return;
                    }
                    ui.draft[def[0]] = String(p.value);
                }
            } else {
                ui.draft[def[0]] = String(value);
            }
            ui.msg = '';
        }), STATES.battery);
    }

    _saveBattery() {
        const ui = this._ui.battery;
        const draft = ui.draft;
        if (!draft) return;
        const date = this._dateFromUi(ui);
        if (!date) {
            ui.msg = t('The selected installation date does not exist.');
            this._changed();
            return;
        }
        const parseOpt = (s, label) => {
            if (s === '' || s == null) return null;
            const p = fmt.parseNumberText(s);
            if (!p.ok || p.value < 0) throw new Error(t('{0} must be a number of 0 or more.', t(label)));
            return p.value;
        };
        let capacity;
        let voltage;
        try {
            capacity = parseOpt(draft.capacity, 'Capacity');
            voltage = parseOpt(draft.voltage, 'Voltage');
        } catch (e) {
            ui.msg = e.message;
            this._changed();
            return;
        }
        const unit = this._unit();
        const mileage = ui.useCurrent
            ? this._manager.getVehicle().current_mileage
            : this._digitsToKm(ui.kmDigits, unit);
        const input = {
            manufacturer: draft.manufacturer,
            model: draft.model,
            battery_type: draft.battery_type,
            capacity,
            installation_date: date,
            installation_mileage: mileage,
            registration_status: draft.registration_status,
            test_results: draft.test_results,
            voltage,
            notes: draft.notes
        };
        try {
            let saved;
            if (ui.isNew || !ui.batteryId) {
                saved = this._manager.addBattery(input);
                ui.isNew = false;
            } else {
                saved = this._manager.updateBattery(ui.batteryId, input);
            }
            ui.batteryId = saved.battery_id;
            this._loadBatteryDraft(saved);
            ui.msg = t('Battery record saved.');
        } catch (e) {
            ui.msg = t(e.message);
        }
        this._changed();
    }

    _renderBattery() {
        const ui = this._ui.battery;
        if (!ui.initialized) {
            const list = this._manager.getBatteries();
            if (list.length) {
                ui.isNew = false;
                ui.batteryId = list[list.length - 1].battery_id;
                this._loadBatteryDraft(list[list.length - 1]);
            } else {
                ui.isNew = true;
                ui.batteryId = null;
                this._loadBatteryDraft(null);
            }
            ui.initialized = true;
        }
        const list = this._manager.getBatteries();
        const shown = list.slice(0, 8);
        let pickIndex = shown.findIndex((b) => b.battery_id === ui.batteryId);
        if (pickIndex < 0) pickIndex = 0;
        const labels = shown.map((b) => `${[b.manufacturer, b.model].filter(Boolean).join(' ') || t('Battery')} · ${b.installation_date || '—'}`);
        this._write('bmBatTitle', t('Battery'));
        this._writeDropdown('bmBatPick', t('Battery record'), labels, pickIndex);
        this._write('bmBatNew', t('New battery record'));
        const current = ui.batteryId ? this._manager.getBattery(ui.batteryId) : null;
        if (current) {
            const reg = BATTERY_REG.find((r) => r[0] === current.registration_status);
            this._write('bmBatCurrent', oneRow(t('Current record: {0} · {1} · {2} · installed {3} · {4}',
                [current.manufacturer, current.model].filter(Boolean).join(' ') || t('Battery'),
                t(current.battery_type),
                current.capacity != null ? `${current.capacity} ${t('Ah')}` : t('capacity —'),
                current.installation_date || '—',
                t(reg ? reg[1] : 'Unknown'))));
        } else {
            this._write('bmBatCurrent', t('New battery record (not saved yet)'));
        }
        const draft = ui.draft || {};
        this._write('bmBatManuEdit', t('Manufacturer: {0}', draft.manufacturer || '—'));
        this._write('bmBatModelEdit', t('Model: {0}', draft.model || '—'));
        const typeIndex = Math.max(0, BATTERY_TYPES.indexOf(draft.battery_type || 'AGM'));
        this._writeDropdown('bmBatType', t('Battery type'), BATTERY_TYPES.map((x) => t(x)), typeIndex);
        this._write('bmBatCapEdit', t('Capacity: {0}', draft.capacity ? `${draft.capacity} ${t('Ah')}` : '—'));
        const date = this._dateFromUi(ui);
        this._writeDropdown('bmBatDay', t('Day'), Array.from({ length: 31 }, (_, i) => String(i + 1)), ui.day);
        this._writeDropdown('bmBatMonth', t('Month'), fmt.monthNames(), ui.month);
        this._writeDropdown('bmBatYear', t('Year'), Array.from({ length: YEAR_COUNT }, (_, i) => String(YEAR_START + i)), ui.year);
        this._write('bmBatDatePreview', t('Installation date: {0}', date ? this._fmtDate(date) : t('invalid')));
        this._write('bmBatUseCurrent', t('Use current mileage ({0})', this._fmtDist(this._manager.getVehicle().current_mileage)));
        this._setSelected('bmBatUseCurrent', ui.useCurrent);
        for (let i = 0; i < 6; i += 1) {
            const name = `bmBatKm${i + 1}`;
            this._writeDropdown(name, t('Mileage digit {0}', i + 1), ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'], ui.kmDigits[i]);
            this._setEnabled(name, !ui.useCurrent);
        }
        let regIndex = BATTERY_REG.findIndex((r) => r[0] === (draft.registration_status || 'unknown'));
        if (regIndex < 0) regIndex = 2;
        this._writeDropdown('bmBatReg', t('Registration status'), BATTERY_REG.map((r) => t(r[1])), regIndex);
        this._write('bmBatTestEdit', t('Test results: {0}', draft.test_results || '—'));
        this._write('bmBatVoltageEdit', t('Voltage: {0}', draft.voltage ? `${draft.voltage} ${t('V')}` : '—'));
        this._write('bmBatNotesEdit', t('Notes: {0}', draft.notes || '—'));
        this._write('bmBatSave', t('Save battery'));
        this._write('bmBatMsg', oneRow(ui.msg));
        this._setVisibleComp('bmBatMsg', ui.msg !== '');
    }

    /* ---- text entry ---- */
    _renderText() {
        const ui = this._ui.text;
        this._write('bmTextTitle', t('Enter text'));
        this._write('bmTextFieldLabel', t('Field: {0}', ui.label || '—'));
        this._write('bmTextValue', oneRow(t('Value: {0}', ui.value || t('(empty)'))));
        this._writeDropdown('bmTextGroup', t('Character group'), TEXT_GROUPS.map((g) => g.label), ui.groupIndex);
        const group = TEXT_GROUPS[clamp(ui.groupIndex, 0, TEXT_GROUPS.length - 1)] || TEXT_GROUPS[0];
        const chars = group.chars.split('').map((c) => (c === ' ' ? t('space') : c));
        this._writeDropdown('bmTextChar', t('Character'), chars, ui.charIndex);
        this._write('bmTextAppend', t('Add character'));
        this._write('bmTextBackspace', t('Backspace'));
        this._write('bmTextClear', t('Clear'));
        this._write('bmTextDone', t('Done'));
        this._write('bmTextCancel', t('Cancel'));
    }

    /* ---- shutdown ---- */
    _handleShutdown(reason) {
        if (this._shutdownPromise) {
            return this._shutdownPromise;
        }
        logger.info(`bmw_maintenance shutdown: ${JSON.stringify(reason)}`);
        this._shutdownPromise = Promise.resolve()
            .then(() => this.destroyBundles().catch((err) => logger.info(`destroyBundles: ${err && err.message}`)))
            .then(() => process.exit(0));
        return this._shutdownPromise;
    }
}

const app = new BmwMaintenanceApp();
app.start().catch((err) => {
    logger.error(`bmw_maintenance failed to start: ${err && err.message}`);
});
