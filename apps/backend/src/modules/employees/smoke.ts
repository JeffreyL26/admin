/**
 * Smoke-Test Modul Personalverwaltung & Stammdaten.
 * Aufruf: npx tsx apps/backend/src/modules/employees/smoke.ts
 * Wegwerf-DB via OHRGANIZE_DATA_DIR (Muster: src/test/smoke.ts).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.OHRGANIZE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ohrganize-employees-smoke-'));
process.env.OHRGANIZE_LOG_LEVEL = 'silent';

const { buildServer } = await import('../../server.js');
const { getDb, closeDb } = await import('../../db/db.js');
const { firstAdminLogin } = await import('../../test/adminSession.js');

let failures = 0;
function check(label: string, ok: boolean, extra?: unknown) {
  console.log(`${ok ? '✓' : '✗'} ${label}${ok ? '' : ` — ${JSON.stringify(extra)}`}`);
  if (!ok) failures++;
}

const app = await buildServer();

// Spalten der Vermerke (shared) gibt es in der Tabelle: Sonst entfernte eine
// Korrektur den Vermerk nie (withoutEntitlementFrozenColumns).
{
  const { ENTITLEMENT_FROZEN_COLUMNS } = await import('@ohrganize/shared');
  const tableColumns = new Set(
    (getDb().prepare('PRAGMA table_info(contracts)').all() as { name: string }[]).map((c) => c.name),
  );
  const unknown = Object.values(ENTITLEMENT_FROZEN_COLUMNS)
    .flat()
    .filter((c) => !tableColumns.has(c));
  check('Vermerkspalten stehen in der Tabelle contracts', unknown.length === 0, unknown);
}

/** ISO-Datum heute + n Tage (für datumsunabhängige Ablauf-Checks). */
function isoInDays(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// ---------- Login ----------
const { auth } = await firstAdminLogin(app, check);

// ---------- Organisation anlegen ----------
const loc = await app.inject({
  method: 'POST',
  url: '/api/locations',
  headers: auth,
  payload: { name: 'Zentrale München', city: 'München', bundesland: 'BY' },
});
check('Standort anlegen', loc.statusCode === 201, loc.json());
const locationId = loc.json().location.id as number;

const badLoc = await app.inject({
  method: 'POST',
  url: '/api/locations',
  headers: auth,
  payload: { name: 'Kaputt', bundesland: 'XX' },
});
check('Standort mit ungültigem Bundesland → 400', badLoc.statusCode === 400);

const depA = await app.inject({
  method: 'POST',
  url: '/api/departments',
  headers: auth,
  payload: { name: 'Technik' },
});
const depAId = depA.json().department.id as number;
const depB = await app.inject({
  method: 'POST',
  url: '/api/departments',
  headers: auth,
  payload: { name: 'Entwicklung', parent_id: depAId },
});
const depBId = depB.json().department.id as number;
check('Abteilungen anlegen (Hierarchie)', depA.statusCode === 201 && depB.statusCode === 201);

// Zyklus: Technik unter Entwicklung hängen, obwohl Entwicklung unter Technik hängt.
const cycle = await app.inject({
  method: 'PATCH',
  url: `/api/departments/${depAId}`,
  headers: auth,
  payload: { parent_id: depBId },
});
check('Abteilungs-Zyklus → 409 (Konfliktfall)', cycle.statusCode === 409, cycle.json());

const team = await app.inject({
  method: 'POST',
  url: '/api/teams',
  headers: auth,
  payload: { name: 'Backend-Team', department_id: depBId },
});
check('Team anlegen', team.statusCode === 201);
const teamId = team.json().team.id as number;

// Abteilung mit Unterabteilung ist nicht loeschbar (409), sonst rueckte
// „Entwicklung“ still auf die oberste Ebene.
const delParent = await app.inject({ method: 'DELETE', url: `/api/departments/${depAId}`, headers: auth });
check('Abteilung mit Unterabteilung löschen → 409', delParent.statusCode === 409, delParent.json());

// Zweite Abteilung fuer den Team/Abteilungs-Abgleich.
const depC = await app.inject({
  method: 'POST',
  url: '/api/departments',
  headers: auth,
  payload: { name: 'Vertrieb' },
});
const depCId = depC.json().department.id as number;

// ---------- Mitarbeiter: typabhängige Pflichtfelder ----------
const invalidVollzeit = await app.inject({
  method: 'POST',
  url: '/api/employees',
  headers: auth,
  payload: { first_name: 'Max', last_name: 'Muster', employee_type: 'vollzeit', weekly_hours: 40 },
});
check(
  'Vollzeit ohne IBAN/Steuerklasse/SV → 400 (Validierungsfehler)',
  invalidVollzeit.statusCode === 400,
  invalidVollzeit.json(),
);

const emp = await app.inject({
  method: 'POST',
  url: '/api/employees',
  headers: auth,
  payload: {
    first_name: 'Erika',
    last_name: 'Musterfrau',
    email: 'erika@firma.de',
    employee_type: 'vollzeit',
    job_title: 'Senior Entwicklerin',
    department_id: depBId,
    team_id: teamId,
    location_id: locationId,
    hire_date: '2024-01-01',
    weekly_hours: 40,
    annual_leave_days: 30,
    iban: 'DE02120300000000202051',
    tax_class: 'I',
    social_security_number: '65 260885 M 007',
    private_city: 'Augsburg',
  },
});
check('Vollzeit vollständig anlegen → 201', emp.statusCode === 201, emp.json());
const empId = emp.json().employee.id as number;

// Team gehoert zu „Entwicklung“, Person soll nach „Vertrieb“: 400.
const teamMismatch = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${empId}`,
  headers: auth,
  payload: { department_id: depCId },
});
check('PATCH Abteilung passt nicht zum Team → 400', teamMismatch.statusCode === 400, teamMismatch.json());
const teamMismatchPost = await app.inject({
  method: 'POST',
  url: '/api/employees',
  headers: auth,
  payload: { first_name: 'Falsch', last_name: 'Zugeordnet', employee_type: 'freiberufler', department_id: depCId, team_id: teamId },
});
check('POST Team aus fremder Abteilung → 400', teamMismatchPost.statusCode === 400);
// Unbeteiligte Aenderung bleibt moeglich (keine Pruefung ohne Team/Abteilung im Patch).
const phoneOnly = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${empId}`,
  headers: auth,
  payload: { phone: '0821 1234' },
});
check('PATCH ohne Team/Abteilung prüft den Abgleich nicht', phoneOnly.statusCode === 200);

// Krankenversicherungsnummer: Prüfziffer, normalisiert, leer heißt NULL.
const kvnrPatch = (value: string) =>
  app.inject({ method: 'PATCH', url: `/api/employees/${empId}`, headers: auth, payload: { health_insurance_number: value } });
const kvnrBad = await kvnrPatch('A123456781');
check('KVNR mit falscher Prüfziffer → 400', kvnrBad.statusCode === 400, kvnrBad.json());
const kvnrOk = await kvnrPatch(' a 12345678 0 ');
check(
  'KVNR gespeichert, normalisiert',
  kvnrOk.statusCode === 200 && kvnrOk.json().employee.health_insurance_number === 'A123456780',
  kvnrOk.json(),
);
const kvnrSearch = await app.inject({ method: 'GET', url: '/api/employees?search=A123456780', headers: auth });
check(
  'KVNR ist durchsuchbar',
  kvnrSearch.json().employees?.some((e: { id: number }) => e.id === empId),
  kvnrSearch.json(),
);
const kvnrEmpty = await kvnrPatch('');
check('KVNR leer → NULL', kvnrEmpty.statusCode === 200 && kvnrEmpty.json().employee.health_insurance_number === null, kvnrEmpty.json());

// Teamleitung setzen (PATCH /api/teams/:id mit lead_employee_id).
const setLead = await app.inject({
  method: 'PATCH',
  url: `/api/teams/${teamId}`,
  headers: auth,
  payload: { lead_employee_id: empId },
});
check('Teamleitung setzen → 200', setLead.statusCode === 200 && setLead.json().team.lead_employee_id === empId);

const werkstudentTooMany = await app.inject({
  method: 'POST',
  url: '/api/employees',
  headers: auth,
  payload: {
    first_name: 'Tim',
    last_name: 'Student',
    employee_type: 'werkstudent',
    weekly_hours: 25,
  },
});
check('Werkstudent mit 25h → 400', werkstudentTooMany.statusCode === 400);

const werkstudent = await app.inject({
  method: 'POST',
  url: '/api/employees',
  headers: auth,
  payload: { first_name: 'Tim', last_name: 'Student', employee_type: 'werkstudent', weekly_hours: 18 },
});
check('Werkstudent mit 18h → 201', werkstudent.statusCode === 201);
const werkstudentId = werkstudent.json().employee.id as number;

const praktikantNoDates = await app.inject({
  method: 'POST',
  url: '/api/employees',
  headers: auth,
  payload: { first_name: 'Pia', last_name: 'Praktikum', employee_type: 'praktikant' },
});
check('Praktikant ohne Zeitraum → 400', praktikantNoDates.statusCode === 400);

const freiberufler = await app.inject({
  method: 'POST',
  url: '/api/employees',
  headers: auth,
  payload: { first_name: 'Frank', last_name: 'Frei', employee_type: 'freiberufler' },
});
check('Freiberufler ohne Steuer/SV → 201', freiberufler.statusCode === 201);

// ---------- Liste, lite-Kontrakt, Suche, Filter ----------
const lite = await app.inject({ method: 'GET', url: '/api/employees?fields=lite&status=aktiv', headers: auth });
const liteRows = lite.json().employees as Record<string, unknown>[];
const liteKeys = Object.keys(liteRows[0] ?? {}).sort();
check(
  'fields=lite liefert exakt den Kontrakt',
  lite.statusCode === 200 &&
    JSON.stringify(liteKeys) ===
      JSON.stringify(
        ['department_id', 'employee_type', 'first_name', 'id', 'job_title', 'last_name', 'location_id', 'status', 'team_id'].sort(),
      ),
  liteKeys,
);

const search = await app.inject({ method: 'GET', url: '/api/employees?search=augsburg', headers: auth });
check(
  'Suche über Privat-Ort findet Erika',
  search.json().employees.length === 1 && search.json().employees[0].first_name === 'Erika',
  search.json(),
);

const filter = await app.inject({
  method: 'GET',
  url: `/api/employees?employee_type=werkstudent&department_id=${depBId}`,
  headers: auth,
});
check('Filter employee_type+department kombiniert', filter.json().employees.length === 0);

const detail = await app.inject({ method: 'GET', url: `/api/employees/${empId}`, headers: auth });
check(
  'Detail mit Join-Namen + Reporting-Line',
  detail.statusCode === 200 &&
    detail.json().employee.department_name === 'Entwicklung' &&
    Array.isArray(detail.json().reporting_line),
);

