/**
 * Smoke-Test Self-Service (/api/me/*) gegen eine Wegwerf-Datenbank.
 * Aufruf: npx tsx apps/backend/src/modules/me/smoke.ts
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';

process.env.OHRGANIZE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ohrganize-me-'));
process.env.OHRGANIZE_LOG_LEVEL = 'silent';

const { buildServer } = await import('../../server.js');
const { getDb, closeDb } = await import('../../db/db.js');
const { firstAdminLogin } = await import('../../test/adminSession.js');
// Kundenausgabe dronivo: Erfasst das Portal Abwesenheiten? (packages/shared/src/dronivo.ts)
const { PORTAL_ABSENCE_CAPTURE } = await import('@ohrganize/shared');

let failures = 0;
function check(label: string, ok: boolean, extra?: unknown) {
  console.log(`${ok ? '✓' : '✗'} ${label}${ok ? '' : ` — ${JSON.stringify(extra)}`}`);
  if (!ok) failures++;
}

const app = await buildServer();

// Testdaten direkt in die Wegwerf-DB.
const db = getDb();
db.prepare("INSERT INTO locations (name, bundesland) VALUES ('München', 'BY')").run();
db.prepare("INSERT INTO departments (name) VALUES ('Technik')").run();
db.prepare('INSERT INTO teams (name, department_id) VALUES (?, ?)').run('Backend', 1);
const insertEmp = db.prepare(
  `INSERT INTO employees (first_name, last_name, email, status, hire_date, annual_leave_days, job_title, location_id, department_id, team_id)
   VALUES (?, ?, ?, 'aktiv', ?, ?, ?, ?, ?, ?)`,
);
insertEmp.run('Anna', 'Adler', 'anna.adler@test.de', '2020-01-01', 30, 'Entwicklerin', 1, 1, 1); // id 1
insertEmp.run('Ben', 'Berg', 'ben.berg@test.de', '2021-03-01', 28, 'Entwickler', 1, 1, 1); // id 2
db.prepare('UPDATE employees SET manager_id = 2 WHERE id = 1').run();

const hash = bcrypt.hashSync('geheim123', 10);
db.prepare(
  "INSERT INTO users (email, name, password_hash, role, employee_id) VALUES ('anna.adler@test.de', 'Anna Adler', ?, 'mitarbeiter', 1)",
).run(hash);
db.prepare(
  "INSERT INTO users (email, name, password_hash, role, employee_id) VALUES ('ben.berg@test.de', 'Ben Berg', ?, 'mitarbeiter', 2)",
).run(hash);

// ---------------------------------------------------------------- Anmeldung ---
const loginEmp = await app.inject({
  method: 'POST',
  url: '/api/auth/login',
  payload: { email: 'anna.adler@test.de', password: 'geheim123' },
});
check(
  'Mitarbeiter-Login liefert role + employee_id',
  loginEmp.statusCode === 200 &&
    loginEmp.json().user.role === 'mitarbeiter' &&
    loginEmp.json().user.employee_id === 1,
  loginEmp.json(),
);
const empToken = loginEmp.json().token as string;
const empAuth = { authorization: `Bearer ${empToken}` };
const empGet = (url: string) => app.inject({ method: 'GET', url, headers: empAuth });
const empPost = (url: string, payload?: Record<string, unknown>) =>
  app.inject({ method: 'POST', url, headers: empAuth, payload });

const { auth: adminAuth } = await firstAdminLogin(app, check);

// -------------------------------------------------------------- Rollen-Guard ---
const adminRouteAsEmp = await empGet('/api/absences/requests');
check('Admin-Route mit Mitarbeiter-Token → 403', adminRouteAsEmp.statusCode === 403, adminRouteAsEmp.json());
const employeesAsEmp = await empGet('/api/employees');
check('Personalliste mit Mitarbeiter-Token → 403', employeesAsEmp.statusCode === 403);
const approveAsEmp = await empPost('/api/absences/requests/1/approve');
check('Genehmigen mit Mitarbeiter-Token → 403', approveAsEmp.statusCode === 403);
const meAsPlainAdmin = await app.inject({ method: 'GET', url: '/api/me/profile', headers: adminAuth });
check('Self-Service ohne verknüpftes Profil → 403', meAsPlainAdmin.statusCode === 403, meAsPlainAdmin.json());
const noToken = await app.inject({ method: 'GET', url: '/api/me/profile' });
check('Self-Service ohne Token → 401', noToken.statusCode === 401);

// ----------------------------------------------------------------- Stammdaten ---
const profile = await empGet('/api/me/profile');
const p = profile.json().profile;
check(
  'Profil: eigene Daten mit Organisationskontext',
  profile.statusCode === 200 &&
    p.first_name === 'Anna' &&
    p.department_name === 'Technik' &&
    p.team_name === 'Backend' &&
    p.manager_name === 'Ben Berg',
  p,
);
check('Profil: keine Bank-/Steuerdaten enthalten', !('iban' in p) && !('tax_id' in p) && !('social_security_number' in p), Object.keys(p));
check('Profil: ohne Eintraege leere Qualifikationen und Arbeitsmittel', p.qualifications?.length === 0 && p.equipment?.length === 0, p);

// Qualifikationen und Arbeitsmittel lesend: eigene, ohne Notiz und Nachweis;
// Arbeitsmittel nur, solange sie bei der Person sind.
{
  const addQual = db.prepare(
    'INSERT INTO employee_qualifications (employee_id, name, detail, valid_until, note) VALUES (?, ?, ?, ?, ?)',
  );
  addQual.run(1, 'Ersthelfer', 'DRK', '2027-05-01', 'Notiz nur fuer die HR');
  addQual.run(2, 'Gabelstaplerschein', null, null, null);
  const addEquip = db.prepare(
    'INSERT INTO employee_equipment (employee_id, kind, label, identifier, issued_on, returned_on, note) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  addEquip.run(1, 'laptop', 'ThinkPad T14', 'PF1', '2024-01-02', null, 'Notiz nur fuer die HR');
  addEquip.run(1, 'firmenhandy', 'Altes Handy', null, '2020-01-02', '2023-01-02', null);
  addEquip.run(2, 'pkw', 'VW Golf', 'M-XY 1', '2024-01-02', null, null);
  const withRecords = (await empGet('/api/me/profile')).json().profile;
  check(
    'Profil: eigene Qualifikation ohne Notiz, keine fremde',
    withRecords.qualifications.length === 1 &&
      withRecords.qualifications[0].name === 'Ersthelfer' &&
      withRecords.qualifications[0].detail === 'DRK' &&
      !hasKeyDeep(withRecords.qualifications, 'note') &&
      !hasKeyDeep(withRecords.qualifications, 'file_id'),
    withRecords.qualifications,
  );
  check(
    'Profil: nur Arbeitsmittel, die heute bei der Person sind, ohne Notiz',
    withRecords.equipment.length === 1 &&
      withRecords.equipment[0].label === 'ThinkPad T14' &&
      !hasKeyDeep(withRecords.equipment, 'note'),
    withRecords.equipment,
  );
}

// ---------------------------------------------------------------------- Arten ---
const types = await empGet('/api/me/leave-types');
const typeList = types.json().types as { id: number; name: string; category: string }[];
check(
  'Arten: aktiv und ohne Krankheit',
  types.statusCode === 200 && typeList.length > 0 && typeList.every((t) => t.category !== 'krankheit'),
  typeList.map((t) => t.name),
);
const urlaub = typeList.find((t) => t.name === 'Urlaub')!;

// -------------------------------------------------------------------- Vorschau ---
// KW 18/2026: Mo 27.04.–Fr 01.05.; 01.05. ist bundesweiter Feiertag → 4 Tage.
const preview = await empGet('/api/me/leave-preview?date_from=2026-04-27&date_to=2026-05-01');
check('Vorschau: 4 Tage', preview.json().days_counted === 4, preview.json());

// --------------------------------------------------------------------- Anträge ---
/**
 * Legt die Anträge an, auf denen die Prüfungen unten aufbauen: im Portal oder,
 * in der Kundenausgabe ohne Portalerfassung (PORTAL_ABSENCE_CAPTURE, Branch
 * dronivo), über die HR-Erfassung für dieselbe Person. Die gesperrten
 * Portalrouten prüft dort der Block nach r1.
 */
const fileLeaveRequest = (employeeId: number, headers: Record<string, string>, payload: Record<string, unknown>) =>
  PORTAL_ABSENCE_CAPTURE
    ? app.inject({ method: 'POST', url: '/api/me/leave-requests', headers, payload })
    : app.inject({
        method: 'POST',
        url: '/api/absences/requests',
        headers: adminAuth,
        payload: { ...payload, employee_id: employeeId },
      });

const r1 = await fileLeaveRequest(1, empAuth, {
  type_id: urlaub.id,
  date_from: '2026-04-27',
  date_to: '2026-05-01',
  comment: 'Wanderwoche',
});
check(
  'Urlaubsantrag → 201, beantragt, eigenes Profil',
  r1.statusCode === 201 &&
    r1.json().request.status === 'beantragt' &&
    r1.json().request.employee_id === 1 &&
    r1.json().request.days_counted === 4,
  r1.json(),
);
const r1Id = r1.json().request.id as number;

