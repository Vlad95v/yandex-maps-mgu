// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Generates the RHMI UI description files from one page specification:
 *   package/rhmiData/uiDescriptions/ID7/uiDescription.json
 *   package/rhmiData/uiDescriptions/ID7/application.xml
 *   package/rhmiData/application.json
 *
 * The generated files are committed; tools/build.js regenerates them so the
 * package is reproducible. Component names are the contract between the UI
 * description and src/bmw_maintenance.js.
 */
const fs = require('fs');
const path = require('path');

const HERE = path.join(__dirname, '..');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(HERE, 'mgu-app.json'), 'utf8'));
const PKG = path.join(HERE, MANIFEST.tree);
const RHMI = path.join(PKG, 'rhmiData');
const UI_DIR = path.join(RHMI, 'uiDescriptions', 'ID7');

function title(name, text, opts) {
    const o = opts || {};
    return { type: 'title', name, text, stringId: !!o.stringId };
}
function label(name, text, opts) {
    const o = opts || {};
    return { type: 'label', name, text: text || '', header: !!o.header, hidden: !!o.hidden, focusable: o.focusable || 0 };
}
function button(name, text) {
    return { type: 'button', name, text };
}
function checkBox(name, text, selected) {
    return { type: 'checkBox', name, text, selected: !!selected };
}
function dropDown(name, header, rowCount, texts) {
    return { type: 'dropDownMenu', name, header, rowCount, texts: texts || [] };
}
function slider(name, text, min, max, steps) {
    return { type: 'slider', name, text, min: min || 0, max: max === undefined ? 10 : max, steps: steps === undefined ? 10 : steps };
}

