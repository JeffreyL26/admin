import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getDb, inTransaction } from '../../db/db.js';
import { badRequest, conflict, forbidden, notFound, parse } from '../../core/errors.js';
import { audit } from '../../core/audit.js';
import { assertMayLinkFiles, detachUnreferencedFile, removeDetachedBlob } from '../../core/files.js';
import { pageOffsetOf, pageRequest } from '../../core/paging.js';
import { addDaysIso, eachDay, isValidIsoDate, isWeekend, todayIso } from '../../core/dates.js';
import { holidaysByRegion, isHoliday } from '../../core/holidays.js';
import {
  DEFAULT_PROOF_FROM_DAY,
  DEFAULT_WORK_SCHEDULE,
  SICK_NOTE_CERTIFICATE_STATUSES,
  SICK_PAY_LIMIT_DAYS,
  isScheduledDay,
  looksLikeHomeOffice,
  maskDisabilityEntitlement,
  nextWorkdayIso,
  sickChainSpans,
  sickPayDaysUsed,
  type EntitlementDetail,
  workScheduleOf,
  type CountryCode,
  type RegionCode,
} from '@ohrganize/shared';
import { getSetting } from '../../core/settings.js';
import { mayDisability } from '../employees/disability.js';
import { homeOfficeExceptionsByEmployee, homeOfficeRoutes } from './homeOfficeRoutes.js';
import {
  allowedTypeIdsFor,
  assertBalanceCovers,
  assertSpanWithinLimit,
  closureDates,
  closuresCovering,
  computeBalance,
  assertNotOwnEmployee,
  countAbsenceDays,
  createRequest,
  CREATED_BY_PROXY_SQL,
  companyRegionDefaults,
  seamlessPredecessorSickNoteId,
  changeSickNoteEnd,
  followSickNoteRule,
  leaveAccountsFromYear,
  placesOf,
  recountAfterHolidayRuleChange,
  recountRequestsOverlapping,
  placeFromRow,
  regionForEmployee,
  regionSelectParams,
  schedulePreview,
  sickChainNotesFor,
  SICK_NOTE_RULE_SQL,
  sickNotePlaceOf,
  REGION_JOIN_SQL,
  REGION_SELECT_SQL,
  type AbsenceTypeRow as TypeRow,
  type BalanceRequestRow,
  CONTRACT_PERIODS_ORDER,
  CONTRACT_PERIODS_SQL,
  type ContractPeriodRow,
  type EmployeeRow,
  type RegionRow,
  type SickChainRow,
  type SickNoteCertificateRow,
  withSickNoteCertificate,
} from './service.js';

/** Konflikt-Schwelle Kalender: > 50 % eines Teams gleichzeitig abwesend. */
const CONFLICT_THRESHOLD = 0.5;

const isoDate = z
  .string()
  .refine(isValidIsoDate, { message: 'Datum muss im Format YYYY-MM-DD vorliegen' });

