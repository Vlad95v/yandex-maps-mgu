# BMW Maintenance Manager

A standalone maintenance logbook for the BMW MGU (iDrive 7) head unit. It is
an independent application with its own local database, maintenance catalog,
calculation engine and history; it does not read or change BMW's native
service history and it needs no internet connection, cloud account or
external backend.

**Target vehicle configuration:** BMW G30 LCI 530i, 2021, B46D,
rear-wheel drive, 8-speed automatic transmission. The vehicle information
and catalog can be edited or extended from the app.

## Features

- **Dashboard** вЂ” vehicle and current mileage, mileage update date and age,
  overall status, prioritised maintenance overview (overdue, due, upcoming,
  inspection required, normal, condition unknown) and warnings for outdated
  or missing mileage. Statuses are recalculated on launch, after mileage
  updates, service changes and interval changes, and whenever the app becomes
  visible again.
- **Maintenance catalog** вЂ” 14 categories with 123 predefined items for the
  G30 LCI 530i, split into scheduled, linked, wear-based, condition/repair,
  periodic, inspection and service-record items. No interval is invented:
  every predefined interval starts unset and is configured by the owner.
  Custom items can be added; items can be archived and restored without
  losing their history.
- **Individual item screen** вЂ” status, last service, current interval, next
  service mileage/date, remaining mileage/time, latest condition/measurement,
  latest brand/specification/part/cost details, history, interval editor,
  add replacement/service, add inspection, edit/delete history entries with
  confirmation, enable/disable optional items, archive/restore.
- **Add service** вЂ” maintenance item, service date, mileage, workshop,
  parts and fluids, brand, specification, part number, notes, labour cost,
  parts cost and calculated total. Several operations can be added to one
  service visit; linked items (oil filter with engine oil, integrated
  transmission filter with transmission fluid) can be recorded together as
  separate catalog records under the same visit. New replacements always
  create new records; previous records are never overwritten. Existing
  records can be edited from history.
- **Service history** вЂ” chronological list of service records and
  inspections with filters by category, item, date range, mileage range,
  workshop and free-text search, paging, edit and two-step delete
  confirmation.
- **Wear and condition tracking** вЂ” inspection date, mileage, measured
  value, unit, minimum acceptable value, condition, recommended action and
  notes. Brake pads/discs and tires measure in millimetres. No remaining
  brake or tire life is estimated from mileage; a component with no
  inspection shows Condition Unknown and no invented countdown.
- **Tires** вЂ” individual tire records in multiple sets (for example summer
  and winter): brand, model, dimensions, DOT date, season, tread depth,
  notes, installation/removal dates and mileages. Removing a set keeps its
  usage history; a previously used set can be reinstalled without creating
  new tire records.
- **Battery** вЂ” multiple battery records with manufacturer, model, type
  (AGM/EFB/Standard/Lithium), capacity, installation date and mileage,
  registration status, test results, voltage and notes.
- **Vehicle information** вЂ” model, chassis, production year, engine,
  drivetrain, transmission, optional VIN, current mileage, mileage update
  history and notes. A lower mileage reading shows a warning and is stored
  as a correction. Mileage data older than the configured age is flagged.
- **Settings** вЂ” km/miles display unit, date format, upcoming threshold
  (0вЂ“50 %, default 20 %), dashboard item count, show/hide condition-unknown
  items, mileage staleness warning, JSON backup export and validated import.
- **Backup and restore** вЂ” versioned JSON backups written to the app data
  folder. Import validates the full document before replacing anything; an
  invalid, foreign or newer-version backup leaves existing data untouched.
- **Local storage** вЂ” one atomic JSON document (`maintenance.json`) with a
  `.bak` copy of the previous version, stable record IDs, schema version and
  catalog upgrades. A corrupt main file falls back to `.bak`; an unreadable
  file is preserved as `maintenance.corrupt-<timestamp>.json` before a fresh
  database is started.

## Architecture

| Module | Responsibility |
|---|---|
| `src/storage.js` | Data folder resolution, atomic local JSON storage, `.bak` fallback |
| `src/catalog.js` | Predefined BMW G30 categories and items with tracking types |
| `src/model.js` | Schema, defaults, validation, migrations, catalog upgrades |
| `src/calc.js` | Pure maintenance calculation engine (intervals, dates, statuses, priority) |
| `src/maintenance.js` | Domain manager: visits, records, history, conditions, tires, batteries, mileage, settings |
| `src/backup.js` | Backup export/parse/validate and restore staging |
| `src/format.js` | Date, distance, interval and cost formatting |
| `src/bmw_maintenance.js` | RHMI user interface and OnlineApp lifecycle |
| `src/ui_names.js` | Generated contract with the RHMI description |
| `src/i18n.js` | Message lookup layer and HMI language selection (English fallback, Russian bundle) |
| `locales/*.json` | Translation bundles; `tools/gen_locales.js` writes `src/locales.js` and RHMI text files |

The calculation engine has no UI or storage dependency; `computeAll(state,
today)` is a pure function tested directly. The UI does no maintenance maths;
it renders the engine's results. Cards and layout use the existing repository
OAP/RHMI stack (`application.xml` + `uiDescription.json`, generated by
`tools/gen_ui.js`).

### Calculation rules

- Next service mileage: `last service mileage + mileage interval`.
- Remaining mileage: `next service mileage - current vehicle mileage`.
- Next service date: calendar-aware time interval from the last service date
  (days, months or years; day clamped at month end, leap years handled).