const PAGES = [
    {
        key: 'main',
        state: 'ST_OnlineApps_BmwMaintenance',
        main: true,
        components: [
            title('bmTitle', 'SID_BMW_MAINT_TITLE', { stringId: true }),
            label('bmVehicle', 'BMW G30 LCI 530i · 61,000 km'),
            label('bmMileageInfo', 'Mileage updated: —'),
            label('bmOverall', 'Overall status: —'),
            label('bmHeadOverview', 'Maintenance overview', { header: true }),
            label('bmDashRow1', '—'),
            label('bmDashRow2', '—'),
            label('bmDashRow3', '—'),
            label('bmDashRow4', '—'),
            label('bmDashRow5', '—'),
            label('bmDashRow6', '—'),
            label('bmDashRow7', '—'),
            label('bmDashRow8', '—'),
            label('bmDashWarning', '', { hidden: true }),
            label('bmHeadActions', 'Actions', { header: true }),
            button('bmOpenAdd', 'Add service'),
            button('bmOpenCatalog', 'Maintenance'),
            button('bmOpenHistory', 'Service history'),
            button('bmOpenVehicle', 'Vehicle information'),
            button('bmOpenSettings', 'Settings'),
            button('bmOpenInspection', 'Add inspection'),
            button('bmOpenTires', 'Tires and wheels'),
            button('bmOpenBattery', 'Battery')
        ]
    },
    {
        key: 'catalog',
        state: 'ST_OnlineApps_BmwMaintenanceCatalog',
        components: [
            title('bmCatTitle', 'Maintenance'),
            label('bmCatSummary', '—'),
            dropDown('bmCatPick', 'Category', 14),
            dropDown('bmItemPick', 'Maintenance item', 14),
            label('bmSelInfo', '—'),
            button('bmOpenItem', 'Open item'),
            dropDown('bmCatTypePick', 'New custom item type', 6),
            button('bmCustomNew', 'New custom item'),
            label('bmCustomInfo', '', { hidden: true }),
            button('bmArchiveToggle', 'Archive selected item')
        ]
    },
    {
        key: 'item',
        state: 'ST_OnlineApps_BmwMaintenanceItem',
        components: [
            title('bmItemTitle', 'Maintenance item'),
            label('bmItemStatus', 'Status: —'),
            label('bmItemLast', 'Last service: —'),
            label('bmItemInterval', 'Interval: —'),
            label('bmItemNext', 'Next service: —'),
            label('bmItemRemaining', 'Remaining: —'),
            label('bmItemCondition', 'Condition: —'),
            label('bmItemLatestDetails', 'Latest details: —'),
            label('bmItemHistHead', 'History', { header: true }),
            label('bmItemHist1', '—'),
            label('bmItemHist2', '—'),
            label('bmItemHist3', '—'),
            label('bmItemHist4', '—'),
            button('bmItemMileageEdit', 'Mileage interval: —'),
            button('bmItemTimeEdit', 'Time interval: —'),
            dropDown('bmItemTimeUnitPick', 'Time unit', 3),
            button('bmItemSaveInterval', 'Save interval'),
            button('bmItemAddService', 'Add replacement / service'),
            button('bmItemAddInspection', 'Add inspection / condition'),
            dropDown('bmItemRecPick', 'Select history entry', 12),
            button('bmItemEditRec', 'Edit selected entry'),
            button('bmItemDeleteRec', 'Delete selected entry'),
            label('bmItemSavedMsg', ''),
            button('bmItemActivate', 'Enable optional item'),
            button('bmItemArchive', 'Archive item'),
            button('bmItemRestore', 'Restore item')
        ]
    },
    {
        key: 'add',
        state: 'ST_OnlineApps_BmwMaintenanceAdd',
        components: [
            title('bmAddTitle', 'Add service'),
            label('bmAddVisitInfo', 'Visit: —'),
            dropDown('bmAddCat', 'Category', 14),
            dropDown('bmAddItem', 'Maintenance item', 14),
            label('bmAddItemInfo', '—'),
            checkBox('bmAddLinked', 'Add linked item with this service'),
            dropDown('bmAddDay', 'Day', 31),
            dropDown('bmAddMonth', 'Month', 12),
            dropDown('bmAddYear', 'Year', 16),
            label('bmAddDatePreview', 'Date: —'),
            checkBox('bmAddUseCurrent', 'Use current mileage', true),
            dropDown('bmAddKm1', 'Mileage digit 1 (100000)', 10),
            dropDown('bmAddKm2', 'Mileage digit 2 (10000)', 10),
            dropDown('bmAddKm3', 'Mileage digit 3 (1000)', 10),
            dropDown('bmAddKm4', 'Mileage digit 4 (100)', 10),
            dropDown('bmAddKm5', 'Mileage digit 5 (10)', 10),
            dropDown('bmAddKm6', 'Mileage digit 6 (1)', 10),
            button('bmAddWorkshop', 'Workshop: —'),
            button('bmAddParts', 'Parts and fluids: —'),
            button('bmAddBrand', 'Brand / specification: —'),
            button('bmAddSpec', 'Specification: —'),
            button('bmAddPartNo', 'Part number: —'),
            button('bmAddNotes', 'Notes: —'),
            button('bmAddLabor', 'Labor cost: 0'),
            button('bmAddPartsCost', 'Parts cost: 0'),
            label('bmAddTotal', 'Total cost: 0'),
            label('bmAddMessage', ''),
            button('bmAddRecord', 'Add to visit'),
            button('bmAddFinish', 'Finish visit')
        ]
    },
    {
        key: 'history',
        state: 'ST_OnlineApps_BmwMaintenanceHistory',
        components: [
            title('bmHistTitle', 'Service history'),
            dropDown('bmHistCat', 'Category', 15),
            dropDown('bmHistItem', 'Maintenance item', 15),
            dropDown('bmHistRange', 'Date range', 4),
            dropDown('bmHistKm', 'Mileage range', 4),
            dropDown('bmHistWorkshop', 'Workshop', 10),
            button('bmHistSearch', 'Search: —'),
            button('bmHistApply', 'Apply filters'),
            label('bmHistCount', 'Records: 0'),
            label('bmHistRow1', '—'),
            label('bmHistRow2', '—'),
            label('bmHistRow3', '—'),
            label('bmHistRow4', '—'),
            label('bmHistRow5', '—'),
            label('bmHistRow6', '—'),
            label('bmHistRow7', '—'),
            label('bmHistRow8', '—'),
            label('bmHistPage', 'Page 1/1'),
            button('bmHistPrev', 'Previous page'),
            button('bmHistNext', 'Next page'),
            dropDown('bmHistPick', 'Select entry', 8),
            button('bmHistEdit', 'Edit selected entry'),
            button('bmHistDelete', 'Delete selected entry'),
            label('bmHistMsg', '')
        ]
    },
    {
        key: 'vehicle',
        state: 'ST_OnlineApps_BmwMaintenanceVehicle',
        components: [
            title('bmVehTitle', 'Vehicle information'),
            button('bmVehModelEdit', 'Model: —'),
            button('bmVehChassisEdit', 'Chassis: —'),
            dropDown('bmVehYear', 'Production year', 12),
            button('bmVehEngineEdit', 'Engine: —'),
            dropDown('bmVehDrive', 'Drivetrain', 3),
            dropDown('bmVehTrans', 'Transmission', 4),
            button('bmVehVinEdit', 'VIN: —'),
            button('bmVehNotesEdit', 'Notes: —'),
            label('bmVehMileageLabel', 'Current mileage: —'),
            label('bmVehMileageDate', 'Mileage updated: —'),
            dropDown('bmVehKm1', 'Mileage digit 1 (100000)', 10),
            dropDown('bmVehKm2', 'Mileage digit 2 (10000)', 10),
            dropDown('bmVehKm3', 'Mileage digit 3 (1000)', 10),
            dropDown('bmVehKm4', 'Mileage digit 4 (100)', 10),
            dropDown('bmVehKm5', 'Mileage digit 5 (10)', 10),
            dropDown('bmVehKm6', 'Mileage digit 6 (1)', 10),
            button('bmVehSetMileage', 'Update mileage'),
            label('bmVehMileageWarning', '', { hidden: true }),
            label('bmVehMileageHistory', 'Recent mileage updates: —')
        ]
    },
    {
        key: 'settings',
        state: 'ST_OnlineApps_BmwMaintenanceSettings',
        components: [
            title('bmSetTitle', 'Settings'),
            dropDown('bmSetUnit', 'Mileage unit', 2),
            dropDown('bmSetDate', 'Date format', 3),
            slider('bmSetThreshold', 'Upcoming threshold: 20 %', 0, 10, 10),
            dropDown('bmSetDashLimit', 'Dashboard items', 6),
            checkBox('bmSetShowUnknown', 'Show condition unknown items', true),
            dropDown('bmSetStaleDays', 'Mileage warning after', 5),
            label('bmSetBackupInfo', 'Data folder: —'),
            button('bmSetExport', 'Export backup'),
            button('bmSetImport', 'Import restore.json'),
            button('bmSetImportConfirm', 'Confirm import (replaces data)'),
            label('bmSetStatus', ''),
            label('bmSetAppInfo', 'BMW Maintenance Manager 0.1.0 · offline')
        ]
    },
    {
        key: 'inspection',
        state: 'ST_OnlineApps_BmwMaintenanceInspection',
        components: [
            title('bmInspTitle', 'Inspection / condition'),
            dropDown('bmInspCat', 'Category', 14),
            dropDown('bmInspItem', 'Maintenance item', 14),
            label('bmInspItemLabel', 'Item: —'),
            dropDown('bmInspDay', 'Day', 31),
            dropDown('bmInspMonth', 'Month', 12),
            dropDown('bmInspYear', 'Year', 16),
            label('bmInspDatePreview', 'Date: —'),
            checkBox('bmInspUseCurrent', 'Use current mileage', true),
            dropDown('bmInspKm1', 'Mileage digit 1 (100000)', 10),
            dropDown('bmInspKm2', 'Mileage digit 2 (10000)', 10),
            dropDown('bmInspKm3', 'Mileage digit 3 (1000)', 10),
            dropDown('bmInspKm4', 'Mileage digit 4 (100)', 10),
            dropDown('bmInspKm5', 'Mileage digit 5 (10)', 10),
            dropDown('bmInspKm6', 'Mileage digit 6 (1)', 10),
            button('bmInspMeasEdit', 'Measured value: —'),
            button('bmInspMinEdit', 'Minimum value: —'),
            dropDown('bmInspUnit', 'Unit', 4),
            dropDown('bmInspCondition', 'Condition', 6),
            button('bmInspActionEdit', 'Recommended action: —'),
            button('bmInspNotesEdit', 'Notes: —'),
            label('bmInspMessage', ''),
            button('bmInspSave', 'Save inspection')
        ]
    },
    {
        key: 'tires',
        state: 'ST_OnlineApps_BmwMaintenanceTires',
        components: [
            title('bmTireTitle', 'Tires and wheels'),
            button('bmTireSetNameEdit', 'Set name: —'),
            label('bmTireActive', 'Installed set: —'),
            label('bmTirePos1', 'FL: —'),
            label('bmTirePos2', 'FR: —'),
            label('bmTirePos3', 'RL: —'),
            label('bmTirePos4', 'RR: —'),
            dropDown('bmTireSetPick', 'Tire set', 8),
            label('bmTireSetInfo', 'Set: —'),
            button('bmTireNewSet', 'New tire set'),
            button('bmTireInstall', 'Install selected set'),
            button('bmTireRemove', 'Remove selected set'),
            dropDown('bmTireTirePick', 'Wheel position', 4),
            button('bmTireBrandEdit', 'Brand: —'),
            button('bmTireModelEdit', 'Model: —'),
            button('bmTireDimEdit', 'Dimensions: —'),
            button('bmTireDotEdit', 'DOT date: —'),
            dropDown('bmTireSeason', 'Season', 3),
            button('bmTireTreadEdit', 'Tread depth: —'),
            button('bmTireNotesEdit', 'Notes: —'),
            button('bmTireSave', 'Save tire'),
            label('bmTireMsg', ''),
            label('bmTireHistory', 'Usage history: —')
        ]
    },
    {
        key: 'battery',
        state: 'ST_OnlineApps_BmwMaintenanceBattery',
        components: [
            title('bmBatTitle', 'Battery'),
            dropDown('bmBatPick', 'Battery record', 8),
            button('bmBatNew', 'New battery record'),
            label('bmBatCurrent', '—'),
            button('bmBatManuEdit', 'Manufacturer: —'),
            button('bmBatModelEdit', 'Model: —'),
            dropDown('bmBatType', 'Battery type', 4),
            button('bmBatCapEdit', 'Capacity: —'),
            dropDown('bmBatDay', 'Day', 31),
            dropDown('bmBatMonth', 'Month', 12),
            dropDown('bmBatYear', 'Year', 16),
            label('bmBatDatePreview', 'Installation date: —'),
            checkBox('bmBatUseCurrent', 'Use current mileage', true),
            dropDown('bmBatKm1', 'Mileage digit 1 (100000)', 10),
            dropDown('bmBatKm2', 'Mileage digit 2 (10000)', 10),
            dropDown('bmBatKm3', 'Mileage digit 3 (1000)', 10),
            dropDown('bmBatKm4', 'Mileage digit 4 (100)', 10),
            dropDown('bmBatKm5', 'Mileage digit 5 (10)', 10),
            dropDown('bmBatKm6', 'Mileage digit 6 (1)', 10),
            dropDown('bmBatReg', 'Registration status', 3),
            button('bmBatTestEdit', 'Test results: —'),
            button('bmBatVoltageEdit', 'Voltage: —'),
            button('bmBatNotesEdit', 'Notes: —'),
            button('bmBatSave', 'Save battery'),
            label('bmBatMsg', '')
        ]
    },
    {
        key: 'text',
        state: 'ST_OnlineApps_BmwMaintenanceText',
        components: [
            title('bmTextTitle', 'Enter text'),
            label('bmTextFieldLabel', 'Field: —'),
            label('bmTextValue', 'Value: —'),
            dropDown('bmTextGroup', 'Character group', 16),
            dropDown('bmTextChar', 'Character', 10),
            button('bmTextAppend', 'Add character'),
            button('bmTextBackspace', 'Backspace'),
            button('bmTextClear', 'Clear'),
            button('bmTextDone', 'Done'),
            button('bmTextCancel', 'Cancel')
        ]
    }
];