if (PORTAL_ABSENCE_CAPTURE) {
  const overlap = await empPost('/api/me/leave-requests', {
    type_id: urlaub.id,
    date_from: '2026-04-29',
    date_to: '2026-05-04',
  });
  check('Überlappender Antrag → 409', overlap.statusCode === 409, overlap.json());

  const badRange = await empPost('/api/me/leave-requests', {
    type_id: urlaub.id,
    date_from: '2026-06-10',
    date_to: '2026-06-01',
  });
  check('Ende vor Beginn → 400', badRange.statusCode === 400);

  const absurdSpan = await empPost('/api/me/leave-requests', {
    type_id: urlaub.id,
    date_from: '2026-01-01',
    date_to: '9999-12-31',
  });
  check('Absurde Zeitspanne → 400 (DoS-Schutz)', absurdSpan.statusCode === 400, absurdSpan.json());
} else {
  // Ohne Portalerfassung: Antrag, Rückzug (auch eines von der HR erfassten,
  // offenen Antrags) und Krankmeldung antworten 403, bevor etwas entsteht.
  const countRequests = () =>
    (db.prepare('SELECT COUNT(*) AS n FROM absence_requests').get() as { n: number }).n;
  const before = countRequests();
  const blocked = [
    await empPost('/api/me/leave-requests', { type_id: urlaub.id, date_from: '2026-06-22', date_to: '2026-06-23' }),
    await empPost(`/api/me/leave-requests/${r1Id}/cancel`),
    await empPost('/api/me/sick-notes', { date_from: '2026-06-01', date_to: '2026-06-03' }),
  ];
  check(
    'Ohne Portalerfassung: Antrag, Rückzug und Krankmeldung im Portal → 403',
    blocked.every((r) => r.statusCode === 403),
    blocked.map((r) => r.statusCode),
  );
  const r1Row = db.prepare('SELECT status FROM absence_requests WHERE id = ?').get(r1Id) as { status: string };
  check(
    'Ohne Portalerfassung: nichts angelegt, der offene Antrag der HR bleibt offen',
    countRequests() === before && r1Row.status === 'beantragt',
    { before, after: countRequests(), status: r1Row.status },
  );
}
const absurdPreview = await empGet('/api/me/leave-preview?date_from=2026-01-01&date_to=9999-12-31');
check('Absurde Vorschau-Spanne → 400', absurdPreview.statusCode === 400);

const list = await empGet('/api/me/leave-requests');
check(
  'Antragsliste: nur eigene Anträge',
  list.statusCode === 200 &&
    list.json().requests.length === 1 &&
    list.json().requests[0].id === r1Id,
  list.json(),
);
if (!PORTAL_ABSENCE_CAPTURE) {
  // Die Übersicht des Portals liest diese Liste weiter (Nächste Abwesenheit,
  // Zuletzt entschieden) und nennt die HR als erfassende Stelle.
  check(
    'Ohne Portalerfassung: Liste zeigt den Antrag als von der HR erfasst',
    list.json().requests[0]?.created_by_proxy === 1,
    list.json().requests[0],
  );
}

// Fremden Antrag (Ben) kann Anna weder sehen noch zurückziehen.
const loginBen = await app.inject({
  method: 'POST',
  url: '/api/auth/login',
  payload: { email: 'ben.berg@test.de', password: 'geheim123' },
});
const benAuth = { authorization: `Bearer ${loginBen.json().token as string}` };
const rBen = await fileLeaveRequest(2, benAuth, { type_id: urlaub.id, date_from: '2026-06-15', date_to: '2026-06-19' });
const benReqId = rBen.json().request.id as number;
if (PORTAL_ABSENCE_CAPTURE) {
  const cancelForeign = await empPost(`/api/me/leave-requests/${benReqId}/cancel`);
  check('Fremden Antrag zurückziehen → 404', cancelForeign.statusCode === 404, cancelForeign.json());
}
const listAnna = await empGet('/api/me/leave-requests');
check('Fremde Anträge tauchen nicht in der Liste auf', !listAnna.json().requests.some((r: { id: number }) => r.id === benReqId));

// Genehmigung durch die HR-Administration → im Portal sichtbar.
const approve = await app.inject({
  method: 'POST',
  url: `/api/absences/requests/${r1Id}/approve`,
  headers: adminAuth,
});
check('Admin genehmigt', approve.statusCode === 200);
const afterApprove = await empGet('/api/me/leave-requests');
const approved = afterApprove.json().requests.find((r: { id: number }) => r.id === r1Id);
check(
  'Portal sieht Genehmigung inkl. entscheidender Person',
  approved.status === 'genehmigt' && approved.decided_by_name === 'HR Administrator',
  approved,
);
if (PORTAL_ABSENCE_CAPTURE) {
  const cancelApproved = await empPost(`/api/me/leave-requests/${r1Id}/cancel`);
  check('Genehmigten Antrag zurückziehen → 409', cancelApproved.statusCode === 409, cancelApproved.json());

  // Eigenen offenen Antrag zurückziehen.
  const r2 = await empPost('/api/me/leave-requests', {
    type_id: urlaub.id,
    date_from: '2026-09-14',
    date_to: '2026-09-15',
  });
  const cancelOwn = await empPost(`/api/me/leave-requests/${r2.json().request.id}/cancel`);
  check('Eigenen offenen Antrag zurückziehen', cancelOwn.statusCode === 200 && cancelOwn.json().request.status === 'storniert');
}

// ----------------------------------------------------------------------- Saldo ---
const balance = await empGet('/api/me/leave-balance?year=2026');
const b = balance.json().balance;
check(
  'Saldo: Anspruch 30, Rest konsistent',
  balance.statusCode === 200 &&
    b.entitlement === 30 &&
    b.remaining === b.entitlement + b.carryover - b.taken - b.planned,
  b,
);

// -------------------------------------------------------------- Krankmeldungen ---
if (PORTAL_ABSENCE_CAPTURE) {
  const sick = await empPost('/api/me/sick-notes', {
    date_from: '2026-06-01',
    date_to: '2026-06-03',
  });
  const s = sick.json().sick_note;
  // Regel der Art ab Werk: Nachweis ab dem 4. Tag; drei Tage brauchen keinen.
  // Der 4. Tag (4. Juni 2026) ist Fronleichnam in der Region der Testdaten,
  // die Frist ist der Arbeitstag danach.
  check(
    'Krankmeldung → 201, auto-genehmigt, drei Tage ohne Nachweis (Frist nach Feiertag)',
    sick.statusCode === 201 &&
      s.request_status === 'genehmigt' &&
      s.certificate_due_date === '2026-06-05' &&
      s.certificate_required === false &&
      s.certificate_state === 'nicht_erforderlich' &&
      s.proof_from_day === 4,
    sick.json(),
  );
  check('Erstbescheinigung ohne Vorgaenger (follow_up_of_id null)', s.follow_up_of_id === null, s);
  // Nahtlose Fortsetzung (Vortag = Ende der letzten Krankmeldung) wird
  // automatisch als Folgebescheinigung verkettet; mit Luecke beginnt eine neue Kette.
  const sickFollowUp = await empPost('/api/me/sick-notes', {
    date_from: '2026-06-04',
    date_to: '2026-06-05',
  });
  check(
    'Krankmeldung ab dem Folgetag → follow_up_of_id zeigt auf die Erstbescheinigung',
    sickFollowUp.statusCode === 201 && sickFollowUp.json().sick_note.follow_up_of_id === s.id,
    sickFollowUp.json(),
  );
  const sickGap = await empPost('/api/me/sick-notes', {
    date_from: '2026-06-08',
    date_to: '2026-06-09',
  });
  check(
    'Krankmeldung mit Luecke → keine Folgebescheinigung',
    sickGap.statusCode === 201 && sickGap.json().sick_note.follow_up_of_id === null,
    sickGap.json(),
  );
  const sickChild = await empPost('/api/me/sick-notes', {
    date_from: '2026-06-10',
    date_to: '2026-06-10',
    child_sick: true,
  });
  check(
    'Kind krank direkt nach eigener Erkrankung → keine Folgebescheinigung (andere Art)',
    sickChild.statusCode === 201 && sickChild.json().sick_note.follow_up_of_id === null,
    sickChild.json(),
  );
  const mySick = await empGet('/api/me/sick-notes');
  const myFirst = mySick.json().sick_notes.find((n: { id: number }) => n.id === s.id);
  // Mit der Folgebescheinigung umfasst die Kette fuenf Tage, jetzt ist der
  // Nachweis faellig (4. Tag der Kette) und laengst ueberfaellig.
  check(
    'Eigene Krankmeldungen gelistet, Stand nach der Kette',
    myFirst?.certificate_required === true && myFirst?.certificate_state === 'ueberfaellig',
    myFirst,
  );
  const adminSick = await app.inject({ method: 'GET', url: '/api/absences/sick-notes/missing', headers: adminAuth });
  check(
    'HR sieht fehlende AU-Bescheinigung aus dem Portal',
    adminSick.json().sick_notes.some((n: { id: number }) => n.id === s.id),
    adminSick.json(),
  );
}

// ============================================================================
// Ab hier: Selbstauskunft (Gehalt, Organigramm, Kalender, Dokumente) und
// Berechtigungssteuerung. Alle Zeitfenster liegen bewusst in 2027 bzw. im
// April 2026, damit sie sich nicht mit den Anträgen oben überschneiden.
// ============================================================================

/** Sucht einen Feldnamen rekursiv im gesamten Antwortbaum. */
function hasKeyDeep(value: unknown, key: string): boolean {
  if (Array.isArray(value)) return value.some((v) => hasKeyDeep(v, key));
  if (value && typeof value === 'object') {
    return (
      Object.keys(value as object).includes(key) ||
      Object.values(value as object).some((v) => hasKeyDeep(v, key))
    );
  }
  return false;
}

// --------------------------------------------------------------- Vergütung ---
// Beide Komponenten tragen eine `note` — genau die darf die Selbstauskunft
// niemals ausliefern (sie enthält HR-interne Begründungen).
db.prepare('UPDATE employees SET weekly_hours = 40, employee_type = ? WHERE id = 1').run('vollzeit');
const insertComponent = db.prepare(
  'INSERT INTO salary_components (employee_id, kind, amount_cents, valid_from, valid_to, note) VALUES (?, ?, ?, ?, ?, ?)',
);
insertComponent.run(1, 'grundgehalt', 450000, '2018-01-01', '2019-12-31', 'Alte Stufe — HR-intern');
insertComponent.run(1, 'grundgehalt', 500000, '2020-01-01', null, 'Verhandlungsstand: Ziel 5.200 EUR');