const typeBodySchema = z.object({
  name: z.string().trim().min(1, 'Name ist erforderlich'),
  category: z.enum(['urlaub', 'krankheit', 'sonder']),
  paid: z.boolean(),
  affects_balance: z.boolean(),
  requires_proof: z.boolean(),
  requires_approval: z.boolean(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Farbe als Hex-Wert (#RRGGBB) angeben'),
  max_days_per_year: z.number().positive().nullable().optional(),
  active: z.boolean().optional(),
  // Sichtbarkeit im Firmenkalender des Portals. Fehlt das Feld, entscheidet
  // die Kategorie (siehe defaultPortalVisibility) — nicht pauschal 'name'.
  portal_visibility: z.enum(['name', 'neutral']).optional(),
  // Zusatz zum Status ab sechs Wochen, nur Kategorie 'sonder' (andere
  // speichern immer 0, longAbsenceHintFor). Fehlt das Feld, gilt beim
  // Anlegen an (ausser fuer Home Office, looksLikeHomeOffice), beim Aendern
  // der Bestand.
  long_absence_hint: z.boolean().optional(),
  // Ab dem wievielten Krankheitstag ein Nachweis faellig ist (nur Kategorie
  // 'krankheit', andere speichern NULL, proofFromDayFor). Fehlt das Feld,
  // gilt beim Anlegen die Vorgabe nach § 5 EFZG, beim Aendern der Bestand;
  // null heisst ausdruecklich die Vorgabe (das Formular schickt es fuer ein
  // leeres Feld).
  proof_from_day: z.number().int().min(1).max(30).nullable().optional(),
});

/**
 * Gespeicherter Wert von absence_types.proof_from_day: nur Krankheitsarten
 * kennen die Regel; ohne Angabe (undefined) gilt der Bestand, null und ein
 * fehlender Bestand heissen der vierte Tag (DEFAULT_PROOF_FROM_DAY: Nachweis
 * bei mehr als drei Kalendertagen).
 */
function proofFromDayFor(category: string, sent: number | null | undefined, existing: number | null): number | null {
  if (category !== 'krankheit') return null;
  return (sent === undefined ? existing : sent) ?? DEFAULT_PROOF_FROM_DAY;
}

/**
 * Gespeicherter Wert von absence_types.long_absence_hint: nur eine
 * Sonderabwesenheit kann im Status erscheinen, alle anderen Kategorien
 * speichern 0, auch wenn der Client (Formular-Vorgabe) true schickt.
 */
function longAbsenceHintFor(category: string, sent: boolean | undefined, fallback: boolean): 0 | 1 {
  return category === 'sonder' && (sent ?? fallback) ? 1 : 0;
}

/**
 * Vorgabe für die Portal-Sichtbarkeit, wenn der Client das Feld weglässt.
 *
 * SICHERHEITSENTSCHEIDUNG — bitte nicht auf ein pauschales 'name' zurückdrehen:
 * Krankheits-Arten sind Gesundheitsdaten (Art. 9 DSGVO, besondere Kategorie).
 * Mit 'name' zeigt der Firmenkalender des Portals (`modules/me/calendarRoutes.ts`)
 * jeder Kollegin und jedem Kollegen den Klartext-Grund einer Abwesenheit. Der
 * Spalten-Default der Tabelle ist historisch 'name'; ohne diese Vorgabe fiele
 * jede NEU angelegte Krankheits-Art wieder in genau diese Lücke — auch dann,
 * wenn ein älterer Client das Feld schlicht nicht kennt.
 *
 * Bewusst nur eine Vorgabe, keine Sperre: Schickt der Client ausdrücklich
 * 'name', wird das übernommen (die Oberfläche warnt an dieser Stelle deutlich).
 */
function defaultPortalVisibility(category: 'urlaub' | 'krankheit' | 'sonder'): 'name' | 'neutral' {
  return category === 'krankheit' ? 'neutral' : 'name';
}

const eligibilityBodySchema = z.object({
  role_ids: z.array(z.number().int().positive()).optional(),
  employee_rules: z
    .array(
      z.object({
        employee_id: z.number().int().positive(),
        effect: z.enum(['allow', 'deny']),
      }),
    )
    .optional(),
});

const requestBodySchema = z.object({
  employee_id: z.number().int().positive(),
  type_id: z.number().int().positive(),
  date_from: isoDate,
  date_to: isoDate,
  half_day_start: z.boolean().optional(),
  half_day_end: z.boolean().optional(),
  comment: z.string().trim().max(2000).optional(),
  // Nur die HR darf die Saldoprüfung übersteuern und direkt genehmigen; das
  // Portal-Schema (me/routes.ts) kennt beide Felder bewusst nicht.
  override_balance: z.boolean().optional(),
  approve: z.boolean().optional(),
  // Arbeitstage von Hand bei flexibler Arbeitswoche (createRequest prueft).
  days_override: z.number().positive().max(366).nullish(),
});

/** Body ist optional — bestehende Clients schicken keinen. */
const approveBodySchema = z.object({
  override_balance: z.boolean().optional(),
});

const sickNoteBodySchema = z.object({
  employee_id: z.number().int().positive(),
  date_from: isoDate,
  date_to: isoDate,
  child_sick: z.boolean().optional(),
  certificate_file_id: z.number().int().positive().nullable().optional(),
  // Vermerk ohne Datei: eAU abgerufen oder Papier liegt vor, oder nicht noetig.
  certificate_status: z.enum(SICK_NOTE_CERTIFICATE_STATUSES).nullable().optional(),
  received_date: isoDate.nullable().optional(),
  follow_up_of_id: z.number().int().positive().nullable().optional(),
  comment: z.string().trim().max(2000).optional(),
});

const closureBodySchema = z.object({
  name: z.string().trim().min(1, 'Name ist erforderlich'),
  date_from: isoDate,
  date_to: isoDate,
});

interface RequestRow {
  id: number;
  employee_id: number;
  type_id: number;
  date_from: string;
  date_to: string;
  half_day_start: number;
  half_day_end: number;
  days_counted: number;
  days_manual: number;
  status: string;
}

/**
 * Vier-Augen-Prinzip: Wer selbst hinter einem Antrag steht, darf ihn nicht
 * entscheiden. Bewusst nur bei `approve`/`reject` — `cancel` ist kein
 * Entscheid, sondern ein Rückzug und muss der eigenen Person offenstehen;
 * die Auto-Genehmigung bei `requires_approval = 0` (service.ts) trifft
 * niemand persönlich, sondern folgt der Konfiguration der Abwesenheitsart.
 *
 * Ein Admin-Konto ohne Personalprofil (`employee_id = null`) hat keinen
 * eigenen Antrag und wird deshalb nie geblockt. Im Ein-Admin-Betrieb bleibt
 * der eigene Antrag liegen, bis ein zweites HR-Konto ihn prüft — das ist
 * gewollt, ein Schlupfloch gäbe es sonst immer.
 */
function assertNotOwnRequest(req: FastifyRequest, row: RequestRow): void {
  assertNotOwnEmployee(
    req,
    row.employee_id,
    'Eigene Abwesenheitsanträge dürfen nicht selbst entschieden werden. Bitte lassen Sie den Antrag von einer anderen Person der HR-Administration prüfen.',
  );
}

const REQUEST_SELECT = `
  SELECT r.*, e.first_name, e.last_name,
         t.name AS type_name, t.color AS type_color, t.category AS type_category,
         c.name AS created_by_name, ${CREATED_BY_PROXY_SQL}
  FROM absence_requests r
  JOIN employees e ON e.id = r.employee_id
  JOIN absence_types t ON t.id = r.type_id
  LEFT JOIN users c ON c.id = r.created_by_user_id`;

/**
 * Sortierung der Antragsliste (Spaltenkopf in der Desktop-App). Whitelist,
 * der Ausdruck geht ins SQL. Die Vorgabe `period` absteigend ist die
 * bisherige Reihenfolge; `joins` nennt, was die Seitenauswahl (ohne die Joins
 * von REQUEST_SELECT) zusätzlich braucht.
 */
const REQUEST_SORT_COLUMNS = {
  employee: { exprs: ['e.last_name COLLATE NOCASE', 'e.first_name COLLATE NOCASE'], joins: 'JOIN employees e ON e.id = r.employee_id' },
  type: { exprs: ['t.name COLLATE NOCASE'], joins: 'JOIN absence_types t ON t.id = r.type_id' },
  period: { exprs: ['r.date_from'], joins: '' },
  days: { exprs: ['r.days_counted'], joins: '' },
  status: {
    exprs: ["CASE r.status WHEN 'beantragt' THEN 0 WHEN 'genehmigt' THEN 1 WHEN 'abgelehnt' THEN 2 ELSE 3 END"],
    joins: '',
  },
} as const;
type RequestSortKey = keyof typeof REQUEST_SORT_COLUMNS;

const requestSortSchema = z.object({
  sort: z.enum(Object.keys(REQUEST_SORT_COLUMNS) as [RequestSortKey, ...RequestSortKey[]]).optional(),
  dir: z.enum(['asc', 'desc']).optional(),
});

/**
 * Zusatzurlaub bei Schwerbehinderung benennt der Saldo nur Konten mit dem
 * Recht `schwerbehinderung: lesen`; sonst steckt er ohne Namen im
 * vertraglichen Teil (die Summe bleibt, shared/disability.ts).
 */
function withDisabilityShown<T extends { entitlement_detail: EntitlementDetail }>(req: FastifyRequest, balance: T): T {
  if (mayDisability(req, 'lesen')) return balance;
  return { ...balance, entitlement_detail: maskDisabilityEntitlement(balance.entitlement_detail) };
}

export const absencesModule: FastifyPluginAsync = async (app) => {
  const db = () => getDb();
  await app.register(homeOfficeRoutes);
  // Geänderte Feiertagsregeln (Update) erreichen die kommenden Anträge; die
  // Migrationen sind beim Registrieren der Module durch.
  try {
    const recounted = recountAfterHolidayRuleChange();
    if (recounted.length > 0) app.log.info(`Feiertagsregeln geändert: ${recounted.length} kommende Anträge neu gezählt.`);
  } catch (err) {
    app.log.warn(`Neuzählung nach geänderten Feiertagsregeln gescheitert (${err instanceof Error ? err.message : String(err)}).`);
  }

  // ---------------------------------------------------------------- Arten ---
  /**
   * HR-Liste: bewusst UNGEFILTERT (die Berechtigung greift beim Anlegen eines
   * Antrags, nicht beim Lesen der Stammdaten) — die Zuordnung wird nur zur
   * Anzeige mitgeliefert. Beide Verknüpfungen kommen als Sammelabfrage und
   * werden im Speicher zugeordnet, sonst wäre es eine Abfrage je Art.
   */
  app.get('/api/absences/types', async () => {
    const types = db()
      .prepare('SELECT * FROM absence_types ORDER BY active DESC, category, name')
      .all() as TypeRow[];
    const roleLinks = db()
      .prepare('SELECT type_id, role_id FROM absence_type_roles')
      .all() as { type_id: number; role_id: number }[];
    const ruleLinks = db()
      .prepare('SELECT type_id, employee_id, effect FROM absence_type_employee_rules')
      .all() as { type_id: number; employee_id: number; effect: 'allow' | 'deny' }[];

    const rolesByType = new Map<number, number[]>();
    for (const link of roleLinks) {
      const list = rolesByType.get(link.type_id);
      if (list) list.push(link.role_id);
      else rolesByType.set(link.type_id, [link.role_id]);
    }
    const rulesByType = new Map<number, { employee_id: number; effect: 'allow' | 'deny' }[]>();
    for (const link of ruleLinks) {
      const entry = { employee_id: link.employee_id, effect: link.effect };
      const list = rulesByType.get(link.type_id);
      if (list) list.push(entry);
      else rulesByType.set(link.type_id, [entry]);
    }

    return {
      types: types.map((t) => ({
        ...t,
        eligible_role_ids: rolesByType.get(t.id) ?? [],
        employee_rules: rulesByType.get(t.id) ?? [],
      })),
    };
  });

  /**
   * Welche Arten darf eine bestimmte Person beantragen? Dieselbe Aufloesung
   * wie der Portal-Lesefilter (allowedTypeIdsFor) und die Schreibseite
   * (assertTypeAllowed in createRequest), damit die HR-Erfassung keine Art
   * anbietet, die der POST anschliessend mit 403 ablehnt. Deaktivierte Arten
   * bleiben enthalten; der Client filtert sie ohnehin.
   */
  app.get('/api/absences/types/allowed', async (req) => {
    const employeeId = Number((req.query as { employee_id?: string }).employee_id);
    if (!Number.isInteger(employeeId) || employeeId <= 0) {
      throw badRequest('employee_id ist erforderlich');
    }
    const employee = db().prepare('SELECT id FROM employees WHERE id = ?').get(employeeId);
    if (!employee) throw notFound('Mitarbeiter:in nicht gefunden');
    return { employee_id: employeeId, type_ids: [...allowedTypeIdsFor(employeeId)].sort((a, b) => a - b) };
  });

  app.post('/api/absences/types', async (req, reply) => {
    const body = parse(typeBodySchema, req.body);
    // Änderung und Audit in EINER Transaktion: kein Stand ohne Protokoll.
    const id = inTransaction(() => {
      const result = db()
        .prepare(
          `INSERT INTO absence_types
           (name, category, paid, affects_balance, requires_proof, requires_approval, color, max_days_per_year, active,
            portal_visibility, long_absence_hint, proof_from_day)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          body.name,
          body.category,
          body.paid ? 1 : 0,
          body.affects_balance ? 1 : 0,
          body.requires_proof ? 1 : 0,
          body.requires_approval ? 1 : 0,
          body.color,
          body.max_days_per_year ?? null,
          body.active === false ? 0 : 1,
          body.portal_visibility ?? defaultPortalVisibility(body.category),
          longAbsenceHintFor(body.category, body.long_absence_hint, !looksLikeHomeOffice(body.name)),
          proofFromDayFor(body.category, body.proof_from_day, null),
        );
      const newId = Number(result.lastInsertRowid);
      audit(req, 'create', 'absence_type', newId, body);
      return newId;
    });
    reply.status(201);
    return { type: db().prepare('SELECT * FROM absence_types WHERE id = ?').get(id) };
  });

  app.put('/api/absences/types/:id', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const existing = db().prepare('SELECT * FROM absence_types WHERE id = ?').get(id) as
      | { long_absence_hint: number; requires_proof: number; proof_from_day: number | null }
      | undefined;
    if (!existing) throw notFound('Abwesenheitsart nicht gefunden');
    const body = parse(typeBodySchema, req.body);
    const proofFromDay = proofFromDayFor(body.category, body.proof_from_day, existing.proof_from_day);
    const requiresProof = body.requires_proof ? 1 : 0;
    inTransaction(() => {
      db()
        .prepare(
          `UPDATE absence_types SET name = ?, category = ?, paid = ?, affects_balance = ?,
           requires_proof = ?, requires_approval = ?, color = ?, max_days_per_year = ?, active = ?,
           portal_visibility = ?, long_absence_hint = ?, proof_from_day = ?
           WHERE id = ?`,
        )
        .run(
          body.name,
          body.category,
          body.paid ? 1 : 0,
          body.affects_balance ? 1 : 0,
          body.requires_proof ? 1 : 0,
          body.requires_approval ? 1 : 0,
          body.color,
          body.max_days_per_year ?? null,
          body.active === false ? 0 : 1,
          body.portal_visibility ?? defaultPortalVisibility(body.category),
          longAbsenceHintFor(body.category, body.long_absence_hint, existing.long_absence_hint === 1),
          proofFromDay,
          id,
        );
      // Eine geänderte Nachweisregel gilt für Krankmeldungen, die noch
      // laufen; abgeschlossene behalten ihre (followSickNoteRule).
      const followed =
        requiresProof !== existing.requires_proof || proofFromDay !== existing.proof_from_day
          ? followSickNoteRule(id, requiresProof, proofFromDay)
          : 0;
      audit(req, 'update', 'absence_type', id, { ...body, ...(followed > 0 ? { sick_notes_following_rule: followed } : {}) });
    });
    return { type: db().prepare('SELECT * FROM absence_types WHERE id = ?').get(id) };
  });

  app.delete('/api/absences/types/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const existing = db().prepare('SELECT * FROM absence_types WHERE id = ?').get(id) as
      | TypeRow
      | undefined;
    if (!existing) throw notFound('Abwesenheitsart nicht gefunden');
    const used = db()
      .prepare('SELECT COUNT(*) AS n FROM absence_requests WHERE type_id = ?')
      .get(id) as { n: number };
    if (used.n > 0) {
      throw conflict(
        `Die Art "${existing.name}" wird von ${used.n} Antrag/Anträgen verwendet und kann nicht gelöscht werden. Deaktivieren Sie sie stattdessen.`,
      );
    }
    inTransaction(() => {
      db().prepare('DELETE FROM absence_types WHERE id = ?').run(id);
      audit(req, 'delete', 'absence_type', id, { name: existing.name });
    });
    reply.status(204);
  });

  // -------------------------------------------------------- Berechtigungen ---
  // Wer darf eine Art beantragen? Rollen-Allowlist (leer = alle Rollen dürfen)
  // plus Personenregeln, die die Rollenregel schlagen. Ausgewertet wird das
  // beim Anlegen eines Antrags (service.ts), hier steht nur die Pflege.
  app.get('/api/absences/types/:id/eligibility', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const existing = db().prepare('SELECT id FROM absence_types WHERE id = ?').get(id);
    if (!existing) throw notFound('Abwesenheitsart nicht gefunden');
    const roles = db()
      .prepare('SELECT role_id FROM absence_type_roles WHERE type_id = ? ORDER BY role_id')
      .all(id) as { role_id: number }[];
    const employeeRules = db()
      .prepare(
        `SELECT employee_id, effect FROM absence_type_employee_rules
         WHERE type_id = ? ORDER BY employee_id`,
      )
      .all(id) as { employee_id: number; effect: 'allow' | 'deny' }[];
    return { role_ids: roles.map((r) => r.role_id), employee_rules: employeeRules };
  });

  app.put('/api/absences/types/:id/eligibility', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const existing = db().prepare('SELECT * FROM absence_types WHERE id = ?').get(id) as
      | TypeRow
      | undefined;
    if (!existing) throw notFound('Abwesenheitsart nicht gefunden');
    const body = parse(eligibilityBodySchema, req.body);

    // Doppelte Rollen sind harmlos (Menge), doppelte Personenregeln nicht:
    // zweimal dieselbe Person mit unterschiedlicher Wirkung ist mehrdeutig.
    const roleIds = [...new Set(body.role_ids ?? [])];
    const employeeRules = body.employee_rules ?? [];
    const employeeIds = employeeRules.map((r) => r.employee_id);
    if (new Set(employeeIds).size !== employeeIds.length) {
      throw badRequest('Für eine Person darf nur eine Regel angegeben werden');
    }
    // Fremdschlüssel würden zwar greifen, lieferten aber nur eine technische
    // Meldung — deshalb vorab prüfen und deutsch antworten.
    for (const roleId of roleIds) {
      const role = db().prepare('SELECT id FROM roles WHERE id = ?').get(roleId);
      if (!role) throw badRequest(`Die Rolle mit der ID ${roleId} existiert nicht`);
    }
    for (const employeeId of employeeIds) {
      const employee = db().prepare('SELECT id FROM employees WHERE id = ?').get(employeeId);
      if (!employee) throw badRequest(`Mitarbeiter:in mit der ID ${employeeId} existiert nicht`);
    }

    // Ersetzen statt Abgleichen: DELETE + INSERT in EINER Transaktion, damit
    // nie ein Zwischenstand ohne Allowlist sichtbar wird (leer = alle dürfen).
    inTransaction(() => {
      db().prepare('DELETE FROM absence_type_roles WHERE type_id = ?').run(id);
      db().prepare('DELETE FROM absence_type_employee_rules WHERE type_id = ?').run(id);
      const insertRole = db().prepare(
        'INSERT INTO absence_type_roles (type_id, role_id) VALUES (?, ?)',
      );
      for (const roleId of roleIds) insertRole.run(id, roleId);
      const insertRule = db().prepare(
        'INSERT INTO absence_type_employee_rules (type_id, employee_id, effect) VALUES (?, ?, ?)',
      );
      for (const rule of employeeRules) insertRule.run(id, rule.employee_id, rule.effect);
      audit(req, 'update', 'absence_type_eligibility', id, {
        name: existing.name,
        role_ids: roleIds,
        employee_rules: employeeRules,
      });
    });
    return { role_ids: roleIds, employee_rules: employeeRules };
  });

  // -------------------------------------------------------------- Anträge ---
  app.get('/api/absences/requests', async (req) => {
    const q = req.query as {
      status?: string;
      type_id?: string;
      employee_id?: string;
      from?: string;
      to?: string;
    };
    const where: string[] = [];
    const params: unknown[] = [];
    if (q.status) {
      where.push('r.status = ?');
      params.push(q.status);
    }
    if (q.type_id) {
      where.push('r.type_id = ?');
      params.push(Number(q.type_id));
    }
    if (q.employee_id) {
      where.push('r.employee_id = ?');
      params.push(Number(q.employee_id));
    }
    if (q.from && isValidIsoDate(q.from)) {
      where.push('r.date_to >= ?');
      params.push(q.from);
    }
    if (q.to && isValidIsoDate(q.to)) {
      where.push('r.date_from <= ?');
      params.push(q.to);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const sortQuery = parse(requestSortSchema, { sort: (req.query as Record<string, unknown>).sort, dir: (req.query as Record<string, unknown>).dir });
    const sortKey: RequestSortKey = sortQuery.sort ?? 'period';
    const sortDir = sortQuery.dir ?? (sortQuery.sort ? 'asc' : 'desc');
    const isDefaultSort = sortKey === 'period' && sortDir === 'desc';
    const sortSpec = REQUEST_SORT_COLUMNS[sortKey];
    const dirSql = sortDir === 'desc' ? 'DESC' : 'ASC';
    // Gleichstand: neueste zuerst wie in der Vorgabe, damit Zeilen beim
    // Neuladen nicht springen.
    const orderSql = isDefaultSort
      ? 'r.date_from DESC, r.id DESC'
      : [...sortSpec.exprs.map((x) => `${x} ${dirSql}`), 'r.date_from DESC', 'r.id DESC'].join(', ');
    const sql = `${REQUEST_SELECT}
      ${whereSql}
      ORDER BY ${orderSql}`;
    // Ohne limit ungeblättert wie bisher: Offene Anträge und Personalakte
    // brauchen alle Treffer ihres engen Filters. "Alle Anträge" blättert, die
    // ganze Historie samt aller Jahre bleibt dort über die Seiten erreichbar.
    const page = pageRequest(req.query);
    if (!page) return { requests: db().prepare(sql).all(...params) };

    // Zählen ohne die Joins von REQUEST_SELECT: Person und Art sind
    // Pflichtverweise, die Joins ändern die Zahl der Treffer nicht.
    const count = (extra: string[], extraParams: unknown[]) =>
      (
        db()
          .prepare(`SELECT COUNT(*) AS n FROM absence_requests r WHERE ${[...where, ...extra].join(' AND ') || '1'}`)
          .get([...params, ...extraParams]) as { n: number }
      ).n;
    const total = count([], []);
    let offset = page.offset;
    if (page.focusId !== null && !isDefaultSort) {
      // Andere Sortierung: Position über eine Fensterfunktion. Teurer als das
      // Zählen unten, läuft aber nur beim Absprung auf einen Antrag.
      const position = db()
        .prepare(
          `SELECT pos FROM (
             SELECT r.id, ROW_NUMBER() OVER (ORDER BY ${orderSql}) - 1 AS pos
             FROM absence_requests r ${sortSpec.joins} ${whereSql}
           ) WHERE id = ?`,
        )
        .get([...params, page.focusId]) as { pos: number } | undefined;
      if (position) offset = pageOffsetOf(position.pos, page.limit);
    } else if (page.focusId !== null) {
      const focus = db()
        .prepare(`SELECT r.date_from FROM absence_requests r WHERE ${[...where, 'r.id = ?'].join(' AND ')}`)
        .get([...params, page.focusId]) as { date_from: string } | undefined;
      // Vorgänger in derselben Sortierung (date_from DESC, id DESC) zählen.
      if (focus) {
        const before = count(
          ['(r.date_from > ? OR (r.date_from = ? AND r.id > ?))'],
          [focus.date_from, focus.date_from, page.focusId],
        );
        offset = pageOffsetOf(before, page.limit);
      }
    }
    // Erst die IDs der Seite über den Index wählen, dann nur diese Zeilen mit
    // ihren Joins laden: Mit LIMIT/OFFSET direkt am Gesamtselect baute SQLite
    // für jede übersprungene Zeile die volle Ergebniszeile (gemessen bei
    // 220 000 Anträgen: letzte Seite 505 statt 45 ms).
    const requests = db()
      .prepare(
        `${REQUEST_SELECT}
         WHERE r.id IN (
           SELECT r.id FROM absence_requests r ${sortSpec.joins} ${whereSql}
           ORDER BY ${orderSql} LIMIT ? OFFSET ?
         )
         ORDER BY ${orderSql}`,
      )
      .all([...params, page.limit, offset]);
    return { requests, total, offset };
  });

  /** Live-Vorschau der gezählten Tage für das Antragsformular. */
  app.get('/api/absences/preview', async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const employeeId = Number(q.employee_id);
    if (!employeeId || !q.date_from || !q.date_to || !isValidIsoDate(q.date_from) || !isValidIsoDate(q.date_to)) {
      throw badRequest('employee_id, date_from und date_to sind erforderlich');
    }
    if (q.date_to < q.date_from) throw badRequest('Das Enddatum liegt vor dem Startdatum');
    assertSpanWithinLimit(q.date_from, q.date_to);
    const place = regionForEmployee(employeeId);
    const countOpts = {
      place,
      dateFrom: q.date_from,
      dateTo: q.date_to,
      halfDayStart: q.half_day_start === '1' || q.half_day_start === 'true',
      halfDayEnd: q.half_day_end === '1' || q.half_day_end === 'true',
    };
    const days = countAbsenceDays(countOpts);
    // `bundesland` bleibt aus Kompatibilitaet im Vertrag (Desktop und Portal
    // zeigen es im Antragsformular); `region` und `country` sind die neuen Namen.
    return {
      days_counted: days,
      bundesland: place.region,
      region: place.region,
      country: place.country,
      ...schedulePreview(countOpts),
    };
  });

  app.post('/api/absences/requests', async (req, reply) => {
    const body = parse(requestBodySchema, req.body);
    if (body.date_to < body.date_from) throw badRequest('Das Enddatum liegt vor dem Startdatum');
    if (body.date_from === body.date_to && body.half_day_start && body.half_day_end) {
      throw badRequest('Bei einem eintägigen Zeitraum kann nur ein halber Tag gewählt werden');
    }
    const employee = db()
      .prepare("SELECT * FROM employees WHERE id = ?")
      .get(body.employee_id) as EmployeeRow | undefined;
    if (!employee) throw notFound('Mitarbeiter:in nicht gefunden');
    const type = db().prepare('SELECT * FROM absence_types WHERE id = ?').get(body.type_id) as
      | TypeRow
      | undefined;
    if (!type) throw notFound('Abwesenheitsart nicht gefunden');
    if (!type.active) throw badRequest('Diese Abwesenheitsart ist deaktiviert');
    // Wie im Portal: Krankheit laeuft ueber die Krankmeldung, die den
    // sick_notes-Datensatz samt AU-Frist anlegt. Ein nackter Antrag der
    // Kategorie liesse die AU-Ueberwachung aus.
    if (type.category === 'krankheit') {
      throw badRequest('Krankmeldungen erfassen Sie bitte unter Abwesenheit → Krankmeldungen');
    }

    const id = createRequest(req, body, type);
    reply.status(201);
    return { request: db().prepare(`${REQUEST_SELECT} WHERE r.id = ?`).get(id) };
  });

  app.post('/api/absences/requests/:id/approve', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = parse(approveBodySchema, req.body ?? {});
    const row = db().prepare('SELECT * FROM absence_requests WHERE id = ?').get(id) as
      | RequestRow
      | undefined;
    if (!row) throw notFound('Antrag nicht gefunden');
    if (row.status !== 'beantragt') {
      throw conflict(`Nur beantragte Anträge können genehmigt werden (Status: ${row.status})`);
    }
    assertNotOwnRequest(req, row);
    // Saldo-Neuprüfung: Seit der Antragstellung können andere Anträge
    // genehmigt worden sein. assertBalanceCovers nimmt den eigenen Antrag aus
    // der Rechnung — als 'beantragt' steckt er schon in der Planung.
    if (!body.override_balance) {
      const type = db().prepare('SELECT * FROM absence_types WHERE id = ?').get(row.type_id) as
        | TypeRow
        | undefined;
      if (type) {
        assertBalanceCovers(
          row.employee_id,
          type,
          {
            date_from: row.date_from,
            date_to: row.date_to,
            half_day_start: row.half_day_start === 1,
            half_day_end: row.half_day_end === 1,
            days_override: row.days_manual === 1 ? row.days_counted : null,
          },
          row.id,
        );
      }
    }
    const userId = (req.user as { id?: number }).id ?? null;
    inTransaction(() => {
      db()
        .prepare(
          `UPDATE absence_requests SET status = 'genehmigt', decided_by_user_id = ?, decided_at = datetime('now')
           WHERE id = ?`,
        )
        .run(userId, id);
      audit(req, 'approve', 'absence_request', id, body.override_balance ? { override_balance: true } : undefined);
    });
    return { request: db().prepare(`${REQUEST_SELECT} WHERE r.id = ?`).get(id) };
  });

  app.post('/api/absences/requests/:id/reject', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = parse(
      z.object({ reason: z.string().trim().min(3, 'Eine Begründung ist bei Ablehnung erforderlich') }),
      req.body,
    );
    const row = db().prepare('SELECT * FROM absence_requests WHERE id = ?').get(id) as
      | RequestRow
      | undefined;
    if (!row) throw notFound('Antrag nicht gefunden');
    if (row.status !== 'beantragt') {
      throw conflict(`Nur beantragte Anträge können abgelehnt werden (Status: ${row.status})`);
    }
    assertNotOwnRequest(req, row);
    const userId = (req.user as { id?: number }).id ?? null;
    inTransaction(() => {
      db()
        .prepare(
          `UPDATE absence_requests SET status = 'abgelehnt', rejection_reason = ?,
           decided_by_user_id = ?, decided_at = datetime('now') WHERE id = ?`,
        )
        .run(body.reason, userId, id);
      audit(req, 'reject', 'absence_request', id, { reason: body.reason });
    });
    return { request: db().prepare(`${REQUEST_SELECT} WHERE r.id = ?`).get(id) };
  });

  // Ohne Vier-Augen-Prüfung: Stornieren ist ein Rückzug, kein Entscheid.
  app.post('/api/absences/requests/:id/cancel', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const row = db().prepare('SELECT * FROM absence_requests WHERE id = ?').get(id) as
      | RequestRow
      | undefined;
    if (!row) throw notFound('Antrag nicht gefunden');
    if (row.status !== 'beantragt' && row.status !== 'genehmigt') {
      throw conflict(`Dieser Antrag kann nicht mehr storniert werden (Status: ${row.status})`);
    }
    const userId = (req.user as { id?: number }).id ?? null;
    inTransaction(() => {
      db()
        .prepare(
          `UPDATE absence_requests SET status = 'storniert', decided_by_user_id = ?, decided_at = datetime('now')
           WHERE id = ?`,
        )
        .run(userId, id);
      audit(req, 'cancel', 'absence_request', id);
    });
    return { request: db().prepare(`${REQUEST_SELECT} WHERE r.id = ?`).get(id) };
  });

  // ---------------------------------------------------------------- Saldo ---
  app.get('/api/absences/balance/:employeeId/:year', async (req) => {
    const { employeeId, year } = req.params as { employeeId: string; year: string };
    const emp = db().prepare('SELECT * FROM employees WHERE id = ?').get(Number(employeeId)) as
      | EmployeeRow
      | undefined;
    if (!emp) throw notFound('Mitarbeiter:in nicht gefunden');
    const y = Number(year);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) throw badRequest('Ungültiges Jahr');
    return { balance: withDisabilityShown(req, computeBalance(emp, y, todayIso(), { breakdown: true })) };
  });

  app.get('/api/absences/balances/:year', async (req) => {
    const y = Number((req.params as { year: string }).year);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) throw badRequest('Ungültiges Jahr');
    // Den Rechen-Kontext EINMAL für alle laden statt mehrerer Queries je
    // Person: Die Route rechnet synchron im einzigen Node-Prozess und
    // blockierte sonst bei großer Belegschaft alle parallelen Requests
    // (im Serverbetrieb auch das Portal). Land und Region kommen direkt mit
    // der Belegschaft; ein zweiter Lauf ueber dieselbe Tabelle entfaellt.
    const defaults = companyRegionDefaults();
    const employees = db()
      .prepare(
        `SELECT e.*, ${REGION_SELECT_SQL}
         FROM employees e
         ${REGION_JOIN_SQL}
         WHERE e.status = 'aktiv'
         ORDER BY e.last_name, e.first_name`,
      )
      .all(regionSelectParams(defaults)) as (EmployeeRow & {
      country: CountryCode;
      bundesland: RegionCode;
    })[];

    // Gesamtspanne = weiteste Übertrags-Kette (computeBalance geht maximal
    // 5 Jahre zurück); je Person überzählige Zeilen clippen sich dort zu 0.
    const spanFrom = `${y - 5}-01-01`;
    const spanTo = `${y}-12-31`;
    const requestRows = db()
      .prepare(
        `SELECT r.employee_id, r.date_from, r.date_to, r.half_day_start, r.half_day_end, r.status,
                r.days_counted
         FROM absence_requests r
         JOIN absence_types t ON t.id = r.type_id
         WHERE t.affects_balance = 1 AND r.status IN ('genehmigt', 'beantragt')
           AND r.date_from <= ? AND r.date_to >= ?
           AND r.employee_id IN (SELECT id FROM employees WHERE status = 'aktiv')`,
      )
      .all([spanTo, spanFrom]) as (BalanceRequestRow & { employee_id: number })[];
    const closures = closuresCovering(requestRows, spanFrom, spanTo);
    const requestsByEmployee = new Map<number, BalanceRequestRow[]>();
    for (const r of requestRows) {
      const list = requestsByEmployee.get(r.employee_id);
      if (list) list.push(r);
      else requestsByEmployee.set(r.employee_id, [r]);
    }
    // Vertragsversionen (Anspruch je Zeitabschnitt) ebenfalls in EINER Abfrage.
    const contractsByEmployee = new Map<number, ContractPeriodRow[]>();
    for (const c of db()
      .prepare(`SELECT * FROM (${CONTRACT_PERIODS_SQL})
                 WHERE employee_id IN (SELECT id FROM employees WHERE status = 'aktiv')
                 ORDER BY employee_id, ${CONTRACT_PERIODS_ORDER}`)
      .all() as ContractPeriodRow[]) {
      const list = contractsByEmployee.get(c.employee_id);
      if (list) list.push(c);
      else contractsByEmployee.set(c.employee_id, [c]);
    }

    // Überträge von Hand ebenfalls in EINER Abfrage.
    const carryoversByEmployee = new Map<number, Map<number, number>>();
    for (const c of db()
      .prepare(`SELECT employee_id, year, days FROM leave_carryovers
                 WHERE employee_id IN (SELECT id FROM employees WHERE status = 'aktiv')`)
      .all() as { employee_id: number; year: number; days: number }[]) {
      const map = carryoversByEmployee.get(c.employee_id);
      if (map) map.set(c.year, c.days);
      else carryoversByEmployee.set(c.employee_id, new Map([[c.year, c.days]]));
    }

    const carryoverDeadline = getSetting('carryoverDeadline');
    const accountsFrom = leaveAccountsFromYear();
    const today = todayIso();
    const balances = employees.map((e) => ({
      ...withDisabilityShown(req, computeBalance(e, y, today, {
        place: placeFromRow(e),
        carryoverDeadline,
        closures,
        requests: requestsByEmployee.get(e.id) ?? [],
        contracts: contractsByEmployee.get(e.id) ?? [],
        accountsFrom,
        carryovers: carryoversByEmployee.get(e.id) ?? new Map(),
      })),
      first_name: e.first_name,
      last_name: e.last_name,
    }));
    // accounts_from: erstes Jahr der Urlaubskonten; Überträge von Hand gibt
    // es erst ab dort (PUT unten), die Saldenübersicht bietet sie ab dort an.
    return { balances, carryover_deadline: `${y}-${carryoverDeadline}`, accounts_from: accountsFrom };
  });

  // ------------------------------------------------------ Übertrag von Hand ---
  // Resturlaub aus dem Vorjahr, den die HR für ein Jahr festlegt (Migration
  // 215): vor allem den Rest aus der Zeit vor oHRganize im ersten Jahr der
  // Urlaubskonten, sonst eine Korrektur. Ersetzt den gerechneten Übertrag
  // seines Jahres und verfällt wie dieser zum Stichtag (computeBalance).
  // Vier Augen wie beim Genehmigen: Den eigenen Übertrag legt jemand anderes
  // fest, sonst hübe ein HR-Konto mit Personalprofil den eigenen Rest an.
  const carryoverParams = (req: FastifyRequest) => {
    const { employeeId, year } = req.params as { employeeId: string; year: string };
    const id = Number(employeeId);
    const y = Number(year);
    if (!Number.isInteger(id) || id <= 0) throw badRequest('Ungültige Mitarbeiter-ID');
    if (!Number.isInteger(y) || y < 2000 || y > 2100) throw badRequest('Ungültiges Jahr');
    if (!db().prepare('SELECT 1 FROM employees WHERE id = ?').get(id)) {
      throw notFound('Mitarbeiter:in nicht gefunden');
    }
    assertNotOwnEmployee(
      req,
      id,
      'Den eigenen Übertrag legt eine andere Person der HR-Administration fest.',
    );
    return { id, y };
  };
  const storedCarryover = (id: number, y: number) =>
    (db().prepare('SELECT days FROM leave_carryovers WHERE employee_id = ? AND year = ?').get([id, y]) as
      | { days: number }
      | undefined)?.days ?? null;

  app.put('/api/absences/carryovers/:employeeId/:year', async (req) => {
    const { id, y } = carryoverParams(req);
    // Vor dem ersten Jahr der Urlaubskonten rechnet keine Kette weiter: Ein
    // Eintrag dort wirkte nur auf die Ansicht dieses Jahres.
    const accountsFrom = leaveAccountsFromYear();
    if (y < accountsFrom) {
      throw badRequest(
        `Die Urlaubskonten beginnen ${accountsFrom}: Den Resturlaub aus der Zeit davor tragen Sie als Übertrag für ${accountsFrom} ein.`,
      );
    }
    const body = parse(
      z.object({
        days: z
          .number()
          .min(0, 'Der Übertrag kann nicht negativ sein')
          .max(366, 'Der Übertrag ist zu groß')
          .refine((d) => Math.abs(d * 100 - Math.round(d * 100)) < 1e-6, 'Höchstens zwei Nachkommastellen'),
      }),
      req.body,
    );
    const days = Math.round(body.days * 100) / 100;
    inTransaction(() => {
      const previous = storedCarryover(id, y);
      db()
        .prepare(
          `INSERT INTO leave_carryovers (employee_id, year, days) VALUES (?, ?, ?)
           ON CONFLICT (employee_id, year) DO UPDATE SET days = excluded.days, updated_at = datetime('now')`,
        )
        .run([id, y, days]);
      audit(req, 'set', 'leave_carryover', id, { year: y, days, previous });
    });
    return { carryover: { employee_id: id, year: y, days } };
  });

  app.delete('/api/absences/carryovers/:employeeId/:year', async (req) => {
    const { id, y } = carryoverParams(req);
    inTransaction(() => {
      const previous = storedCarryover(id, y);
      if (previous === null) throw notFound('Für dieses Jahr ist kein Übertrag von Hand eingetragen');
      db().prepare('DELETE FROM leave_carryovers WHERE employee_id = ? AND year = ?').run([id, y]);
      audit(req, 'delete', 'leave_carryover', id, { year: y, previous });
    });
    return { ok: true };
  });

  // -------------------------------------------------------- Krankmeldungen ---
  // Mit der Regel der Meldung (SICK_NOTE_RULE_SQL: festgehalten beim Anlegen):
  // Daraus rechnet withSickNoteCertificate Frist, Pflicht und Stand des Nachweises.
  const SICK_SELECT = `
    SELECT s.*, r.employee_id, r.date_from, r.date_to, r.days_counted, r.status AS request_status,
           r.closure_covered, e.first_name, e.last_name, ${SICK_NOTE_RULE_SQL}
    FROM sick_notes s
    JOIN absence_requests r ON r.id = s.absence_request_id
    JOIN absence_types t ON t.id = r.type_id
    JOIN employees e ON e.id = r.employee_id`;

  type SickRow = SickChainRow & SickNoteCertificateRow;

  /**
   * Reichert Krankmeldungen um die bereits angefallenen Fehltage an:
   * - days_absent_so_far: Arbeitstage von Beginn bis heute (gedeckelt auf das Ende)
   * - sick_pay_days_used: Kalendertage seit Beginn der AU-Kette (Erst- plus
   *   Folgebescheinigungen), ebenfalls bis maximal heute
   * - sick_pay_exceeded: Entgeltfortzahlungszeitraum (42 Kalendertage) überzogen
   *   (nur eigene Erkrankung — Kind-krank läuft über Kinderkrankengeld)
   */
  function enrichSickNotes<T extends SickRow>(rows: T[]) {
    if (rows.length === 0) return [];
    const today = todayIso();
    const employeeIds = [...new Set(rows.map((r) => r.employee_id))];

    // Für die Ketten-Betrachtung alle (nicht stornierten) AUs der betroffenen
    // Mitarbeitenden laden — die gefilterte Liste könnte Kettenglieder verlieren.
    const all = sickChainNotesFor(employeeIds);
    // Kettenumfang je Krankmeldung: frühester Beginn, spätestes Ende (wie der
    // Zusatz „Langzeitkrank“ in Personal und Gehaltsübersicht, longAbsenceFor).
    const chains = sickChainSpans(all);

    // Land, Region und Arbeitswoche aller betroffenen Personen in EINER
    // Abfrage (placesOf), auch für die Frist des Nachweises.
    const places = placesOf(employeeIds);

    // Betriebsruhetage EINMAL für die Spanne aller gezählten Zeiträume statt
    // einer Abfrage je Zeile (countAbsenceDays ohne `closures` lädt selbst).
    // Gezählt wird je Zeile date_from bis min(date_to, heute); bei flexibler
    // Woche ist das ein Anteil am ganzen Zeitraum, deshalb deckt das Set den
    // ganzen Zeitraum jeder begonnenen Zeile ab. Die Zählung fragt nur `has`,
    // Tage außerhalb ändern das Ergebnis also nicht. Zeilen, die erst nach
    // heute beginnen, zählen 0, bevor die Betriebsruhe gefragt wird.
    let spanFrom: string | null = null;
    let spanTo: string | null = null;
    for (const row of rows) {
      if (row.date_from > today) continue;
      if (spanFrom === null || row.date_from < spanFrom) spanFrom = row.date_from;
      if (spanTo === null || row.date_to > spanTo) spanTo = row.date_to;
    }
    const closures = spanFrom !== null && spanTo !== null ? closureDates(spanFrom, spanTo) : new Set<string>();

    const enriched = rows.map((row) => {
      const daysAbsent = countAbsenceDays({
        place: places.get(row.employee_id) ?? regionForEmployee(row.employee_id),
        dateFrom: row.date_from,
        dateTo: row.date_to,
        clipTo: today,
        closures,
      });
      const sickPayDays = sickPayDaysUsed(chains.get(row.id) ?? { from: row.date_from, to: row.date_to }, today);
      return {
        ...row,
        days_absent_so_far: daysAbsent,
        sick_pay_days_used: sickPayDays,
        sick_pay_exceeded: row.child_sick === 0 && sickPayDays > SICK_PAY_LIMIT_DAYS,
      };
    });
    // Frist, Pflicht und Stand des Nachweises nach der Regel der Meldung,
    // derselben Kette und denselben Orten (withSickNoteCertificate).
    return withSickNoteCertificate(enriched, chains, places);
  }

  app.get('/api/absences/sick-notes', async (req) => {
    const q = req.query as { child_sick?: string; year?: string; employee_id?: string; active_on?: string };
    const where: string[] = ["r.status != 'storniert'"];
    const params: unknown[] = [];
    if (q.child_sick === '1' || q.child_sick === 'true') where.push('s.child_sick = 1');
    if (q.child_sick === '0' || q.child_sick === 'false') where.push('s.child_sick = 0');
    if (q.year && /^\d{4}$/.test(q.year)) {
      where.push('r.date_from <= ? AND r.date_to >= ?');
      params.push(`${q.year}-12-31`, `${q.year}-01-01`);
    }
    // Eine Person über alle Jahre: Auswahl der Erstbescheinigung im
    // Erfassungsdialog, ohne dafür die Liste der ganzen Belegschaft zu laden.
    if (q.employee_id) {
      where.push('r.employee_id = ?');
      params.push(Number(q.employee_id));
    }
    // Nur, wer an diesem Tag krankgemeldet ist (Dashboard): ohne das lud es
    // das ganze Jahr samt Kettenanreicherung bei jedem Fensterfokus.
    if (q.active_on && isValidIsoDate(q.active_on)) {
      where.push('r.date_from <= ? AND r.date_to >= ?');
      params.push(q.active_on, q.active_on);
    }
    const rows = db()
      .prepare(`${SICK_SELECT} WHERE ${where.join(' AND ')} ORDER BY r.date_from DESC, s.id DESC`)
      .all(...params) as SickRow[];
    return { sick_notes: enrichSickNotes(rows) };
  });

  /**
   * AU-Bescheinigungen, die die Regel der Art verlangt, deren Frist
   * überschritten ist und die weder hochgeladen noch als vorliegend oder
   * nicht nötig vermerkt sind (Stand 'ueberfaellig'). Die Frist rechnet
   * withSickNoteCertificate aus Art und Kette, deshalb filtert erst sie;
   * vorher nur, was überhaupt in Frage kommt.
   */
  app.get('/api/absences/sick-notes/missing', async () => {
    const rows = db()
      .prepare(
        `${SICK_SELECT}
         WHERE r.status != 'storniert' AND s.certificate_file_id IS NULL AND s.certificate_status IS NULL
           AND COALESCE(s.rule_requires_proof, t.requires_proof) = 1 AND r.date_from < ?`,
      )
      .all(todayIso()) as SickRow[];
    const overdue = enrichSickNotes(rows)
      .filter((n) => n.certificate_state === 'ueberfaellig')
      .sort((a, b) => a.certificate_due_date.localeCompare(b.certificate_due_date) || a.id - b.id);
    return { sick_notes: overdue };
  });

  /**
   * Heute abwesend: genehmigt oder laut offenem Antrag, je mit dem naechsten
   * Arbeitstag danach (`back_on`: ohne Wochenende, Feiertage der Region der
   * Person, Betriebsruhe und weitere genehmigte Abwesenheiten derselben Person,
   * die sich anschliessen). Quelle des Dashboard-Widgets „Heute abwesend“.
   */
  app.get('/api/absences/today', async () => {
    const today = todayIso();
    const rows = db()
      .prepare(
        `SELECT r.id, r.employee_id, e.first_name, e.last_name, r.status, r.date_from, r.date_to,
                r.half_day_start, r.half_day_end, t.name AS type_name, t.color AS type_color,
                ${REGION_SELECT_SQL}
         FROM absence_requests r
         JOIN employees e ON e.id = r.employee_id
         JOIN absence_types t ON t.id = r.type_id
         ${REGION_JOIN_SQL}
         WHERE r.status IN ('genehmigt', 'beantragt') AND r.date_from <= ? AND r.date_to >= ?
         ORDER BY e.last_name, e.first_name, r.date_from`,
      )
      .all([...regionSelectParams(), today, today]) as {
      date_from: string;
      date_to: string;
      half_day_start: number;
      half_day_end: number;
      country: CountryCode;
      bundesland: RegionCode;
      work_days_per_week: number | null;
      work_weekdays: string | null;
      [key: string]: unknown;
    }[];
    if (rows.length === 0) return { absences: [] };
    // Genehmigte Abwesenheiten, die noch kommen: Schliesst eine direkt an
    // (geteilter Urlaub, Krank und danach Urlaub), ist die Person erst danach da.
    const employeeIds = [...new Set(rows.map((r) => r.employee_id as number))];
    const later = db()
      .prepare(
        `SELECT employee_id, date_from, date_to, half_day_start, half_day_end FROM absence_requests
         WHERE status = 'genehmigt' AND date_to > ?
           AND employee_id IN (${employeeIds.map(() => '?').join(',')})`,
      )
      .all([today, ...employeeIds]) as {
      employee_id: number;
      date_from: string;
      date_to: string;
      half_day_start: number;
      half_day_end: number;
    }[];
    // Ganz frei ist nur ein ganzer Abwesenheitstag; an einem halben ist die Person wieder da.
    const fullyOff = (l: (typeof later)[number], d: string) =>
      l.date_from <= d && l.date_to >= d &&
      !(d === l.date_from && l.half_day_start === 1) && !(d === l.date_to && l.half_day_end === 1);
    const lastEnd = [...rows, ...later].reduce((max, r) => (r.date_to > max ? r.date_to : max), today);
    // Vorlauf fuer Feiertage und Betriebsruhe direkt nach dem Ende.
    const closures = closureDates(addDaysIso(today, 1), addDaysIso(lastEnd, 60));
    return {
      absences: rows.map(({ country, bundesland, work_days_per_week, work_weekdays, ...r }) => {
        const own = later.filter((l) => l.employee_id === r.employee_id);
        // Zurueck ist die Person am naechsten Tag ihrer Arbeitswoche (feste
        // Tage), sonst am naechsten Werktag.
        const schedule = workScheduleOf({ work_days_per_week, work_weekdays });
        const isOff = (d: string) =>
          !isScheduledDay(schedule, d) ||
          closures.has(d) ||
          Boolean(isHoliday(d, country, bundesland)) ||
          own.some((l) => fullyOff(l, d));
        // Heute nur halb: endet die Abwesenheit heute mit halbem Tag, ist die
        // Person heute wieder da; `half_today` laesst den Client das sagen.
        const halfToday =
          (r.date_to === today && r.half_day_end === 1) || (r.date_from === today && r.half_day_start === 1);
        const backToday = r.date_to === today && r.half_day_end === 1;
        return {
          ...r,
          half_today: halfToday,
          back_on: backToday ? today : nextWorkdayIso(r.date_to, isOff),
          // „heute“ nach dem Datum des Servers: Client und Server koennen nachts verschiedene Tage haben.
          back_today: backToday,
        };
      }),
    };
  });

  app.post('/api/absences/sick-notes', async (req, reply) => {
    const body = parse(sickNoteBodySchema, req.body);
    if (body.date_to < body.date_from) throw badRequest('Das Enddatum liegt vor dem Startdatum');
    const employee = db().prepare('SELECT * FROM employees WHERE id = ?').get(body.employee_id) as
      | EmployeeRow
      | undefined;
    if (!employee) throw notFound('Mitarbeiter:in nicht gefunden');
    const typeName = body.child_sick ? 'Kind krank' : 'Krankheit';
    const type = db()
      .prepare("SELECT * FROM absence_types WHERE name = ? AND category = 'krankheit' AND active = 1")
      .get(typeName) as TypeRow | undefined;
    if (!type) throw badRequest(`Die Abwesenheitsart "${typeName}" ist nicht konfiguriert oder deaktiviert`);
    if (body.follow_up_of_id) {
      // Nur eine Meldung derselben Person und derselben Art (eigene Erkrankung
      // oder Kind krank), die nicht storniert ist: Die Kette bestimmt
      // Entgeltfortzahlung und Nachweispflicht, wie im Portal
      // (seamlessPredecessorSickNoteId).
      const parent = db()
        .prepare(
          `SELECT r.employee_id, r.status, s.child_sick FROM sick_notes s
           JOIN absence_requests r ON r.id = s.absence_request_id WHERE s.id = ?`,
        )
        .get(body.follow_up_of_id) as { employee_id: number; status: string; child_sick: number } | undefined;
      if (!parent) throw badRequest('Die referenzierte Erstbescheinigung existiert nicht');
      if (parent.employee_id !== body.employee_id || parent.child_sick !== (body.child_sick ? 1 : 0)) {
        throw badRequest('Die Erstbescheinigung gehört zu einer anderen Person oder einer anderen Art (Kind krank)');
      }
      if (parent.status === 'storniert') throw badRequest('Die Erstbescheinigung ist storniert');
    }
    if (body.received_date && !body.certificate_file_id && body.certificate_status !== 'vorliegend') {
      throw badRequest('Ein Eingangsdatum erfordert eine hochgeladene oder als vorliegend vermerkte Bescheinigung');
    }
    assertMayLinkFiles(req, [body.certificate_file_id]);

    const sickNoteId = inTransaction(() => {
      // Folgebescheinigung: ausdruecklich angegeben (auch null fuer eine neue
      // Erkrankung, die nahtlos anschliesst) oder, ohne Angabe, die nahtlose
      // Fortsetzung wie im Portal (seamlessPredecessorSickNoteId).
      const followUpOfId =
        body.follow_up_of_id !== undefined
          ? body.follow_up_of_id
          : seamlessPredecessorSickNoteId(body.employee_id, !!body.child_sick, body.date_from);
      const requestId = createRequest(
        req,
        {
          employee_id: body.employee_id,
          type_id: type.id,
          date_from: body.date_from,
          date_to: body.date_to,
          comment: body.comment,
        },
        type,
      );
      const result = db()
        .prepare(
          `INSERT INTO sick_notes
           (absence_request_id, certificate_file_id, certificate_status, certificate_due_date, received_date,
            follow_up_of_id, child_sick, rule_requires_proof, rule_proof_from_day, place_country, place_region,
            work_weekdays, work_days_per_week)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          requestId,
          body.certificate_file_id ?? null,
          body.certificate_status ?? null,
          // Erstwert (3. Kalendertag); die wirksame Frist rechnet die API
          // aus der Regel der Meldung (withSickNoteCertificate).
          addDaysIso(body.date_from, 2),
          body.received_date ?? null,
          followUpOfId ?? null,
          body.child_sick ? 1 : 0,
          // Regel der Art, Ort und Arbeitswoche der Person beim Anlegen
          // (SICK_NOTE_RULE_SQL, Migrationen 212 und 214).
          type.requires_proof,
          type.proof_from_day ?? null,
          ...sickNotePlaceOf(body.employee_id),
        );
      const id = Number(result.lastInsertRowid);
      // Audit in derselben Transaktion wie Antrag und Krankmeldung.
      audit(req, 'create', 'sick_note', id, {
        employee_id: body.employee_id,
        date_from: body.date_from,
        date_to: body.date_to,
        child_sick: !!body.child_sick,
        ...(followUpOfId ? { follow_up_of_id: followUpOfId } : {}),
        ...(body.certificate_status ? { certificate_status: body.certificate_status } : {}),
      });
      return id;
    });
    reply.status(201);
    return { sick_note: sickNoteById(sickNoteId) };
  });

  /** Eine Krankmeldung wie in der Liste (mit Fehltagen und Nachweisstand). */
  function sickNoteById(id: number) {
    const row = db().prepare(`${SICK_SELECT} WHERE s.id = ?`).get(id) as SickRow | undefined;
    return row ? enrichSickNotes([row])[0] : null;
  }

  /**
   * Nachtrag der AU-Bescheinigung (Upload + Eingangsdatum), Vermerk ohne Datei
   * (`certificate_status`: liegt vor oder nicht nötig, null nimmt ihn zurück)
   * und neues Ende (changeSickNoteEnd).
   */
  app.patch('/api/absences/sick-notes/:id', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const existing = db().prepare('SELECT * FROM sick_notes WHERE id = ?').get(id);
    if (!existing) throw notFound('Krankmeldung nicht gefunden');
    const body = parse(
      z.object({
        certificate_file_id: z.number().int().positive().nullable().optional(),
        certificate_status: z.enum(SICK_NOTE_CERTIFICATE_STATUSES).nullable().optional(),
        received_date: isoDate.nullable().optional(),
        date_to: isoDate.optional(),
      }),
      req.body,
    );
    // Dieselbe Regel wie beim Anlegen, am Stand nach der Aenderung: Ein
    // Eingangsdatum braucht eine Datei oder den Vermerk 'vorliegend'. Nur wenn
    // der Nachweis angefasst wird, damit ein neues Ende an Altbestand nicht
    // scheitert.
    if (body.certificate_file_id !== undefined || body.certificate_status !== undefined || body.received_date !== undefined) {
      const current = existing as {
        certificate_file_id: number | null;
        certificate_status: string | null;
        received_date: string | null;
      };
      const pick = <T,>(sent: T | undefined, stored: T): T => (sent === undefined ? stored : sent);
      const receivedDate = pick(body.received_date, current.received_date);
      const fileId = pick(body.certificate_file_id, current.certificate_file_id);
      const status = pick(body.certificate_status, current.certificate_status);
      if (receivedDate && !fileId && status !== 'vorliegend') {
        throw badRequest('Ein Eingangsdatum erfordert eine hochgeladene oder als vorliegend vermerkte Bescheinigung');
      }
    }
    assertMayLinkFiles(req, [body.certificate_file_id]);
    // Ersetzte oder entfernte AU-Bescheinigung (Gesundheitsdaten) aufraeumen,
    // sofern nirgends sonst verknuepft; der Audit-Eintrag nennt die Datei.
    const replaced = (existing as { certificate_file_id: number | null }).certificate_file_id;
    const replacedFile =
      body.certificate_file_id !== undefined && replaced && replaced !== body.certificate_file_id ? replaced : null;
    // Änderung, Entfernen des Dateieintrags und Audit in EINER Transaktion;
    // den Blob auf der Platte erst nach dem Commit, ihn nimmt kein Rollback
    // zurück (detachUnreferencedFile/removeDetachedBlob in core/files.ts).
    const detached = inTransaction(() => {
      const { date_to: dateTo, ...certificate } = body;
      const endChange = dateTo !== undefined ? changeSickNoteEnd(id, dateTo) : null;
      if (body.certificate_file_id !== undefined) {
        db()
          .prepare('UPDATE sick_notes SET certificate_file_id = ? WHERE id = ?')
          .run(body.certificate_file_id, id);
      }
      if (body.certificate_status !== undefined) {
        db().prepare('UPDATE sick_notes SET certificate_status = ? WHERE id = ?').run(body.certificate_status, id);
      }
      if (body.received_date !== undefined) {
        db().prepare('UPDATE sick_notes SET received_date = ? WHERE id = ?').run(body.received_date, id);
      }
      const removed = replacedFile ? detachUnreferencedFile(replacedFile) : null;
      // Ohne Bescheinigungsfeld und ohne neues Ende hat sich nichts geändert,
      // dann auch kein Protokolleintrag (etwa ein zweiter Klick auf Speichern).
      if (Object.keys(certificate).length > 0 || endChange) {
        audit(req, 'update', 'sick_note', id, {
          ...certificate,
          ...(endChange ? { end_changed: endChange } : {}),
          ...(removed ? { removed_file: { id: removed.id, sha256: removed.sha256 } } : {}),
        });
      }
      return removed;
    });
    removeDetachedBlob(detached);
    return { sick_note: sickNoteById(id) };
  });

  // ---------------------------------------------------------- Betriebsruhe ---
  app.get('/api/absences/closures', async () => ({
    closures: db().prepare('SELECT * FROM company_closures ORDER BY date_from DESC').all(),
  }));

  app.post('/api/absences/closures', async (req, reply) => {
    const body = parse(closureBodySchema, req.body);
    if (body.date_to < body.date_from) throw badRequest('Das Enddatum liegt vor dem Startdatum');
    // Betriebsruhe und Neuberechnung der ueberlappenden Antraege in EINER
    // Transaktion: days_counted bildet sonst den alten Kalender ab (Saldo,
    // Jahresobergrenze und Listen lesen die gespeicherte Zahl).
    const { id, recounted } = inTransaction(() => {
      const result = db()
        .prepare('INSERT INTO company_closures (name, date_from, date_to) VALUES (?, ?, ?)')
        .run(body.name, body.date_from, body.date_to);
      const created = {
        id: Number(result.lastInsertRowid),
        recounted: recountRequestsOverlapping(body.date_from, body.date_to),
      };
      audit(req, 'create', 'company_closure', created.id, { ...body, recounted_request_ids: created.recounted });
      return created;
    });
    reply.status(201);
    return {
      closure: db().prepare('SELECT * FROM company_closures WHERE id = ?').get(id),
      recounted_requests: recounted.length,
    };
  });

  app.delete('/api/absences/closures/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const existing = db().prepare('SELECT * FROM company_closures WHERE id = ?').get(id) as
      | { id: number; name: string; date_from: string; date_to: string }
      | undefined;
    if (!existing) throw notFound('Betriebsruhe nicht gefunden');
    inTransaction(() => {
      db().prepare('DELETE FROM company_closures WHERE id = ?').run(id);
      const recounted = recountRequestsOverlapping(existing.date_from, existing.date_to);
      audit(req, 'delete', 'company_closure', id, { ...existing, recounted_request_ids: recounted });
    });
    reply.status(204);
  });

  // -------------------------------------------------------------- Kalender ---
  app.get('/api/absences/calendar', async (req) => {
    const q = req.query as {
      year?: string;
      month?: string;
      department_id?: string;
      team_id?: string;
    };
    const year = Number(q.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw badRequest('Ungültiges Jahr');
    let from = `${year}-01-01`;
    let to = `${year}-12-31`;
    if (q.month) {
      const month = Number(q.month);
      if (!Number.isInteger(month) || month < 1 || month > 12) throw badRequest('Ungültiger Monat');
      const mm = String(month).padStart(2, '0');
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      from = `${year}-${mm}-01`;
      to = `${year}-${mm}-${String(lastDay).padStart(2, '0')}`;
    }

    const empWhere: string[] = ["e.status = 'aktiv'"];
    const empParams: unknown[] = [];
    if (q.department_id) {
      empWhere.push('e.department_id = ?');
      empParams.push(Number(q.department_id));
    }
    if (q.team_id) {
      empWhere.push('e.team_id = ?');
      empParams.push(Number(q.team_id));
    }
    const defaults = companyRegionDefaults();
    const employees = db()
      .prepare(
        `SELECT e.id, e.first_name, e.last_name, e.department_id, e.team_id, e.home_office_weekdays,
                ${REGION_SELECT_SQL}
         FROM employees e
         ${REGION_JOIN_SQL}
         WHERE ${empWhere.join(' AND ')}
         ORDER BY e.last_name, e.first_name`,
      )
      .all(...regionSelectParams(defaults), ...empParams) as {
      id: number;
      first_name: string;
      last_name: string;
      department_id: number | null;
      team_id: number | null;
      country: CountryCode;
      bundesland: RegionCode;
    }[];

    const empIds = employees.map((e) => e.id);
    const absences =
      empIds.length === 0
        ? []
        : (db()
            .prepare(
              `SELECT r.id AS request_id, r.employee_id, r.type_id, t.name AS type_name,
                      t.color, r.status, r.date_from, r.date_to, r.half_day_start, r.half_day_end,
                      r.days_counted, r.closure_covered
               FROM absence_requests r
               JOIN absence_types t ON t.id = r.type_id
               WHERE r.status IN ('beantragt', 'genehmigt')
                 AND r.date_from <= ? AND r.date_to >= ?
                 AND r.employee_id IN (${empIds.map(() => '?').join(',')})
               ORDER BY r.date_from`,
            )
            .all(to, from, ...empIds) as {
            request_id: number;
            employee_id: number;
            type_id: number;
            type_name: string;
            color: string;
            status: string;
            date_from: string;
            date_to: string;
            half_day_start: number;
            half_day_end: number;
            days_counted: number;
            closure_covered: number;
          }[]);

    // Feiertage je vorkommender Region, beschnitten auf den Zeitraum. Der
    // Schluessel ist der Regionscode, weil die Clients ihn ueber das Feld
    // `bundesland` der Person nachschlagen.
    const holidays = holidaysByRegion(year, from, to, [
      ...employees.map((e) => ({ country: e.country, region: e.bundesland })),
      defaults,
    ]);

    const closures = db()
      .prepare('SELECT * FROM company_closures WHERE date_from <= ? AND date_to >= ? ORDER BY date_from')
      .all(to, from);

    // Konflikterkennung: pro Tag und Team der Anteil gleichzeitig Abwesender
    // (beantragt oder genehmigt); > CONFLICT_THRESHOLD (50 %) → Konflikt.
    // Teamgröße = alle aktiven Mitglieder des Teams (unabhängig vom Filter).
    const teamSizes = db()
      .prepare(
        "SELECT team_id, COUNT(*) AS n FROM employees WHERE status = 'aktiv' AND team_id IS NOT NULL GROUP BY team_id",
      )
      .all() as { team_id: number; n: number }[];
    const teamSizeMap = new Map(teamSizes.map((t) => [t.team_id, t.n]));
    // Team samt Land und Region je Person: Feiertage der Person und
    // Betriebsruhe sind keine Abwesenheit, an ihnen fehlt niemand dem Team.
    // Ohne diesen Ausschluss meldete der Kalender an jedem Feiertag und
    // in jeder Betriebsruhe einen Konflikt, sobald genug Antraege darueber
    // hinweg liefen.
    const teamByEmployee = new Map(
      (db()
        .prepare(
          `SELECT e.id, e.team_id, ${REGION_SELECT_SQL}
           FROM employees e
           ${REGION_JOIN_SQL}
           WHERE e.status = 'aktiv' AND e.team_id IS NOT NULL`,
        )
        .all(...regionSelectParams(defaults)) as (RegionRow & {
        id: number;
        team_id: number;
      })[]).map((e) => [e.id, { team_id: e.team_id, ...placeFromRow(e) }]),
    );
    const closureDays = closureDates(from, to);
    // Alle relevanten Abwesenheiten (unabhängig vom Abteilungs-/Teamfilter),
    // damit Konflikte auch bei gefilterter Ansicht vollständig sind.
    const allAbsences = db()
      .prepare(
        `SELECT r.employee_id, r.date_from, r.date_to FROM absence_requests r
         JOIN employees e ON e.id = r.employee_id
         WHERE r.status IN ('beantragt', 'genehmigt') AND e.status = 'aktiv'
           AND e.team_id IS NOT NULL AND r.date_from <= ? AND r.date_to >= ?`,
      )
      .all(to, from) as { employee_id: number; date_from: string; date_to: string }[];
    const absentPerDayTeam = new Map<string, Set<number>>();
    for (const a of allAbsences) {
      const member = teamByEmployee.get(a.employee_id);
      if (member === undefined) continue;
      const teamId = member.team_id;
      const start = a.date_from > from ? a.date_from : from;
      const end = a.date_to < to ? a.date_to : to;
      for (const d of eachDay(start, end)) {
        if (!isScheduledDay(member.schedule ?? DEFAULT_WORK_SCHEDULE, d)) continue;
        if (closureDays.has(d)) continue;
        if (isHoliday(d, member.country, member.region)) continue;
        const key = `${d}|${teamId}`;
        let set = absentPerDayTeam.get(key);
        if (!set) absentPerDayTeam.set(key, (set = new Set()));
        set.add(a.employee_id);
      }
    }
    const conflicts = [...absentPerDayTeam.entries()]
      .map(([key, set]) => {
        const [date, teamIdStr] = key.split('|');
        const teamId = Number(teamIdStr);
        const size = teamSizeMap.get(teamId) ?? 0;
        return { date, team_id: teamId, absent: set.size, team_size: size, ratio: size ? set.size / size : 0 };
      })
      .filter((c) => c.team_size > 1 && c.ratio > CONFLICT_THRESHOLD)
      .sort((a, b) => a.date.localeCompare(b.date));

    // Einmal gruppieren statt filter() je Person — die Jahresansicht ist hier
    // der Normalfall, und Mitarbeitende × Abwesenheiten wüchse quadratisch.
    const absencesByEmployee = new Map<number, typeof absences>();
    for (const a of absences) {
      const list = absencesByEmployee.get(a.employee_id);
      if (list) list.push(a);
      else absencesByEmployee.set(a.employee_id, [a]);
    }

    const homeOffice = homeOfficeExceptionsByEmployee(empIds, from, to);
    return {
      range: { from, to },
      employees: employees.map((e) => ({
        ...e,
        absences: absencesByEmployee.get(e.id) ?? [],
        home_office: homeOffice.get(e.id) ?? [],
      })),
      holidays,
      closures,
      conflicts,
    };
  });

};
