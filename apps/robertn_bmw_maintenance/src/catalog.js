// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Predefined maintenance catalog for the BMW G30 LCI 530i (2021, B46D,
 * rear-wheel drive, 8-speed automatic). Every predefined interval is zero
 * ("not set"): the owner configures the intervals that apply to the car.
 * Tracking types follow the specification:
 *   scheduled  - type A, configurable mileage and/or time interval
 *   linked     - follows another item (oil filter with engine oil)
 *   wear       - type B, measured wear / condition, no invented interval
 *   condition  - type C, inspection / repair, no invented interval
 *   periodic   - periodic check, configurable interval
 *   inspection - general vehicle inspection record
 *   service    - service record only
 */

const TRACKING_TYPES = ['scheduled', 'linked', 'wear', 'condition', 'periodic', 'inspection', 'service'];
const INTERVAL_KINDS = ['mileage_time', 'mileage', 'time', 'none', 'linked'];

const CATEGORIES = [
    { category_id: 'engine', category_name: 'Engine and Engine Maintenance', description: 'Engine oil service, filters, ignition and engine ancillaries', display_order: 1 },
    { category_id: 'filters_climate', category_name: 'Filters and Climate Control', description: 'Cabin filters and air conditioning', display_order: 2 },
    { category_id: 'cooling', category_name: 'Cooling System', description: 'Coolant, pump, thermostat and cooling components', display_order: 3 },
    { category_id: 'transmission', category_name: 'Transmission and Drivetrain', description: 'ZF 8HP automatic transmission, rear differential and driveshaft (rear-wheel drive)', display_order: 4 },
    { category_id: 'brakes', category_name: 'Brake System', description: 'Brake pads, discs, fluid and brake ancillaries', display_order: 5 },
    { category_id: 'suspension_front', category_name: 'Front Suspension', description: 'Front suspension and wheel bearings', display_order: 6 },
    { category_id: 'suspension_rear', category_name: 'Rear Suspension', description: 'Rear suspension and wheel bearings', display_order: 7 },
    { category_id: 'steering', category_name: 'Steering System', description: 'Steering rack, tie rods and power steering', display_order: 8 },
    { category_id: 'alignment', category_name: 'Wheel Alignment', description: 'Wheel alignment service records', display_order: 9 },
    { category_id: 'tires_wheels', category_name: 'Tires and Wheels', description: 'Individual tires, seasonal sets and wheels', display_order: 10 },
    { category_id: 'battery_electrical', category_name: 'Battery and Electrical System', description: 'Battery, charging and electrical components', display_order: 11 },
    { category_id: 'exhaust_emissions', category_name: 'Exhaust and Emissions System', description: 'Exhaust components and oxygen sensors', display_order: 12 },
    { category_id: 'visibility_consumables', category_name: 'Visibility and General Consumables', description: 'Wipers, lighting and simple consumable records', display_order: 13 },
    { category_id: 'inspections', category_name: 'General Vehicle Inspections', description: 'General and system-specific vehicle inspections', display_order: 14 }
];

function makeItem(id, categoryId, name, trackingType, trackingNote, opts) {
    const o = opts || {};
    const intervalKind = o.interval_kind || 'none';
    const allowsMileage = intervalKind === 'mileage_time' || intervalKind === 'mileage';
    const allowsTime = intervalKind === 'mileage_time' || intervalKind === 'time';
    return {
        item_id: id,
        category_id: categoryId,
        item_name: name,
        tracking_type: trackingType,
        tracking_note: trackingNote,
        interval_kind: intervalKind,
        allows_mileage_interval: !!allowsMileage,
        allows_time_interval: !!allowsTime,
        linked_to: o.linked_to || null,
        composite_group: o.composite_group || null,
        mileage_interval: 0,
        time_interval: 0,
        time_interval_unit: 'months',
        measurement_unit: o.measurement_unit || null,
        is_active: o.is_active !== undefined ? o.is_active : true,
        custom_item: false,
        archived: false,
        optional: !!o.optional,
        applicability_unverified: !!o.applicability_unverified,
        notes: o.notes || ''
    };
}