function buildDescription() {
    const containers = {};
    const xmlPages = [];
    let nextId = 100;
    PAGES.forEach((page, pageIndex) => {
        const containerId = String(pageIndex + 1);
        const comps = {};
        const listXml = [];
        page.components.forEach((c) => {
            const id = String(nextId);
            nextId += 1;
            const comp = { type: c.type, name: c.name };
            if (c.type === 'title') {
                comp.properties = { Visible: { value: 1, type: 'UInt' } };
                comp.rows = [{ Text: { value: c.text, type: c.stringId ? 'StringId' : 'Text' } }];
            } else if (c.type === 'label') {
                comp.properties = {
                    Visible: { value: c.hidden ? 0 : 1, type: 'UInt' },
                    Focusable: { value: c.focusable || 0, type: 'UInt' }
                };
                comp.rows = [{ Text: { value: c.text, type: 'Text' } }];
                if (c.focusable) {
                    comp.rows[0].eParam_RowSelected = { value: false, type: 'Bool' };
                }
            } else if (c.type === 'button') {
                comp.properties = { Visible: { value: 1, type: 'UInt' }, Focusable: { value: 3, type: 'UInt' } };
                comp.rows = [{ Text: { value: c.text, type: 'Text' } }];
            } else if (c.type === 'checkBox') {
                comp.properties = { Visible: { value: 1, type: 'UInt' }, Focusable: { value: 3, type: 'UInt' } };
                comp.rows = [{ Text: { value: c.text, type: 'Text' }, eParam_RowSelected: { value: !!c.selected, type: 'Bool' } }];
            } else if (c.type === 'dropDownMenu') {
                comp.properties = { Visible: { value: 1, type: 'UInt' }, Focusable: { value: 3, type: 'UInt' } };
                comp.cells = { HeaderText: { value: c.header, type: 'Text' }, SelectedItem: { value: 0, type: 'UInt' } };
                comp.rows = [];
                for (let i = 0; i < c.rowCount; i += 1) {
                    comp.rows.push({ ItemText: { value: c.texts[i] !== undefined ? c.texts[i] : '—', type: 'Text' } });
                }
            } else if (c.type === 'slider') {
                comp.properties = { Visible: { value: 1, type: 'UInt' }, Focusable: { value: 3, type: 'UInt' } };
                comp.rows = [{
                    TextDescription: { value: c.text, type: 'Text' },
                    TextDescriptionVisible: { value: true, type: 'Bool' },
                    MiddleIndicatorVisible: { value: false, type: 'Bool' },
                    MinValue: { value: c.min, type: 'SInt' },
                    MaxValue: { value: c.max, type: 'SInt' },
                    NumberOfSteps: { value: c.steps, type: 'SInt' }
                }];
            }
            comps[id] = comp;
            const widget = c.type === 'title' ? null
                : c.type === 'label' ? (c.header ? 'LT_Label_Header_1Row' : 'LT_Label_1Row')
                    : c.type === 'button' ? 'LT_Button_1Row'
                        : c.type === 'checkBox' ? 'LT_CheckBox_1Row'
                            : c.type === 'dropDownMenu' ? 'LT_DropDownMenu_1Row_2Col3070'
                                : 'LT_Slider_LeftJustified_Fill_Steps';
            const visible = c.type === 'label' ? (c.hidden ? 0 : 1) : 1;
            const focusable = c.type === 'title' ? null
                : c.type === 'label' ? (c.focusable || 0) : 3;
            let xml = `            <component id="${id}" type="${c.type}"${widget ? ` widget="${widget}"` : ''}>\n`;
            xml += `                <property id="2" value="${visible}"/>\n`;
            if (focusable !== null) {
                xml += `                <property id="3" value="${focusable}"/>\n`;
            }
            xml += '            </component>';
            listXml.push(xml);
        });
        const container = { type: 'state', name: page.state, components: comps };
        if (!page.main) {
            container.properties = { ParentState: { value: 1, type: 'UInt' } };
        }
        containers[containerId] = container;
        const titleComp = Object.entries(comps).find(([, d]) => d.type === 'title');
        const titleId = titleComp ? titleComp[0] : null;
        const listComps = Object.entries(comps).filter(([, d]) => d.type !== 'title');
        xmlPages.push(`    <container id="${containerId}" type="state" widget="LT_State_Wide">\n` +
            (!page.main ? '        <property id="9" value="1"/>\n' : '') +
            '        <layoutGroup id="' + (1000 + pageIndex * 10) + '" name="Titlebar">\n' +
            (titleId ? `            <component id="${titleId}" type="title">\n                <property id="2" value="1"/>\n            </component>\n` : '') +
            '        </layoutGroup>\n' +
            '        <layoutGroup id="' + (1001 + pageIndex * 10) + '" name="List">\n' +
            '            <property id="3" value="1"/>\n' +
            listComps.map(([id]) => listXml.find((s) => s.includes(`id="${id}"`))).join('\n') + '\n' +
            '        </layoutGroup>\n    </container>');
    });
    const description = { schemaVersion: '1.3.0', containers };
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<!-- SPDX-License-Identifier: GPL-3.0-or-later -->\n' +
        '<application>\n' + xmlPages.join('\n') + '\n</application>\n';
    return { description, xml };
}

