import type { FastifyInstance } from 'fastify';
import {
  ADMIN_AREAS,
  PROBATION_NOTICE_DAYS,
  RESIDENCE_PERMIT_WARN_DAYS,
  QUALIFICATION_WARN_DAYS,
  EQUIPMENT_RETURN_NOTICE_DAYS,
  birthdayMonthDays,
  permits,
  type AdminArea,
} from '@ohrganize/shared';
import { getDb } from '../db/db.js';
import { permissionsFor } from './permissions.js';
import { todayIso, addDaysIso } from './dates.js';

/**
 * Aggregierte Kennzahlen für das Dashboard — bewusst im Core statt in einem
 * Fachmodul, weil hier modulübergreifend gelesen wird (nur SELECTs).
 *
 * SICHERHEIT — bitte nicht wegoptimieren: `/api/dashboard` steht in
 * ALWAYS_ALLOWED (permissions.ts), der globale Hook prüft für diese Route also
 * KEINEN Bereich. Die Rechteprüfung passiert deshalb hier im Handler, Block für
 * Block. Ohne sie sähe z. B. eine Rolle ohne `personal` Namen und Geburtstage
 * der Belegschaft und eine Rolle ohne `abwesenheit` die Abwesenheitstage je
 * Monat. Offene Vorgänge (Anträge, Krankmeldungen, Dokumente) liest das
 * Dashboard aus den Endpunkten der Fachseiten, die der globale Hook prüft.
 *
 * Zwei Regeln dabei:
 * 1. Gesperrte Blöcke werden gar nicht erst abgefragt (kein Datenfluss, der
 *    versehentlich doch in die Antwort rutschen kann — und weniger Last).
 * 2. Gesperrte Blöcke FEHLEN in der Antwort, statt mit 0/[] gefüllt zu werden.
 *    Eine Null wäre eine Falschaussage ("0 offene Anträge", wo in Wahrheit
 *    welche liegen); ein fehlendes Feld kann der Client als "kein Recht"
 *    erkennen. `allowed_areas` sagt ihm zusätzlich, warum.
 */