- Remaining time: `next service date - today`.
- With both intervals, the earliest triggering condition wins.
- Default status logic: remaining above 20 % is Normal, 20 % or less is
  Upcoming, zero is Due, below zero is Overdue; the threshold is configurable.
- An item is never marked overdue before its configured interval is reached.
- Changing an interval never edits old records: each service record keeps a
  snapshot of the intervals in force when it was saved.
- A mileage-only schedule with no current mileage reading stays Condition
  Unknown; the last recorded mileage is never assumed to be current.

## Data folder and backup

The app resolves its private data folder from the head-unit runner
configuration (`runnerConfig.json`, `DATA_RELATIVE_PATH`), with an optional
`BMW_MAINTENANCE_DATA_DIR` override and a local fallback for desktop tests.
The Settings page shows the data folder in use. Files:

- `maintenance.json` вЂ” current database
- `maintenance.json.bak` вЂ” previous saved version
- `backup-YYYYMMDD-HHMMSS.json` вЂ” backups created by **Export backup**
- `restore.json` вЂ” input file read by **Import restore.json**

To restore: copy a backup file into the data folder as `restore.json`, press
**Import restore.json**, check the summary and press **Confirm import
(replaces data)**. The existing database is replaced only after the whole
backup validates; the previous database is kept as `.bak` by the atomic save.

## Build and installation

Requirements: Node.js (the repository's existing tooling; Node 22 in CI) and
the repository at its root. The app uses the same OAP source-package format
as the other apps in this repository.

```sh
node apps/robertn_bmw_maintenance/tools/build.js
```

This regenerates the RHMI UI description and icon and writes the source
package `apps/robertn_bmw_maintenance/robertn_bmw_maintenance@0.1.0.src.tgz`. Install it from
the mgu Store (`robertnisipeanu/idrive-apps` source) or with the head unit's
`mgu-deploy`, like the other apps here.

With an `oap-sdk` donor from the head unit, the flat OAP tgz is built too:

```sh
node apps/robertn_bmw_maintenance/tools/build.js --sdk <donor .tgz|.js>
```

The repository carries no `oap-sdk`; the release system builds the source
package the Store links against the unit's own SDK.

## Tests

```sh
node apps/robertn_bmw_maintenance/tools/test_calc.js
node apps/robertn_bmw_maintenance/tools/test_catalog.js
node apps/robertn_bmw_maintenance/tools/test_store.js
node apps/robertn_bmw_maintenance/tools/test_page.js
```

- `test_calc.js` вЂ” the specification's scheduled maintenance tests (Normal,
  Upcoming, Overdue, 12-month date, combined intervals), leap-year date
  clamping, threshold configuration, linked items, wear/condition logic,
  priority order and unknown-mileage handling.
- `test_catalog.js` вЂ” completeness and tracking-type checks for the BMW G30
  catalog, including no transfer-case items for the rear-wheel-drive car and
  no invented intervals.
- `test_store.js` вЂ” persistence across restarts, visits with multiple
  operations, historical interval preservation, archive-preserves-history,
  tire install/remove/reinstall history, battery records, inspection links,
  replace-preserves for edits, validation and backup/restore failure
  handling, `.bak` recovery.
- `test_page.js` вЂ” drives the real app entry module against a fake OAP SDK
  and the shipped RHMI description: startup, dashboard, vehicle mileage,
  catalog, interval entry, linked visit, history edit/delete confirmation,
  wear measurement, archive/restore, tire sets, battery, settings, backup
  export/import, text entry cancel, and switching the HMI language to Russian
  (translated labels, statuses, dates, units, catalog names and Cyrillic text
  entry) and back to English.

## Known limitations and unsupported functionality

- **Automatic mileage retrieval is not implemented.** No reliable MGU
  vehicle-data interface for odometer reading was verified in this
  repository, and no value is simulated. Manual mileage input is mandatory.
- **No hardware validation yet.** The tests run on desktop with a fake HMI;
  installation, startup, focus/rotary navigation, rendering, persistence
  across MGU restarts and performance must be verified on a real MGU before
  the app is called tested in the car. CI or a desktop build is not vehicle
  validation.
- **Inspection photos** are not supported: the shipped RHMI description uses
  only verified widget types and has no image/file picker.
- **Text entry** uses a character picker (group + character dropdowns) because
  no verified RHMI text-input widget exists in the reference app. It includes
  Latin, digits, punctuation and Cyrillic groups. VIN is optional and limited
  to 17 letters/digits. Service years are selectable from 2020 to 2035;
  vehicle production years 2015 to 2026.
- **Currency** is not configured: costs are stored as plain numbers and shown
  without a currency symbol.
- **Localization:** the UI ships in English and Russian. It follows the HMI
  display language (`HMIContext.currentDisplayLanguage`): English is the
  fallback when the language is unavailable or has no bundle. Russian covers
  the interface, statuses, dates, units, the catalog names/notes and RHMI
  title; the character picker includes Cyrillic groups for Russian text.
  Other Store languages fall back to English for now.
- **Free-text search** on the History page is capped at 40 characters by the
  character picker; all record fields are still included in search.
- **No cloud, account or BMW native service-history integration.** Backup
  and restore are local files in the app data folder.
- **Data model extras:** photo paths, custom category creation and editing of
  tire wheel-position names are not exposed in the UI; every predefined
  catalog item and custom item can still be used.
- **The MGU installation package** in this repository is the source package;
  the OAP tgz requires an `oap-sdk` donor extracted from the head unit, as
  with the existing app.

## License

GPL-3.0-or-later (repository `LICENSE`); files copied from the existing app
keep their own headers.