const ITEMS = [
    /* ---- 5.1 Engine and Engine Maintenance ---- */
    makeItem('engine_oil', 'engine', 'Engine Oil', 'scheduled', 'Mileage + Time', { interval_kind: 'mileage_time' }),
    makeItem('oil_filter', 'engine', 'Oil Filter', 'linked', 'Linked to Engine Oil Service', { interval_kind: 'linked', linked_to: 'engine_oil', composite_group: 'engine_oil_service' }),
    makeItem('engine_air_filter', 'engine', 'Engine Air Filter', 'scheduled', 'Mileage + Time', { interval_kind: 'mileage_time' }),
    makeItem('spark_plugs', 'engine', 'Spark Plugs', 'scheduled', 'Mileage + Time', { interval_kind: 'mileage_time' }),
    makeItem('ignition_coils', 'engine', 'Ignition Coils', 'condition', 'Condition / Replacement'),
    makeItem('engine_drive_belt', 'engine', 'Engine Drive Belt', 'condition', 'Inspection / Replacement'),
    makeItem('belt_tensioner', 'engine', 'Belt Tensioner', 'condition', 'Inspection / Replacement'),
    makeItem('idler_pulley', 'engine', 'Idler Pulley', 'condition', 'Inspection / Replacement'),
    makeItem('engine_mounts', 'engine', 'Engine Mounts', 'condition', 'Condition / Replacement'),
    makeItem('pcv', 'engine', 'Crankcase Ventilation (PCV)', 'condition', 'Inspection / Replacement'),
    makeItem('intake_charge_hoses', 'engine', 'Intake and Charge-Air Hoses', 'condition', 'Inspection / Replacement'),
    makeItem('engine_oil_leaks', 'engine', 'Engine Oil Leaks', 'condition', 'Inspection / Repair'),
    makeItem('fuel_system', 'engine', 'Fuel System', 'condition', 'Inspection / Repair'),
    makeItem('fuel_filter', 'engine', 'Fuel Filter', 'scheduled', 'Optional / Vehicle Applicability', {
        interval_kind: 'mileage_time', optional: true, is_active: false, applicability_unverified: true,
        notes: 'Verify applicability against the actual vehicle specification before enabling.'
    }),

    /* ---- 5.2 Filters and Climate Control ---- */
    makeItem('cabin_microfilter', 'filters_climate', 'Cabin Microfilter', 'scheduled', 'Mileage + Time', {
        interval_kind: 'mileage_time', notes: 'Use one record for a combined filter configuration.'
    }),
    makeItem('activated_carbon_cabin_filter', 'filters_climate', 'Activated Carbon Cabin Filter', 'scheduled', 'Mileage + Time', {
        interval_kind: 'mileage_time', notes: 'Use one record for a combined filter configuration.'
    }),
    makeItem('additional_cabin_filter', 'filters_climate', 'Additional Cabin Filter (if equipped)', 'scheduled', 'Mileage + Time', {
        interval_kind: 'mileage_time', optional: true, is_active: false,
        notes: 'Only if the vehicle is equipped with an additional cabin filter and it is not combined with the main filter.'
    }),
    makeItem('ac_system', 'filters_climate', 'Air Conditioning System', 'condition', 'Inspection / Service'),
    makeItem('ac_refrigerant_leak_check', 'filters_climate', 'A/C Refrigerant Leak Check', 'condition', 'Inspection'),
    makeItem('ac_evaporator_cleaning', 'filters_climate', 'A/C Evaporator Cleaning', 'condition', 'Condition / Service'),

    /* ---- 5.3 Cooling System ---- */
    makeItem('engine_coolant', 'cooling', 'Engine Coolant', 'scheduled', 'Inspection / Replacement', {
        interval_kind: 'mileage_time', notes: 'Replacement interval is configurable and not predefined.'
    }),
    makeItem('coolant_level', 'cooling', 'Coolant Level', 'periodic', 'Periodic Check', { interval_kind: 'mileage_time' }),
    makeItem('coolant_pump', 'cooling', 'Coolant Pump', 'condition', 'Inspection / Replacement'),
    makeItem('thermostat', 'cooling', 'Thermostat', 'condition', 'Inspection / Replacement'),
    makeItem('coolant_expansion_tank', 'cooling', 'Coolant Expansion Tank', 'condition', 'Inspection / Replacement'),
    makeItem('expansion_tank_cap', 'cooling', 'Expansion Tank Cap', 'condition', 'Inspection / Replacement'),
    makeItem('radiator', 'cooling', 'Radiator', 'condition', 'Inspection / Replacement'),
    makeItem('coolant_hoses_pipes', 'cooling', 'Coolant Hoses and Pipes', 'condition', 'Inspection / Replacement'),
    makeItem('cooling_leaks', 'cooling', 'Cooling System Leaks', 'condition', 'Inspection / Repair'),

    /* ---- 5.4 Transmission and Drivetrain (rear-wheel drive) ---- */
    makeItem('transmission_fluid', 'transmission', 'Automatic Transmission Fluid (ZF 8HP)', 'scheduled', 'User-Defined Interval', { interval_kind: 'mileage_time' }),
    makeItem('transmission_oil_pan', 'transmission', 'Transmission Oil Pan', 'condition', 'Service / Replacement'),
    makeItem('integrated_transmission_filter', 'transmission', 'Integrated Transmission Filter', 'linked', 'Linked to Transmission Service', {
        interval_kind: 'linked', linked_to: 'transmission_fluid', composite_group: 'transmission_service'
    }),
    makeItem('transmission_seals', 'transmission', 'Transmission Seals and Gaskets', 'condition', 'Inspection / Replacement'),
    makeItem('transmission_mounts', 'transmission', 'Transmission Mounts', 'condition', 'Inspection / Replacement'),
    makeItem('rear_diff_oil', 'transmission', 'Rear Differential Oil', 'scheduled', 'User-Defined Interval', { interval_kind: 'mileage_time' }),
    makeItem('rear_diff_seals', 'transmission', 'Rear Differential Seals', 'condition', 'Inspection / Replacement'),
    makeItem('diff_mounts', 'transmission', 'Differential Mounts', 'condition', 'Inspection / Replacement'),
    makeItem('driveshaft_guibo', 'transmission', 'Driveshaft Flexible Coupling (Guibo)', 'condition', 'Inspection / Replacement'),
    makeItem('driveshaft_center_bearing', 'transmission', 'Driveshaft Center Support Bearing', 'condition', 'Inspection / Replacement'),
    makeItem('rear_axle_shafts', 'transmission', 'Rear Axle Shafts', 'condition', 'Inspection / Replacement'),
    makeItem('rear_cv_joints', 'transmission', 'Rear CV Joints and Boots', 'condition', 'Inspection / Replacement'),

    /* ---- 5.5 Brake System ---- */
    makeItem('front_brake_pads', 'brakes', 'Front Brake Pads', 'wear', 'Wear Measurement', { measurement_unit: 'mm' }),
    makeItem('rear_brake_pads', 'brakes', 'Rear Brake Pads', 'wear', 'Wear Measurement', { measurement_unit: 'mm' }),
    makeItem('front_brake_discs', 'brakes', 'Front Brake Discs', 'wear', 'Wear Measurement', { measurement_unit: 'mm' }),
    makeItem('rear_brake_discs', 'brakes', 'Rear Brake Discs', 'wear', 'Wear Measurement', { measurement_unit: 'mm' }),
    makeItem('front_pad_wear_sensor', 'brakes', 'Front Brake Pad Wear Sensor', 'condition', 'Replacement'),
    makeItem('rear_pad_wear_sensor', 'brakes', 'Rear Brake Pad Wear Sensor', 'condition', 'Replacement'),
    makeItem('brake_fluid', 'brakes', 'Brake Fluid', 'scheduled', 'Time-Based', { interval_kind: 'time' }),
    makeItem('front_brake_calipers', 'brakes', 'Front Brake Calipers', 'condition', 'Inspection / Service'),
    makeItem('rear_brake_calipers', 'brakes', 'Rear Brake Calipers', 'condition', 'Inspection / Service'),
    makeItem('parking_brake', 'brakes', 'Parking Brake System', 'condition', 'Inspection / Service'),
    makeItem('brake_hoses', 'brakes', 'Brake Hoses', 'condition', 'Inspection / Replacement'),
    makeItem('brake_lines', 'brakes', 'Brake Lines', 'condition', 'Inspection / Repair'),

    /* ---- 5.6 Suspension and Steering ---- */
    makeItem('front_shock_absorbers', 'suspension_front', 'Front Shock Absorbers', 'condition', 'Condition / Replacement'),
    makeItem('front_springs', 'suspension_front', 'Front Springs', 'condition', 'Condition / Replacement'),
    makeItem('front_control_arms', 'suspension_front', 'Front Control Arms', 'condition', 'Condition / Replacement'),
    makeItem('front_tension_struts', 'suspension_front', 'Front Tension Struts', 'condition', 'Condition / Replacement'),
    makeItem('control_arm_bushings', 'suspension_front', 'Control Arm Bushings', 'condition', 'Condition / Replacement'),
    makeItem('tension_strut_bushings', 'suspension_front', 'Tension Strut Bushings', 'condition', 'Condition / Replacement'),
    makeItem('ball_joints', 'suspension_front', 'Ball Joints', 'condition', 'Condition / Replacement'),
    makeItem('front_stabilizer_links', 'suspension_front', 'Front Stabilizer Bar Links', 'condition', 'Condition / Replacement'),
    makeItem('front_stabilizer_bushings', 'suspension_front', 'Front Stabilizer Bar Bushings', 'condition', 'Condition / Replacement'),
    makeItem('front_wheel_bearings', 'suspension_front', 'Front Wheel Bearings and Hubs', 'condition', 'Condition / Replacement'),

    makeItem('rear_shock_absorbers', 'suspension_rear', 'Rear Shock Absorbers', 'condition', 'Condition / Replacement'),
    makeItem('rear_springs', 'suspension_rear', 'Rear Springs', 'condition', 'Condition / Replacement'),
    makeItem('rear_upper_control_arms', 'suspension_rear', 'Rear Upper Control Arms', 'condition', 'Condition / Replacement'),
    makeItem('rear_lower_control_arms', 'suspension_rear', 'Rear Lower Control Arms', 'condition', 'Condition / Replacement'),
    makeItem('rear_trailing_arms', 'suspension_rear', 'Rear Trailing Arms', 'condition', 'Condition / Replacement'),
    makeItem('rear_suspension_bushings', 'suspension_rear', 'Rear Suspension Bushings', 'condition', 'Condition / Replacement'),
    makeItem('rear_stabilizer_links', 'suspension_rear', 'Rear Stabilizer Bar Links', 'condition', 'Condition / Replacement'),
    makeItem('rear_stabilizer_bushings', 'suspension_rear', 'Rear Stabilizer Bar Bushings', 'condition', 'Condition / Replacement'),
    makeItem('rear_wheel_bearings', 'suspension_rear', 'Rear Wheel Bearings and Hubs', 'condition', 'Condition / Replacement'),

    makeItem('tie_rods', 'steering', 'Tie Rods', 'condition', 'Condition / Replacement'),
    makeItem('inner_tie_rods', 'steering', 'Inner Tie Rods', 'condition', 'Condition / Replacement'),
    makeItem('tie_rod_ends', 'steering', 'Tie Rod Ends', 'condition', 'Condition / Replacement'),
    makeItem('steering_rack', 'steering', 'Steering Rack', 'condition', 'Condition / Repair'),
    makeItem('electric_power_steering', 'steering', 'Electric Power Steering (EPS)', 'condition', 'Inspection / Repair'),
    makeItem('steering_inspection', 'steering', 'Steering System Inspection', 'periodic', 'Periodic Inspection', { interval_kind: 'mileage_time' }),

    makeItem('front_wheel_alignment', 'alignment', 'Front Wheel Alignment', 'service', 'Service Record'),
    makeItem('rear_wheel_alignment', 'alignment', 'Rear Wheel Alignment', 'service', 'Service Record'),
    makeItem('four_wheel_alignment', 'alignment', 'Four-Wheel Alignment', 'service', 'Service Record'),

    /* ---- 5.7 Tires and Wheels ---- */
    makeItem('front_left_tire', 'tires_wheels', 'Front Left Tire', 'wear', 'Wear / Replacement', { measurement_unit: 'mm' }),
    makeItem('front_right_tire', 'tires_wheels', 'Front Right Tire', 'wear', 'Wear / Replacement', { measurement_unit: 'mm' }),
    makeItem('rear_left_tire', 'tires_wheels', 'Rear Left Tire', 'wear', 'Wear / Replacement', { measurement_unit: 'mm' }),
    makeItem('rear_right_tire', 'tires_wheels', 'Rear Right Tire', 'wear', 'Wear / Replacement', { measurement_unit: 'mm' }),
    makeItem('seasonal_tire_changeover', 'tires_wheels', 'Seasonal Tire Changeover', 'scheduled', 'Date + Mileage', { interval_kind: 'mileage_time' }),
    makeItem('wheel_balancing', 'tires_wheels', 'Wheel Balancing', 'service', 'Service Record'),
    makeItem('tpms_sensors', 'tires_wheels', 'TPMS Sensors', 'condition', 'Condition / Replacement'),
    makeItem('tire_pressure_inspection', 'tires_wheels', 'Tire Pressure Inspection', 'periodic', 'Periodic Check', { interval_kind: 'mileage_time' }),
    makeItem('wheel_inspection', 'tires_wheels', 'Wheel Inspection', 'condition', 'Condition / Repair'),

    /* ---- 5.8 Battery and Electrical System ---- */
    makeItem('main_agm_battery', 'battery_electrical', 'Main AGM Battery', 'condition', 'Date + Condition'),
    makeItem('battery_health_test', 'battery_electrical', 'Battery Health Test', 'condition', 'Inspection'),
    makeItem('battery_charging_system', 'battery_electrical', 'Battery Charging System', 'condition', 'Inspection'),
    makeItem('battery_replacement', 'battery_electrical', 'Battery Replacement', 'service', 'Service Record'),
    makeItem('battery_registration', 'battery_electrical', 'Battery Registration', 'service', 'Service Record'),
    makeItem('remote_key_battery', 'battery_electrical', 'Remote Key Battery', 'condition', 'Replacement'),
    makeItem('starter_motor', 'battery_electrical', 'Starter Motor', 'condition', 'Inspection / Repair'),
    makeItem('alternator', 'battery_electrical', 'Alternator', 'condition', 'Inspection / Repair'),
    makeItem('electrical_system_diagnostics', 'battery_electrical', 'Electrical System Diagnostics', 'service', 'Service Record'),

    /* ---- 5.9 Exhaust and Emissions System ---- */
    makeItem('exhaust_system', 'exhaust_emissions', 'Exhaust System', 'condition', 'Inspection'),
    makeItem('exhaust_pipes_joints', 'exhaust_emissions', 'Exhaust Pipes and Joints', 'condition', 'Inspection / Repair'),
    makeItem('exhaust_hangers', 'exhaust_emissions', 'Exhaust Hangers', 'condition', 'Inspection / Replacement'),
    makeItem('catalytic_converter', 'exhaust_emissions', 'Catalytic Converter', 'condition', 'Inspection / Repair'),
    makeItem('oxygen_sensors', 'exhaust_emissions', 'Oxygen Sensors', 'condition', 'Diagnostics / Replacement'),
    makeItem('exhaust_leaks', 'exhaust_emissions', 'Exhaust System Leaks', 'condition', 'Inspection / Repair'),

    /* ---- 5.10 Visibility and General Consumables ---- */
    makeItem('front_wiper_blades', 'visibility_consumables', 'Front Wiper Blades', 'condition', 'Date / Replacement'),
    makeItem('washer_fluid', 'visibility_consumables', 'Washer Fluid', 'condition', 'Refill'),
    makeItem('washer_system', 'visibility_consumables', 'Washer System', 'condition', 'Inspection / Repair'),
    makeItem('headlight_inspection', 'visibility_consumables', 'Headlight Inspection', 'condition', 'Inspection'),
    makeItem('exterior_lighting', 'visibility_consumables', 'Exterior Lighting', 'condition', 'Inspection / Repair'),
    makeItem('key_fob_battery', 'visibility_consumables', 'Key Fob Battery', 'condition', 'Replacement'),
    makeItem('vehicle_cleaning', 'visibility_consumables', 'Vehicle Cleaning / Detailing', 'service', 'Service Record'),

    /* ---- 5.11 General Vehicle Inspections ---- */
    makeItem('general_vehicle_inspection', 'inspections', 'General Vehicle Inspection', 'inspection', 'Inspection'),
    makeItem('undercarriage_inspection', 'inspections', 'Undercarriage Inspection', 'inspection', 'Inspection'),
    makeItem('engine_compartment_inspection', 'inspections', 'Engine Compartment Inspection', 'inspection', 'Inspection'),
    makeItem('fluid_leak_inspection', 'inspections', 'Fluid Leak Inspection', 'inspection', 'Inspection'),
    makeItem('brake_system_inspection', 'inspections', 'Brake System Inspection', 'inspection', 'Inspection'),
    makeItem('suspension_inspection', 'inspections', 'Suspension Inspection', 'inspection', 'Inspection'),
    makeItem('tire_inspection', 'inspections', 'Tire Inspection', 'inspection', 'Inspection'),
    makeItem('cooling_system_inspection', 'inspections', 'Cooling System Inspection', 'inspection', 'Inspection'),
    makeItem('exhaust_system_inspection', 'inspections', 'Exhaust System Inspection', 'inspection', 'Inspection'),
    makeItem('diagnostic_fault_code_scan', 'inspections', 'Diagnostic Fault-Code Scan', 'inspection', 'Inspection'),
    makeItem('roadworthiness_inspection', 'inspections', 'Roadworthiness / Mandatory Inspection', 'inspection', 'Inspection')
];

function cloneCatalog() {
    return {
        categories: CATEGORIES.map((c) => Object.assign({}, c)),
        items: ITEMS.map((i) => Object.assign({}, i))
    };
}

module.exports = { TRACKING_TYPES, INTERVAL_KINDS, CATEGORIES, ITEMS, cloneCatalog };