const salary = await empGet('/api/me/salary');
const sal = salary.json().salary;
check(
  'Gehalt: nur aktuelle Komponente, Monatsbrutto = Summe der Monatswerte',
  salary.statusCode === 200 &&
    sal.weekly_hours === 40 &&
    sal.components.length === 1 &&
    sal.components[0].amount_cents === 500000 &&
    sal.components[0].monthly_cents === 500000 &&
    sal.monthly_gross_cents === 500000,
  sal,
);
check('Gehalt: kein Feld "note" in der Antwort', !hasKeyDeep(salary.json(), 'note'), sal);

const history = await empGet('/api/me/salary/history');
const hist = history.json().components as { valid_from: string; amount_cents: number }[];
check(
  'Gehaltshistorie: vollständig und absteigend nach valid_from',
  history.statusCode === 200 &&
    hist.length === 2 &&
    hist[0]!.valid_from === '2020-01-01' &&
    hist[1]!.valid_from === '2018-01-01',
  hist,
);
check('Gehaltshistorie: kein Feld "note"', !hasKeyDeep(history.json(), 'note'), hist);

// Fixbonus und zielgekoppelter Bonus — Letzterer ist nur "voraussichtlich".
db.prepare(
  `INSERT INTO bonuses (employee_id, kind, title, amount_cents, target_amount_cents, goal_id, payout_month, status, note)
   VALUES (1, 'einmalzahlung', 'Projektprämie', 100000, NULL, NULL, '2027-03', 'ausgezahlt', 'HR-intern')`,
).run();
db.prepare(
  `INSERT INTO bonuses (employee_id, kind, title, amount_cents, target_amount_cents, goal_id, payout_month, status, note)
   VALUES (1, 'zielbonus', 'Jahresziel 2027', NULL, 200000, 1, '2027-12', 'geplant', 'HR-intern')`,
).run();
const bonuses = await empGet('/api/me/bonuses');
const bon = bonuses.json().bonuses as { title: string; payout_cents: number; is_projected: boolean }[];
const fix = bon.find((b) => b.title === 'Projektprämie')!;
const ziel = bon.find((b) => b.title === 'Jahresziel 2027')!;
check(
  'Boni: nur freigegebene und ausgezahlte im Portal, geplanter Zielbonus fehlt',
  bonuses.statusCode === 200 && bon.length === 1 && fix.is_projected === false && fix.payout_cents === 100000 && ziel === undefined,
  bon,
);
// Freigegebener Zielbonus: im Portal sichtbar und als voraussichtlich markiert.
db.prepare("UPDATE bonuses SET status = 'freigegeben' WHERE title = 'Jahresziel 2027'").run();
const bonusesReleased = await empGet('/api/me/bonuses');
const zielReleased = (bonusesReleased.json().bonuses as { title: string; is_projected: boolean }[]).find(
  (b) => b.title === 'Jahresziel 2027',
);
check('Boni: freigegebener Zielbonus sichtbar und voraussichtlich', zielReleased?.is_projected === true, bonusesReleased.json());
check(
  'Boni: weder "note" noch "goal_id" in der Antwort',
  !hasKeyDeep(bonuses.json(), 'note') && !hasKeyDeep(bonuses.json(), 'goal_id'),
  bon,
);

const freelancer = await empGet('/api/me/freelancer');
check(
  'Honorare: für Nicht-Freiberufler:innen leere Listen statt 403',
  freelancer.statusCode === 200 &&
    freelancer.json().rates.length === 0 &&
    freelancer.json().invoices.length === 0,
  freelancer.json(),
);

// Und derselbe Aufruf als Freiberuflerin — die Rechnung trägt einen
// Prüfvermerk und einen Dateiverweis, beides bleibt HR-intern.
db.prepare("UPDATE employees SET employee_type = 'freiberufler' WHERE id = 1").run();
db.prepare(
  `INSERT INTO freelancer_rates (employee_id, description, rate_cents, unit, valid_from)
   VALUES (1, 'Entwicklung', 9500, 'stunde', '2027-01-01')`,
).run();
db.prepare(
  `INSERT INTO freelancer_invoices (employee_id, invoice_number, invoice_date, period, amount_cents, hours, status, note)
   VALUES (1, 'RE-2027-001', '2027-01-31', '2027-01', 950000, 100, 'offen', 'Prüfvermerk der Buchhaltung')`,
).run();
const asFreelancer = await empGet('/api/me/freelancer');
const fl = asFreelancer.json();
check(
  'Honorare: Sätze und eigene Rechnungen für Freiberufler:innen',
  asFreelancer.statusCode === 200 &&
    fl.rates.length === 1 &&
    fl.rates[0].rate_cents === 9500 &&
    fl.rates[0].unit === 'stunde' &&
    fl.invoices.length === 1 &&
    fl.invoices[0].invoice_number === 'RE-2027-001' &&
    fl.invoices[0].amount_cents === 950000,
  fl,
);
check(
  'Honorare: weder "note" noch "file_id" in der Antwort',
  !hasKeyDeep(fl, 'note') && !hasKeyDeep(fl, 'file_id'),
  fl,
);
db.prepare("UPDATE employees SET employee_type = 'vollzeit' WHERE id = 1").run();

// Stundenlohn ohne hinterlegte Wochenstunden: die Route rechnet NICHT mit dem
// stillen 40-h-Rückfall aus monthlyCents hoch, sondern liefert 0 — eine
// geschätzte Zahl läse sich im Portal wie eine Zusage. Der Client erkennt den
// Fall an weekly_hours: null.
db.prepare('UPDATE employees SET weekly_hours = NULL WHERE id = 1').run();
db.prepare(
  "INSERT INTO salary_components (employee_id, kind, amount_cents, valid_from) VALUES (1, 'stundenlohn', 2500, '2021-01-01')",
).run();
const hourly = await empGet('/api/me/salary');
const hourlyComponent = (hourly.json().salary.components as { kind: string; monthly_cents: number }[]).find(
  (c) => c.kind === 'stundenlohn',
);
check(
  'Gehalt: Stundenlohn ohne Wochenstunden → 0 statt erfundener Hochrechnung',
  hourly.json().salary.weekly_hours === null &&
    hourlyComponent?.monthly_cents === 0 &&
    hourly.json().salary.monthly_gross_cents === 0,
  hourly.json().salary,
);
db.prepare("DELETE FROM salary_components WHERE employee_id = 1 AND kind = 'stundenlohn'").run();
db.prepare('UPDATE employees SET weekly_hours = 40 WHERE id = 1').run();

// ------------------------------------------------------------- Organigramm ---
const orgTree = await empGet('/api/me/org-tree');
const tree = orgTree.json().tree as { name: string; teams: { name: string }[] }[];
check(
  'Abteilungsbaum: Abteilung mit Team, unassigned_count als Zahl',
  orgTree.statusCode === 200 &&
    tree.length === 1 &&
    tree[0]!.name === 'Technik' &&
    tree[0]!.teams.length === 1 &&
    tree[0]!.teams[0]!.name === 'Backend' &&
    typeof orgTree.json().unassigned_count === 'number',
  orgTree.json(),
);
check(
  'Abteilungsbaum: auf den Vertrag projiziert (kein created_at aus SELECT *)',
  !hasKeyDeep(tree, 'created_at'),
  tree,
);

const orgChart = await empGet('/api/me/org-chart');
type ChartPerson = { id: number; parent_id: number | null; parent_source: string | null; department_name: string | null };
const chartPeople = orgChart.json().people as ChartPerson[];
const anna = chartPeople.find((p) => p.id === 1);
check(
  'Portal-Organigramm ohne Link auf das Original (nur Vorschaubild über photo_url)',
  !hasKeyDeep(orgChart.json(), 'photo_original_url'),
);
const ben = chartPeople.find((p) => p.id === 2);
check(
  'Organigramm: Berichtslinie und eigene Person (Anna berichtet an Ben)',
  orgChart.statusCode === 200 &&
    orgChart.json().self_id === 1 &&
    anna?.parent_id === 2 &&
    anna?.parent_source === 'manager' &&
    ben?.parent_id === null &&
    anna?.department_name === 'Technik' &&
    (orgChart.json().departments as { name: string }[]).some((d) => d.name === 'Technik'),
  orgChart.json(),
);
check(
  'Organigramm: auf den Vertrag projiziert (keine Kontaktdaten, Personalnummer, Eintritt, manager_id)',
  ['email', 'phone', 'personnel_number', 'hire_date', 'manager_id', 'employee_type', 'photo_file_id'].every(
    (key) => !hasKeyDeep(chartPeople, key),
  ),
  chartPeople,
);

// ---------------------------------------------------------- Firmenkalender ---
// Zwei zusätzliche Anträge Bens im April 2026, die NICHT sichtbar sein dürfen.
const insertRequest = db.prepare(
  `INSERT INTO absence_requests (employee_id, type_id, date_from, date_to, days_counted, status)
   VALUES (?, ?, ?, ?, ?, ?)`,
);
const pendingId = Number(
  insertRequest.run(2, urlaub.id, '2026-04-06', '2026-04-08', 3, 'beantragt').lastInsertRowid,
);
const rejectedId = Number(
  insertRequest.run(2, urlaub.id, '2026-04-13', '2026-04-15', 3, 'abgelehnt').lastInsertRowid,
);

const noMonth = await empGet('/api/me/calendar?year=2026');
check('Kalender ohne Monat → 400 (harte Lastbegrenzung)', noMonth.statusCode === 400, noMonth.json());
const badMonth = await empGet('/api/me/calendar?year=2026&month=13');
check('Kalender mit Monat 13 → 400', badMonth.statusCode === 400, badMonth.json());