function applicationJson() {
    return {
        schemaVersion: '1.3.0',
        application: {
            uuid: '9f6c0f2e-7d3b-4b1e-9a51-2f6e8c4d7a10',
            type: 'OnlineApp',
            name: MANIFEST.id,
            vendor: 'Independent',
            version: MANIFEST.version,
            defaultLanguage: 'en_GB',
            uiDescriptions: [{
                applicationFilePath: './uiDescriptions/ID7/application.xml',
                uiDescriptionFilePath: './uiDescriptions/ID7/uiDescription.json',
                hmi: ['ID7']
            }],
            stringBundleUuid: 'b2e4c6d8-1a3b-4c5d-8e7f-901234567890',
            resourceBundleUuid: 'c3f5d7e9-2b4c-5d6e-9f80-1234567890ab',
            variantGroups: [{
                stringsPath: './variantGroups/Common/texts',
                resourcesPath: './variantGroups/Common/images',
                hmi: ['ID7'],
                brands: ['BMW']
            }],
            entryPoints: [{
                name: MANIFEST.id,
                uuid: 'd4a6e8f0-3c5d-6e7f-a081-234567890abc',
                textId: 'SID_BMW_MAINT_TITLE',
                icon: 'robertn_bmw_maintenance_icon.png',
                insertionStateId: 20980,
                insertionFocusId: 2,
                insertionMode: 'INSERT_BELOW',
                insertionOrder: 0,
                insertionPriority: 0,
                previewType: 'NONE',
                bookmarkable: true,
                private: null,
                appearance: 'DEFAULT',
                isGroupHeader: false,
                insertionGroup: 0
            }]
        }
    };
}