// PATCH mit Typregel-Verletzung auf gemergtem Stand
const patchBad = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${empId}`,
  headers: auth,
  payload: { iban: null },
});
check('PATCH entfernt Pflichtfeld → 400', patchBad.statusCode === 400);

// ---------- Verträge ----------
const c1 = await app.inject({
  method: 'POST',
  url: `/api/employees/${empId}/contracts`,
  headers: auth,
  payload: {
    contract_type: 'unbefristet',
    valid_from: '2024-01-01',
    probation_end: '2024-06-30',
    notice_period_weeks: 4,
    weekly_hours: 40,
    annual_leave_days: 30,
  },
});
check('Vertrag V1 anlegen', c1.statusCode === 201, c1.json());
const c1Id = c1.json().contract.id as number;

const c2 = await app.inject({
  method: 'POST',
  url: `/api/employees/${empId}/contracts`,
  headers: auth,
  payload: {
    contract_type: 'unbefristet',
    valid_from: '2025-07-01',
    notice_period_weeks: 8,
    weekly_hours: 35,
    annual_leave_days: 32,
  },
});
check('Vertrag V2 anlegen', c2.statusCode === 201);

const history = await app.inject({ method: 'GET', url: `/api/employees/${empId}/contracts`, headers: auth });
const contracts = history.json().contracts as { id: number; valid_to: string | null }[];
const closed = contracts.find((c) => c.id === c1Id);
check('V1 wurde auf Vortag geschlossen (2025-06-30)', closed?.valid_to === '2025-06-30', contracts);

const afterMirror = await app.inject({ method: 'GET', url: `/api/employees/${empId}`, headers: auth });
check(
  'weekly_hours/annual_leave_days auf employees gespiegelt',
  afterMirror.json().employee.weekly_hours === 35 && afterMirror.json().employee.annual_leave_days === 32,
  afterMirror.json().employee,
);

const patchClosed = await app.inject({
  method: 'PATCH',
  url: `/api/contracts/${c1Id}`,
  headers: auth,
  payload: { note: 'nachträglich' },
});
check('Korrektur geschlossener Version → 409 (Konfliktfall)', patchClosed.statusCode === 409);

const backdated = await app.inject({
  method: 'POST',
  url: `/api/employees/${empId}/contracts`,
  headers: auth,
  payload: { contract_type: 'befristet', valid_from: '2025-01-01', valid_to: null },
});
check('Neue Version vor Beginn der offenen → 409', backdated.statusCode === 409);

const patchOpen = await app.inject({
  method: 'PATCH',
  url: `/api/contracts/${c2.json().contract.id}`,
  headers: auth,
  payload: { weekly_hours: 36 },
});
check('Korrektur der offenen Version → 200', patchOpen.statusCode === 200);

// Befristete Version mit Ende in der Zukunft ist „aktuell“: sie spiegelt
// und laesst sich korrigieren; eine Befristung allein ist keine Historie.
const c3 = await app.inject({
  method: 'POST',
  url: `/api/employees/${empId}/contracts`,
  headers: auth,
  payload: {
    contract_type: 'befristet',
    valid_from: '2026-01-01',
    valid_to: isoInDays(200),
    weekly_hours: 38,
    annual_leave_days: 28,
    fixed_term_reason: 'Elternzeitvertretung',
  },
});
check('Befristete Version anlegen → 201', c3.statusCode === 201, c3.json());
const c3Id = c3.json().contract.id as number;
const afterFixed = await app.inject({ method: 'GET', url: `/api/employees/${empId}`, headers: auth });
check(
  'Befristete aktuelle Version spiegelt Stunden/Urlaub',
  afterFixed.json().employee.weekly_hours === 38 && afterFixed.json().employee.annual_leave_days === 28,
  afterFixed.json().employee,
);
const patchFixed = await app.inject({
  method: 'PATCH',
  url: `/api/contracts/${c3Id}`,
  headers: auth,
  payload: { note: 'korrigiert' },
});
check('Korrektur der befristeten aktuellen Version → 200', patchFixed.statusCode === 200, patchFixed.json());
const patchSuperseded = await app.inject({
  method: 'PATCH',
  url: `/api/contracts/${c2.json().contract.id}`,
  headers: auth,
  payload: { note: 'zu spät' },
});
check('Abgelöste (geschlossene) Vorversion → 409', patchSuperseded.statusCode === 409);

// Spiegelung laeuft durch die Typregeln: Werkstudent mit 30 Wochenstunden im Vertrag → 400.
const badMirror = await app.inject({
  method: 'POST',
  url: `/api/employees/${werkstudentId}/contracts`,
  headers: auth,
  payload: { contract_type: 'befristet', valid_from: '2026-01-01', weekly_hours: 30 },
});
check('Vertrag verletzt Typregel der Person → 400', badMirror.statusCode === 400, badMirror.json());
const werkstudentContracts = await app.inject({
  method: 'GET',
  url: `/api/employees/${werkstudentId}/contracts`,
  headers: auth,
});
check('Abgewiesener Vertrag wurde nicht gespeichert', werkstudentContracts.json().contracts.length === 0);

// Altbestand verletzt schon die Stundengrenze (Typwechsel ohne Stundenanpassung):
// Ein Vertrag, der nur Urlaubstage spiegelt, verursacht das nicht und bleibt erlaubt.
const { weekly_hours: werkstudentHours, annual_leave_days: werkstudentLeave } = getDb()
  .prepare('SELECT weekly_hours, annual_leave_days FROM employees WHERE id = ?')
  .get(werkstudentId) as { weekly_hours: number | null; annual_leave_days: number | null };
getDb().prepare('UPDATE employees SET weekly_hours = 30 WHERE id = ?').run(werkstudentId);
const leaveOnly = await app.inject({
  method: 'POST',
  url: `/api/employees/${werkstudentId}/contracts`,
  headers: auth,
  payload: { contract_type: 'befristet', valid_from: '2026-01-01', annual_leave_days: 20 },
});
check('Vertrag nur mit Urlaubstagen trotz Alt-Stundenverstoss → 201', leaveOnly.statusCode === 201, leaveOnly.json());
getDb().prepare('DELETE FROM contracts WHERE employee_id = ?').run(werkstudentId);
getDb()
  .prepare('UPDATE employees SET weekly_hours = ?, annual_leave_days = ? WHERE id = ?')
  .run(werkstudentHours, werkstudentLeave, werkstudentId);

// ---------- Staatsangehoerigkeit, Abschluss, Beschaeftigungsart je Vertrag ----------
const origin = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${empId}`,
  headers: auth,
  payload: {
    nationality: 'TR',
    residence_permit: 'blaue_karte_eu',
    residence_permit_until: '2027-03-31',
    highest_degree: 'master_diplom',
    degree_field: 'Informatik',
  },
});
check(
  'Staatsangehoerigkeit, Aufenthaltstitel und Abschluss speichern',
  origin.statusCode === 200 &&
    origin.json().employee.nationality === 'TR' &&
    origin.json().employee.residence_permit === 'blaue_karte_eu' &&
    origin.json().employee.highest_degree === 'master_diplom',
  origin.json(),
);
const badNationality = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${empId}`,
  headers: auth,
  payload: { nationality: 'XX' },
});
check('Unbekannte Staatsangehoerigkeit → 400', badNationality.statusCode === 400);
// Weitere Staatsangehoerigkeiten: gespeichert ohne Doppel, ohne die erste und
// sortiert; das Protokoll nennt nur das gesendete Feld, der Titel bleibt, weil
// keine davon Freizuegigkeit bringt.
const lastEmployeeAudit = () =>
  JSON.parse(
    (
      getDb()
        .prepare("SELECT details FROM audit_log WHERE action = 'update' AND entity = 'employee' AND entity_id = ? ORDER BY id DESC LIMIT 1")
        .get(empId) as { details: string }
    ).details,
  ) as { changed: Record<string, unknown> };
const further = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${empId}`,
  headers: auth,
  payload: { further_nationalities: 'US,TR,GB,US' },
});
const furtherAudit = lastEmployeeAudit();
check(
  'Weitere Staatsangehoerigkeiten ohne Doppel, ohne die erste, sortiert',
  further.statusCode === 200 &&
    further.json().employee.nationality === 'TR' &&
    further.json().employee.further_nationalities === 'GB,US' &&
    further.json().employee.residence_permit === 'blaue_karte_eu' &&
    JSON.stringify(Object.keys(furtherAudit.changed)) === '["further_nationalities"]',
  { body: further.json(), audit: furtherAudit },
);
// Eine weitere aus der EU: Der Aufenthaltstitel faellt weg (wie im Formular).
const withEu = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${empId}`,
  headers: auth,
  payload: { further_nationalities: 'GB,US,DE' },
});
const withEuAudit = lastEmployeeAudit();
check(
  'Weitere aus der EU leert den Aufenthaltstitel',
  withEu.statusCode === 200 &&
    withEu.json().employee.further_nationalities === 'DE,GB,US' &&
    withEu.json().employee.residence_permit === null &&
    withEu.json().employee.residence_permit_until === null &&
    JSON.stringify(Object.keys(withEuAudit.changed).sort()) ===
      '["further_nationalities","residence_permit","residence_permit_until"]',
  { body: withEu.json(), audit: withEuAudit },
);
const promoted = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${empId}`,
  headers: auth,
  payload: { nationality: null },
});
check(
  'Ohne erste rueckt die erste weitere nach',
  promoted.statusCode === 200 &&
    promoted.json().employee.nationality === 'DE' &&
    promoted.json().employee.further_nationalities === 'GB,US',
  promoted.json(),
);
const permitWithoutNeed = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${empId}`,
  headers: auth,
  payload: { residence_permit: 'blaue_karte_eu', residence_permit_until: '2027-03-31' },
});
check(
  'Aufenthaltstitel neben EU-Staatsangehoerigkeit wird nicht gespeichert',
  permitWithoutNeed.statusCode === 200 && permitWithoutNeed.json().employee.residence_permit === null,
  permitWithoutNeed.json(),
);
// Ohne erfasste Staatsangehoerigkeit bleibt ein Titel: Unbekannt heisst nicht frei.
const permitUnknownOrigin = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${empId}`,
  headers: auth,
  payload: { nationality: null, further_nationalities: null, residence_permit: 'blaue_karte_eu' },
});
check(
  'Aufenthaltstitel ohne erfasste Staatsangehoerigkeit bleibt',
  permitUnknownOrigin.statusCode === 200 &&
    permitUnknownOrigin.json().employee.nationality === null &&
    permitUnknownOrigin.json().employee.residence_permit === 'blaue_karte_eu',
  permitUnknownOrigin.json(),
);
const badFurther = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${empId}`,
  headers: auth,
  payload: { further_nationalities: 'US,XX' },
});
check('Unbekannte weitere Staatsangehoerigkeit → 400', badFurther.statusCode === 400, badFurther.json());
const tooManyFurther = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${empId}`,
  headers: auth,
  payload: { further_nationalities: 'AT,BE,BG,HR,CY,CZ,DK,EE,FI,FR,GR' },
});
check('Mehr als zehn weitere Staatsangehoerigkeiten → 400', tooManyFurther.statusCode === 400, tooManyFurther.json());
const restoredOrigin = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${empId}`,
  headers: auth,
  payload: {
    nationality: 'TR',
    further_nationalities: null,
    residence_permit: 'blaue_karte_eu',
    residence_permit_until: '2027-03-31',
  },
});
check(
  'Staatsangehoerigkeit und Aufenthaltstitel zurueckgesetzt',
  restoredOrigin.json().employee?.further_nationalities === null &&
    restoredOrigin.json().employee?.residence_permit === 'blaue_karte_eu',
  restoredOrigin.json(),
);
const badPermit = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${empId}`,
  headers: auth,
  payload: { residence_permit: 'reisepass' },
});
check('Unbekannter Aufenthaltstitel → 400', badPermit.statusCode === 400);
const typedContract = await app.inject({
  method: 'POST',
  url: `/api/employees/${empId}/contracts`,
  headers: auth,
  payload: { contract_type: 'unbefristet', employee_type: 'teilzeit', valid_from: '2026-02-01', weekly_hours: 30 },
});
check('Vertrag mit Beschaeftigungsart → 201', typedContract.statusCode === 201, typedContract.json());
const typedEmployee = await app.inject({ method: 'GET', url: `/api/employees/${empId}`, headers: auth });
check(
  'Beschaeftigungsart der aktuellen Version auf employees gespiegelt',
  typedEmployee.json().employee.employee_type === 'teilzeit',
  typedEmployee.json().employee,
);
check(
  'Historie traegt die Art je Version',
  typedContract.json().contract.employee_type === 'teilzeit',
  typedContract.json().contract,
);
// Wechsel im Personalformular schreibt auf die aktuelle Version zurueck
// (syncCurrentContract); eine Korrektur der Version, die wie der Dialog alle
// Felder mitschickt, laesst die Stammdaten danach stehen.
{
  const typedId = typedContract.json().contract.id as number;
  const retyped = await app.inject({
    method: 'PATCH',
    url: `/api/employees/${empId}`,
    headers: auth,
    payload: { employee_type: 'vollzeit', weekly_hours: 40 },
  });
  const version = (await app.inject({ method: 'GET', url: `/api/employees/${empId}/contracts`, headers: auth }))
    .json()
    .contracts.find((c: { id: number }) => c.id === typedId) as { employee_type: string; weekly_hours: number } | undefined;
  const contractAudit = getDb()
    .prepare(
      `SELECT details FROM audit_log WHERE action = 'update' AND entity = 'contract' AND entity_id = ?
       ORDER BY id DESC LIMIT 1`,
    )
    .get(typedId) as { details: string } | undefined;
  check(
    'Personalformular zieht die aktuelle Vertragsversion mit, eigener Protokolleintrag mit altem Wert',
    retyped.statusCode === 200 &&
      version?.employee_type === 'vollzeit' &&
      version.weekly_hours === 40 &&
      !!contractAudit &&
      JSON.parse(contractAudit.details).changed?.employee_type?.from === 'teilzeit',
    { retyped: retyped.json(), version, contractAudit },
  );
  // Bestand von vor dem Abgleich: Die Version traegt noch einen Altwert, und der
  // Dialog schickt ihn unveraendert mit. Die Stammdaten bleiben stehen.
  getDb().prepare("UPDATE contracts SET employee_type = 'teilzeit', weekly_hours = 30 WHERE id = ?").run(typedId);
  const corrected = await app.inject({
    method: 'PATCH',
    url: `/api/contracts/${typedId}`,
    headers: auth,
    payload: { employee_type: 'teilzeit', weekly_hours: 30, notice_period_weeks: 6 },
  });
  const after = (await app.inject({ method: 'GET', url: `/api/employees/${empId}`, headers: auth })).json().employee;
  check(
    'Vertragskorrektur mit Altwert setzt die Beschaeftigungsart nicht still zurueck',
    corrected.statusCode === 200 && after.employee_type === 'vollzeit' && after.weekly_hours === 40,
    { corrected: corrected.json(), after },
  );
  // Geplante Version (Beginn kuenftig): beim Anlegen nur geprueft, nicht
  // gespiegelt; das Formular korrigiert die geltende Version, die geplante
  // bleibt (Hinweis); zum Beginn uebernimmt mirrorDueContracts ihre Werte.
  const { mirrorDueContracts } = await import('./contractRoutes.js');
  const plannedFrom = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
  const hoursOf = async () =>
    (await app.inject({ method: 'GET', url: `/api/employees/${empId}`, headers: auth })).json().employee.weekly_hours as number;
  const resetToTypedVersion = (removeId: number | undefined) => {
    if (removeId !== undefined) getDb().prepare('DELETE FROM contracts WHERE id = ?').run(removeId);
    getDb()
      .prepare('UPDATE contracts SET valid_to = NULL, entitlement_frozen = NULL, mirror_pending = 0, mirror_error = NULL WHERE id = ?')
      .run(typedId);
    getDb().prepare('DELETE FROM contract_gap_values WHERE employee_id = ?').run(empId);
    const typed = getDb()
      .prepare('SELECT employee_type, weekly_hours, annual_leave_days FROM contracts WHERE id = ?')
      .get(typedId) as Record<string, unknown>;
    for (const c of ['employee_type', 'weekly_hours', 'annual_leave_days']) {
      if (typed[c] !== null) getDb().prepare(`UPDATE employees SET ${c} = ? WHERE id = ?`).run(typed[c], empId);
    }
  };
  const plannedRes = await app.inject({
    method: 'POST',
    url: `/api/employees/${empId}/contracts`,
    headers: auth,
    payload: { contract_type: 'unbefristet', employee_type: 'vollzeit', valid_from: plannedFrom, weekly_hours: 38, annual_leave_days: 30 },
  });
  const plannedId = plannedRes.json().contract?.id as number;
  const hoursAfterPlan = await hoursOf();
  const pendingRow = getDb().prepare('SELECT mirror_pending FROM contracts WHERE id = ?').get(plannedId ?? -1) as
    | { mirror_pending: number }
    | undefined;
  check(
    'Geplante Vertragsversion: angelegt, aber noch nicht in die Personalakte gespiegelt',
    plannedRes.statusCode === 201 && hoursAfterPlan === 40 && pendingRow?.mirror_pending === 1,
    { created: plannedRes.json(), hoursAfterPlan, pendingRow },
  );
  const withPlanned = await app.inject({
    method: 'PATCH',
    url: `/api/employees/${empId}`,
    headers: auth,
    payload: { weekly_hours: 36 },
  });
  const contractHours = (cid: number) =>
    (getDb().prepare('SELECT weekly_hours FROM contracts WHERE id = ?').get(cid) as { weekly_hours: number }).weekly_hours;
  check(
    'Formular korrigiert die geltende Version, die geplante bleibt, Antwort nennt sie',
    withPlanned.statusCode === 200 &&
      contractHours(typedId) === 36 &&
      contractHours(plannedId) === 38 &&
      /geplante Vertragsversion/.test(withPlanned.json().contract_notice ?? ''),
    { response: withPlanned.json(), current: contractHours(typedId), planned: contractHours(plannedId) },
  );
  const dueBefore = mirrorDueContracts();
  const dueAtStart = mirrorDueContracts(plannedFrom);
  const mirroredAudit = getDb()
    .prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'contract.mirrored' AND entity_id = ? AND user_id IS NULL")
    .get(plannedId) as { n: number };
  check(
    'Geplante Version wird zum Beginn gespiegelt, vorher nicht',
    dueBefore.length === 0 && dueAtStart.includes(plannedId) && (await hoursOf()) === 38 && mirroredAudit.n === 1,
    { dueBefore, dueAtStart, hours: await hoursOf(), mirroredAudit },
  );
  resetToTypedVersion(plannedId);

  // Passt eine faellige geplante Version nicht mehr zu den Typregeln, bleibt sie
  // offen, traegt den Grund und wird erneut versucht; protokolliert wird nur
  // ein neuer Grund.
  await app.inject({
    method: 'PATCH',
    url: `/api/employees/${empId}`,
    headers: auth,
    payload: { employee_type: 'werkstudent', weekly_hours: 20 },
  });
  const failing = await app.inject({
    method: 'POST',
    url: `/api/employees/${empId}/contracts`,
    headers: auth,
    payload: { contract_type: 'unbefristet', valid_from: plannedFrom, weekly_hours: 20 },
  });
  const failingId = failing.json().contract?.id as number;
  getDb().prepare('UPDATE contracts SET weekly_hours = 30 WHERE id = ?').run(failingId ?? -1);
  const failedRuns = [mirrorDueContracts(plannedFrom), mirrorDueContracts(plannedFrom)];
  const failedRow = getDb().prepare('SELECT mirror_pending, mirror_error FROM contracts WHERE id = ?').get(failingId ?? -1) as
    | { mirror_pending: number; mirror_error: string | null }
    | undefined;
  const failedAudits = getDb()
    .prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'contract.mirror_failed' AND entity_id = ?")
    .get(failingId ?? -1) as { n: number };
  const listed = (await app.inject({ method: 'GET', url: `/api/employees/${empId}/contracts`, headers: auth }))
    .json()
    .contracts.find((c: { id: number }) => c.id === failingId) as { mirror_error: string | null } | undefined;
  check(
    'Gescheiterte Uebernahme: Version bleibt offen mit Grund, ein Protokolleintrag, Akte unveraendert',
    failing.statusCode === 201 &&
      failedRuns.every((r) => r.length === 0) &&
      failedRow?.mirror_pending === 1 &&
      !!failedRow.mirror_error &&
      failedAudits.n === 1 &&
      !!listed?.mirror_error &&
      (await hoursOf()) === 20,
    { failing: failing.json(), failedRuns, failedRow, failedAudits, listed },
  );
  getDb().prepare('UPDATE contracts SET weekly_hours = 18 WHERE id = ?').run(failingId ?? -1);
  const retried = mirrorDueContracts(plannedFrom);
  const retriedRow = getDb().prepare('SELECT mirror_pending, mirror_error FROM contracts WHERE id = ?').get(failingId ?? -1) as
    | { mirror_pending: number; mirror_error: string | null }
    | undefined;
  check(
    'Gescheiterte Uebernahme gelingt beim naechsten Lauf, sobald die Werte passen',
    retried.includes(failingId) && retriedRow?.mirror_pending === 0 && retriedRow.mirror_error === null && (await hoursOf()) === 18,
    { retried, retriedRow, hours: await hoursOf() },
  );
  resetToTypedVersion(failingId);

  // Heute faellig und an den Typregeln gescheitert: Speichert die HR passende
  // Stammdaten, gilt die Version sofort, nicht erst im stuendlichen Lauf.
  {
    const todayLocal = getDb().prepare("SELECT date('now', 'localtime') AS d").get() as { d: string };
    const due = await app.inject({
      method: 'POST',
      url: `/api/employees/${empId}/contracts`,
      headers: auth,
      payload: { contract_type: 'unbefristet', valid_from: plannedFrom, weekly_hours: 20 },
    });
    const dueId = due.json().contract?.id as number;
    // Der Beginn ist erreicht: Die Vorversion endete gestern (so laege es nach
    // dem POST), keine Ueberschneidung, die die API nie herstellt.
    getDb().prepare('UPDATE contracts SET valid_from = ?, weekly_hours = 30 WHERE id = ?').run(todayLocal.d, dueId ?? -1);
    getDb()
      .prepare("UPDATE contracts SET valid_to = date(?, '-1 day') WHERE id = ?")
      .run(todayLocal.d, typedId);
    const typedTypeBefore = (getDb().prepare('SELECT employee_type FROM contracts WHERE id = ?').get(typedId) as {
      employee_type: string | null;
    }).employee_type;
    mirrorDueContracts();
    const stateOf = () =>
      getDb().prepare('SELECT mirror_pending, mirror_error FROM contracts WHERE id = ?').get(dueId ?? -1) as
        | { mirror_pending: number; mirror_error: string | null }
        | undefined;
    const blocked = stateOf();
    const fixed = await app.inject({
      method: 'PATCH',
      url: `/api/employees/${empId}`,
      headers: auth,
      payload: { employee_type: 'teilzeit' },
    });
    const typeOf = (cid: number) =>
      (getDb().prepare('SELECT employee_type FROM contracts WHERE id = ?').get(cid) as { employee_type: string | null })
        .employee_type;
    check(
      'Gescheiterte Uebernahme gilt sofort nach dem Speichern passender Stammdaten (Korrektur trifft die heute geltende)',
      due.statusCode === 201 &&
        blocked?.mirror_pending === 1 &&
        !!blocked.mirror_error &&
        fixed.statusCode === 200 &&
        fixed.json().employee.weekly_hours === 30 &&
        stateOf()?.mirror_pending === 0 &&
        typeOf(dueId) === 'teilzeit' &&
        typeOf(typedId) === typedTypeBefore,
      { due: due.json(), blocked, fixed: fixed.json(), after: stateOf(), due_type: typeOf(dueId), typed_type: typeOf(typedId) },
    );
    resetToTypedVersion(dueId);
  }

  // Beginn einer geplanten Version auf heute vorziehen: sofort ganz gespiegelt;
  // wieder in die Zukunft schieben: offen, und die Vorversion gilt wieder und
  // geht zurueck in die Akte (eine geplante Version erst zum Beginn).
  const todayLocal = getDb().prepare("SELECT date('now', 'localtime') AS d").get() as { d: string };
  // Stunden der verschobenen Version: sicher andere als die der Vorversion,
  // damit die Rueckspiegelung sichtbar ist (unabhaengig von frueheren Bloecken).
  const previousHours = (getDb().prepare('SELECT weekly_hours FROM contracts WHERE id = ?').get(typedId) as {
    weekly_hours: number | null;
  }).weekly_hours;
  const movingHours = previousHours === 16 ? 17 : 16;
  const moving = await app.inject({
    method: 'POST',
    url: `/api/employees/${empId}/contracts`,
    headers: auth,
    payload: { contract_type: 'unbefristet', valid_from: plannedFrom, weekly_hours: movingHours },
  });
  const movingId = moving.json().contract?.id as number;
  const pulled = await app.inject({ method: 'PATCH', url: `/api/contracts/${movingId}`, headers: auth, payload: { valid_from: todayLocal.d } });
  const pendingOf = () =>
    (getDb().prepare('SELECT mirror_pending FROM contracts WHERE id = ?').get(movingId ?? -1) as { mirror_pending: number } | undefined)
      ?.mirror_pending;
  const pulledHours = await hoursOf();
  const pulledPending = pendingOf();
  const pushed = await app.inject({ method: 'PATCH', url: `/api/contracts/${movingId}`, headers: auth, payload: { valid_from: plannedFrom } });
  const previous = getDb().prepare('SELECT weekly_hours, mirror_pending FROM contracts WHERE id = ?').get(typedId) as {
    weekly_hours: number | null;
    mirror_pending: number;
  };
  check(
    'Geplante Version vorgezogen: sofort gespiegelt; wieder verschoben: offen, Akte wieder mit der Vorversion',
    moving.statusCode === 201 &&
      pulled.statusCode === 200 &&
      pulledHours === movingHours &&
      pulledPending === 0 &&
      pushed.statusCode === 200 &&
      pendingOf() === 1 &&
      previous.weekly_hours !== null &&
      previous.mirror_pending === 0 &&
      (await hoursOf()) === previous.weekly_hours,
    { moving: moving.json(), pulled: pulled.json(), pulledHours, pulledPending, pushed: pushed.json(), pending: pendingOf(), previous, hours: await hoursOf() },
  );
  getDb().prepare('DELETE FROM contracts WHERE id = ?').run(movingId ?? -1);
  getDb().prepare('UPDATE contracts SET valid_to = NULL WHERE id = ?').run(typedId);

  // Altbestand (Migration 117): eine vor 116 angelegte, schon gespiegelte
  // geplante Version wird wieder offen, die Akte bekommt die Werte der
  // geltenden Version zurueck, mit updated_at und Protokolleintrag. Geprueft
  // mit dem TypeScript-Schritt der Migration (die Spalte steht schon).
  {
    const { employeesMigrations } = await import('../../db/migrations/100_employees.js');
    const backfill = employeesMigrations.find((m) => m.name === '117_contract_mirror_backfill')!;
    const legacyId = Number(
      getDb()
        .prepare(
          `INSERT INTO contracts (employee_id, contract_type, valid_from, weekly_hours, mirror_pending)
           VALUES (?, 'unbefristet', ?, 39, 0)`,
        )
        .run(empId, plannedFrom).lastInsertRowid,
    );
    getDb().prepare('UPDATE contracts SET valid_to = ? WHERE id = ?').run(
      new Date(Date.parse(`${plannedFrom}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10),
      typedId,
    );
    getDb().prepare("UPDATE employees SET weekly_hours = 39, updated_at = '2000-01-01 00:00:00' WHERE id = ?").run(empId);
    backfill.run!(getDb());
    const legacy = getDb().prepare('SELECT mirror_pending FROM contracts WHERE id = ?').get(legacyId) as { mirror_pending: number };
    const current = getDb().prepare('SELECT weekly_hours FROM contracts WHERE id = ?').get(typedId) as { weekly_hours: number };
    const stamp = getDb().prepare('SELECT updated_at FROM employees WHERE id = ?').get(empId) as { updated_at: string };
    const backfillAudit = getDb()
      .prepare("SELECT details FROM audit_log WHERE action = 'contract.mirror_backfill' AND entity_id = ? AND user_id IS NULL ORDER BY id DESC LIMIT 1")
      .get(empId) as { details: string } | undefined;
    check(
      'Altbestand geplanter Versionen: wieder offen, Akte mit den Werten der geltenden Version, Zeitstempel und Protokoll',
      legacy.mirror_pending === 1 &&
        (await hoursOf()) === current.weekly_hours &&
        stamp.updated_at !== '2000-01-01 00:00:00' &&
        JSON.parse(backfillAudit?.details ?? '{}').changed?.weekly_hours?.from === 39,
      { legacy, current, hours: await hoursOf(), stamp, backfillAudit },
    );
    getDb().prepare('DELETE FROM contracts WHERE id = ?').run(legacyId);
    getDb().prepare('UPDATE contracts SET valid_to = NULL WHERE id = ?').run(typedId);
  }

  // Arbeitswoche je Vertragsversion: Das Formular korrigiert die geltende
  // Version, eine neue Version spiegelt ihre Woche in die Akte; Migration 118
  // gibt der geltenden Version die Woche der Akte.
  {
    const weekOf = (cid: number) =>
      getDb().prepare('SELECT work_weekdays, work_days_per_week FROM contracts WHERE id = ?').get(cid) as {
        work_weekdays: string | null;
        work_days_per_week: number | null;
      };
    const formWeek = await app.inject({
      method: 'PATCH',
      url: `/api/employees/${empId}`,
      headers: auth,
      payload: { work_weekdays: '4,1,2,3' },
    });
    const synced = weekOf(typedId);
    // Nur die Zahl, passend nicht zu den festen Tagen: Wechsel auf flexibel,
    // kein widerspruechliches Paar in Version und Akte.
    const onlyCount = await app.inject({
      method: 'PATCH',
      url: `/api/contracts/${typedId}`,
      headers: auth,
      payload: { work_days_per_week: 2 },
    });
    const flexibleVersion = weekOf(typedId);
    const flexiblePerson = getDb().prepare('SELECT work_weekdays, work_days_per_week FROM employees WHERE id = ?').get(empId) as {
      work_weekdays: string | null;
      work_days_per_week: number | null;
    };
    check(
      'Arbeitswoche: nur die Zahl geaendert heisst flexibel, in Version und Akte gleich',
      onlyCount.statusCode === 200 &&
        flexibleVersion.work_weekdays === null &&
        flexibleVersion.work_days_per_week === 2 &&
        flexiblePerson.work_weekdays === null &&
        flexiblePerson.work_days_per_week === 2,
      { onlyCount: onlyCount.json(), flexibleVersion, flexiblePerson },
    );
    // Derselbe Weg ueber die Personalakte: Sie korrigiert die geltende Version mit.
    const personWeek = () =>
      getDb().prepare('SELECT work_weekdays, work_days_per_week FROM employees WHERE id = ?').get(empId) as {
        work_weekdays: string | null;
        work_days_per_week: number | null;
      };
    const patchPerson = (payload: Record<string, unknown>) =>
      app.inject({ method: 'PATCH', url: `/api/employees/${empId}`, headers: auth, payload });
    const fixedAgain = await patchPerson({ work_weekdays: '1,2,3' });
    const countOnly = await patchPerson({ work_days_per_week: 4 });
    const afterCount = { person: personWeek(), version: weekOf(typedId) };
    const fixedOnceMore = await patchPerson({ work_weekdays: '1,2,3' });
    const emptyCount = await patchPerson({ work_days_per_week: null });
    const afterEmpty = { person: personWeek(), version: weekOf(typedId) };
    check(
      'Arbeitswoche ueber die Akte: nur die Zahl heisst flexibel, leere Zahl heisst unbekannt, Version gleich',
      fixedAgain.statusCode === 200 &&
        fixedOnceMore.statusCode === 200 &&
        countOnly.statusCode === 200 &&
        afterCount.person.work_weekdays === null &&
        afterCount.person.work_days_per_week === 4 &&
        afterCount.version.work_weekdays === null &&
        afterCount.version.work_days_per_week === 4 &&
        emptyCount.statusCode === 200 &&
        afterEmpty.person.work_weekdays === null &&
        afterEmpty.person.work_days_per_week === null &&
        afterEmpty.version.work_weekdays === null &&
        afterEmpty.version.work_days_per_week === null,
      { fixedAgain: fixedAgain.statusCode, countOnly: countOnly.json(), afterCount, emptyCount: emptyCount.json(), afterEmpty },
    );
    const todayLocal = getDb().prepare("SELECT date('now', 'localtime') AS d").get() as { d: string };
    const newWeek = await app.inject({
      method: 'POST',
      url: `/api/employees/${empId}/contracts`,
      headers: auth,
      payload: { contract_type: 'unbefristet', valid_from: todayLocal.d, work_weekdays: '2,1' },
    });
    const newId = newWeek.json().contract?.id as number;
    const person = (await app.inject({ method: 'GET', url: `/api/employees/${empId}`, headers: auth })).json().employee;
    check(
      'Arbeitswoche je Vertragsversion: Formular korrigiert die geltende, neue Version spiegelt in die Akte',
      formWeek.statusCode === 200 &&
        synced.work_weekdays === '1,2,3,4' &&
        synced.work_days_per_week === 4 &&
        newWeek.statusCode === 201 &&
        newWeek.json().contract.work_weekdays === '1,2' &&
        person.work_weekdays === '1,2' &&
        person.work_days_per_week === 2,
      { formWeek: formWeek.json(), synced, newWeek: newWeek.json(), person: { w: person.work_weekdays, d: person.work_days_per_week } },
    );
    getDb().prepare('DELETE FROM contracts WHERE id = ?').run(newId ?? -1);
    getDb().prepare('UPDATE contracts SET valid_to = NULL, work_weekdays = NULL, work_days_per_week = NULL WHERE id = ?').run(typedId);
    const { employeesMigrations } = await import('../../db/migrations/100_employees.js');
    employeesMigrations.find((m) => m.name === '118_contract_work_schedule')!.run!(getDb());
    const backfilled = weekOf(typedId);
    check(
      'Migration 118: geltende Version bekommt die Arbeitswoche der Akte',
      backfilled.work_weekdays === '1,2' && backfilled.work_days_per_week === 2,
      backfilled,
    );
    getDb().prepare('UPDATE employees SET work_weekdays = NULL, work_days_per_week = NULL WHERE id = ?').run(empId);
    getDb().prepare('UPDATE contracts SET work_weekdays = NULL, work_days_per_week = NULL WHERE id = ?').run(typedId);
  }
  await app.inject({
    method: 'PATCH',
    url: `/api/employees/${empId}`,
    headers: auth,
    payload: { employee_type: 'teilzeit', weekly_hours: 30 },
  });
}
const dashboardDeadlines = await app.inject({ method: 'GET', url: '/api/dashboard', headers: auth });
check(
  'Dashboard liefert personnel_deadlines',
  Array.isArray(dashboardDeadlines.json().personnel_deadlines),
  dashboardDeadlines.json().personnel_deadlines,
);

// ---------- Schwerbehinderung: eigener Rechtebereich ----------
{
  const bcryptMod = (await import('bcryptjs')).default;
  const roleFor = (name: string, level: 'kein' | 'lesen' | 'bearbeiten') => {
    const roleId = Number(getDb().prepare('INSERT INTO admin_roles (name) VALUES (?)').run(name).lastInsertRowid);
    getDb()
      .prepare(
        `INSERT INTO admin_role_permissions (role_id, area, level) VALUES (?, 'personal', 'bearbeiten'), (?, 'schwerbehinderung', ?)`,
      )
      .run(roleId, roleId, level);
    return roleId;
  };
  const accountWith = async (email: string, roleId: number) => {
    getDb()
      .prepare("INSERT INTO users (email, name, password_hash, role, admin_role_id) VALUES (?, ?, ?, 'admin', ?)")
      .run(email, email, bcryptMod.hashSync('geheim123', 10), roleId);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'geheim123' } });
    return { authorization: `Bearer ${login.json().token as string}` };
  };
  const authNone = await accountWith('sb-kein@test.de', roleFor('SB kein', 'kein'));
  const authRead = await accountWith('sb-lesen@test.de', roleFor('SB lesen', 'lesen'));
  const authEdit = await accountWith('sb-bearbeiten@test.de', roleFor('SB bearbeiten', 'bearbeiten'));

  const setDegree = (headers: Record<string, string>, payload: Record<string, unknown>) =>
    app.inject({ method: 'PATCH', url: `/api/employees/${empId}`, headers, payload });
  const noneWrite = await setDegree(authNone, { disability_degree: 50 });
  check('Schwerbehinderung ohne Recht schreiben → 403', noneWrite.statusCode === 403, noneWrite.json());
  const readWrite = await setDegree(authRead, { disability_degree: 50 });
  check('Schwerbehinderung mit Lesen schreiben → 403', readWrite.statusCode === 403, readWrite.json());
  const editWrite = await setDegree(authEdit, { disability_degree: 50, disability_valid_until: '2028-12-31' });
  check(
    'Schwerbehinderung mit Bearbeiten schreiben → 200',
    editWrite.statusCode === 200 && editWrite.json().employee.disability_degree === 50,
    editWrite.json(),
  );
  const badDegree = await setDegree(authEdit, { disability_degree: 55 });
  check('Grad ausserhalb der Zehnerstufen → 400', badDegree.statusCode === 400, badDegree.json());

  const noneRead = await app.inject({ method: 'GET', url: `/api/employees/${empId}`, headers: authNone });
  check(
    'Ohne Recht: Felder fehlen in der Personalakte',
    noneRead.statusCode === 200 && !('disability_degree' in noneRead.json().employee) && !('disability_note' in noneRead.json().employee),
    Object.keys(noneRead.json().employee ?? {}),
  );
  const noneList = await app.inject({ method: 'GET', url: '/api/employees', headers: authNone });
  check(
    'Ohne Recht: Felder fehlen in der Liste',
    (noneList.json().employees as Record<string, unknown>[]).every((e) => !('disability_degree' in e)),
  );
  const readRead = await app.inject({ method: 'GET', url: `/api/employees/${empId}`, headers: authRead });
  check('Mit Lesen: Grad sichtbar', readRead.json().employee.disability_degree === 50, readRead.json().employee);
  // Ein Formular ohne das Recht speichert weiter: unveraenderte oder leere Felder gehen durch.
  const noneOther = await setDegree(authNone, { phone: '+49 30 123', disability_equal: 0 });
  check('Ohne Recht: andere Felder speichern weiter → 200', noneOther.statusCode === 200, noneOther.json());

  // Zusatzurlaub im Saldo: benannt nur mit dem Recht (Bereich Abwesenheit fehlt
  // den Rollen oben, deshalb der Vollzugriff als Gegenprobe). Er bemisst sich
  // an der Arbeitswoche, ohne sie gibt es keinen. Eigene Person ohne
  // Vertragsversionen: Die Woche kommt allein aus der Akte (Versionen der
  // Person oben tragen inzwischen festgehaltene Wochen).
  const year = new Date().getFullYear();
  const zora = Number(
    getDb()
      .prepare(
        `INSERT INTO employees (first_name, last_name, status, hire_date, annual_leave_days, employee_type, weekly_hours,
                                disability_degree)
         VALUES ('Zora', 'Zusatz', 'aktiv', '2020-01-01', 28, 'teilzeit', 30, 50)`,
      )
      .run().lastInsertRowid,
  );
  const balanceDetail = async () =>
    (await app.inject({ method: 'GET', url: `/api/absences/balance/${zora}/${year}`, headers: auth })).json().balance
      ?.entitlement_detail as { disability: number; statutory_known: boolean } | undefined;
  // Teilzeit ohne hinterlegte Woche: keine bekannte Woche, also kein Zusatzurlaub.
  const withoutWeek = await balanceDetail();
  getDb().prepare("UPDATE employees SET work_weekdays = '1,2,3,4,5', work_days_per_week = 5 WHERE id = ?").run(zora);
  const withWeek = await balanceDetail();
  getDb().prepare('DELETE FROM employees WHERE id = ?').run(zora);
  check(
    'Saldo mit Vollzugriff nennt den Zusatzurlaub, nur mit bekannter Arbeitswoche',
    withWeek?.disability === 5 && withoutWeek?.statutory_known === false && withoutWeek.disability === 0,
    { withWeek, withoutWeek },
  );
  await setDegree(authEdit, { disability_degree: null, disability_valid_until: null });
}

// ---------- Leitungsebene (Chief-HR) ----------
{
  const bcryptMod = (await import('bcryptjs')).default;
  const role = (name: string, leitung: 'kein' | 'lesen' | 'bearbeiten') => {
    const roleId = Number(getDb().prepare('INSERT INTO admin_roles (name) VALUES (?)').run(name).lastInsertRowid);
    getDb()
      .prepare(
        `INSERT INTO admin_role_permissions (role_id, area, level)
         VALUES (?, 'personal', 'bearbeiten'), (?, 'leitung', ?), (?, 'verguetung', 'bearbeiten')`,
      )
      .run(roleId, roleId, leitung, roleId);
    return roleId;
  };
  const login = async (email: string, roleId: number) => {
    getDb()
      .prepare("INSERT INTO users (email, name, password_hash, role, admin_role_id) VALUES (?, ?, ?, 'admin', ?)")
      .run(email, email, bcryptMod.hashSync('geheim123', 10), roleId);
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'geheim123' } });
    return { authorization: `Bearer ${res.json().token as string}` };
  };
  const hr = await login('hr-ohne-leitung@test.de', role('HR ohne Leitung', 'kein'));
  const chiefRead = await login('chief-lesen@test.de', role('Chief lesen', 'lesen'));
  const chief = await login('chief@test.de', role('Chief bearbeiten', 'bearbeiten'));

  const flagByHr = await app.inject({ method: 'PATCH', url: `/api/employees/${empId}`, headers: hr, payload: { executive: 1 } });
  check('Leitungsebene: Kennzeichen ohne Recht setzen → 403', flagByHr.statusCode === 403, flagByHr.json());
  const flag = await app.inject({ method: 'PATCH', url: `/api/employees/${empId}`, headers: chief, payload: { executive: 1 } });
  check('Leitungsebene: Kennzeichen mit Recht → 200', flag.statusCode === 200 && flag.json().employee.executive === 1, flag.json());

  const list = await app.inject({ method: 'GET', url: '/api/employees', headers: hr });
  const row = (list.json().employees as Record<string, unknown>[]).find((e) => e.id === empId);
  check(
    'Leitungsebene: Liste zeigt die Person gekuerzt',
    !!row && row.restricted === true && row.iban === null && row.last_name !== null && row.executive === 1,
    row,
  );
  const lite = await app.inject({ method: 'GET', url: '/api/employees?fields=lite', headers: hr });
  check('Leitungsebene: fields=lite unveraendert', (lite.json().employees as { id: number }[]).some((e) => e.id === empId));
  const iban = (getDb().prepare('SELECT iban FROM employees WHERE id = ?').get(empId) as { iban: string | null }).iban;
  if (iban) {
    const bySecret = await app.inject({ method: 'GET', url: `/api/employees?search=${encodeURIComponent(iban)}`, headers: hr });
    check(
      'Leitungsebene: Suche nach IBAN trifft ohne Recht nicht',
      !(bySecret.json().employees as { id: number }[]).some((e) => e.id === empId),
    );
  }
  const detail = await app.inject({ method: 'GET', url: `/api/employees/${empId}`, headers: hr });
  check('Leitungsebene: Akte gekuerzt statt 403', detail.statusCode === 200 && detail.json().employee.restricted === true, detail.json());
  // Eine heute faellige Version: Ein abgewiesener Request uebernimmt sie nicht.
  const dueForGate = Number(
    getDb()
      .prepare(
        `INSERT INTO contracts (employee_id, contract_type, valid_from, weekly_hours, mirror_pending)
         VALUES (?, 'unbefristet', date('now', 'localtime'), 21, 1)`,
      )
      .run(empId).lastInsertRowid,
  );
  const patchByHr = await app.inject({ method: 'PATCH', url: `/api/employees/${empId}`, headers: hr, payload: { phone: '+49 1' } });
  const pendingOf = () =>
    (getDb().prepare('SELECT mirror_pending FROM contracts WHERE id = ?').get(dueForGate) as { mirror_pending: number })
      .mirror_pending;
  const gatePending = pendingOf();
  // Sammelaenderung mit einer unbekannten ID: 404, auch fuer die bekannte nichts uebernommen.
  const bulkUnknown = await app.inject({
    method: 'POST',
    url: '/api/employees/bulk',
    headers: auth,
    payload: { ids: [empId, 999999], set: { status: 'aktiv' } },
  });
  const bulkPending = pendingOf();
  getDb().prepare('DELETE FROM contracts WHERE id = ?').run(dueForGate);
  check(
    'Leitungsebene: Aendern ohne Recht → 403, faellige Version bleibt offen',
    patchByHr.statusCode === 403 && gatePending === 1,
    { body: patchByHr.json(), gatePending },
  );
  check(
    'Sammelaenderung mit unbekannter ID → 404, faellige Version bleibt offen',
    bulkUnknown.statusCode === 404 && bulkPending === 1,
    { body: bulkUnknown.json(), bulkPending },
  );
  const unflagByHr = await app.inject({ method: 'PATCH', url: `/api/employees/${empId}`, headers: hr, payload: { executive: 0 } });
  check('Leitungsebene: Kennzeichen ohne Recht entfernen → 403', unflagByHr.statusCode === 403);
  const contracts = await app.inject({ method: 'GET', url: `/api/employees/${empId}/contracts`, headers: hr });
  check('Leitungsebene: Vertraege ohne Recht → 403', contracts.statusCode === 403);
  const docs = await app.inject({ method: 'GET', url: `/api/documents?employee_id=${empId}`, headers: hr });
  check('Leitungsebene: Dokumente ohne Recht ausgeblendet', (docs.json().documents as unknown[]).length === 0, docs.json());
  const salary = await app.inject({ method: 'GET', url: `/api/compensation/employees/${empId}/salary`, headers: hr });
  check('Leitungsebene: Verguetung ohne Recht → 403', salary.statusCode === 403);
  const salaries = await app.inject({ method: 'GET', url: '/api/compensation/salaries', headers: hr });
  check(
    'Leitungsebene: Gehaltsuebersicht ohne die Person',
    !(salaries.json().salaries as { employee_id: number }[]).some((s) => s.employee_id === empId),
  );
  const bulk = await app.inject({ method: 'POST', url: '/api/employees/bulk', headers: hr, payload: { ids: [empId], set: { weekly_hours: 30 } } });
  check('Leitungsebene: Massenbearbeitung ohne Recht → 403', bulk.statusCode === 403, bulk.json());
  getDb()
    .prepare("INSERT INTO employee_qualifications (employee_id, name) VALUES (?, 'Pilotenschein')")
    .run(empId);
  const qualsByHr = await app.inject({ method: 'GET', url: `/api/employees/${empId}/qualifications`, headers: hr });
  const equipByHr = await app.inject({ method: 'GET', url: `/api/employees/${empId}/equipment`, headers: hr });
  const qualsByChief = await app.inject({ method: 'GET', url: `/api/employees/${empId}/qualifications`, headers: chiefRead });
  check(
    'Leitungsebene: Qualifikationen und Arbeitsmittel ohne Recht → 403, mit Recht lesbar',
    qualsByHr.statusCode === 403 && equipByHr.statusCode === 403 && qualsByChief.json().qualifications?.length === 1,
    { hr: qualsByHr.statusCode, equip: equipByHr.statusCode, chief: qualsByChief.json() },
  );
  const qualIds = async (headers: Record<string, string>) =>
    ((await app.inject({ method: 'GET', url: '/api/employees?qualification=Pilotenschein', headers })).json()
      .employees as { id: number; qualifications: string | null }[]);
  const hrQual = await qualIds(hr);
  const chiefQual = await qualIds(chiefRead);
  const hrRow = ((await app.inject({ method: 'GET', url: '/api/employees', headers: hr })).json().employees as {
    id: number;
    qualifications: string | null;
  }[]).find((e) => e.id === empId);
  check(
    'Leitungsebene: Qualifikationsfilter und Spalte ohne Recht leer, mit Recht gefunden',
    !hrQual.some((e) => e.id === empId) &&
      chiefQual.some((e) => e.id === empId && e.qualifications === 'Pilotenschein') &&
      hrRow?.qualifications === null,
    { hrQual, chiefQual, hrRow },
  );
  const qualNames = async (headers: Record<string, string>) =>
    (await app.inject({ method: 'GET', url: '/api/employees/qualification-names', headers })).json().names as {
      name: string;
      count: number;
    }[];
  check(
    'Leitungsebene: Qualifikationsnamen ohne Recht ohne die der Leitungsperson',
    !(await qualNames(hr)).some((n) => n.name === 'Pilotenschein') &&
      (await qualNames(chiefRead)).some((n) => n.name === 'Pilotenschein' && n.count === 1),
  );
  getDb().prepare("DELETE FROM employee_qualifications WHERE employee_id = ? AND name = 'Pilotenschein'").run(empId);

  // Sortieren nach einem verborgenen Wert verraet ihn nicht: Ohne das Recht
  // steht die Person bei den leeren Werten, mit ihm an ihrem Platz.
  const otherId = (getDb().prepare('SELECT id FROM employees WHERE id != ? ORDER BY id LIMIT 1').get(empId) as { id: number }).id;
  const exitBackup = getDb()
    .prepare('SELECT id, exit_date FROM employees WHERE id IN (?, ?)')
    .all(empId, otherId) as { id: number; exit_date: string | null }[];
  getDb().prepare("UPDATE employees SET exit_date = '2000-01-31' WHERE id = ?").run(empId);
  getDb().prepare("UPDATE employees SET exit_date = '2030-01-31' WHERE id = ?").run(otherId);
  const sortedIds = async (headers: Record<string, string>) =>
    ((await app.inject({ method: 'GET', url: '/api/employees?sort=exit_date&dir=asc', headers })).json().employees as { id: number }[]).map(
      (e) => e.id,
    );
  const hrOrder = await sortedIds(hr);
  const chiefOrder = await sortedIds(chiefRead);
  check(
    'Leitungsebene: Sortierung nach verborgenem Austritt stellt die Person zu den leeren Werten',
    hrOrder.indexOf(empId) > hrOrder.indexOf(otherId) && chiefOrder.indexOf(empId) < chiefOrder.indexOf(otherId),
    { hrOrder, chiefOrder },
  );
  const restoreExit = getDb().prepare('UPDATE employees SET exit_date = ? WHERE id = ?');
  for (const r of exitBackup) restoreExit.run(r.exit_date, r.id);

  const readDetail = await app.inject({ method: 'GET', url: `/api/employees/${empId}`, headers: chiefRead });
  check('Leitungsebene: mit Lesen voll lesbar', readDetail.json().employee.restricted === undefined, readDetail.json());
  const readPatch = await app.inject({ method: 'PATCH', url: `/api/employees/${empId}`, headers: chiefRead, payload: { phone: '+49 2' } });
  check('Leitungsebene: mit Lesen nicht aenderbar → 403', readPatch.statusCode === 403);
  const editPatch = await app.inject({ method: 'PATCH', url: `/api/employees/${empId}`, headers: chief, payload: { phone: '+49 3' } });
  check('Leitungsebene: mit Bearbeiten aenderbar → 200', editPatch.statusCode === 200, editPatch.json());

  await app.inject({ method: 'PATCH', url: `/api/employees/${empId}`, headers: chief, payload: { executive: 0 } });
}

// ---------- Org-Baum ----------
const tree = await app.inject({ method: 'GET', url: '/api/org/tree', headers: auth });
const roots = tree.json().tree as {
  name: string;
  total_employee_count: number;
  children: { name: string; employee_count: number; teams: { name: string }[] }[];
}[];
const technik = roots.find((r) => r.name === 'Technik');
check(
  'Org-Baum verschachtelt mit Mitarbeiterzahlen',
  tree.statusCode === 200 &&
    technik?.children[0]?.name === 'Entwicklung' &&
    technik.children[0].employee_count === 1 &&
    technik.total_employee_count === 1 &&
    technik.children[0].teams[0]?.name === 'Backend-Team',
  roots,
);

// ---------- Personen-Organigramm ----------
// Erika leitet die Abteilung „Entwicklung", Tim steht ohne Vorgesetzten in
// derselben Abteilung, Frank ist Erikas gepflegter Vorgesetzter. Erwartet:
// Tim hängt ersatzweise an Erika (Abteilungsleitung), Erika am gepflegten
// Feld unter Frank, Frank ist Wurzel.
const frankId = freiberufler.json().employee.id as number;
await app.inject({
  method: 'PATCH',
  url: `/api/departments/${depBId}`,
  headers: auth,
  payload: { head_employee_id: empId },
});
await app.inject({
  method: 'PATCH',
  url: `/api/employees/${werkstudentId}`,
  headers: auth,
  payload: { department_id: depBId },
});
await app.inject({
  method: 'PATCH',
  url: `/api/employees/${empId}`,
  headers: auth,
  payload: { manager_id: frankId },
});
const chart = await app.inject({ method: 'GET', url: '/api/org/chart', headers: auth });
type ChartPerson = { id: number; parent_id: number | null; parent_source: string | null; photo_url: string | null };
const people = chart.json().people as ChartPerson[];
const byId = new Map(people.map((p) => [p.id, p]));
check(
  'Personen-Organigramm: gepflegte und abgeleitete Berichtslinie',
  chart.statusCode === 200 &&
    byId.get(empId)?.parent_id === frankId &&
    byId.get(empId)?.parent_source === 'manager' &&
    byId.get(werkstudentId)?.parent_id === empId &&
    byId.get(werkstudentId)?.parent_source === 'department_head' &&
    byId.get(frankId)?.parent_id === null &&
    people.every((p) => p.photo_url === null),
  people,
);

// Ring: Frank soll unter Tim hängen, Tim hängt (abgeleitet) unter Erika,
// Erika unter Frank. Der Server muss die Kette an einer Stelle kappen.
await app.inject({
  method: 'PATCH',
  url: `/api/employees/${frankId}`,
  headers: auth,
  payload: { manager_id: werkstudentId },
});
const ring = await app.inject({ method: 'GET', url: '/api/org/chart', headers: auth });
const ringPeople = ring.json().people as ChartPerson[];
const ringById = new Map(ringPeople.map((p) => [p.id, p]));
const reachesRoot = (id: number): boolean => {
  const seen = new Set<number>();
  let cursor: number | null = id;
  while (cursor !== null) {
    if (seen.has(cursor)) return false;
    seen.add(cursor);
    cursor = ringById.get(cursor)?.parent_id ?? null;
  }
  return true;
};
check(
  'Personen-Organigramm: Ring in manager_id wird aufgetrennt',
  ring.statusCode === 200 &&
    ringPeople.some((p) => p.parent_id === null) &&
    ringPeople.every((p) => reachesRoot(p.id)),
  ringPeople,
);

// ---------- Dokumente (Upload + FTS + Ablauf) ----------
const boundary = '----ohrganizeSmokeBoundary';
const filePart = (name: string, content: string, type = 'application/pdf') =>
  Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n${content}\r\n--${boundary}--\r\n`,
  );
const upload = await app.inject({
  method: 'POST',
  url: '/api/files',
  headers: { ...auth, 'content-type': `multipart/form-data; boundary=${boundary}` },
  payload: filePart('Arbeitsvertrag_Musterfrau.pdf', '%PDF-1.4 dummy'),
});
check('Datei-Upload über Core', upload.statusCode === 200, upload.json());
const fileId = upload.json().file.id as number;

const doc = await app.inject({
  method: 'POST',
  url: '/api/documents',
  headers: auth,
  payload: {
    employee_id: empId,
    file_id: fileId,
    category: 'vertrag',
    title: 'Arbeitsvertrag 2024',
    note: 'Original unterschrieben',
    expiry_date: isoInDays(10),
    reminder_days: 30,
  },
});
check('Dokument-Metadaten anlegen', doc.statusCode === 201, doc.json());
const docId = doc.json().document.id as number;

const ftsByName = await app.inject({ method: 'GET', url: '/api/documents?search=Musterfrau', headers: auth });
check(
  'FTS findet Dokument über Mitarbeiternamen',
  ftsByName.json().documents.some((d: { id: number }) => d.id === docId),
  ftsByName.json(),
);
const ftsByTitle = await app.inject({ method: 'GET', url: '/api/documents?search=arbeitsvertr', headers: auth });
check(
  'FTS Prefix-Suche über Titel',
  ftsByTitle.json().documents.some((d: { id: number }) => d.id === docId),
);

const expiring = await app.inject({ method: 'GET', url: '/api/documents/expiring', headers: auth });
check(
  'Ablaufende Dokumente (Ablauf in 10 Tagen, reminder 30 Tage)',
  expiring.json().documents.some((d: { id: number }) => d.id === docId),
  expiring.json(),
);
{
  // Ausgeschiedene: Akte nur noch aufbewahrt, nichts mehr „ablaufend“.
  const owner = (getDb().prepare('SELECT employee_id FROM documents WHERE id = ?').get(docId) as { employee_id: number }).employee_id;
  getDb().prepare("UPDATE employees SET status = 'ausgeschieden' WHERE id = ?").run(owner);
  const gone = await app.inject({ method: 'GET', url: '/api/documents/expiring', headers: auth });
  getDb().prepare("UPDATE employees SET status = 'aktiv' WHERE id = ?").run(owner);
  check(
    'Ablaufende Dokumente ohne Ausgeschiedene',
    !gone.json().documents.some((d: { id: number }) => d.id === docId),
    gone.json(),
  );

  // Dashboard: Geburtstag heute (Kopfzeile), nur aktive Personen.
  const { todayIso } = await import('../../core/dates.js');
  const born = `1990-${todayIso().slice(5)}`;
  const before = (getDb().prepare('SELECT birth_date FROM employees WHERE id = ?').get(owner) as { birth_date: string | null }).birth_date;
  getDb().prepare('UPDATE employees SET birth_date = ? WHERE id = ?').run(born === '1990-02-29' ? '1992-02-29' : born, owner);
  const dash = await app.inject({ method: 'GET', url: '/api/dashboard', headers: auth });
  getDb().prepare("UPDATE employees SET status = 'ausgeschieden' WHERE id = ?").run(owner);
  const dashGone = await app.inject({ method: 'GET', url: '/api/dashboard', headers: auth });
  getDb().prepare("UPDATE employees SET status = 'aktiv', birth_date = ? WHERE id = ?").run(before, owner);
  const ids = (res: typeof dash) => ((res.json().birthdays_today ?? []) as { id: number }[]).map((b) => b.id);
  check(
    'Dashboard: birthdays_today nennt heutige Geburtstage, ohne Ausgeschiedene',
    ids(dash).includes(owner) && !ids(dashGone).includes(owner),
    { today: dash.json().birthdays_today, gone: dashGone.json().birthdays_today },
  );
}

// Versionierung
const upload2 = await app.inject({
  method: 'POST',
  url: '/api/files',
  headers: { ...auth, 'content-type': `multipart/form-data; boundary=${boundary}` },
  payload: filePart('Arbeitsvertrag_Musterfrau_v2.pdf', '%PDF-1.4 dummy2'),
});
const doc2 = await app.inject({
  method: 'POST',
  url: '/api/documents',
  headers: auth,
  payload: {
    employee_id: empId,
    file_id: upload2.json().file.id,
    category: 'vertrag',
    title: 'Arbeitsvertrag 2024 (aktualisiert)',
    supersedes_id: docId,
  },
});
check('Neue Dokumentversion → version 2', doc2.json().document.version === 2, doc2.json());

const currentOnly = await app.inject({ method: 'GET', url: '/api/documents', headers: auth });
check(
  'Abgelöste Version standardmäßig ausgeblendet',
  !currentOnly.json().documents.some((d: { id: number }) => d.id === docId),
);

// Sichtbarkeit: Vorgabe 'portal'; ein Teil-Update ohne das Feld lässt sie in
// Ruhe; ein Wechsel gilt für die ganze Versionskette (das Portal listet auch
// abgelöste Versionen).
const doc2Id = doc2.json().document.id as number;
const visibilityOf = (id: number) =>
  (getDb().prepare('SELECT visibility FROM documents WHERE id = ?').get(id) as { visibility: string }).visibility;
check('Dokument ohne Angabe ist im Portal sichtbar', doc2.json().document.visibility === 'portal');
const titleOnly = await app.inject({
  method: 'PATCH',
  url: `/api/documents/${doc2Id}`,
  headers: auth,
  payload: { title: 'Arbeitsvertrag 2024 (v2)' },
});
check(
  'PATCH nur Titel lässt die Sichtbarkeit unangetastet',
  titleOnly.statusCode === 200 && titleOnly.json().document.visibility === 'portal',
  titleOnly.json(),
);
const toHr = await app.inject({
  method: 'PATCH',
  url: `/api/documents/${doc2Id}`,
  headers: auth,
  payload: { visibility: 'hr' },
});
check(
  'PATCH visibility=hr stellt aktuelle UND abgelöste Version um',
  toHr.statusCode === 200 && toHr.json().document.visibility === 'hr' && visibilityOf(docId) === 'hr',
  { v2: toHr.json().document.visibility, v1: visibilityOf(docId) },
);
const upload3 = await app.inject({
  method: 'POST',
  url: '/api/files',
  headers: { ...auth, 'content-type': `multipart/form-data; boundary=${boundary}` },
  payload: filePart('Arbeitsvertrag_Musterfrau_v3.pdf', '%PDF-1.4 dummy3'),
});
const doc3 = await app.inject({
  method: 'POST',
  url: '/api/documents',
  headers: auth,
  payload: {
    employee_id: empId,
    file_id: upload3.json().file.id,
    category: 'vertrag',
    title: 'Arbeitsvertrag 2025',
    supersedes_id: doc2Id,
    visibility: 'portal',
  },
});
check(
  'Neue Version mit visibility=portal zieht die Vorgänger nach',
  doc3.statusCode === 201 && visibilityOf(doc2Id) === 'portal' && visibilityOf(docId) === 'portal',
  { v3: doc3.json().document?.visibility, v2: visibilityOf(doc2Id), v1: visibilityOf(docId) },
);
const badVisibility = await app.inject({
  method: 'PATCH',
  url: `/api/documents/${doc2Id}`,
  headers: auth,
  payload: { visibility: 'geheim' },
});
check('Ungültige Sichtbarkeit → 400', badVisibility.statusCode === 400);

const badDoc = await app.inject({
  method: 'POST',
  url: '/api/documents',
  headers: auth,
  payload: { file_id: fileId, category: 'quatsch', title: 'X' },
});
check('Ungültige Dokument-Kategorie → 400', badDoc.statusCode === 400);

const bySource = await app.inject({ method: 'GET', url: '/api/documents?source=portal', headers: auth });
check('Herkunftsfilter source=portal liefert keine HR-Uploads', bySource.json().documents.length === 0);
const byHr = await app.inject({ method: 'GET', url: '/api/documents?source=hr', headers: auth });
check(
  'Herkunftsfilter source=hr liefert die HR-Uploads',
  byHr.json().documents.some((d: { id: number }) => d.id === doc3.json().document.id),
);
const badSource = await app.inject({ method: 'GET', url: '/api/documents?source=mail', headers: auth });
check('Ungültige Herkunft → 400', badSource.statusCode === 400);

// Blättern (Dokumentablage): mit limit eine Seite samt total und offset;
// ohne limit wie bisher alles (Personalakte). Filter wirken über alle Seiten.
{
  const docsGet = async (query: string) =>
    (await app.inject({ method: 'GET', url: `/api/documents?${query}`, headers: auth })).json();
  const all = await docsGet('include_superseded=true');
  const rows = all.documents as { id: number }[];
  check('Dokumente ohne limit: alle, ohne total', rows.length >= 3 && all.total === undefined, all);
  const p1 = await docsGet('include_superseded=true&limit=1');
  const p2 = await docsGet('include_superseded=true&limit=1&offset=1');
  check(
    'Dokumente limit/offset: Seiten in der Sortierung, total über alle Seiten',
    p1.total === rows.length && p1.offset === 0 && p1.documents[0]?.id === rows[0].id &&
      p2.offset === 1 && p2.documents[0]?.id === rows[1].id && p2.documents.length === 1,
    { p1, p2 },
  );
  const lastId = rows[rows.length - 1].id;
  const focused = await docsGet(`include_superseded=true&limit=1&focus_id=${lastId}`);
  check('Dokumente focus_id liefert die Seite des Dokuments', focused.offset === rows.length - 1 && focused.documents[0]?.id === lastId, focused);
  const current = await docsGet('limit=1');
  const searched = await docsGet('search=Musterfrau&include_superseded=true&limit=1');
  check(
    'Dokumente: Filter und Suche zählen über alle Seiten',
    current.total === currentOnly.json().documents.length &&
      searched.total === (await docsGet('search=Musterfrau&include_superseded=true')).documents.length,
    { current: current.total, searched: searched.total },
  );
}

// ---------- Massenbearbeitung ----------
const bulk = await app.inject({
  method: 'POST',
  url: '/api/employees/bulk',
  headers: auth,
  payload: { ids: [empId, werkstudentId], set: { location_id: locationId, status: 'aktiv' } },
});
check('Bulk-Update transaktional', bulk.statusCode === 200 && bulk.json().updated === 2, bulk.json());

const bulkBadField = await app.inject({
  method: 'POST',
  url: '/api/employees/bulk',
  headers: auth,
  payload: { ids: [empId], set: { first_name: 'Hack' } },
});
check('Bulk mit nicht freigegebenem Feld → 400', bulkBadField.statusCode === 400);

const bulkRule = await app.inject({
  method: 'POST',
  url: '/api/employees/bulk',
  headers: auth,
  payload: { ids: [werkstudentId], set: { weekly_hours: 30 } },
});
check('Bulk verletzt Werkstudenten-Limit → 400', bulkRule.statusCode === 400);

// Reiner Abteilungswechsel per Massenbearbeitung: Das Team der alten
// Abteilung wird geloest, statt den Vorgang abzubrechen.
const bulkMove = await app.inject({
  method: 'POST',
  url: '/api/employees/bulk',
  headers: auth,
  payload: { ids: [empId], set: { department_id: depCId } },
});
const movedTeam = (await app.inject({ method: 'GET', url: `/api/employees/${empId}`, headers: auth })).json().employee.team_id as number | null;
check('Bulk-Abteilungswechsel loest unpassendes Team', bulkMove.statusCode === 200 && bulkMove.json().teams_cleared === 1 && movedTeam === null, bulkMove.json());
const bulkBack = await app.inject({
  method: 'POST',
  url: '/api/employees/bulk',
  headers: auth,
  payload: { ids: [empId], set: { department_id: depBId, team_id: teamId } },
});
check('Bulk: Abteilung und Team gemeinsam zurueck', bulkBack.statusCode === 200 && bulkBack.json().teams_cleared === 0, bulkBack.json());

// ---------- CSV-Export ----------
const csv = await app.inject({ method: 'GET', url: '/api/employees/export.csv?status=aktiv', headers: auth });
const csvBody = csv.body;
check(
  'CSV-Export: BOM, Semikolon, Kopfzeile, Inhalt',
  csv.statusCode === 200 &&
    !!csv.headers['content-type']?.toString().includes('text/csv') &&
    csvBody.charCodeAt(0) === 0xfeff &&
    csvBody.includes('first_name;last_name') &&
    csvBody.includes('Erika;Musterfrau'),
  csvBody.slice(0, 120),
);

// ---------- Person löschen: Dateien folgen ----------
// Frank bekommt ein Foto, dazu ein Dokument; nach dem DELETE sind Profil,
// Dokumentzeile und beide files-Zeilen weg. Erikas Dateien bleiben.
const photoUpload = await app.inject({
  method: 'POST',
  url: '/api/files',
  headers: { ...auth, 'content-type': `multipart/form-data; boundary=${boundary}` },
  payload: filePart('frank.png', 'PNGDUMMY', 'image/png'),
});
const photoFileId = photoUpload.json().file.id as number;
const setPhoto = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${frankId}`,
  headers: auth,
  payload: { photo_file_id: photoFileId },
});
check('Eigener Bild-Upload als Foto → 200', setPhoto.statusCode === 200 && setPhoto.json().employee.photo_file_id === photoFileId, setPhoto.json());
const frankDocUpload = await app.inject({
  method: 'POST',
  url: '/api/files',
  headers: { ...auth, 'content-type': `multipart/form-data; boundary=${boundary}` },
  payload: filePart('frank_nachweis.pdf', '%PDF-1.4 frank'),
});
const frankDocFileId = frankDocUpload.json().file.id as number;
await app.inject({
  method: 'POST',
  url: '/api/documents',
  headers: auth,
  payload: { employee_id: frankId, file_id: frankDocFileId, category: 'sonstiges', title: 'Nachweis Frank' },
});
const removePhoto = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${frankId}`,
  headers: auth,
  payload: { photo_file_id: null },
});
check('PATCH photo_file_id = null löst das Foto', removePhoto.statusCode === 200 && removePhoto.json().employee.photo_file_id === null);
const fileExists = (id: number) => !!getDb().prepare('SELECT 1 FROM files WHERE id = ?').get(id);
check('Foto entfernt: die nirgends sonst verknüpfte Datei ist mit weg', !fileExists(photoFileId));
// Neues Foto für den folgenden Löschtest; ein Ersetzen räumt das alte ab.
const secondPhotoUpload = await app.inject({
  method: 'POST',
  url: '/api/files',
  headers: { ...auth, 'content-type': `multipart/form-data; boundary=${boundary}` },
  payload: filePart('frank2.png', 'PNGDUMMY2', 'image/png'),
});
const secondPhotoId = secondPhotoUpload.json().file.id as number;
await app.inject({ method: 'PATCH', url: `/api/employees/${frankId}`, headers: auth, payload: { photo_file_id: secondPhotoId } });
const thirdPhotoUpload = await app.inject({
  method: 'POST',
  url: '/api/files',
  headers: { ...auth, 'content-type': `multipart/form-data; boundary=${boundary}` },
  payload: filePart('frank3.png', 'PNGDUMMY3', 'image/png'),
});
const thirdPhotoId = thirdPhotoUpload.json().file.id as number;
await app.inject({ method: 'PATCH', url: `/api/employees/${frankId}`, headers: auth, payload: { photo_file_id: thirdPhotoId } });
check('Foto ersetzt: die alte Datei ist weg, die neue bleibt', !fileExists(secondPhotoId) && fileExists(thirdPhotoId));
const removedAudit = getDb()
  .prepare("SELECT details FROM audit_log WHERE entity = 'employee' AND entity_id = ? AND details LIKE '%removed_file%' ORDER BY id DESC LIMIT 1")
  .pluck()
  .get(frankId) as string | undefined;
check(
  'Foto ersetzt: der Audit-Eintrag nennt die entfernte Datei',
  !!removedAudit && JSON.parse(removedAudit).removed_file?.id === secondPhotoId && typeof JSON.parse(removedAudit).removed_file?.sha256 === 'string' && JSON.parse(removedAudit).removed_file?.name === undefined,
  removedAudit,
);
// Vorschaubild zum aktuellen Foto: Das Loeschen der Person nimmt es mit.
const uploadFileId = async (name: string, content: string, type: string) =>
  (
    await app.inject({
      method: 'POST',
      url: '/api/files',
      headers: { ...auth, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: filePart(name, content, type),
    })
  ).json().file.id as number;
const frankThumbId = await uploadFileId('frank3_vorschau.webp', 'WEBPDUMMY3', 'image/webp');
await app.inject({ method: 'PATCH', url: `/api/employees/${frankId}`, headers: auth, payload: { photo_thumb_file_id: frankThumbId } });
const delFrank = await app.inject({ method: 'DELETE', url: `/api/employees/${frankId}`, headers: auth });
check(
  'Person löschen entfernt Foto, Vorschaubild und Dokumentdatei, fremde Dateien bleiben',
  delFrank.statusCode === 204 &&
    !fileExists(thirdPhotoId) &&
    !fileExists(frankThumbId) &&
    !fileExists(frankDocFileId) &&
    fileExists(fileId),
  { photo: fileExists(thirdPhotoId), thumb: fileExists(frankThumbId), doc: fileExists(frankDocFileId), erika: fileExists(fileId) },
);

// ---------- Vorschaubild des Fotos ----------
// Original und Vorschaubild an Erika. Das Vorschaubild gehoert zum Bereich
// personal (FILE_REFERENCES), Listen signieren es mit stabiler URL, und ein
// neues Foto ohne Vorschaubild raeumt das alte ab.
const erikaPhotoId = await uploadFileId('erika.jpg', 'JPEGDUMMY', 'image/jpeg');
const erikaThumbId = await uploadFileId('erika_vorschau.webp', 'WEBPDUMMY', 'image/webp');
const withThumb = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${empId}`,
  headers: auth,
  payload: { photo_file_id: erikaPhotoId, photo_thumb_file_id: erikaThumbId },
});
check(
  'Vorschaubild: PATCH speichert photo_thumb_file_id neben dem Original',
  withThumb.statusCode === 200 &&
    withThumb.json().employee.photo_file_id === erikaPhotoId &&
    withThumb.json().employee.photo_thumb_file_id === erikaThumbId,
  withThumb.json(),
);
const thumbWithoutPhoto = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${werkstudentId}`,
  headers: auth,
  payload: { photo_thumb_file_id: erikaThumbId },
});
check('Vorschaubild ohne Foto → 400', thumbWithoutPhoto.statusCode === 400, thumbWithoutPhoto.json());

// Ohne Recht personal nicht signierbar. Fehlte der Eintrag in FILE_REFERENCES,
// gaelte die Datei als unverknuepfter eigener Upload und ginge durch (200).
const restrictedRoleId = Number(
  getDb().prepare("INSERT INTO admin_roles (name) VALUES ('Smoke ohne Personal')").run().lastInsertRowid,
);
getDb()
  .prepare("INSERT INTO admin_role_permissions (role_id, area, level) VALUES (?, 'kommunikation', 'lesen')")
  .run(restrictedRoleId);
getDb().prepare("UPDATE users SET admin_role_id = ? WHERE email = 'admin@ohrganize.de'").run(restrictedRoleId);
const thumbSignDenied = await app.inject({ method: 'POST', url: `/api/files/${erikaThumbId}/sign`, headers: auth });
getDb().prepare("UPDATE users SET admin_role_id = NULL WHERE email = 'admin@ohrganize.de'").run();
const thumbSign = await app.inject({ method: 'POST', url: `/api/files/${erikaThumbId}/sign`, headers: auth });
check(
  'Vorschaubild gehoert zum Bereich personal (ohne das Recht 403, mit 200)',
  thumbSignDenied.statusCode === 403 && thumbSign.statusCode === 200,
  { denied: thumbSignDenied.statusCode, allowed: thumbSign.statusCode },
);

// Zwei Listenabrufe kurz hintereinander: dieselbe Foto-URL. Faellt der Abruf
// genau auf eine Fenstergrenze, liegt die zweite ein Fenster spaeter.
const chartPhotoUrl = async () =>
  ((await app.inject({ method: 'GET', url: '/api/org/chart', headers: auth })).json().people as ChartPerson[]).find(
    (p) => p.id === empId,
  )?.photo_url ?? null;
const expiresOf = (url: string | null) => Number(new URL(url ?? '/', 'http://smoke').searchParams.get('expires'));
const firstUrl = await chartPhotoUrl();
const secondUrl = await chartPhotoUrl();
check(
  'Organigramm signiert das Vorschaubild',
  !!firstUrl && firstUrl.startsWith(`/api/files/${erikaThumbId}/download?`),
  firstUrl,
);
const chartOriginals = await app.inject({ method: 'GET', url: '/api/org/chart/originals', headers: auth });
const originalUrl = (chartOriginals.json().originals as Record<string, string> | undefined)?.[String(empId)] ?? null;
const originalDownload = await app.inject({ method: 'GET', url: originalUrl ?? '/' });
const auditSignsBefore = (getDb().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'file.sign'").get() as { n: number }).n;
check(
  'Originale des Organigramms auf Anforderung signiert (kein Selbstsignieren je Karte)',
  chartOriginals.statusCode === 200 &&
    !!originalUrl &&
    originalUrl.startsWith(`/api/files/${erikaPhotoId}/download?`) &&
    originalDownload.statusCode === 200 &&
    originalDownload.body === 'JPEGDUMMY',
  { status: chartOriginals.statusCode, url: originalUrl, download: originalDownload.statusCode },
);
check(
  'Organigramm selbst trägt keine Original-Links mehr',
  !((await app.inject({ method: 'GET', url: '/api/org/chart', headers: auth })).json().people as object[]).some(
    (p) => 'photo_original_url' in p,
  ) &&
    (getDb().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'file.sign'").get() as { n: number }).n === auditSignsBefore,
);
check(
  'Zwei Listenabrufe liefern dieselbe Foto-URL',
  firstUrl === secondUrl || expiresOf(secondUrl) - expiresOf(firstUrl) === 600_000,
  { firstUrl, secondUrl },
);
const validFor = expiresOf(firstUrl) - Date.now();
check(
  'Fotolink endet am Fensterende: mindestens rund 60 s, hoechstens rund elf Minuten',
  expiresOf(firstUrl) % 600_000 === 0 && validFor > 50_000 && validFor <= 660_000,
  { expires: expiresOf(firstUrl), validFor },
);
const thumbDownload = await app.inject({ method: 'GET', url: firstUrl ?? '/' });
check(
  'Fotolink laedt das Vorschaubild, weiter mit Cache-Control no-store',
  thumbDownload.statusCode === 200 &&
    thumbDownload.body === 'WEBPDUMMY' &&
    String(thumbDownload.headers['cache-control']).includes('no-store'),
  { status: thumbDownload.statusCode, cache: thumbDownload.headers['cache-control'] },
);
const directoryUrl = async () =>
  ((await app.inject({ method: 'GET', url: '/api/communication/directory', headers: auth })).json().employees as {
    id: number;
    photo_url?: string | null;
  }[]).find((e) => e.id === empId)?.photo_url ?? null;
const directoryFirst = await directoryUrl();
const directorySecond = await directoryUrl();
check(
  'Verzeichnis: Vorschaubild mit derselben URL bei zwei Abrufen',
  !!directoryFirst &&
    directoryFirst.startsWith(`/api/files/${erikaThumbId}/download?`) &&
    (directoryFirst === directorySecond || expiresOf(directorySecond) - expiresOf(directoryFirst) === 600_000),
  { directoryFirst, directorySecond },
);

// Neues Foto ohne Vorschaubild: Das alte Vorschaubild faellt weg, die Liste
// zeigt das Original.
const erikaNewPhotoId = await uploadFileId('erika_neu.jpg', 'JPEGDUMMY2', 'image/jpeg');
const replacedWithoutThumb = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${empId}`,
  headers: auth,
  payload: { photo_file_id: erikaNewPhotoId },
});
check(
  'Foto ersetzt ohne Vorschaubild: altes Foto und altes Vorschaubild sind weg, photo_thumb_file_id ist null',
  replacedWithoutThumb.statusCode === 200 &&
    replacedWithoutThumb.json().employee.photo_thumb_file_id === null &&
    !fileExists(erikaPhotoId) &&
    !fileExists(erikaThumbId) &&
    fileExists(erikaNewPhotoId),
  replacedWithoutThumb.json(),
);
const thumbAudit = getDb()
  .prepare("SELECT details FROM audit_log WHERE entity = 'employee' AND entity_id = ? ORDER BY id DESC LIMIT 1")
  .pluck()
  .get(empId) as string | undefined;
check(
  'Foto ersetzt: der Audit-Eintrag nennt das entfernte Vorschaubild',
  !!thumbAudit && JSON.parse(thumbAudit).removed_thumb_file?.id === erikaThumbId,
  thumbAudit,
);
const fallbackUrl = await chartPhotoUrl();
check(
  'Ohne Vorschaubild signiert die Liste das Original',
  !!fallbackUrl && fallbackUrl.startsWith(`/api/files/${erikaNewPhotoId}/download?`),
  fallbackUrl,
);

// ---------- Audit in derselben Transaktion ----------
// Ein TEMP-Trigger auf derselben Verbindung, über die auch die Routen
// schreiben, weist jeden Audit-Eintrag ab: Die Anfrage scheitert (5xx), und
// von der fachlichen Änderung bleibt nichts stehen. Dateien räumen die Routen
// erst nach dem Commit ab, also bleiben auch files-Zeile und Blob.
{
  const { config } = await import('../../config.js');
  async function withBrokenAudit<T>(fn: () => Promise<T>): Promise<T> {
    getDb().exec(
      "CREATE TEMP TRIGGER audit_kaputt BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT, 'audit kaputt'); END;",
    );
    try {
      return await fn();
    } finally {
      getDb().exec('DROP TRIGGER IF EXISTS audit_kaputt');
    }
  }
  const countOf = (table: string) => (getDb().prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  const blobExists = (id: number) => {
    const row = getDb().prepare('SELECT stored_name FROM files WHERE id = ?').get(id) as { stored_name: string } | undefined;
    return !!row && fs.existsSync(path.join(config.storageDir, row.stored_name));
  };

  const departmentsBefore = countOf('departments');
  const brokenDep = await withBrokenAudit(() =>
    app.inject({ method: 'POST', url: '/api/departments', headers: auth, payload: { name: 'Audit-Probe' } }),
  );
  check(
    'Audit kaputt: Abteilung anlegen scheitert (5xx), keine Zeile',
    brokenDep.statusCode >= 500 && countOf('departments') === departmentsBefore,
    { status: brokenDep.statusCode },
  );

  const erikaBefore = getDb().prepare('SELECT job_title, updated_at FROM employees WHERE id = ?').get(empId);
  const brokenPatch = await withBrokenAudit(() =>
    app.inject({ method: 'PATCH', url: `/api/employees/${empId}`, headers: auth, payload: { job_title: 'Audit-Probe' } }),
  );
  check(
    'Audit kaputt: Person ändern scheitert (5xx), Akte unverändert',
    brokenPatch.statusCode >= 500 &&
      JSON.stringify(getDb().prepare('SELECT job_title, updated_at FROM employees WHERE id = ?').get(empId)) ===
        JSON.stringify(erikaBefore),
    { status: brokenPatch.statusCode },
  );

  // Gerda mit Foto und Dokument: Weder das Dokument noch die Person
  // verschwinden, solange das Audit scheitert, und ihre Dateien bleiben samt
  // Blob. Danach gelingt das Löschen und zählt beide Dateien.
  const gerda = await app.inject({
    method: 'POST',
    url: '/api/employees',
    headers: auth,
    payload: { first_name: 'Gerda', last_name: 'Probe', employee_type: 'freiberufler' },
  });
  const gerdaId = gerda.json().employee.id as number;
  const gerdaPhotoId = await uploadFileId('gerda.png', 'PNGGERDA', 'image/png');
  const gerdaDocFileId = await uploadFileId('gerda.pdf', '%PDF-1.4 gerda', 'application/pdf');
  await app.inject({ method: 'PATCH', url: `/api/employees/${gerdaId}`, headers: auth, payload: { photo_file_id: gerdaPhotoId } });
  const gerdaDoc = await app.inject({
    method: 'POST',
    url: '/api/documents',
    headers: auth,
    payload: { employee_id: gerdaId, file_id: gerdaDocFileId, category: 'sonstiges', title: 'Nachweis Gerda' },
  });
  const gerdaDocId = gerdaDoc.json().document.id as number;
  const brokenDocDelete = await withBrokenAudit(() =>
    app.inject({ method: 'DELETE', url: `/api/documents/${gerdaDocId}`, headers: auth }),
  );
  check(
    'Audit kaputt: Dokument löschen scheitert (5xx), Zeile, Datei und Blob bleiben',
    gerda.statusCode === 201 &&
      gerdaDoc.statusCode === 201 &&
      brokenDocDelete.statusCode >= 500 &&
      !!getDb().prepare('SELECT id FROM documents WHERE id = ?').get(gerdaDocId) &&
      blobExists(gerdaDocFileId),
    { status: brokenDocDelete.statusCode },
  );
  const brokenDelete = await withBrokenAudit(() =>
    app.inject({ method: 'DELETE', url: `/api/employees/${gerdaId}`, headers: auth }),
  );
  check(
    'Audit kaputt: Person löschen scheitert (5xx), Profil, Dokument, Dateien und Blobs bleiben',
    brokenDelete.statusCode >= 500 &&
      !!getDb().prepare('SELECT id FROM employees WHERE id = ?').get(gerdaId) &&
      !!getDb().prepare('SELECT id FROM documents WHERE id = ?').get(gerdaDocId) &&
      blobExists(gerdaPhotoId) &&
      blobExists(gerdaDocFileId),
    { status: brokenDelete.statusCode },
  );
  const healedDelete = await app.inject({ method: 'DELETE', url: `/api/employees/${gerdaId}`, headers: auth });
  const deleteAudit = getDb()
    .prepare("SELECT details FROM audit_log WHERE entity = 'employee' AND entity_id = ? AND action = 'delete'")
    .pluck()
    .get(gerdaId) as string | undefined;
  check(
    'Audit heil: Person löschen gelingt, Dateien weg, Eintrag zählt sie',
    healedDelete.statusCode === 204 &&
      !fileExists(gerdaPhotoId) &&
      !fileExists(gerdaDocFileId) &&
      JSON.parse(deleteAudit ?? '{}').files_deleted === 2 &&
      JSON.parse(deleteAudit ?? '{}').files_kept === 0,
    { status: healedDelete.statusCode, deleteAudit },
  );

  // Der Audit-Eintrag sagt vor dem Commit, ob das Aufräumen danach die Datei
  // entfernt: Eine Datei an zwei Dokumenten bleibt beim ersten Löschen
  // (file_deleted false) und geht erst mit dem zweiten.
  const sharedFileId = await uploadFileId('geteilt.pdf', '%PDF-1.4 geteilt', 'application/pdf');
  const sharedDocs = [];
  for (const title of ['Geteilt A', 'Geteilt B']) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/documents',
      headers: auth,
      payload: { employee_id: empId, file_id: sharedFileId, category: 'sonstiges', title },
    });
    sharedDocs.push(res.json().document.id as number);
  }
  const fileDeletedOf = async (docId: number) => {
    await app.inject({ method: 'DELETE', url: `/api/documents/${docId}`, headers: auth });
    const details = getDb()
      .prepare("SELECT details FROM audit_log WHERE entity = 'document' AND entity_id = ? AND action = 'delete'")
      .pluck()
      .get(docId) as string | undefined;
    return JSON.parse(details ?? '{}').file_deleted as boolean | undefined;
  };
  const firstDeleted = await fileDeletedOf(sharedDocs[0]);
  const keptAfterFirst = blobExists(sharedFileId);
  const secondDeleted = await fileDeletedOf(sharedDocs[1]);
  check(
    'Dokument löschen: file_deleted folgt dem Aufräumen nach dem Commit (geteilte Datei erst beim zweiten)',
    firstDeleted === false && keptAfterFirst && secondDeleted === true && !fileExists(sharedFileId),
    { firstDeleted, keptAfterFirst, secondDeleted },
  );
}

// ---------- Foto: nur eigene, unverknuepfte Bilder ----------
// Listen signieren Fotos fuer alle, die die Person sehen (signPhotoUrl). Eine
// beliebige Datei-ID als Foto verteilte sonst fremde Dateien, etwa eine
// Ausweiskopie aus der Dokumentablage oder eine Entgeltbescheinigung.
type PhotoError = { error?: { message?: string; details?: { field?: string } } };
const NOT_USABLE = 'Diese Datei lässt sich nicht als Foto verwenden.';
const rejectedAs = (res: { statusCode: number; json: () => unknown }, field: string, message: string) => {
  const err = (res.json() as PhotoError).error;
  return res.statusCode === 400 && err?.details?.field === field && !!err.message?.startsWith(message);
};
const photoOf = (id: number) =>
  getDb().prepare('SELECT photo_file_id, photo_thumb_file_id FROM employees WHERE id = ?').get(id) as {
    photo_file_id: number | null;
    photo_thumb_file_id: number | null;
  };

const idScanId = await uploadFileId('Ausweiskopie_Musterfrau.jpg', 'JPEGSCAN', 'image/jpeg');
const idScanDoc = await app.inject({
  method: 'POST',
  url: '/api/documents',
  headers: auth,
  payload: { employee_id: empId, file_id: idScanId, category: 'sonstiges', title: 'Ausweiskopie' },
});
check('Ausweiskopie (Bild) in der Dokumentablage', idScanDoc.statusCode === 201, idScanDoc.json());
const docAsPhoto = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${werkstudentId}`,
  headers: auth,
  payload: { photo_file_id: idScanId },
});
check(
  'Bild aus der Dokumentablage als Foto → 400, das Profil bleibt ohne Foto',
  rejectedAs(docAsPhoto, 'photo_file_id', NOT_USABLE) && photoOf(werkstudentId).photo_file_id === null,
  docAsPhoto.json(),
);

const certScanId = await uploadFileId('Entgeltbescheinigung_Musterfrau.png', 'PNGCERT', 'image/png');
getDb()
  .prepare("INSERT INTO certificates (employee_id, kind, period, file_id, status) VALUES (?, 'entgeltbescheinigung_108', '2026', ?, 'erstellt')")
  .run([empId, certScanId]);
const photoForCert = await uploadFileId('werkstudent.jpg', 'JPEGWS', 'image/jpeg');
const certAsThumb = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${werkstudentId}`,
  headers: auth,
  payload: { photo_file_id: photoForCert, photo_thumb_file_id: certScanId },
});
check(
  'Bescheinigung als Vorschaubild → 400, auch das Foto daneben wird nicht gespeichert',
  rejectedAs(certAsThumb, 'photo_thumb_file_id', NOT_USABLE) && photoOf(werkstudentId).photo_file_id === null,
  certAsThumb.json(),
);

const otherPhoto = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${werkstudentId}`,
  headers: auth,
  payload: { photo_file_id: erikaNewPhotoId },
});
check('Foto einer anderen Person → 400', rejectedAs(otherPhoto, 'photo_file_id', NOT_USABLE), otherPhoto.json());