const calendar = await empGet('/api/me/calendar?year=2026&month=4');
const calBody = calendar.json();
const calEntries = (calBody.employees as { absences: { request_id: number; type_name: string; type_id: number | null; color: string }[] }[]).flatMap(
  (e) => e.absences,
);
check(
  'Kalender: Zeitraum, alle aktiven Mitarbeitenden, keine conflicts',
  calendar.statusCode === 200 &&
    calBody.range.from === '2026-04-01' &&
    calBody.range.to === '2026-04-30' &&
    calBody.employees.length === 2 &&
    !('conflicts' in calBody),
  calBody.range,
);
check(
  'Kalender: nur genehmigte Abwesenheiten (beantragt/abgelehnt fehlen)',
  calEntries.length === 1 &&
    calEntries[0]!.request_id === r1Id &&
    !calEntries.some((e) => e.request_id === pendingId || e.request_id === rejectedId),
  calEntries,
);

// Maskierung: Art auf 'neutral' stellen — Klarname darf die DB nicht verlassen.
db.prepare("UPDATE absence_types SET portal_visibility = 'neutral' WHERE id = ?").run(urlaub.id);
const masked = await empGet('/api/me/calendar?year=2026&month=4');
const maskedEntries = (masked.json().employees as { absences: { type_id: number | null; type_name: string }[] }[]).flatMap(
  (e) => e.absences,
);
check(
  "Kalender: portal_visibility 'neutral' maskiert Art zu „Abwesend“ (type_id null)",
  maskedEntries.length === 1 &&
    maskedEntries[0]!.type_id === null &&
    maskedEntries[0]!.type_name === 'Abwesend',
  maskedEntries,
);
db.prepare("UPDATE absence_types SET portal_visibility = 'name' WHERE id = ?").run(urlaub.id);
const unmasked = await empGet('/api/me/calendar?year=2026&month=4');
check(
  'Kalender: zurückgestellt auf Klarnamen',
  (unmasked.json().employees as { absences: { type_name: string }[] }[])
    .flatMap((e) => e.absences)
    .every((a) => a.type_name === 'Urlaub'),
);

// Einstellung portalShowOthersSickness: Krankheiten ANDERER verschwinden ganz,
// die eigene bleibt (maskiert) sichtbar.
const krankTypeId = (db.prepare("SELECT id FROM absence_types WHERE name = 'Krankheit'").get() as { id: number }).id;
const ownSickId = Number(
  insertRequest.run(1, krankTypeId, '2026-04-20', '2026-04-21', 2, 'genehmigt').lastInsertRowid,
);
const benSickId = Number(
  insertRequest.run(2, krankTypeId, '2026-04-22', '2026-04-23', 2, 'genehmigt').lastInsertRowid,
);
const sickIds = (res: { json(): unknown }) =>
  ((res.json() as { employees: { absences: { request_id: number }[] }[] }).employees)
    .flatMap((e) => e.absences)
    .map((a) => a.request_id);
const sickShown = await empGet('/api/me/calendar?year=2026&month=4');
check(
  'Kalender: Krankheiten anderer standardmäßig (maskiert) sichtbar',
  sickIds(sickShown).includes(ownSickId) && sickIds(sickShown).includes(benSickId),
  sickIds(sickShown),
);
db.prepare("INSERT INTO app_settings (key, value) VALUES ('portalShowOthersSickness', 'false')").run();
const sickHidden = await empGet('/api/me/calendar?year=2026&month=4');
check(
  'Kalender: Einstellung aus → Krankheit anderer fehlt, eigene bleibt',
  sickIds(sickHidden).includes(ownSickId) && !sickIds(sickHidden).includes(benSickId),
  sickIds(sickHidden),
);
db.prepare("DELETE FROM app_settings WHERE key = 'portalShowOthersSickness'").run();
db.prepare('DELETE FROM absence_requests WHERE id IN (?, ?)').run(ownSickId, benSickId);

// ---------------------------------------------------------------- Dokumente ---
// Je ein von der HR abgelegtes Dokument für Anna und für Ben.
const insertFile = db.prepare(
  "INSERT INTO files (original_name, stored_name, mime_type, size_bytes, sha256) VALUES (?, ?, 'application/pdf', 1024, 'deadbeef')",
);
const insertDoc = db.prepare(
  "INSERT INTO documents (employee_id, file_id, category, title, source) VALUES (?, ?, ?, ?, 'hr')",
);
const annaFileId = Number(insertFile.run('Arbeitsvertrag_Adler.pdf', 'smoke-anna.pdf').lastInsertRowid);
const annaDocId = Number(insertDoc.run(1, annaFileId, 'vertrag', 'Arbeitsvertrag Anna Adler').lastInsertRowid);
const benFileId = Number(insertFile.run('Zeugnis_Berg.pdf', 'smoke-ben.pdf').lastInsertRowid);
const benDocId = Number(insertDoc.run(2, benFileId, 'zeugnis', 'Arbeitszeugnis Ben Berg').lastInsertRowid);
// HR-internes Dokument (Abmahnung) für Anna: zugeordnet, aber im Portal unsichtbar.
const annaHrFileId = Number(insertFile.run('Abmahnung_Adler.pdf', 'smoke-anna-hr.pdf').lastInsertRowid);
const annaHrDocId = Number(
  db
    .prepare(
      "INSERT INTO documents (employee_id, file_id, category, title, source, visibility) VALUES (?, ?, 'abmahnung', ?, 'hr', 'hr')",
    )
    .run(1, annaHrFileId, 'Abmahnung Anna Adler').lastInsertRowid,
);

const docList = await empGet('/api/me/documents');
const docs = docList.json().documents as { id: number; title: string; source: string }[];
check(
  'Dokumente: eigene inkl. HR-Ablage, keine fremden, keine HR-internen, ohne download_url',
  docList.statusCode === 200 &&
    docs.length === 1 &&
    docs[0]!.id === annaDocId &&
    docs[0]!.source === 'hr' &&
    !hasKeyDeep(docList.json(), 'download_url'),
  docs,
);
const hrOnlyDownload = await empPost(`/api/me/documents/${annaHrDocId}/download`);
check(
  'Download eines eigenen HR-INTERNEN Dokuments → 404 (Sichtbarkeit greift auch beim Download)',
  hrOnlyDownload.statusCode === 404,
  hrOnlyDownload.json(),
);

const ownDownload = await empPost(`/api/me/documents/${annaDocId}/download`);
check(
  'Download des eigenen Dokuments → signierte URL, nicht cachebar',
  ownDownload.statusCode === 200 &&
    typeof ownDownload.json().url === 'string' &&
    ownDownload.headers['cache-control'] === 'no-store',
  ownDownload.json(),
);
check(
  'Download-Signatur nennt Name und Typ fuer die Vorschau',
  ownDownload.json().mime_type === 'application/pdf' && typeof ownDownload.json().original_name === 'string',
  ownDownload.json(),
);
const foreignDownload = await empPost(`/api/me/documents/${benDocId}/download`);
check(
  'Download eines FREMDEN Dokuments → 404 (kein 403, das würde die Existenz verraten)',
  foreignDownload.statusCode === 404,
  foreignDownload.json(),
);
const ghostDownload = await empPost('/api/me/documents/999999/download');
check('Download eines unbekannten Dokuments → 404', ghostDownload.statusCode === 404);

// Upload über multipart/form-data.
const DOC_BOUNDARY = '----ohrganizeMeDocBoundary';
function multipart(
  fields: Record<string, string>,
  file: { name: string; type: string; content: string } | null,
  fieldsFirst = true,
): Buffer {
  const fieldParts = Object.entries(fields).map(([k, v]) =>
    Buffer.from(`--${DOC_BOUNDARY}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`),
  );
  const fileParts = file
    ? [
        Buffer.from(
          `--${DOC_BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\n` +
            `Content-Type: ${file.type}\r\n\r\n${file.content}\r\n`,
        ),
      ]
    : [];
  const body = fieldsFirst ? [...fieldParts, ...fileParts] : [...fileParts, ...fieldParts];
  return Buffer.concat([...body, Buffer.from(`--${DOC_BOUNDARY}--\r\n`)]);
}
const empUpload = (payload: Buffer) =>
  app.inject({
    method: 'POST',
    url: '/api/me/documents',
    headers: { ...empAuth, 'content-type': `multipart/form-data; boundary=${DOC_BOUNDARY}` },
    payload,
  });

const uploaded = await empUpload(
  multipart({ category: 'bescheinigung', title: 'Erste-Hilfe-Kurs', note: 'Auffrischung' }, {
    name: 'kurs.txt',
    type: 'text/plain',
    content: 'Teilnahmebestätigung',
  }),
);
const uploadedDoc = uploaded.json().document as { id: number; source: string; original_name: string };
check(
  'Dokument-Upload → 201, source=portal, Dateimetadaten angereichert',
  uploaded.statusCode === 201 &&
    uploadedDoc.source === 'portal' &&
    uploadedDoc.original_name === 'kurs.txt',
  uploaded.json(),
);
const uploadedRow = db
  .prepare('SELECT employee_id, uploaded_by_user_id, supersedes_id, version FROM documents WHERE id = ?')
  .get(uploadedDoc.id) as { employee_id: number; uploaded_by_user_id: number | null; supersedes_id: number | null };
check(
  'Upload: employee_id aus dem eigenen Profil, Hochladende:r vermerkt, keine Verkettung',
  uploadedRow.employee_id === 1 &&
    uploadedRow.uploaded_by_user_id !== null &&
    uploadedRow.supersedes_id === null,
  uploadedRow,
);
const uploadAudit = db
  .prepare("SELECT action, details FROM audit_log WHERE entity = 'document' ORDER BY id DESC LIMIT 1")
  .get() as { action: string; details: string } | undefined;
check(
  'Upload schreibt Audit-Eintrag mit self_service:true',
  uploadAudit?.action === 'create' && String(uploadAudit.details).includes('"self_service":true'),
  uploadAudit,
);
// Die signierte URL muss die Datei auch ohne Anmeldung ausliefern (sie IST die Berechtigung).
const uploadedUrl = (await empPost(`/api/me/documents/${uploadedDoc.id}/download`)).json().url as string;
const signedPath = new URL(uploadedUrl, 'http://127.0.0.1').pathname + new URL(uploadedUrl, 'http://127.0.0.1').search;
const signedFetch = await app.inject({ method: 'GET', url: signedPath });
check('Signierte Download-URL liefert die Datei aus', signedFetch.statusCode === 200, signedFetch.statusCode);