export async function dashboardRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/dashboard', async (req) => {
    const db = getDb();
    const today = todayIso();
    const yearStart = `${today.slice(0, 4)}-01-01`;

    const permissions = permissionsFor(req.user.admin_role_id);
    // Das Dashboard aggregiert ausschließlich — 'lesen' genügt, sonst wäre eine
    // Nur-Lese-Rolle auf ihrer eigenen Startseite blind.
    const may = (area: AdminArea) => permits(permissions[area], 'lesen');
    // Geburtsdatum, Probezeit und Aufenthaltstitel sind keine
    // Verzeichnisdaten: Leitungsebene nur mit dem Recht (core/executiveGate.ts).
    const executiveOk = may('leitung') ? 1 : 0;

    const mayPersonal = may('personal');
    const mayAbwesenheit = may('abwesenheit');
    const mayLeistung = may('leistung');
    const mayRecruiting = may('recruiting');
    const mayKommunikation = may('kommunikation');

    const count = (sql: string, ...params: unknown[]) =>
      (db.prepare(sql).get(...params) as { n: number }).n;

    // Nur, was das Dashboard anzeigt. Offene Antraege, Krankmeldungen,
    // Dokumente und Gehaltsantraege liest es aus den Endpunkten der Fachseiten
    // (dashboardModel.ts), Zaehler dafuer hier waeren Arbeit ohne Empfaenger.

    // --- Personal (Abteilungen, Geburtstage) --------------------------------
    let byDepartment: unknown[] | undefined;
    let upcomingBirthdays: unknown[] | undefined;
    let birthdays_today: unknown[] | undefined;
    let personnel_deadlines: unknown[] | undefined;
    if (mayPersonal) {
      // Fristen der Personalakte: Probezeitende der aktuellen Vertragsversion
      // in den naechsten PROBATION_NOTICE_DAYS Tagen, Aufenthaltstitel und
      // Qualifikationen, die in RESIDENCE_PERMIT_WARN_DAYS bzw.
      // QUALIFICATION_WARN_DAYS ablaufen oder schon abgelaufen sind, und ein
      // Austritt in EQUIPMENT_RETURN_NOTICE_DAYS (oder vorbei) mit noch nicht
      // zurueckgegebenen Arbeitsmitteln (auch bei Ausgeschiedenen, bis alles
      // zurueck ist).
      const probationUntil = addDaysIso(today, PROBATION_NOTICE_DAYS);
      const permitUntil = addDaysIso(today, RESIDENCE_PERMIT_WARN_DAYS);
      const qualificationUntil = addDaysIso(today, QUALIFICATION_WARN_DAYS);
      const exitUntil = addDaysIso(today, EQUIPMENT_RETURN_NOTICE_DAYS);
      personnel_deadlines = db
        .prepare(
          `SELECT e.id, e.first_name, e.last_name, 'probezeit' AS kind, c.probation_end AS date,
                  NULL AS label, NULL AS item_id, NULL AS count
           FROM contracts c
           JOIN employees e ON e.id = c.employee_id
           WHERE e.status = 'aktiv' AND c.probation_end IS NOT NULL AND (e.executive = 0 OR ? = 1)
             AND c.probation_end >= ? AND c.probation_end <= ?
             AND c.valid_from <= ? AND (c.valid_to IS NULL OR c.valid_to >= ?)
           UNION ALL
           SELECT id, first_name, last_name, 'aufenthaltstitel' AS kind, residence_permit_until AS date,
                  NULL AS label, NULL AS item_id, NULL AS count
           FROM employees
           WHERE status = 'aktiv' AND residence_permit_until IS NOT NULL AND residence_permit_until <= ?
             AND (executive = 0 OR ? = 1)
           UNION ALL
           SELECT e.id, e.first_name, e.last_name, 'qualifikation' AS kind, q.valid_until AS date,
                  q.name AS label, q.id AS item_id, NULL AS count
           FROM employee_qualifications q
           JOIN employees e ON e.id = q.employee_id
           WHERE e.status = 'aktiv' AND q.valid_until IS NOT NULL AND q.valid_until <= ?
             AND (e.executive = 0 OR ? = 1)
             -- Erneuert: Ein spaeter erworbener Eintrag derselben Art (gleicher
             -- Name wie im Filter der Personalliste), der laenger oder
             -- unbefristet gilt, loest den alten ab; bei gleichem Erwerbstag
             -- der spaeter angelegte. Ein aelterer unbefristeter Eintrag
             -- (Fuehrerschein Klasse B) verdeckt keine befristete Klasse.
             -- Fehlt einem der beiden das Erwerbsdatum, ist die Reihenfolge
             -- unbekannt (etwa ein alter Kurs, nachgetragen nach dem neuen),
             -- dann zaehlt nur ein laenger gueltiger, selbst befristeter
             -- Eintrag: Ein unbefristeter kann dann ebenso eine andere Klasse
             -- sein (Fuehrerschein B neben CE unter demselben Namen), und eine
             -- uebersehene Frist wiegt schwerer als ein Hinweis zu viel.
             AND NOT EXISTS (
               SELECT 1 FROM employee_qualifications q2
               WHERE q2.employee_id = q.employee_id AND q2.id != q.id AND q2.name = q.name
                 AND (q2.valid_until IS NULL OR q2.valid_until > q.valid_until)
                 AND (q2.acquired_on > q.acquired_on
                      OR (q2.acquired_on = q.acquired_on AND q2.id > q.id)
                      OR ((q2.acquired_on IS NULL OR q.acquired_on IS NULL) AND q2.valid_until IS NOT NULL)))
           UNION ALL
           SELECT e.id, e.first_name, e.last_name, 'arbeitsmittel' AS kind, e.exit_date AS date,
                  NULL AS label, NULL AS item_id, COUNT(*) AS count
           FROM employee_equipment x
           JOIN employees e ON e.id = x.employee_id
           WHERE e.exit_date IS NOT NULL AND e.exit_date <= ?
             AND (x.returned_on IS NULL OR x.returned_on > ?)
             AND (e.executive = 0 OR ? = 1)
           GROUP BY e.id
           ORDER BY date, last_name, first_name`,
        )
        .all([
          executiveOk, today, probationUntil, today, today,
          permitUntil, executiveOk,
          qualificationUntil, executiveOk,
          exitUntil, today, executiveOk,
        ]);

      byDepartment = db
        .prepare(
          `SELECT d.id AS department_id, COALESCE(d.name, 'Ohne Abteilung') AS department, COUNT(*) AS count
           FROM employees e LEFT JOIN departments d ON d.id = e.department_id
           WHERE e.status = 'aktiv'
           GROUP BY d.id, d.name ORDER BY count DESC`,
        )
        .all();

      upcomingBirthdays = db
        .prepare(
          `SELECT id, first_name, last_name, birth_date,
                  -- Klammern noetig: || bindet in SQLite staerker als + (sonst
                  -- ergaebe der ELSE-Zweig eine Zahl statt eines Datums-Strings).
                  CASE WHEN substr(birth_date, 6) >= substr(?, 6)
                       THEN substr(?, 1, 4) || '-' || substr(birth_date, 6)
                       ELSE (CAST(substr(?, 1, 4) AS INTEGER) + 1) || '-' || substr(birth_date, 6)
                  END AS next_birthday
           FROM employees
           WHERE status = 'aktiv' AND birth_date IS NOT NULL AND (executive = 0 OR ? = 1)
           ORDER BY next_birthday LIMIT 5`,
        )
        .all([today, today, today, executiveOk]);

      // Alle, die heute Geburtstag haben (Kopf des Dashboards), ohne die
      // Grenze der Vorschau; die Regel (29. Februar) steht in shared/dashboard.ts.
      const monthDays = birthdayMonthDays(today);
      birthdays_today = db
        .prepare(
          `SELECT id, first_name, last_name FROM employees
           WHERE status = 'aktiv' AND birth_date IS NOT NULL AND (executive = 0 OR ? = 1)
             AND substr(birth_date, 6, 5) IN (${monthDays.map(() => '?').join(',')})
           ORDER BY last_name, first_name`,
        )
        .all([executiveOk, ...monthDays]);
    }

    // --- Abwesenheit: Tage je Monat ------------------------------------------
    let absenceDaysByMonth: unknown[] | undefined;
    if (mayAbwesenheit) {
      // `date_to >= ?` filtert nichts weg (date_to liegt nie vor date_from,
      // die Routen weisen das ab), gibt dem Planer aber die Grenze fuer den
      // Index (status, date_to); ohne sie las er alle genehmigten Antraege
      // seit Inbetriebnahme (Migration 205_absence_query_indexes).
      absenceDaysByMonth = db
        .prepare(
          `SELECT substr(date_from, 1, 7) AS month, ROUND(SUM(days_counted), 1) AS days
           FROM absence_requests
           WHERE status = 'genehmigt' AND date_from >= ? AND date_from <= ? AND date_to >= ?
           GROUP BY substr(date_from, 1, 7) ORDER BY month`,
        )
        .all([yearStart, `${today.slice(0, 4)}-12-31`, yearStart]);
    }

    // --- Recruiting: Interviews ---------------------------------------------
    let upcomingInterviewsCount: number | undefined;
    let upcomingInterviews: unknown[] | undefined;
    if (mayRecruiting) {
      upcomingInterviewsCount = count(
        `SELECT COUNT(*) n FROM interviews WHERE status = 'geplant' AND substr(scheduled_at, 1, 10) >= ?`,
        today,
      );

      upcomingInterviews = db
        .prepare(
          `SELECT i.id, i.kind, i.scheduled_at, p.title AS posting_title,
                  c.first_name, c.last_name
           FROM interviews i
           JOIN applications a ON a.id = i.application_id
           JOIN candidates c ON c.id = a.candidate_id
           JOIN job_postings p ON p.id = a.posting_id
           WHERE i.status = 'geplant' AND substr(i.scheduled_at, 1, 10) >= ?
           ORDER BY i.scheduled_at LIMIT 5`,
        )
        .all([today]);
    }

    // --- Leistung -----------------------------------------------------------
    let upcomingMeetings: unknown[] | undefined;
    if (mayLeistung) {
      upcomingMeetings = db
        .prepare(
          `SELECT m.id, m.kind, m.scheduled_date, e.first_name, e.last_name
           FROM feedback_meetings m JOIN employees e ON e.id = m.employee_id
           WHERE m.status = 'geplant' AND m.scheduled_date >= ? AND m.scheduled_date <= ?
           ORDER BY m.scheduled_date LIMIT 8`,
        )
        .all([today, addDaysIso(today, 21)]);
    }

    // --- Kommunikation: laufende Umfragen -----------------------------------
    let runningSurveys: unknown[] | undefined;
    if (mayKommunikation) {
      runningSurveys = db
        .prepare(
          `SELECT s.id, s.title, s.date_to,
                  (SELECT COUNT(*) FROM survey_participations p WHERE p.survey_id = s.id) AS participations
           FROM surveys s WHERE s.status = 'laufend' ORDER BY s.date_to LIMIT 5`,
        )
        .all();
    }

    return {
      // Welche Bereiche dieses Konto lesen darf. Der Client blendet danach
      // Bereiche und Widgets aus, statt Luecken als Nullwerte zu deuten.
      allowed_areas: ADMIN_AREAS.filter(may),
      stats: {
        ...(mayRecruiting ? { upcomingInterviewsCount } : {}),
      },
      // Neue Felder in snake_case (CLAUDE.md); die aelteren behalten ihren Namen.
      ...(mayPersonal ? { byDepartment, upcomingBirthdays, birthdays_today, personnel_deadlines } : {}),
      ...(mayAbwesenheit ? { absenceDaysByMonth } : {}),
      ...(mayLeistung ? { upcomingMeetings } : {}),
      ...(mayKommunikation ? { runningSurveys } : {}),
      ...(mayRecruiting ? { upcomingInterviews } : {}),
    };
  });
}