const pdfId = await uploadFileId('Lebenslauf.pdf', '%PDF-1.4 cv', 'application/pdf');
const pdfAsPhoto = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${werkstudentId}`,
  headers: auth,
  payload: { photo_file_id: pdfId },
});
check(
  'Eigener Upload, aber kein Bild → 400 mit Hinweis auf Bilddateien',
  rejectedAs(pdfAsPhoto, 'photo_file_id', 'Als Foto sind nur Bilddateien möglich'),
  pdfAsPhoto.json(),
);

// Unverknuepftes Bild, aber nicht von diesem Konto hochgeladen (NULL: vom
// Server erzeugt oder Konto geloescht): ein fremder, laufender Upload.
const foreignId = await uploadFileId('fremd.jpg', 'JPEGFOREIGN', 'image/jpeg');
getDb().prepare('UPDATE files SET uploaded_by = NULL WHERE id = ?').run(foreignId);
const foreignAsPhoto = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${werkstudentId}`,
  headers: auth,
  payload: { photo_file_id: foreignId },
});
check('Fremder Upload als Foto → 400', rejectedAs(foreignAsPhoto, 'photo_file_id', NOT_USABLE), foreignAsPhoto.json());

const unknownAsPhoto = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${werkstudentId}`,
  headers: auth,
  payload: { photo_file_id: 999_999 },
});
check('Unbekannte Datei-ID als Foto → 400 statt Fremdschluesselfehler', rejectedAs(unknownAsPhoto, 'photo_file_id', NOT_USABLE), unknownAsPhoto.json());

const docAsPhotoOnCreate = await app.inject({
  method: 'POST',
  url: '/api/employees',
  headers: auth,
  payload: { first_name: 'Fiona', last_name: 'Foto', employee_type: 'freiberufler', photo_file_id: idScanId },
});
check('POST mit Bild aus der Dokumentablage als Foto → 400', rejectedAs(docAsPhotoOnCreate, 'photo_file_id', NOT_USABLE), docAsPhotoOnCreate.json());
const createWithPhoto = await app.inject({
  method: 'POST',
  url: '/api/employees',
  headers: auth,
  payload: { first_name: 'Fiona', last_name: 'Foto', employee_type: 'freiberufler', photo_file_id: photoForCert },
});
check(
  'POST mit eigenem Bild-Upload als Foto → 201',
  createWithPhoto.statusCode === 201 && createWithPhoto.json().employee.photo_file_id === photoForCert,
  createWithPhoto.json(),
);

// Unveraenderte IDs: Das Formular schickt das bestehende Foto beim Speichern
// mit. Es zaehlt nicht als neu, auch wenn ein anderes Konto es hochgeladen hat
// und es schon verknuepft ist (an dieser Person).
const erikaThumbAgainId = await uploadFileId('erika_neu_vorschau.webp', 'WEBPDUMMY2', 'image/webp');
const addThumb = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${empId}`,
  headers: auth,
  payload: { photo_thumb_file_id: erikaThumbAgainId },
});
check('Vorschaubild zum bestehenden Foto ergaenzen → 200', addThumb.statusCode === 200, addThumb.json());
getDb().prepare('UPDATE files SET uploaded_by = NULL WHERE id IN (?, ?)').run([erikaNewPhotoId, erikaThumbAgainId]);
const resave = await app.inject({
  method: 'PATCH',
  url: `/api/employees/${empId}`,
  headers: auth,
  payload: { photo_file_id: erikaNewPhotoId, photo_thumb_file_id: erikaThumbAgainId, phone: '+49 89 123' },
});
check(
  'Erneutes Speichern mit unveraenderten Foto-IDs → 200',
  resave.statusCode === 200 &&
    resave.json().employee.photo_file_id === erikaNewPhotoId &&
    resave.json().employee.photo_thumb_file_id === erikaThumbAgainId &&
    resave.json().employee.phone === '+49 89 123',
  resave.json(),
);