// Metadaten NACH der Datei — die Reihenfolge im FormData gehört dem Client.
const uploadReordered = await empUpload(
  multipart({ category: 'zertifikat', title: 'Zertifikat' }, { name: 'z.txt', type: 'text/plain', content: 'x' }, false),
);
check('Upload: Metadatenfelder dürfen nach der Datei stehen', uploadReordered.statusCode === 201, uploadReordered.json());

const uploadNoTitle = await empUpload(
  multipart({ category: 'sonstiges' }, { name: 'ohne-titel.txt', type: 'text/plain', content: 'x' }),
);
check(
  'Upload ohne Titel → Dateiname als Titel',
  uploadNoTitle.statusCode === 201 && uploadNoTitle.json().document.title === 'ohne-titel.txt',
  uploadNoTitle.json(),
);
const uploadHrCategory = await empUpload(
  multipart({ category: 'vertrag', title: 'Eigener Vertrag' }, { name: 'v.txt', type: 'text/plain', content: 'x' }),
);
check(
  'Upload mit HR-Kategorie "vertrag" → 400 (niemand legt sich selbst einen Vertrag ab)',
  uploadHrCategory.statusCode === 400,
  uploadHrCategory.json(),
);
const uploadBadMime = await empUpload(
  multipart({ category: 'sonstiges', title: 'HTML' }, { name: 'x.html', type: 'text/html', content: '<h1>x</h1>' }),
);
check('Upload mit nicht erlaubtem Dateityp → 400', uploadBadMime.statusCode === 400, uploadBadMime.json());
const uploadSupersedes = await empUpload(
  multipart({ category: 'sonstiges', title: 'V2', supersedes_id: String(annaDocId) }, {
    name: 'v2.txt',
    type: 'text/plain',
    content: 'x',
  }),
);
check('Upload mit supersedes_id → 400 (Versionierung bleibt HR-Sache)', uploadSupersedes.statusCode === 400, uploadSupersedes.json());
const uploadTooBig = await empUpload(
  multipart({ category: 'sonstiges', title: 'Zu groß' }, {
    name: 'gross.txt',
    type: 'text/plain',
    content: 'A'.repeat(11 * 1024 * 1024),
  }),
);
check('Upload über 10 MB → 400', uploadTooBig.statusCode === 400, uploadTooBig.json());
const uploadNoFile = await empUpload(multipart({ category: 'sonstiges', title: 'Ohne Datei' }, null));
check('Upload ohne Datei → 400', uploadNoFile.statusCode === 400, uploadNoFile.json());
const uploadNotMultipart = await empPost('/api/me/documents', { category: 'sonstiges' });
check('Upload ohne multipart → 400', uploadNotMultipart.statusCode === 400, uploadNotMultipart.json());

// ------------------------------------------- Berechtigung je Abwesenheitsart ---
// Anna bekommt die Rolle "Vollzeit" (die Migration hat sie nur bestehenden
// Mitarbeitenden zugewiesen — die Testpersonen entstehen erst danach).
const roleVollzeit = db.prepare("SELECT id FROM roles WHERE name = 'Vollzeit'").get() as { id: number };
const roleMinijob = db.prepare("SELECT id FROM roles WHERE name = 'Minijob'").get() as { id: number };
db.prepare('INSERT INTO employee_roles (employee_id, role_id) VALUES (1, ?)').run(roleVollzeit.id);

const baseTypes = (await empGet('/api/me/leave-types')).json().types as { id: number; name: string }[];
// Eine Art, die nicht "Urlaub" ist — Urlaub wird oben noch gebraucht.
const blockable = baseTypes.find((t) => t.id !== urlaub.id)!;

db.prepare(
  "INSERT INTO absence_type_employee_rules (type_id, employee_id, effect) VALUES (?, 1, 'deny')",
).run(blockable.id);
const afterDeny = (await empGet('/api/me/leave-types')).json().types as { id: number }[];
check(
  `Personenregel deny entfernt „${blockable.name}“ aus der Auswahl`,
  afterDeny.length === baseTypes.length - 1 && !afterDeny.some((t) => t.id === blockable.id),
  afterDeny.length,
);
if (PORTAL_ABSENCE_CAPTURE) {
  const denyPost = await empPost('/api/me/leave-requests', {
    type_id: blockable.id,
    date_from: '2027-03-02',
    date_to: '2027-03-03',
  });
  check(
    'Gesperrte Art beantragen → 403 (Lese- und Schreibseite decken sich)',
    denyPost.statusCode === 403,
    denyPost.json(),
  );
}
db.prepare('DELETE FROM absence_type_employee_rules WHERE type_id = ?').run(blockable.id);

// Rollen-Allowlist: nur eine Rolle, die Anna nicht hat.
db.prepare('INSERT INTO absence_type_roles (type_id, role_id) VALUES (?, ?)').run(blockable.id, roleMinijob.id);
const afterAllowlist = (await empGet('/api/me/leave-types')).json().types as { id: number }[];
check(
  'Rollen-Allowlist ohne die eigene Rolle sperrt die Art',
  !afterAllowlist.some((t) => t.id === blockable.id),
  afterAllowlist.length,
);
// Personenregel 'allow' schlägt die Rollen-Allowlist.
db.prepare(
  "INSERT INTO absence_type_employee_rules (type_id, employee_id, effect) VALUES (?, 1, 'allow')",
).run(blockable.id);
const allowWins = (await empGet('/api/me/leave-types')).json().types as { id: number }[];
check(
  "Personenregel 'allow' schlägt die Rollen-Allowlist",
  allowWins.some((t) => t.id === blockable.id),
  allowWins.length,
);
db.prepare('DELETE FROM absence_type_employee_rules WHERE type_id = ?').run(blockable.id);
db.prepare('INSERT INTO absence_type_roles (type_id, role_id) VALUES (?, ?)').run(blockable.id, roleVollzeit.id);
const withOwnRole = (await empGet('/api/me/leave-types')).json().types as { id: number }[];
check(
  'Allowlist mit der eigenen Rolle gibt die Art wieder frei',
  withOwnRole.some((t) => t.id === blockable.id),
  withOwnRole.length,
);
db.prepare('DELETE FROM absence_type_roles WHERE type_id = ?').run(blockable.id);
const restoredTypes = (await empGet('/api/me/leave-types')).json().types as { id: number }[];
check('Ohne Regeln ist die Liste wieder vollständig', restoredTypes.length === baseTypes.length, restoredTypes.length);

// ------------------------------------------- Kalenderrecht der Fachrolle ---
// Anna trägt nur "Vollzeit". Nimmt die Rolle das Kalenderrecht, fällt der
// Kalender weg (403) und /api/auth/me meldet es; eine zweite Rolle, die es
// erlaubt, gibt ihn wieder frei.
const meBefore = await empGet('/api/auth/me');
check('auth/me: Portal-Konto meldet portal.calendar = true', meBefore.json().portal?.calendar === true, meBefore.json().portal);
db.prepare('UPDATE roles SET can_view_calendar = 0 WHERE id = ?').run(roleVollzeit.id);
const calDenied = await empGet('/api/me/calendar?year=2026&month=4');
const meDenied = await empGet('/api/auth/me');
check(
  'Rolle ohne Kalenderrecht: GET /api/me/calendar → 403, auth/me portal.calendar = false',
  calDenied.statusCode === 403 && meDenied.json().portal?.calendar === false,
  { status: calDenied.statusCode, portal: meDenied.json().portal },
);
db.prepare('INSERT INTO employee_roles (employee_id, role_id) VALUES (1, ?)').run(roleMinijob.id);
const calAllowedAgain = await empGet('/api/me/calendar?year=2026&month=4');
check(
  'Zweite Rolle mit Kalenderrecht gibt den Kalender wieder frei',
  calAllowedAgain.statusCode === 200,
  calAllowedAgain.statusCode,
);
db.prepare('DELETE FROM employee_roles WHERE employee_id = 1 AND role_id = ?').run(roleMinijob.id);
db.prepare('UPDATE roles SET can_view_calendar = 1 WHERE id = ?').run(roleVollzeit.id);

if (PORTAL_ABSENCE_CAPTURE) {
  // D4: Krankmeldungen dürfen nie blockiert werden.
  const krankheitType = db
    .prepare("SELECT id FROM absence_types WHERE category = 'krankheit' ORDER BY id LIMIT 1")
    .get() as { id: number };
  db.prepare(
    "INSERT INTO absence_type_employee_rules (type_id, employee_id, effect) VALUES (?, 1, 'deny')",
  ).run(krankheitType.id);
  const sickDespiteDeny = await empPost('/api/me/sick-notes', {
    date_from: '2027-04-05',
    date_to: '2027-04-06',
  });
  check(
    'Krankmeldung trotz deny-Regel → 201 (Kategorie krankheit ist ausgenommen)',
    sickDespiteDeny.statusCode === 201,
    sickDespiteDeny.json(),
  );
  db.prepare('DELETE FROM absence_type_employee_rules WHERE type_id = ?').run(krankheitType.id);
}

