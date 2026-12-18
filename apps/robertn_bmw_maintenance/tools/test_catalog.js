// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Catalog checks for the BMW G30 LCI 530i (2021, B46D, RWD).
 *   node tools/test_catalog.js
 */
const assert = require('assert');
const { CATEGORIES, ITEMS, TRACKING_TYPES, cloneCatalog } = require('../src/catalog.js');

let checks = 0;
const ok = (cond, msg) => { checks += 1; assert(cond, msg); };
const eq = (a, b, msg) => { checks += 1; assert.deepStrictEqual(a, b, msg); };

eq(CATEGORIES.length, 14, '14 catalog categories');
ok(ITEMS.length >= 120, `catalog has ${ITEMS.length} items`);
eq(new Set(ITEMS.map((i) => i.item_id)).size, ITEMS.length, 'item ids are unique');
eq(new Set(CATEGORIES.map((c) => c.category_id)).size, CATEGORIES.length, 'category ids are unique');

/* every item belongs to a category and uses a valid tracking type */
const catIds = new Set(CATEGORIES.map((c) => c.category_id));
ITEMS.forEach((i) => {
    ok(catIds.has(i.category_id), `${i.item_id}: category exists`);
    ok(TRACKING_TYPES.indexOf(i.tracking_type) >= 0, `${i.item_id}: valid tracking type`);
    eq(i.mileage_interval, 0, `${i.item_id}: no invented mileage interval`);
    eq(i.time_interval, 0, `${i.item_id}: no invented time interval`);
});

const byId = {};
ITEMS.forEach((i) => { byId[i.item_id] = i; });
function exists(name) {
    ok(Object.keys(byId).some((id) => byId[id].item_name === name || byId[id].item_name.indexOf(name) === 0), `item exists: ${name}`);
}

/* 5.1 engine */
['Engine Oil', 'Oil Filter', 'Engine Air Filter', 'Spark Plugs', 'Ignition Coils', 'Engine Drive Belt',
    'Belt Tensioner', 'Idler Pulley', 'Engine Mounts', 'Crankcase Ventilation (PCV)',
    'Intake and Charge-Air Hoses', 'Engine Oil Leaks', 'Fuel System', 'Fuel Filter'].forEach(exists);
eq(byId.engine_oil.tracking_type, 'scheduled', 'engine oil scheduled');
eq(byId.oil_filter.tracking_type, 'linked', 'oil filter linked');
eq(byId.oil_filter.linked_to, 'engine_oil', 'oil filter linked to engine oil');
ok(byId.oil_filter.item_id !== byId.engine_oil.item_id, 'oil oil and filter are separate records');
eq(byId.fuel_filter.optional, true, 'fuel filter optional');
eq(byId.fuel_filter.is_active, false, 'fuel filter not enabled by default');
eq(byId.fuel_filter.applicability_unverified, true, 'fuel filter applicability flagged');

/* 5.2 filters and climate */
['Cabin Microfilter', 'Activated Carbon Cabin Filter', 'Additional Cabin Filter', 'Air Conditioning System',
    'A/C Refrigerant Leak Check', 'A/C Evaporator Cleaning'].forEach(exists);
eq(byId.additional_cabin_filter.optional, true, 'additional cabin filter optional');
eq(byId.additional_cabin_filter.is_active, false, 'additional cabin filter off by default');

/* 5.3 cooling */
['Engine Coolant', 'Coolant Level', 'Coolant Pump', 'Thermostat', 'Coolant Expansion Tank',
    'Expansion Tank Cap', 'Radiator', 'Coolant Hoses and Pipes', 'Cooling System Leaks'].forEach(exists);
ok(byId.engine_coolant.allows_time_interval && byId.engine_coolant.allows_mileage_interval,
    'coolant replacement interval configurable');

/* 5.4 transmission RWD only */
['Automatic Transmission Fluid (ZF 8HP)', 'Transmission Oil Pan', 'Integrated Transmission Filter',
    'Transmission Seals and Gaskets', 'Transmission Mounts', 'Rear Differential Oil',
    'Rear Differential Seals', 'Differential Mounts', 'Driveshaft Flexible Coupling (Guibo)',
    'Driveshaft Center Support Bearing', 'Rear Axle Shafts', 'Rear CV Joints and Boots'].forEach(exists);