// ---------- Verknuepfen nur, was das Konto lesen darf ----------
// Eine Rolle mit personal, kommunikation und recruiting, aber ohne
// verguetung, haengt eine Entgeltbescheinigung an Dokument, Vertrag,
// Ankuendigung und Bewerberfoto: 403 (sonst laege die Datei danach auch im
// eigenen Bereich und waere signierbar). Eigene Uploads, eine lesbare Datei
// an einem zweiten Dokument und erneutes Speichern bleiben erlaubt.
{
  const salaryCertId = await uploadFileId('Entgeltbescheinigung_2026.pdf', '%PDF-1.4 entgelt', 'application/pdf');
  getDb()
    .prepare("INSERT INTO certificates (employee_id, kind, period, file_id, status) VALUES (?, 'entgeltbescheinigung_108', '2026', ?, 'erstellt')")
    .run([empId, salaryCertId]);
  const sharedDocFileId = await uploadFileId('Hausordnung.pdf', '%PDF-1.4 hausordnung', 'application/pdf');
  const firstShared = await app.inject({
    method: 'POST',
    url: '/api/documents',
    headers: auth,
    payload: { employee_id: werkstudentId, file_id: sharedDocFileId, category: 'sonstiges', title: 'Hausordnung' },
  });
  check('Dokument mit eigener Datei (volle Rechte) → 201', firstShared.statusCode === 201, firstShared.json());

  // Datensaetze fuer die uebrigen Verknuepfungsrouten, angelegt mit vollen
  // Rechten: Krankmeldung, Trainingsanmeldung, Vorlage, aktueller Vertrag,
  // Stelle.
  const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: auth, payload: payload as object });
  const sickNote = await post('/api/absences/sick-notes', { employee_id: empId, date_from: '2031-03-03', date_to: '2031-03-05' });
  const training = await post('/api/performance/trainings', { title: 'Erste Hilfe' });
  const registration = await post('/api/performance/training-registrations', {
    training_id: training.json().training?.id,
    employee_id: empId,
  });
  const template = await post('/api/admin/templates', {
    file_id: await uploadFileId('Musterschreiben.pdf', '%PDF-1.4 muster', 'application/pdf'),
    category: 'schreiben',
    title: 'Musterschreiben',
  });
  const freelancerId = createWithPhoto.json().employee.id as number;
  const contract = await post(`/api/employees/${freelancerId}/contracts`, { contract_type: 'werkvertrag', valid_from: isoInDays(-1) });
  const posting = await post('/api/recruiting/postings', { title: 'Probestelle', employment_type: 'vollzeit', seats: 1 });
  check(
    'Vorbereitung: Krankmeldung, Training, Anmeldung, Vorlage, Vertrag und Stelle angelegt',
    [sickNote, training, registration, template, contract, posting].every((r) => r.statusCode === 201),
    [sickNote, training, registration, template, contract, posting].map((r) => [r.statusCode, r.statusCode === 201 ? '' : r.json()]),
  );
  const sickNoteId = sickNote.json().sick_note?.id as number;
  const registrationId = registration.json().registration?.id as number;
  const templateId = template.json().template?.id as number;
  const contractId = contract.json().contract?.id as number;
  const postingId = posting.json().posting?.id as number;

  const linkRoleId = Number(
    getDb().prepare("INSERT INTO admin_roles (name) VALUES ('Smoke ohne Verguetung')").run().lastInsertRowid,
  );
  const grant = getDb().prepare("INSERT INTO admin_role_permissions (role_id, area, level) VALUES (?, ?, 'bearbeiten')");
  for (const area of ['personal', 'kommunikation', 'recruiting', 'abwesenheit', 'leistung', 'verwaltung']) {
    grant.run([linkRoleId, area]);
  }
  // 403 aus assertMayLinkFiles, nicht aus der Bereichspruefung der Route.
  const linkDenied = (res: { statusCode: number; json: () => unknown }) =>
    res.statusCode === 403 &&
    (res.json() as { error?: { message?: string } }).error?.message === 'Für diese Datei haben Sie keine Berechtigung.';
  getDb().prepare("UPDATE users SET admin_role_id = ? WHERE email = 'admin@ohrganize.de'").run(linkRoleId);
  try {
    const documentCount = () => (getDb().prepare('SELECT COUNT(*) AS n FROM documents').get() as { n: number }).n;
    const docsBefore = documentCount();
    const certAsDoc = await app.inject({
      method: 'POST',
      url: '/api/documents',
      headers: auth,
      payload: { employee_id: empId, file_id: salaryCertId, category: 'sonstiges', title: 'Kopie', visibility: 'portal' },
    });
    check(
      'Ohne verguetung: Entgeltbescheinigung als Dokument → 403, keine Zeile',
      linkDenied(certAsDoc) && documentCount() === docsBefore,
      certAsDoc.json(),
    );
    const certSignDenied = await app.inject({ method: 'POST', url: `/api/files/${salaryCertId}/sign`, headers: auth });
    check('Ohne verguetung: die Bescheinigung bleibt nicht signierbar', certSignDenied.statusCode === 403);

    const ownDocFileId = await uploadFileId('Nachweis_eigen.pdf', '%PDF-1.4 eigen', 'application/pdf');
    const ownDoc = await app.inject({
      method: 'POST',
      url: '/api/documents',
      headers: auth,
      payload: { employee_id: empId, file_id: ownDocFileId, category: 'sonstiges', title: 'Eigener Nachweis' },
    });
    check('Ohne verguetung: eigener Upload als Dokument → 201', ownDoc.statusCode === 201, ownDoc.json());
    const secondShared = await app.inject({
      method: 'POST',
      url: '/api/documents',
      headers: auth,
      payload: { employee_id: empId, file_id: sharedDocFileId, category: 'sonstiges', title: 'Hausordnung' },
    });
    check(
      'Lesbare Datei eines anderen Dokuments an ein zweites Dokument → 201',
      secondShared.statusCode === 201,
      secondShared.json(),
    );

    const certAsContract = await app.inject({
      method: 'POST',
      url: `/api/employees/${empId}/contracts`,
      headers: auth,
      payload: { contract_type: 'unbefristet', valid_from: '2030-01-01', document_file_id: salaryCertId },
    });
    check('Ohne verguetung: Entgeltbescheinigung als Vertragsdokument → 403', linkDenied(certAsContract), certAsContract.json());

    const announcement = (attachmentIds: number[]) => ({
      title: 'Anhangprobe',
      body: 'Probe',
      audience_type: 'alle',
      audience_id: null,
      publish_at: isoInDays(0),
      expires_at: null,
      requires_ack: false,
      attachment_file_ids: attachmentIds,
    });
    const certAsAttachment = await app.inject({
      method: 'POST',
      url: '/api/communication/announcements',
      headers: auth,
      payload: announcement([salaryCertId]),
    });
    check('Ohne verguetung: Entgeltbescheinigung als Ankuendigungsanhang → 403', linkDenied(certAsAttachment), certAsAttachment.json());
    const ownAttachmentId = await uploadFileId('Aushang.pdf', '%PDF-1.4 aushang', 'application/pdf');
    const withOwnAttachment = await app.inject({
      method: 'POST',
      url: '/api/communication/announcements',
      headers: auth,
      payload: announcement([ownAttachmentId]),
    });
    check('Ohne verguetung: eigener Upload als Anhang → 201', withOwnAttachment.statusCode === 201, withOwnAttachment.json());
    const announcementId = withOwnAttachment.json().announcement?.id as number;
    const resaveAnnouncement = await app.inject({
      method: 'PUT',
      url: `/api/communication/announcements/${announcementId}`,
      headers: auth,
      payload: announcement([ownAttachmentId]),
    });
    check('Ankuendigung mit bestehendem Anhang erneut speichern → 200', resaveAnnouncement.statusCode === 200, resaveAnnouncement.json());

    const certAsCandidatePhoto = await app.inject({
      method: 'POST',
      url: '/api/recruiting/candidates',
      headers: auth,
      payload: { first_name: 'Carla', last_name: 'Kandidat', source: 'website', photo_file_id: salaryCertId },
    });
    check('Ohne verguetung: Entgeltbescheinigung als Bewerberfoto → 403', linkDenied(certAsCandidatePhoto), certAsCandidatePhoto.json());
    const candidatePhotoId = await uploadFileId('carla.jpg', 'JPEGCARLA', 'image/jpeg');
    const withOwnPhoto = await app.inject({
      method: 'POST',
      url: '/api/recruiting/candidates',
      headers: auth,
      payload: { first_name: 'Carla', last_name: 'Kandidat', source: 'website', photo_file_id: candidatePhotoId },
    });
    check('Ohne verguetung: eigener Upload als Bewerberfoto → 201', withOwnPhoto.statusCode === 201, withOwnPhoto.json());

    // Die uebrigen Verknuepfungsrouten mit derselben Bescheinigung.
    const send = (method: 'POST' | 'PUT' | 'PATCH', url: string, payload: unknown) =>
      app.inject({ method, url, headers: auth, payload: payload as object });
    const denied: Record<string, Awaited<ReturnType<typeof send>>> = {
      'Krankmeldung anlegen': await send('POST', '/api/absences/sick-notes', {
        employee_id: empId,
        date_from: '2031-04-07',
        date_to: '2031-04-08',
        certificate_file_id: salaryCertId,
      }),
      'AU-Bescheinigung nachtragen': await send('PATCH', `/api/absences/sick-notes/${sickNoteId}`, { certificate_file_id: salaryCertId }),
      'Trainingszertifikat': await send('PUT', `/api/performance/training-registrations/${registrationId}`, {
        certificate_file_id: salaryCertId,
      }),
      'Vorlage anlegen': await send('POST', '/api/admin/templates', { file_id: salaryCertId, category: 'schreiben', title: 'Kopie' }),
      'Vorlage Datei tauschen': await send('PATCH', `/api/admin/templates/${templateId}`, { file_id: salaryCertId }),
      'Vertrag korrigieren': await send('PATCH', `/api/contracts/${contractId}`, { document_file_id: salaryCertId }),
      'Bewerbung mit Lebenslauf': await send('POST', '/api/recruiting/applications', {
        posting_id: postingId,
        candidate: { first_name: 'Lena', last_name: 'Lauf', source: 'website' },
        cv_file_id: salaryCertId,
      }),
      'Bewerbung mit neuer Person samt Foto': await send('POST', '/api/recruiting/applications', {
        posting_id: postingId,
        candidate: { first_name: 'Lena', last_name: 'Lauf', source: 'website', photo_file_id: salaryCertId },
      }),
    };
    const notDenied = Object.entries(denied).filter(([, res]) => !linkDenied(res));
    check(
      'Ohne verguetung: AU, Training, Vorlagen, Vertragskorrektur, Lebenslauf und Bewerberfoto → 403',
      notDenied.length === 0,
      notDenied.map(([name, res]) => [name, res.statusCode, res.json()]),
    );

    // Bestehende Person: Die mitgeschickte (ignorierte) Person wird nicht
    // angelegt, ihr Foto also auch nicht geprueft.
    const carlaId = withOwnPhoto.json().candidate?.id as number;
    const forExisting = await send('POST', '/api/recruiting/applications', {
      posting_id: postingId,
      candidate_id: carlaId,
      candidate: { first_name: 'Ignoriert', last_name: 'Ignoriert', source: 'website', photo_file_id: salaryCertId },
    });
    check('Bewerbung fuer bestehende Person: ignoriertes Foto wird nicht geprueft → 201', forExisting.statusCode === 201, forExisting.json());
    const cvDenied = await send('PATCH', `/api/recruiting/applications/${forExisting.json().application?.id}`, {
      cv_file_id: salaryCertId,
    });
    check('Ohne verguetung: Lebenslauf einer Bewerbung tauschen → 403', linkDenied(cvDenied), cvDenied.json());

    // Bearbeiten bestehender Datensaetze: Die eigene Datei bleibt, die fremde
    // kommt nicht hinzu (PUT, PATCH teilen sich das Schema mit dem Anlegen).
    const editDenied: Record<string, Awaited<ReturnType<typeof send>>> = {
      'Bewerber bearbeiten': await send('PUT', `/api/recruiting/candidates/${carlaId}`, {
        first_name: 'Carla',
        last_name: 'Kandidat',
        source: 'website',
        photo_file_id: salaryCertId,
      }),
      'Ankuendigung bearbeiten': await send(
        'PUT',
        `/api/communication/announcements/${announcementId}`,
        announcement([ownAttachmentId, salaryCertId]),
      ),
      'Dokument Datei tauschen': await send('PATCH', `/api/documents/${ownDoc.json().document?.id}`, { file_id: salaryCertId }),
    };
    const editNotDenied = Object.entries(editDenied).filter(([, res]) => !linkDenied(res));
    check(
      'Ohne verguetung: Bewerber, Ankuendigung und Dokument bearbeiten mit Bescheinigung → 403',
      editNotDenied.length === 0,
      editNotDenied.map(([name, res]) => [name, res.statusCode, res.json()]),
    );

    const unknownAttachment = await app.inject({
      method: 'POST',
      url: '/api/communication/announcements',
      headers: auth,
      payload: announcement([999_999]),
    });
    check('Unbekannte Datei-ID beim Verknuepfen → 404 statt 403', unknownAttachment.statusCode === 404, unknownAttachment.json());
  } finally {
    getDb().prepare("UPDATE users SET admin_role_id = NULL WHERE email = 'admin@ohrganize.de'").run();
  }

  // Wer die Bescheinigung lesen darf (hier Vollzugriff), darf sie weiter
  // verknuepfen: Die Regel schraenkt nur den Fall ohne Leserecht ein.
  const certAsDocFull = await app.inject({
    method: 'POST',
    url: '/api/documents',
    headers: auth,
    payload: { employee_id: empId, file_id: salaryCertId, category: 'bescheinigung', title: 'Entgeltbescheinigung 2026' },
  });
  check('Mit Leserecht (Vollzugriff): Entgeltbescheinigung als Dokument → 201', certAsDocFull.statusCode === 201, certAsDocFull.json());

  // Freelancer-Rechnungen verlangen selbst verguetung: Eine Rolle nur mit
  // verguetung haengt die Ausweiskopie (Bereich personal) als Beleg an.
  const payRoleId = Number(getDb().prepare("INSERT INTO admin_roles (name) VALUES ('Smoke nur Verguetung')").run().lastInsertRowid);
  getDb()
    .prepare("INSERT INTO admin_role_permissions (role_id, area, level) VALUES (?, 'verguetung', 'bearbeiten')")
    .run(payRoleId);
  getDb().prepare("UPDATE users SET admin_role_id = ? WHERE email = 'admin@ohrganize.de'").run(payRoleId);
  try {
    const invoice = (number: string, fileId: number) =>
      app.inject({
        method: 'POST',
        url: '/api/compensation/freelancer-invoices',
        headers: auth,
        payload: { employee_id: freelancerId, invoice_number: number, invoice_date: '2026-09-30', amount_cents: 120_000, file_id: fileId },
      });
    const scanAsInvoice = await invoice('R-2026-1', idScanId);
    check('Nur verguetung: Ausweiskopie als Rechnungsbeleg → 403', linkDenied(scanAsInvoice), scanAsInvoice.json());
    const ownInvoice = await invoice('R-2026-2', await uploadFileId('Rechnung.pdf', '%PDF-1.4 rechnung', 'application/pdf'));
    check('Nur verguetung: eigener Upload als Rechnungsbeleg → 201', ownInvoice.statusCode === 201, ownInvoice.json());
  } finally {
    getDb().prepare("UPDATE users SET admin_role_id = NULL WHERE email = 'admin@ohrganize.de'").run();
  }
}