// ------------------------------------------------------------- Vier-Augen ---
// Ben bekommt vorübergehend HR-Rechte — er ist damit ein HR-Konto MIT eigenem
// Personalprofil und darf den eigenen Antrag nicht entscheiden. Ein zweites
// Konto für dieselbe Person ginge nicht: users.employee_id ist UNIQUE.
// Die Rolle wird pro Request frisch geladen, das bestehende Token genügt.
db.prepare("UPDATE users SET role = 'admin' WHERE email = 'ben.berg@test.de'").run();
const selfApprove = await app.inject({
  method: 'POST',
  url: `/api/absences/requests/${benReqId}/approve`,
  headers: benAuth,
});
check('Vier-Augen: eigenen Antrag genehmigen → 403', selfApprove.statusCode === 403, selfApprove.json());
const selfReject = await app.inject({
  method: 'POST',
  url: `/api/absences/requests/${benReqId}/reject`,
  headers: benAuth,
  // Feldname `reason`; das Schema greift VOR dem Vier-Augen-Guard, ein
  // falscher Name liefert 400 statt des erwarteten 403.
  payload: { reason: 'Selbstablehnung' },
});
check('Vier-Augen: eigenen Antrag ablehnen → 403', selfReject.statusCode === 403, selfReject.json());
// Derselbe Account darf den Antrag einer ANDEREN Person weiterhin entscheiden
// (eigenes Fenster in 2027, damit es sich mit nichts oben überschneidet).
const annaPendingId = Number(
  insertRequest.run(1, urlaub.id, '2027-05-03', '2027-05-05', 3, 'beantragt').lastInsertRowid,
);
const foreignApprove = await app.inject({
  method: 'POST',
  url: `/api/absences/requests/${annaPendingId}/approve`,
  headers: benAuth,
});
check(
  'Vier-Augen: fremden Antrag genehmigen bleibt möglich',
  foreignApprove.statusCode === 200,
  foreignApprove.json(),
);
db.prepare("UPDATE users SET role = 'mitarbeiter' WHERE email = 'ben.berg@test.de'").run();

// --------------------------------------------- Stammdaten-Änderungsanträge ---
// Anna stellt die Anträge (Portal), das Konto admin@ohrganize.de entscheidet
// (Personalabteilung ohne eigenes Personalprofil).
//
// Für die Vier-Augen-Prüfung wird Ben weiter unten vorübergehend zum
// HR-Konto MIT eigenem Personalprofil gemacht — der Block darüber hat seine
// Rolle wieder zurückgesetzt, deshalb hier erneut.

const felderRes = await empGet('/api/me/change-request-fields');
check(
  'Beantragbare Felder abrufbar',
  felderRes.statusCode === 200 && felderRes.json().fields.some((f: { field: string }) => f.field === 'private_street'),
  felderRes.json(),
);
check(
  'Bankverbindung ist als vertraulich gekennzeichnet',
  felderRes.json().fields.find((f: { field: string }) => f.field === 'iban')?.confidential === true,
);

const crGesperrt = await empPost('/api/me/change-requests', { fields: { hire_date: '2019-01-01' } });
check('Gesperrtes Feld (Eintrittsdatum) → 400', crGesperrt.statusCode === 400, crGesperrt.json());
const crSalary = await empPost('/api/me/change-requests', { fields: { annual_leave_days: '99' } });
check('Gesperrtes Feld (Urlaubsanspruch) → 400', crSalary.statusCode === 400, crSalary.json());
const crMail = await empPost('/api/me/change-requests', { fields: { private_email: 'kein-mail' } });
check('Ungültige E-Mail → 400', crMail.statusCode === 400, crMail.json());
const crIban = await empPost('/api/me/change-requests', { fields: { iban: 'DE00' } });
check('Ungültige IBAN → 400', crIban.statusCode === 400, crIban.json());
const crPlz = await empPost('/api/me/change-requests', { fields: { private_zip: 'ABCDE' } });
check('Ungültige Postleitzahl → 400', crPlz.statusCode === 400, crPlz.json());
const crKvnr = await empPost('/api/me/change-requests', { fields: { health_insurance_number: 'A123456781' } });
check('Ungültige Krankenversicherungsnummer → 400', crKvnr.statusCode === 400, crKvnr.json());
const crLeer = await empPost('/api/me/change-requests', { fields: {} });
check('Antrag ohne Feld → 400', crLeer.statusCode === 400, crLeer.json());

const crAnlegen = await empPost('/api/me/change-requests', {
  fields: {
    private_street: '  Musterweg 5 ',
    private_zip: '80331',
    private_city: 'München',
    private_email: '  Anna.Privat@Example.DE ',
    iban: 'de02 1203 0000 0000 2020 51',
    health_insurance_number: ' a123 456 780 ',
  },
  note: 'Umzug zum 1. des Monats',
});
check('Änderungsantrag anlegen → 201', crAnlegen.statusCode === 201, crAnlegen.json());
const crId = crAnlegen.json().request.id as number;
const crFelder = crAnlegen.json().request.fields as { field: string; new_value: string | null; masked?: boolean }[];
check(
  'E-Mail wird normalisiert (klein, ohne Leerzeichen)',
  crFelder.find((f) => f.field === 'private_email')?.new_value === 'anna.privat@example.de',
  crFelder,
);
check(
  'Krankenversicherungsnummer wird normalisiert',
  crFelder.find((f) => f.field === 'health_insurance_number')?.new_value === 'A123456780',
  crFelder,
);
check(
  'IBAN wird normalisiert und im Portal maskiert',
  crFelder.find((f) => f.field === 'iban')?.masked === true &&
    /^•+2051$/.test(crFelder.find((f) => f.field === 'iban')?.new_value ?? ''),
  crFelder.find((f) => f.field === 'iban'),
);

const crZweiter = await empPost('/api/me/change-requests', { fields: { private_city: 'Berlin' } });
check('Zweiter offener Antrag → 409', crZweiter.statusCode === 409, crZweiter.json());

const vorEntscheidung = db.prepare('SELECT private_city, iban FROM employees WHERE id = 1').get() as {
  private_city: string | null;
  iban: string | null;
};
check(
  'Personalakte bleibt bis zur Entscheidung unverändert',
  vorEntscheidung.private_city === null && vorEntscheidung.iban === null,
  vorEntscheidung,
);

const crFremdRueckzug = await app.inject({
  method: 'POST',
  url: `/api/me/change-requests/${crId}/withdraw`,
  headers: benAuth,
});
check('Fremden Antrag zurückziehen → 404 (verrät nicht einmal die Existenz)', crFremdRueckzug.statusCode === 404);

const crAlsMitarbeiter = await empGet('/api/employees/change-requests');
check('HR-Liste mit Mitarbeiter-Token → 403', crAlsMitarbeiter.statusCode === 403);

const crHrListe = await app.inject({
  method: 'GET',
  url: '/api/employees/change-requests?status=beantragt',
  headers: adminAuth,
});
const crHr = crHrListe.json().requests.find((r: { id: number }) => r.id === crId);
check(
  'Personalabteilung sieht den Antrag mit Klartext-IBAN',
  crHrListe.statusCode === 200 &&
    crHr?.fields.find((f: { field: string }) => f.field === 'iban')?.new_value === 'DE02120300000000202051',
  crHr?.fields,
);
check('Offene Anträge werden gezählt', crHrListe.json().open_count >= 1, crHrListe.json().open_count);

const crAblehnenOhneGrund = await app.inject({
  method: 'POST',
  url: `/api/employees/change-requests/${crId}/decide`,
  headers: adminAuth,
  payload: { decision: 'abgelehnt' },
});
check('Ablehnen ohne Begründung → 400', crAblehnenOhneGrund.statusCode === 400, crAblehnenOhneGrund.json());

// Vier-Augen: Ben stellt einen Antrag zum EIGENEN Profil und entscheidet ihn
// selbst. Dafür wird er erneut zum HR-Konto — die Rolle wird pro Request
// frisch aus users geladen, das bestehende Token genügt.
db.prepare("UPDATE users SET role = 'admin' WHERE email = 'ben.berg@test.de'").run();
const crBen = await app.inject({
  method: 'POST',
  url: '/api/me/change-requests',
  headers: benAuth,
  payload: { fields: { private_city: 'Hamburg' } },
});
check('Ben stellt einen eigenen Antrag → 201', crBen.statusCode === 201, crBen.json());
const crBenId = crBen.json().request.id as number;
const crBenSelbst = await app.inject({
  method: 'POST',
  url: `/api/employees/change-requests/${crBenId}/decide`,
  headers: benAuth,
  payload: { decision: 'genehmigt' },
});
check('Vier-Augen: eigenen Änderungsantrag genehmigen → 400', crBenSelbst.statusCode === 400, crBenSelbst.json());
const crBenAblehnen = await app.inject({
  method: 'POST',
  url: `/api/employees/change-requests/${crBenId}/decide`,
  headers: benAuth,
  payload: { decision: 'abgelehnt', decision_note: 'Doch nicht nötig' },
});
check('Eigenen Antrag ablehnen bleibt erlaubt (Rückzug)', crBenAblehnen.statusCode === 200, crBenAblehnen.json());
db.prepare("UPDATE users SET role = 'mitarbeiter' WHERE email = 'ben.berg@test.de'").run();

const crGenehmigen = await app.inject({
  method: 'POST',
  url: `/api/employees/change-requests/${crId}/decide`,
  headers: adminAuth,
  payload: { decision: 'genehmigt', decision_note: 'Meldebescheinigung liegt vor' },
});
check('Genehmigen durch die Personalabteilung → 200', crGenehmigen.statusCode === 200, crGenehmigen.json());
const nachEntscheidung = db
  .prepare('SELECT private_street, private_zip, private_city, private_email, iban FROM employees WHERE id = 1')
  .get() as Record<string, string | null>;
check(
  'Personalakte übernimmt die beantragten Werte',
  nachEntscheidung.private_street === 'Musterweg 5' &&
    nachEntscheidung.private_zip === '80331' &&
    nachEntscheidung.private_city === 'München' &&
    nachEntscheidung.private_email === 'anna.privat@example.de' &&
    nachEntscheidung.iban === 'DE02120300000000202051',
  nachEntscheidung,
);
const crNochmal = await app.inject({
  method: 'POST',
  url: `/api/employees/change-requests/${crId}/decide`,
  headers: adminAuth,
  payload: { decision: 'abgelehnt', decision_note: 'zu spät' },
});
check('Zweite Entscheidung → 409', crNochmal.statusCode === 409, crNochmal.json());