ok(!ITEMS.some((i) => /transfer case|вертолет|раздаточн/i.test(i.item_id + ' ' + i.item_name)),
    'no transfer case items for rear-wheel drive');
eq(byId.integrated_transmission_filter.linked_to, 'transmission_fluid', 'transmission filter linked to ATF');
ok(byId.transmission_fluid.mileage_interval === 0 && byId.rear_diff_oil.mileage_interval === 0,
    'transmission/differential intervals are user-defined and not invented');

/* 5.5 brakes */
['Front Brake Pads', 'Rear Brake Pads', 'Front Brake Discs', 'Rear Brake Discs',
    'Front Brake Pad Wear Sensor', 'Rear Brake Pad Wear Sensor', 'Brake Fluid',
    'Front Brake Calipers', 'Rear Brake Calipers', 'Parking Brake System', 'Brake Hoses', 'Brake Lines'].forEach(exists);
eq(byId.front_brake_pads.tracking_type, 'wear', 'front brake pads wear-based');
eq(byId.front_brake_pads.measurement_unit, 'mm', 'brake pads measured in mm');
eq(byId.brake_fluid.tracking_type, 'scheduled', 'brake fluid scheduled');
eq(byId.brake_fluid.allows_mileage_interval, false, 'brake fluid is time-based only');
eq(byId.brake_fluid.allows_time_interval, true, 'brake fluid time interval configurable');

/* 5.6 suspension, steering, alignment */
['Front Shock Absorbers', 'Rear Shock Absorbers', 'Tie Rods', 'Steering Rack', 'Electric Power Steering (EPS)',
    'Steering System Inspection', 'Front Wheel Alignment', 'Rear Wheel Alignment', 'Four-Wheel Alignment'].forEach(exists);

/* 5.7 tires */
['Front Left Tire', 'Front Right Tire', 'Rear Left Tire', 'Rear Right Tire', 'Seasonal Tire Changeover',
    'Wheel Balancing', 'TPMS Sensors', 'Tire Pressure Inspection', 'Wheel Inspection'].forEach(exists);

/* 5.8 battery/electrical */
['Main AGM Battery', 'Battery Health Test', 'Battery Charging System', 'Battery Replacement',
    'Battery Registration', 'Remote Key Battery', 'Starter Motor', 'Alternator', 'Electrical System Diagnostics'].forEach(exists);

/* 5.9 exhaust */
['Exhaust System', 'Exhaust Pipes and Joints', 'Exhaust Hangers', 'Catalytic Converter',
    'Oxygen Sensors', 'Exhaust System Leaks'].forEach(exists);

/* 5.10 visibility */
['Front Wiper Blades', 'Washer Fluid', 'Washer System', 'Headlight Inspection', 'Exterior Lighting',
    'Key Fob Battery', 'Vehicle Cleaning / Detailing'].forEach(exists);

/* 5.11 inspections */
const inspections = ITEMS.filter((i) => i.tracking_type === 'inspection');
eq(inspections.length, 11, '11 general inspection types');
['General Vehicle Inspection', 'Undercarriage Inspection', 'Diagnostic Fault-Code Scan',
    'Roadworthiness / Mandatory Inspection'].forEach(exists);

/* type B and C never get invented automatic intervals */
ITEMS.forEach((i) => {
    if (i.tracking_type === 'wear' || i.tracking_type === 'condition' || i.tracking_type === 'service' ||
        i.tracking_type === 'inspection') {
        eq(i.allows_mileage_interval, false, `${i.item_id}: no mileage interval capability`);
        eq(i.allows_time_interval, false, `${i.item_id}: no time interval capability`);
    }
});

/* repository edition is independent of clone results */
const a = cloneCatalog();
a.items[0].mileage_interval = 123;
ok(ITEMS[0].mileage_interval === 0, 'cloneCatalog returns copies');

console.log(`ok   catalog: ${ITEMS.length} items in ${CATEGORIES.length} categories, ${checks} checks passed`);