function uiNamesSource() {
    const states = {};
    const components = [];
    const dropdownRows = {};
    PAGES.forEach((p) => {
        states[p.key] = p.state;
        p.components.forEach((c) => {
            components.push(c.name);
            if (c.type === 'dropDownMenu') {
                dropdownRows[c.name] = c.rowCount;
            }
        });
    });
    return "'use strict';\n/* Generated by tools/gen_ui.js; do not edit by hand. */\n" +
        `module.exports = ${JSON.stringify({ STATES: states, COMPONENTS: components, DROPDOWN_ROWS: dropdownRows }, null, 2)};\n`;
}

function write() {
    fs.mkdirSync(UI_DIR, { recursive: true });
    const { description, xml } = buildDescription();
    fs.writeFileSync(path.join(UI_DIR, 'uiDescription.json'), `${JSON.stringify(description, null, 2)}\n`);
    fs.writeFileSync(path.join(UI_DIR, 'application.xml'), xml);
    fs.writeFileSync(path.join(RHMI, 'application.json'), `${JSON.stringify(applicationJson(), null, 2)}\n`);
    fs.writeFileSync(path.join(HERE, 'src', 'ui_names.js'), uiNamesSource());
    return { pages: PAGES.length, components: Object.values(description.containers)
        .reduce((n, c) => n + Object.keys(c.components).length, 0) };
}

if (require.main === module) {
    const r = write();
    console.log(`wrote RHMI UI: ${r.pages} pages, ${r.components} components`);
}

module.exports = { PAGES, buildDescription, applicationJson, write, UI_DIR, RHMI };