const crAuditZeile = db
  .prepare("SELECT details FROM audit_log WHERE action = 'employee_change_request.approve' ORDER BY id DESC LIMIT 1")
  .get() as { details: string } | undefined;
check(
  'Genehmigung steht mit den überschriebenen Werten im Protokoll',
  !!crAuditZeile && JSON.parse(crAuditZeile.details).applied.some((a: { field: string }) => a.field === 'iban'),
  crAuditZeile?.details,
);
const crAuditAntrag = db
  .prepare("SELECT details FROM audit_log WHERE action = 'me.change_request.create' ORDER BY id DESC LIMIT 1")
  .get() as { details: string } | undefined;
check(
  'Der Antrag selbst protokolliert nur Feldnamen, keine Werte',
  !!crAuditAntrag && !crAuditAntrag.details.includes('DE02120300000000202051'),
  crAuditAntrag?.details,
);

// Nach der Entscheidung ist wieder ein Antrag möglich, und er lässt sich zurückziehen.
const crNeu = await empPost('/api/me/change-requests', { fields: { private_phone: '089 1234567' } });
check('Nach der Entscheidung ist ein neuer Antrag möglich → 201', crNeu.statusCode === 201, crNeu.json());
const crRueckzug = await empPost(`/api/me/change-requests/${crNeu.json().request.id}/withdraw`);
check('Eigenen Antrag zurückziehen → 200', crRueckzug.statusCode === 200, crRueckzug.json());
check(
  'Zurückgezogener Antrag hat den Status zurueckgezogen',
  crRueckzug.json().request.status === 'zurueckgezogen',
  crRueckzug.json().request.status,
);
const crRueckzugNochmal = await empPost(`/api/me/change-requests/${crNeu.json().request.id}/withdraw`);
check('Zurückgezogenen Antrag erneut zurückziehen → 409', crRueckzugNochmal.statusCode === 409);
const crEigeneListe = await empGet('/api/me/change-requests');
check(
  'Eigene Antragsliste enthält nur eigene Anträge',
  crEigeneListe.json().requests.length >= 2 &&
    !crEigeneListe.json().requests.some((r: { id: number }) => r.id === crBenId),
  crEigeneListe.json().requests.map((r: { id: number; status: string }) => `${r.id}:${r.status}`),
);

// ------------------------------------------ Audit in derselben Transaktion ---
// Ein TEMP-Trigger auf derselben Verbindung, über die auch die Routen
// schreiben, weist jeden Audit-Eintrag ab: Die Anfrage scheitert (5xx), und
// von der fachlichen Änderung bleibt nichts stehen.
{
  async function withBrokenAudit<T>(fn: () => Promise<T>): Promise<T> {
    db.exec("CREATE TEMP TRIGGER audit_kaputt BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT, 'audit kaputt'); END;");
    try {
      return await fn();
    } finally {
      db.exec('DROP TRIGGER IF EXISTS audit_kaputt');
    }
  }
  const countOf = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

  // Änderungsantrag im Portal: Der Service schreibt in seiner eigenen
  // Transaktion, die Route schachtelt sie mit dem Audit-Eintrag.
  const requestsBefore = countOf('employee_change_requests');
  const brokenCreate = await withBrokenAudit(() => empPost('/api/me/change-requests', { fields: { private_city: 'Augsburg' } }));
  check(
    'Audit kaputt: Änderungsantrag scheitert (5xx), kein Antrag gespeichert',
    brokenCreate.statusCode >= 500 && countOf('employee_change_requests') === requestsBefore,
    { status: brokenCreate.statusCode },
  );

  // Entscheidung der Personalabteilung: weder die Akte noch der Status
  // ändern sich.
  const pending = await empPost('/api/me/change-requests', { fields: { private_city: 'Augsburg' } });
  const pendingId = pending.json().request?.id as number;
  const cityOf = () => (db.prepare('SELECT private_city FROM employees WHERE id = 1').get() as { private_city: string | null }).private_city;
  const cityBefore = cityOf();
  const decide = () =>
    app.inject({
      method: 'POST',
      url: `/api/employees/change-requests/${pendingId}/decide`,
      headers: adminAuth,
      payload: { decision: 'genehmigt' },
    });
  const brokenDecide = await withBrokenAudit(decide);
  const statusOf = () =>
    (db.prepare('SELECT status FROM employee_change_requests WHERE id = ?').get(pendingId) as { status: string }).status;
  check(
    'Audit kaputt: Genehmigung scheitert (5xx), Akte und Antrag unverändert',
    pending.statusCode === 201 && brokenDecide.statusCode >= 500 && cityOf() === cityBefore && statusOf() === 'beantragt',
    { status: brokenDecide.statusCode, city: cityOf(), request: statusOf() },
  );
  const healedDecide = await decide();
  check(
    'Audit heil: Genehmigung gelingt, Akte übernimmt den Wert',
    healedDecide.statusCode === 200 && cityOf() === 'Augsburg' && statusOf() === 'genehmigt',
    healedDecide.json(),
  );

  // Dokument-Upload: Die Datei liegt schon im Storage, wenn die Transaktion
  // scheitert; der catch-Zweig räumt sie wieder ab.
  const docsBefore = countOf('documents');
  const filesBefore = countOf('files');
  const brokenUpload = await withBrokenAudit(() =>
    empUpload(multipart({ category: 'sonstiges', title: 'Audit-Probe' }, { name: 'probe.txt', type: 'text/plain', content: 'x' })),
  );
  check(
    'Audit kaputt: Upload scheitert (5xx), kein Dokument, Datei wieder entfernt',
    brokenUpload.statusCode >= 500 && countOf('documents') === docsBefore && countOf('files') === filesBefore,
    { status: brokenUpload.statusCode },
  );
}

// ------------------------------------------------ Ankuendigungen & Umfragen ---
// Anna: Abteilung Technik (1), Team Backend (1), Standort Muenchen (1).
// Carla: neue Unterabteilung Support (2) unter Technik, ohne Team, Standort 2.
db.prepare("INSERT INTO locations (name, bundesland) VALUES ('Berlin', 'BE')").run();
db.prepare("INSERT INTO departments (name, parent_id) VALUES ('Support', 1)").run();
insertEmp.run('Carla', 'Cruz', 'carla.cruz@test.de', '2022-01-01', 30, 'Support', 2, 2, null); // id 3
db.prepare(
  "INSERT INTO users (email, name, password_hash, role, employee_id) VALUES ('carla.cruz@test.de', 'Carla Cruz', ?, 'mitarbeiter', 3)",
).run(hash);
const loginCarla = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'carla.cruz@test.de', password: 'geheim123' } });
const carlaAuth = { authorization: `Bearer ${loginCarla.json().token as string}` };
const carlaGet = (url: string) => app.inject({ method: 'GET', url, headers: carlaAuth });

const adminPostComm = (url: string, payload: Record<string, unknown>) =>
  app.inject({ method: 'POST', url, headers: adminAuth, payload });
const { todayIso } = await import('../../core/dates.js');
const today = todayIso();

const annAlle = await adminPostComm('/api/communication/announcements', {
  title: 'An alle', body: 'x', audience_type: 'alle', audience_id: null, publish_at: '2020-01-01', expires_at: null, requires_ack: true,
});
const annTechnik = await adminPostComm('/api/communication/announcements', {
  title: 'Technik samt Unterabteilungen', body: 'x', audience_type: 'abteilung', audience_id: 1, publish_at: '2020-01-01', expires_at: null, requires_ack: false,
});
const annTeam = await adminPostComm('/api/communication/announcements', {
  title: 'Nur Team Backend', body: 'x', audience_type: 'team', audience_id: 1, publish_at: '2020-01-01', expires_at: null, requires_ack: false,
});
const annGeplant = await adminPostComm('/api/communication/announcements', {
  title: 'Geplant', body: 'x', audience_type: 'alle', audience_id: null, publish_at: '2999-01-01', expires_at: null, requires_ack: false,
});
const annAbgelaufen = await adminPostComm('/api/communication/announcements', {
  title: 'Abgelaufen', body: 'x', audience_type: 'alle', audience_id: null, publish_at: '2020-01-01', expires_at: '2020-02-01', requires_ack: false,
});
const dl = await adminPostComm('/api/communication/distribution-lists', {
  name: 'Standort Berlin', members: [{ member_type: 'standort', member_id: 2 }],
});
const annVerteiler = await adminPostComm('/api/communication/announcements', {
  title: 'Nur Berlin', body: 'x', audience_type: 'verteiler', audience_id: dl.json().distribution_list.id, publish_at: today, expires_at: today, requires_ack: false,
});
check(
  'Fixtures Ankuendigungen angelegt',
  [annAlle, annTechnik, annTeam, annGeplant, annAbgelaufen, dl, annVerteiler].every((r) => r.statusCode === 201),
  [annAlle, annTechnik, annTeam, annGeplant, annAbgelaufen, dl, annVerteiler].map((r) => r.json()),
);

const titles = (res: { json: () => { announcements: { title: string }[] } }) =>
  res.json().announcements.map((a) => a.title).sort();