// ---------- Qualifikationen, Arbeitsmittel, Vorschau, Dokument loeschen ----------
{
  const today = isoInDays(0);
  const quinn = Number(
    getDb()
      .prepare(
        `INSERT INTO employees (first_name, last_name, status, hire_date, annual_leave_days, employee_type, weekly_hours, exit_date)
         VALUES ('Quinn', 'Qualle', 'aktiv', '2020-01-01', 28, 'vollzeit', 40, ?)`,
      )
      .run(isoInDays(10)).lastInsertRowid,
  );
  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: Record<string, unknown>) =>
    app.inject({ method, url, headers: auth, payload });

  const proofId = await uploadFileId('ersthelfer.pdf', '%PDF-1.4 ersthelfer', 'application/pdf');
  const created = await call('POST', `/api/employees/${quinn}/qualifications`, {
    name: 'Ersthelfer', detail: 'DRK', acquired_on: '2025-01-10', valid_until: isoInDays(30), file_id: proofId, note: 'intern',
  });
  const qual = created.json().qualification;
  check(
    'Qualifikation anlegen mit Nachweis',
    created.statusCode === 201 && qual.name === 'Ersthelfer' && qual.file_id === proofId && qual.file_name === 'ersthelfer.pdf',
    created.json(),
  );
  const comma = await call('POST', `/api/employees/${quinn}/qualifications`, { name: 'Führerschein B, BE' });
  check('Qualifikation mit Komma im Namen → 400', comma.statusCode === 400, comma.json());
  const order = await call('POST', `/api/employees/${quinn}/qualifications`, {
    name: 'Brandschutzhelfer', acquired_on: '2026-05-01', valid_until: '2026-04-01',
  });
  check('Qualifikation gueltig bis vor erworben → 400', order.statusCode === 400, order.json());
  const expired = await call('POST', `/api/employees/${quinn}/qualifications`, { name: 'Brandschutzhelfer', valid_until: isoInDays(-1) });
  check('Abgelaufene Qualifikation anlegen', expired.statusCode === 201, expired.json());

  const listRow = async (query: string) =>
    ((await call('GET', `/api/employees?${query}`)).json().employees as { id: number; qualifications: string | null }[]).find(
      (e) => e.id === quinn,
    );
  check(
    'Personalliste: Spalte nennt nur heute gueltige Qualifikationen, Filter trifft',
    (await listRow('qualification=Ersthelfer'))?.qualifications === 'Ersthelfer' &&
      (await listRow('qualification=Brandschutzhelfer')) === undefined,
  );
  const names = await call('GET', '/api/employees/qualification-names');
  const nameCount = (n: string) =>
    (names.json().names as { name: string; count: number }[]).find((x) => x.name === n)?.count;
  check(
    'Vergebene Qualifikationsnamen: Anzahl zaehlt nur heute gueltige, nur abgelaufene mit 0',
    (nameCount('Ersthelfer') ?? 0) >= 1 && nameCount('Brandschutzhelfer') === 0,
    names.json(),
  );

  // Nachweis ersetzen raeumt den alten auf, eine fremde Datei bleibt stehen.
  const proof2 = await uploadFileId('ersthelfer-neu.pdf', '%PDF-1.4 neu', 'application/pdf');
  const replaced = await call('PATCH', `/api/employees/${quinn}/qualifications/${qual.id}`, { file_id: proof2 });
  check(
    'Nachweis ersetzen entfernt den alten',
    replaced.statusCode === 200 && replaced.json().qualification.file_id === proof2 && !fileExists(proofId),
    replaced.json(),
  );
  const foreign = await call('PATCH', `/api/employees/${quinn}/qualifications/${qual.id}`, { file_id: 999999 });
  check('Nachweis mit unbekannter Datei → 404', foreign.statusCode === 404, foreign.json());

  // Arbeitsmittel: ausgegeben, eines zurueck; das Dashboard nennt den Austritt.
  const laptop = await call('POST', `/api/employees/${quinn}/equipment`, {
    kind: 'laptop', label: 'ThinkPad', identifier: 'PF1', issued_on: '2024-01-02',
  });
  const phone = await call('POST', `/api/employees/${quinn}/equipment`, { kind: 'firmenhandy', label: 'iPhone', issued_on: '2024-01-02' });
  const badKind = await call('POST', `/api/employees/${quinn}/equipment`, { kind: 'raumschiff', label: 'X' });
  check(
    'Arbeitsmittel anlegen, unbekannte Art → 400',
    laptop.statusCode === 201 && phone.statusCode === 201 && badKind.statusCode === 400,
    { laptop: laptop.json(), badKind: badKind.json() },
  );
  const back = await call('PATCH', `/api/employees/${quinn}/equipment/${phone.json().equipment.id}`, { returned_on: today });
  const backEarly = await call('PATCH', `/api/employees/${quinn}/equipment/${laptop.json().equipment.id}`, { returned_on: '2023-01-01' });
  check(
    'Rueckgabe vermerken, Rueckgabe vor Ausgabe → 400',
    back.statusCode === 200 && back.json().equipment.returned_on === today && backEarly.statusCode === 400,
    { back: back.json(), early: backEarly.json() },
  );
  const deadlines = (await call('GET', '/api/dashboard')).json().personnel_deadlines as {
    id: number;
    kind: string;
    label?: string;
    count?: number;
  }[];
  check(
    'Dashboard: ablaufende Qualifikation und offenes Arbeitsmittel vor dem Austritt',
    deadlines.some((d) => d.id === quinn && d.kind === 'qualifikation' && d.label === 'Ersthelfer') &&
      deadlines.some((d) => d.id === quinn && d.kind === 'qualifikation' && d.label === 'Brandschutzhelfer') &&
      deadlines.some((d) => d.id === quinn && d.kind === 'arbeitsmittel' && d.count === 1),
    deadlines.filter((d) => d.id === quinn),
  );
  // Erneuert: Ein weiterer Eintrag derselben Art, der laenger gilt, loest den
  // alten ab; das Dashboard nennt die alte Qualifikation nicht mehr.
  const renewed = await call('POST', `/api/employees/${quinn}/qualifications`, {
    name: 'Brandschutzhelfer', acquired_on: today, valid_until: isoInDays(1000),
  });
  const afterRenewal = (await call('GET', '/api/dashboard')).json().personnel_deadlines as { id: number; kind: string; label?: string }[];
  check(
    'Dashboard: erneuerte Qualifikation erscheint nicht mehr als abgelaufen',
    renewed.statusCode === 201 &&
      !afterRenewal.some((d) => d.id === quinn && d.kind === 'qualifikation' && d.label === 'Brandschutzhelfer') &&
      afterRenewal.some((d) => d.id === quinn && d.kind === 'qualifikation' && d.label === 'Ersthelfer'),
    afterRenewal.filter((d) => d.id === quinn),
  );
  // Ein frueher erworbener Eintrag ohne Ablauf loest einen spaeter erworbenen,
  // der bald ablaeuft, nicht ab: Erneuert heisst spaeter erworben.
  await call('POST', `/api/employees/${quinn}/qualifications`, { name: 'Führerschein B', acquired_on: '2010-05-01' });
  await call('POST', `/api/employees/${quinn}/qualifications`, {
    name: 'Führerschein B', acquired_on: '2025-05-01', valid_until: isoInDays(20),
  });
  const withOld = (await call('GET', '/api/dashboard')).json().personnel_deadlines as { id: number; kind: string; label?: string }[];
  check(
    'Dashboard: aelterer Eintrag ohne Ablauf verdeckt den neueren, der ablaeuft, nicht',
    withOld.some((d) => d.id === quinn && d.kind === 'qualifikation' && d.label === 'Führerschein B'),
    withOld.filter((d) => d.id === quinn),
  );
  // Ohne Erwerbsdatum ist die Reihenfolge unbekannt: Der aktuelle Eintrag
  // (ohne Datum) loest einen danach nachgetragenen alten Kurs ab.
  await call('POST', `/api/employees/${quinn}/qualifications`, { name: 'Staplerschein', valid_until: isoInDays(800) });
  await call('POST', `/api/employees/${quinn}/qualifications`, {
    name: 'Staplerschein', acquired_on: '2022-03-01', valid_until: isoInDays(-30),
  });
  const backfilled = (await call('GET', '/api/dashboard')).json().personnel_deadlines as { id: number; kind: string; label?: string }[];
  check(
    'Dashboard: nachgetragener alter Kurs gilt als erneuert, wenn ein Erwerbsdatum fehlt',
    !backfilled.some((d) => d.id === quinn && d.kind === 'qualifikation' && d.label === 'Staplerschein'),
    backfilled.filter((d) => d.id === quinn),
  );
  // Ein unbefristeter Eintrag ohne Erwerbsdatum (Klasse B) ist keine
  // Erneuerung einer befristeten Klasse gleichen Namens (CE).
  const classB = await call('POST', `/api/employees/${quinn}/qualifications`, { name: 'Führerschein', detail: 'B' });
  const classCE = await call('POST', `/api/employees/${quinn}/qualifications`, {
    name: 'Führerschein', detail: 'CE', acquired_on: '2021-03-01', valid_until: isoInDays(25),
  });
  const classes = (await call('GET', '/api/dashboard')).json().personnel_deadlines as { id: number; kind: string; label?: string }[];
  check(
    'Dashboard: undatierter unbefristeter Eintrag verdeckt die ablaufende Klasse nicht',
    classB.statusCode === 201 &&
      classCE.statusCode === 201 &&
      classes.some((d) => d.id === quinn && d.kind === 'qualifikation' && d.label === 'Führerschein'),
    classes.filter((d) => d.id === quinn),
  );

  // Vorschau: Signatur nennt Name und Typ; inline=1 nur fuer sichere Typen.
  const sign = async (id: number) => (await call('POST', `/api/files/${id}/sign`)).json() as {
    url: string;
    original_name: string;
    mime_type: string;
  };
  const fetchSigned = (url: string) => {
    const u = new URL(url, 'http://127.0.0.1');
    return app.inject({ method: 'GET', url: u.pathname + u.search });
  };
  const signedPdf = await sign(proof2);
  const pdfInline = await fetchSigned(`${signedPdf.url}&inline=1`);
  const pdfAttachment = await fetchSigned(signedPdf.url);
  check(
    'Vorschau: Signatur mit Name und Typ, PDF mit inline=1 inline, sonst Anhang',
    signedPdf.original_name === 'ersthelfer-neu.pdf' &&
      signedPdf.mime_type === 'application/pdf' &&
      String(pdfInline.headers['content-disposition']).startsWith('inline;') &&
      pdfInline.headers['content-type'] === 'application/pdf' &&
      String(pdfAttachment.headers['content-disposition']).startsWith('attachment;'),
    { inline: pdfInline.headers, attachment: pdfAttachment.headers['content-disposition'] },
  );
  const htmlId = await uploadFileId('seite.html', '<script>alert(1)</script>', 'text/html');
  const htmlInline = await fetchSigned(`${(await sign(htmlId)).url}&inline=1`);
  check(
    'Vorschau: HTML bleibt auch mit inline=1 ein Anhang',
    String(htmlInline.headers['content-disposition']).startsWith('attachment;'),
    htmlInline.headers,
  );
  const textId = await uploadFileId('notiz.txt', 'Größe', 'text/plain');
  const textInline = await fetchSigned(`${(await sign(textId)).url}&inline=1`);
  check(
    'Vorschau: Text inline mit UTF-8 als Zeichensatz',
    String(textInline.headers['content-disposition']).startsWith('inline;') &&
      textInline.headers['content-type'] === 'text/plain; charset=utf-8',
    textInline.headers,
  );

  // Dokument loeschen (auch aus der Personalakte): Datei weg, Vorversion gilt wieder.
  const docFile1 = await uploadFileId('vertrag-v1.pdf', '%PDF-1.4 v1', 'application/pdf');
  const docFile2 = await uploadFileId('vertrag-v2.pdf', '%PDF-1.4 v2', 'application/pdf');
  const v1 = (await call('POST', '/api/documents', { employee_id: quinn, file_id: docFile1, category: 'vertrag', title: 'Vertrag' })).json()
    .document;
  const v2 = (
    await call('POST', '/api/documents', { employee_id: quinn, file_id: docFile2, category: 'vertrag', title: 'Vertrag', supersedes_id: v1.id })
  ).json().document;
  const delDoc = await call('DELETE', `/api/documents/${v2.id}`);
  const current = (await call('GET', `/api/documents?employee_id=${quinn}`)).json().documents as { id: number }[];
  check(
    'Dokument loeschen entfernt die Datei, die Vorversion gilt wieder',
    delDoc.statusCode === 204 && !fileExists(docFile2) && fileExists(docFile1) && current.some((d) => d.id === v1.id),
    { status: delDoc.statusCode, current },
  );
  // Eine mittlere Version loeschen: Die Nachfolgerin loest danach die
  // Vorversion ab, sonst gaelten zwei Fassungen nebeneinander.
  const docFile3 = await uploadFileId('vertrag-v3.pdf', '%PDF-1.4 v3', 'application/pdf');
  const docFile4 = await uploadFileId('vertrag-v4.pdf', '%PDF-1.4 v4', 'application/pdf');
  const v3 = (
    await call('POST', '/api/documents', { employee_id: quinn, file_id: docFile3, category: 'vertrag', title: 'Vertrag', supersedes_id: v1.id })
  ).json().document;
  const v4 = (
    await call('POST', '/api/documents', { employee_id: quinn, file_id: docFile4, category: 'vertrag', title: 'Vertrag', supersedes_id: v3.id })
  ).json().document;
  const delMiddle = await call('DELETE', `/api/documents/${v3.id}`);
  const relinked = getDb().prepare('SELECT supersedes_id FROM documents WHERE id = ?').get(v4.id) as { supersedes_id: number | null };
  const currentAfter = (await call('GET', `/api/documents?employee_id=${quinn}`)).json().documents as { id: number }[];
  check(
    'Mittlere Version loeschen: Nachfolgerin loest die Vorversion ab, nur sie gilt',
    delMiddle.statusCode === 204 &&
      relinked.supersedes_id === v1.id &&
      currentAfter.some((d) => d.id === v4.id) &&
      !currentAfter.some((d) => d.id === v1.id),
    { status: delMiddle.statusCode, relinked, currentAfter },
  );

  // Qualifikation loeschen raeumt den Nachweis auf; Person loeschen nimmt alles mit.
  const delQual = await call('DELETE', `/api/employees/${quinn}/qualifications/${qual.id}`);
  check('Qualifikation loeschen entfernt den Nachweis', delQual.statusCode === 204 && !fileExists(proof2));
  const proof3 = await uploadFileId('stapler.pdf', '%PDF-1.4 stapler', 'application/pdf');
  await call('POST', `/api/employees/${quinn}/qualifications`, { name: 'Gabelstaplerschein', file_id: proof3 });
  const delQuinn = await call('DELETE', `/api/employees/${quinn}`);
  const leftovers = getDb()
    .prepare(
      `SELECT (SELECT COUNT(*) FROM employee_qualifications WHERE employee_id = ?) +
              (SELECT COUNT(*) FROM employee_equipment WHERE employee_id = ?) AS n`,
    )
    .get(quinn, quinn) as { n: number };
  check(
    'Person loeschen entfernt Qualifikationen samt Nachweis und Arbeitsmittel',
    delQuinn.statusCode === 204 && leftovers.n === 0 && !fileExists(proof3),
    { status: delQuinn.statusCode, leftovers, proof3: fileExists(proof3) },
  );
}

// ---------- Auth-Pflicht ----------
const noAuth = await app.inject({ method: 'GET', url: '/api/employees' });
check('Employees-Routen sind auth-pflichtig', noAuth.statusCode === 401);

await app.close();
closeDb();
try {
  fs.rmSync(process.env.OHRGANIZE_DATA_DIR!, { recursive: true, force: true });
} catch {
  // Windows/WAL-Reste im Tempdir sind unkritisch.
}

if (failures > 0) {
  console.error(`${failures} Smoke-Checks fehlgeschlagen`);
  process.exit(1);
}
console.log('Alle Employees-Smoke-Checks bestanden.');