const annaAnn = await empGet('/api/me/announcements');
check(
  'Anna sieht alle, Technik und Team; nicht geplant, abgelaufen, Berlin',
  annaAnn.statusCode === 200 && JSON.stringify(titles(annaAnn)) === JSON.stringify(['An alle', 'Nur Team Backend', 'Technik samt Unterabteilungen']),
  titles(annaAnn),
);
const carlaAnn = await carlaGet('/api/me/announcements');
check(
  'Carla sieht alle, Technik (ueber Unterabteilung) und Berlin (Verteiler); nicht Team',
  JSON.stringify(titles(carlaAnn)) === JSON.stringify(['An alle', 'Nur Berlin', 'Technik samt Unterabteilungen']),
  titles(carlaAnn),
);
const alleId = annAlle.json().announcement.id as number;
check(
  'Ankuendigung traegt requires_ack und acked_at null',
  annaAnn.json().announcements.find((a: { id: number }) => a.id === alleId)?.requires_ack === true &&
    annaAnn.json().announcements.find((a: { id: number }) => a.id === alleId)?.acked_at === null,
);
const ack = await empPost(`/api/me/announcements/${alleId}/ack`);
const ackAgain = await empPost(`/api/me/announcements/${alleId}/ack`);
check('Lesebestaetigung -> 204, Wiederholung ebenfalls 204', ack.statusCode === 204 && ackAgain.statusCode === 204, ack.body);
const afterAck = await empGet('/api/me/announcements');
check(
  'acked_at nach Bestaetigung gesetzt',
  typeof afterAck.json().announcements.find((a: { id: number }) => a.id === alleId)?.acked_at === 'string',
);
const ackForeign = await empPost(`/api/me/announcements/${annVerteiler.json().announcement.id}/ack`);
check('Bestaetigung fremder Ankuendigung -> 404', ackForeign.statusCode === 404);
const signUnknown = await empPost(`/api/me/announcements/${alleId}/attachments/999/sign`);
check('Anhang-Signatur fuer fremde Datei -> 404', signUnknown.statusCode === 404);
const hrQuote = await app.inject({ method: 'GET', url: `/api/communication/announcements/${alleId}`, headers: adminAuth });
check('HR-Seite zaehlt die Bestaetigung (1 von 3)', hrQuote.json().announcement.ack_count === 1 && hrQuote.json().announcement.recipients === 3, hrQuote.json());

// Gespraechsprotokolle: das Portal liefert nur Stufe 3; 'hr_vorgesetzte' geht an
// die Fuehrung (leadership/meetingRoutes.ts), 'nur_hr' bleibt bei der HR.
const meetingIds: Record<string, number> = {};
for (const visibility of ['nur_hr', 'hr_vorgesetzte', 'hr_vorgesetzte_mitarbeiter']) {
  const created = await adminPostComm('/api/communication/meetings', {
    employee_id: 1, meeting_date: today, occasion: 'einzelgespraech', participants: null,
    content: `Inhalt ${visibility}`, agreements: null, follow_up_date: null, visibility,
  });
  meetingIds[visibility] = created.json().meeting?.id;
}
const annaMeetings = await empGet('/api/me/meetings');
const annaMeetingRows = (annaMeetings.json().meetings ?? []) as Record<string, unknown>[];
check(
  'Portal: Anna sieht nur das Protokoll der Stufe „HR, Führungskräfte und Mitarbeitende“, ohne Sichtbarkeit und Autor',
  annaMeetings.statusCode === 200 &&
    annaMeetingRows.length === 1 &&
    annaMeetingRows[0].id === meetingIds.hr_vorgesetzte_mitarbeiter &&
    !('visibility' in annaMeetingRows[0]) &&
    !('created_by_user_id' in annaMeetingRows[0]),
  annaMeetingRows,
);
const carlaMeetings = await carlaGet('/api/me/meetings');
check('Portal: Carla sieht keine Protokolle anderer Personen', carlaMeetings.statusCode === 200 && (carlaMeetings.json().meetings as unknown[]).length === 0, carlaMeetings.json());

// Umfragen
const svTeam = await adminPostComm('/api/communication/surveys', {
  // Mindestens 2 (Schema-Untergrenze): Mit 1 waere die einzige Antwort einer
  // Person zuzuordnen; die Auswertung unten bleibt deshalb gesperrt.
  title: 'Team-Puls', description: null, audience_type: 'team', audience_id: 1, date_from: '2020-01-01', date_to: '2999-01-01', min_participants: 2,
  questions: [
    { kind: 'skala', text: 'Stimmung?', scale_max: 5 },
    { kind: 'einfachauswahl', text: 'Homeoffice?', options: ['Nie', 'Oft'] },
  ],
});
const svAbgelaufen = await adminPostComm('/api/communication/surveys', {
  title: 'Abgelaufen', description: null, audience_type: 'alle', audience_id: null, date_from: '2020-01-01', date_to: '2020-02-01',
  questions: [{ kind: 'freitext', text: 'Frei?' }],
});
await adminPostComm(`/api/communication/surveys/${svAbgelaufen.json().survey.id}/status`, { status: 'laufend' });
const svEntwurf = await adminPostComm('/api/communication/surveys', {
  title: 'Entwurf', description: null, audience_type: 'alle', audience_id: null, date_from: '2020-01-01', date_to: '2999-01-01',
  questions: [{ kind: 'freitext', text: 'Frei?' }],
});
const svId = svTeam.json().survey.id as number;
const beforeStart = await empGet('/api/me/surveys');
check('Umfrage im Entwurf ist unsichtbar', beforeStart.statusCode === 200 && beforeStart.json().surveys.length === 0, beforeStart.json());
await adminPostComm(`/api/communication/surveys/${svId}/status`, { status: 'laufend' });
const annaSv = await empGet('/api/me/surveys');
check('Anna sieht die laufende Team-Umfrage, nicht die mit vergangenem Enddatum', annaSv.json().surveys.length === 1 && annaSv.json().surveys[0].participated === false, annaSv.json());
const carlaSv = await carlaGet('/api/me/surveys');
check('Carla (nicht im Team) sieht sie nicht', carlaSv.json().surveys.length === 0);
const detailSv = await empGet(`/api/me/surveys/${svId}`);
check('Umfrage-Detail mit Fragen', detailSv.statusCode === 200 && detailSv.json().survey.questions.length === 2, detailSv.json());
const carlaDetail = await carlaGet(`/api/me/surveys/${svId}`);
check('Fremde Umfrage -> 404', carlaDetail.statusCode === 404);
const qIds = detailSv.json().survey.questions.map((q: { id: number }) => q.id) as number[];
const badAnswer = await empPost(`/api/me/surveys/${svId}/responses`, { answers: [{ question_id: qIds[0], value: 9 }] });
check('Ungueltiger Skalenwert -> 400', badAnswer.statusCode === 400);
const spoof = await empPost(`/api/me/surveys/${svId}/responses`, { employee_id: 2, answers: [{ question_id: qIds[0], value: 4 }, { question_id: qIds[1], value: 'Oft' }] });
check('Teilnahme -> 201 (employee_id im Body wird ignoriert)', spoof.statusCode === 201, spoof.json());
const twice = await empPost(`/api/me/surveys/${svId}/responses`, { answers: [{ question_id: qIds[0], value: 3 }] });
check('Zweite Teilnahme -> 409', twice.statusCode === 409);
const afterSv = await empGet('/api/me/surveys');
check('participated nach Teilnahme true', afterSv.json().surveys[0].participated === true);
const participationOwner = db.prepare('SELECT employee_id FROM survey_participations WHERE survey_id = ?').all(svId) as { employee_id: number }[];
check('Teilnahme-Marker gehoert Anna (1), nicht dem Body-Wert', participationOwner.length === 1 && participationOwner[0].employee_id === 1, participationOwner);
const hrResults = await app.inject({ method: 'GET', url: `/api/communication/surveys/${svId}/results`, headers: adminAuth });
check(
  'HR-Auswertung zaehlt die Portal-Antwort, bleibt unter der Mindestteilnehmerzahl aber gesperrt',
  hrResults.statusCode === 403 &&
    hrResults.json().error.code === 'MIN_PARTICIPANTS_NOT_REACHED' &&
    hrResults.json().error.details.current === 1,
  hrResults.json(),
);
check('Entwurf-Fixture angelegt', svEntwurf.statusCode === 201);

// ------------------------------------------------------ Sofortiger Widerruf ---
// Rolle/Verknüpfung werden pro Request frisch geladen — Änderungen wirken
// sofort, nicht erst nach Ablauf der Token-Laufzeit.
db.prepare("UPDATE users SET employee_id = NULL WHERE email = 'ben.berg@test.de'").run();
const unlinked = await app.inject({ method: 'GET', url: '/api/me/profile', headers: benAuth });
check('Entfernte Profil-Verknüpfung wirkt sofort (altes Token → 403)', unlinked.statusCode === 403, unlinked.json());
db.prepare("UPDATE users SET role = 'mitarbeiter' WHERE email = 'admin@ohrganize.de'").run();
const demoted = await app.inject({ method: 'GET', url: '/api/employees', headers: adminAuth });
check('Rollenentzug wirkt sofort (Admin-Token → 403)', demoted.statusCode === 403, demoted.json());
db.prepare("UPDATE users SET role = 'admin' WHERE email = 'admin@ohrganize.de'").run();
// Löschung: eigenes Wegwerf-Konto ohne Aktivität (Konten mit Anträgen sind
// per FK absichtlich nicht hart löschbar).
db.prepare(
  "INSERT INTO users (email, name, password_hash, role, employee_id) VALUES ('temp@test.de', 'Temp', ?, 'mitarbeiter', 2)",
).run(hash);
const loginTemp = await app.inject({
  method: 'POST',
  url: '/api/auth/login',
  payload: { email: 'temp@test.de', password: 'geheim123' },
});
const tempAuth = { authorization: `Bearer ${loginTemp.json().token as string}` };
db.prepare("DELETE FROM users WHERE email = 'temp@test.de'").run();
const deleted = await app.inject({ method: 'GET', url: '/api/me/profile', headers: tempAuth });
check('Gelöschtes Konto wirkt sofort (altes Token → 401)', deleted.statusCode === 401, deleted.json());

await app.close();
closeDb();
try {
  fs.rmSync(process.env.OHRGANIZE_DATA_DIR!, { recursive: true, force: true });
} catch {
  // Windows/WAL-Reste sind unkritisch.
}

if (failures > 0) {
  console.error(`${failures} Smoke-Checks fehlgeschlagen`);
  process.exit(1);
}
console.log('Alle Smoke-Checks des Self-Service-Moduls bestanden.');
