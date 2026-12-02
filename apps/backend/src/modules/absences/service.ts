/**
 * Fachlogik des Abwesenheitsmanagements: Zählung von Abwesenheitstagen
 * (Arbeitstage der Arbeitswoche, ohne Angabe Mo bis Fr, minus Feiertage des
 * Mitarbeiter-Bundeslands minus Betriebsruhe, halbe Tage an Randtagen) und
 * Urlaubssaldo-Berechnung (Anspruch nach BUrlG: shared/leaveEntitlement.ts).
 */
import { createHash } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { getDb, inTransaction } from '../../db/db.js';
import { addDaysIso, eachDay, isWeekend, todayIso } from '../../core/dates.js';
import { holidaysForYear, isHoliday } from '../../core/holidays.js';
import { VARIANT } from '@variant-manifest';
import {
  COUNTRY_CODES,
  DEFAULT_WORK_SCHEDULE,
  PORTAL_ABSENCE_CAPTURE,
  entitlementDaysPerWeek,
  flexibleDays,
  formatDate,
  formatWeekdays,
  parseEntitlementFrozen,
  withEntitlementFrozen,
  withoutEntitlementFrozen,
  isOwnPersonDecision,
  isScheduledDay,
  leaveEntitlementForPeriods,
  localeFor,
  longAbsenceFor,
  sickChainSpans,
  sickNoteCertificate,
  regionCodesFor,
  workScheduleOf,
  worksWeekendDay,
  type CountryCode,
  type EntitlementDetail,
  type EntitlementFrozenField,
  type EntitlementPeriod,
  type LongAbsence,
  type LongLeaveRequest,
  type SickNoteCertificateState,
  type SickNoteCertificateStatus,
  type RegionCode,
  type SickChainNote,
  type WorkSchedule,
} from '@ohrganize/shared';
import { getSetting } from '../../core/settings.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../core/errors.js';
import { audit, auditSystem } from '../../core/audit.js';
import { mayArea } from '../../core/permissions.js';

export interface EmployeeRow {
  id: number;
  first_name: string;
  last_name: string;
  status: string;
  employee_type: string;
  hire_date: string | null;
  exit_date: string | null;
  annual_leave_days: number | null;
  work_days_per_week?: number | null;
  work_weekdays?: string | null;
  disability_degree?: number | null;
  disability_equal?: number | null;
  location_id: number | null;
  department_id: number | null;
  team_id: number | null;
}

/**
 * Land und Region, nach denen die Feiertage einer Person gerechnet werden.
 * Land und Region kommen aus dem Standort; ohne Standort gelten die
 * Firmenvorgaben (Land der Variante, `defaultBundesland`).
 */
export interface EmployeeRegion {
  country: CountryCode;
  region: RegionCode;
  /**
   * Arbeitswoche der Person (shared/workSchedule.ts). Reist mit dem Ort, weil
   * jede Zählung beides braucht; ohne Angabe gilt Mo bis Fr wie früher.
   */
  schedule?: WorkSchedule;
}

/**
 * Firmenvorgabe: Das Land ist der Build (VARIANT), keine Kundeneinstellung;
 * die Region kommt aus den Einstellungen.
 */
export function companyRegionDefaults(): EmployeeRegion {
  return { country: VARIANT.country, region: getSetting('defaultBundesland') };
}

/**
 * Spaltenausdruck fuer Sammelabfragen, die Land und Region je Person
 * mitladen (Kalender, Saldo-Uebersicht). Er verlangt den Join
 * REGION_JOIN_SQL und die beiden Bind-Parameter aus regionSelectParams()
 * AN ERSTER STELLE der Parameterliste.
 *
 * Der Spaltenalias heisst weiterhin `bundesland`, weil die Kalender-APIs ihn
 * so ausliefern und Desktop wie Portal ihn so lesen; die Antworten tragen
 * `region` zusaetzlich.
 */
export const REGION_SELECT_SQL =
  'COALESCE(l.country, ?) AS country, COALESCE(l.bundesland, ?) AS bundesland, ' +
  'e.work_days_per_week AS work_days_per_week, e.work_weekdays AS work_weekdays';
export const REGION_JOIN_SQL = 'LEFT JOIN locations l ON l.id = e.location_id';

export function regionSelectParams(defaults = companyRegionDefaults()): [string, string] {
  return [defaults.country, defaults.region];
}

/** Zeile aus einer Abfrage mit REGION_SELECT_SQL. */
export interface RegionRow {
  country: string;
  bundesland: string;
  work_days_per_week?: number | null;
  work_weekdays?: string | null;
}

/** Ort und Arbeitswoche aus einer Zeile mit REGION_SELECT_SQL. */
export function placeFromRow(row: RegionRow): EmployeeRegion {
  return { country: row.country as CountryCode, region: row.bundesland, schedule: workScheduleOf(row) };
}

/**
 * Land, Region und Arbeitswoche mehrerer Personen in EINER Abfrage statt
 * einer je Person (regionForEmployee); gleiche Ausdrücke, gleiche Vorgaben.
 */
export function placesOf(employeeIds: readonly number[]): Map<number, EmployeeRegion> {
  const places = new Map<number, EmployeeRegion>();
  if (employeeIds.length === 0) return places;
  const rows = getDb()
    .prepare(
      `SELECT e.id, ${REGION_SELECT_SQL} FROM employees e
       ${REGION_JOIN_SQL}
       WHERE e.id IN (${employeeIds.map(() => '?').join(',')})`,
    )
    .all([...regionSelectParams(), ...employeeIds]) as (RegionRow & { id: number })[];
  for (const row of rows) places.set(row.id, placeFromRow(row));
  return places;
}

/** Land, Region und Arbeitswoche eines Mitarbeitenden: Standort, sonst Firmenvorgabe. */
export function regionForEmployee(employeeId: number): EmployeeRegion {
  const row = getDb()
    .prepare(
      `SELECT ${REGION_SELECT_SQL} FROM employees e
       ${REGION_JOIN_SQL}
       WHERE e.id = ?`,
    )
    .get([...regionSelectParams(), employeeId]) as RegionRow | undefined;
  if (!row) return companyRegionDefaults();
  return placeFromRow(row);
}

/** Alle Betriebsruhetage (als ISO-Datums-Set) im Zeitraum from..to. */
export function closureDates(from: string, to: string): Set<string> {
  const rows = getDb()
    .prepare('SELECT date_from, date_to FROM company_closures WHERE date_from <= ? AND date_to >= ?')
    .all(to, from) as { date_from: string; date_to: string }[];
  const set = new Set<string>();
  for (const r of rows) {
    const start = r.date_from > from ? r.date_from : from;
    const end = r.date_to < to ? r.date_to : to;
    for (const d of eachDay(start, end)) set.add(d);
  }
  return set;
}

export interface CountOptions {
  /** Land und Region der Person (regionForEmployee). */
  place: EmployeeRegion;
  dateFrom: string;
  dateTo: string;
  halfDayStart?: boolean;
  halfDayEnd?: boolean;
  /** Optionaler Ausschnitt (z. B. Kalenderjahr) für die Zählung. */
  clipFrom?: string;
  clipTo?: string;
  /**
   * Vorberechnete Betriebsruhetage; sonst wird selbst geladen. Sie müssen den
   * GANZEN Zeitraum dateFrom bis dateTo abdecken, nicht nur den Ausschnitt:
   * Bei flexibler Woche und bei gespeicherten Tagen ist ein Ausschnitt ein
   * Anteil am ganzen Zeitraum (`closuresCovering`).
   */
  closures?: Set<string>;
}

/**
 * DIE Zählregel eines Tages: Tag der Arbeitswoche (feste Tage, flexibel Mo
 * bis Fr), kein Feiertag, keine Betriebsruhe; halbe Randtage des Zeitraums
 * zählen halb. Ganze Zeiträume (scheduledDays) und Anteile (dayProfile)
 * rechnen beide hiermit.
 */
function dayWeight(opts: CountOptions, schedule: WorkSchedule, closures: Set<string>, d: string): number {
  if (!isScheduledDay(schedule, d) || closures.has(d) || isHoliday(d, opts.place.country, opts.place.region)) return 0;
  const half =
    (opts.halfDayStart && d === opts.dateFrom) || (opts.halfDayEnd && d === opts.dateTo && opts.dateTo !== opts.dateFrom);
  return half ? 0.5 : 1;
}

/** Tage nach `dayWeight` zwischen from und to. */
function scheduledDays(opts: CountOptions, schedule: WorkSchedule, closures: Set<string>, from: string, to: string): number {
  let total = 0;
  for (const d of eachDay(from, to)) total += dayWeight(opts, schedule, closures, d);
  return total;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Tage der Arbeitswoche eines ganzen Zeitraums, aufgelaufen je Tag (ein Durchlauf). */
interface DayProfile {
  /** Im ganzen Zeitraum (wie scheduledDays über dateFrom bis dateTo). */
  all: number;
  /**
   * Anteil bis einschließlich `end` (innerhalb des Zeitraums) am Ganzen;
   * ohne Tage der Arbeitswoche nach Kalendertagen.
   */
  fractionUpTo(end: string): number;
}

function dayProfile(opts: CountOptions, schedule: WorkSchedule, closures: Set<string>): DayProfile {
  const days = eachDay(opts.dateFrom, opts.dateTo);
  const cumulative = new Map<string, number>();
  let sum = 0;
  for (const d of days) {
    sum += dayWeight(opts, schedule, closures, d);
    cumulative.set(d, sum);
  }
  const all = sum;
  if (all > 0) return { all, fractionUpTo: (end) => (cumulative.get(end) ?? 0) / all };
  const position = new Map(days.map((d, i) => [d, i + 1]));
  return { all, fractionUpTo: (end) => (position.get(end) ?? 0) / days.length };
}

/**
 * Anteil des Ausschnitts from bis to an `whole` Tagen des ganzen Zeitraums,
 * verteilt nach den Tagen der Arbeitswoche (gibt es dort keine, nach
 * Kalendertagen). Gerechnet als Differenz des bis zum Ende aufgelaufenen
 * Anteils: Die Ausschnitte eines Antrags (bis heute und ab morgen, je
 * Kalenderjahr) ergeben so zusammen genau `whole`, statt dass jeder für sich
 * rundet. Das Profil entsteht erst, wenn der Ausschnitt den Zeitraum schneidet.
 */
function shareOf(whole: number, opts: CountOptions, profile: () => DayProfile, from: string, to: string): number {
  if (from > to) return 0;
  if (from <= opts.dateFrom && to >= opts.dateTo) return whole;
  const upTo = (end: string) =>
    end < opts.dateFrom ? 0 : end >= opts.dateTo ? whole : round2(whole * profile().fractionUpTo(end));
  return round2(upTo(to) - upTo(addDaysIso(from, -1)));
}

/**
 * Profile gespeicherter Anträge, je Zeilenobjekt: computeBalance fragt
 * dieselbe Zeile für jedes Jahr der Übertragskette, für genommen, geplant und
 * die Aufschlüsselung. Gültig nur für denselben Ort und dieselbe
 * Betriebsruhe (Objektgleichheit), sonst neu gerechnet.
 */
const profileCache = new WeakMap<object, { place: EmployeeRegion; closures: Set<string>; profile: DayProfile }>();

/**
 * Zählt Abwesenheitstage: die Tage der Arbeitswoche (feste Tage, sonst Mo bis Fr),
 * ohne Feiertage des Bundeslands, ohne Betriebsruhe. Halbe Tage gelten nur,
 * wenn der jeweilige Randtag zählt und innerhalb des Ausschnitts liegt. Bei
 * flexibler Woche (eine Zahl Tage ohne feste Tage) ist das Ergebnis der
 * anteilige Vorschlag `flexibleDays` für den ganzen Zeitraum und ein
 * Ausschnitt sein Anteil daran (`shareOf`); die tatsächliche Zahl kann der
 * Antrag von Hand tragen (days_manual).
 */
export function countAbsenceDays(opts: CountOptions): number {
  const from = opts.clipFrom && opts.clipFrom > opts.dateFrom ? opts.clipFrom : opts.dateFrom;
  const to = opts.clipTo && opts.clipTo < opts.dateTo ? opts.clipTo : opts.dateTo;
  if (from > to) return 0;
  const schedule = opts.place.schedule ?? DEFAULT_WORK_SCHEDULE;
  if (schedule.weekdays !== null) {
    return scheduledDays(opts, schedule, opts.closures ?? closureDates(from, to), from, to);
  }
  const profile = dayProfile(opts, schedule, opts.closures ?? closureDates(opts.dateFrom, opts.dateTo));
  return shareOf(flexibleDays(profile.all, schedule.daysPerWeek), opts, () => profile, from, to);
}

/**
 * Werktage Mo bis Fr im Zeitraum (ohne Feiertage und Betriebsruhe), unabhängig
 * von der Arbeitswoche: Obergrenze für die von Hand genannten Arbeitstage
 * eines Antrags bei flexibler Woche.
 */
export function countWeekdays(opts: CountOptions): number {
  return countAbsenceDays({ ...opts, place: { ...opts.place, schedule: DEFAULT_WORK_SCHEDULE } });
}

/**
 * Felder der Antragsvorschau zur Arbeitswoche (HR und Portal gleich): Bei
 * flexibler Woche zeigt das Formular "Davon Arbeitstage" mit dem Vorschlag
 * `days_counted` und der Obergrenze `weekdays` (Werktage Mo bis Fr).
 */
export function schedulePreview(opts: CountOptions): { flexible: boolean; days_per_week: number; weekdays: number | null } {
  const schedule = opts.place.schedule ?? DEFAULT_WORK_SCHEDULE;
  const flexible = schedule.weekdays === null;
  return { flexible, days_per_week: schedule.daysPerWeek, weekdays: flexible ? countWeekdays(opts) : null };
}

/**
 * Tage eines Antrags in einem Ausschnitt. Maßgeblich ist die gespeicherte
 * Zahl `days_counted` (beim Anlegen gezählt oder von Hand genannt; neu
 * gezählt bei Betriebsruhe und, für noch nicht begonnene Anträge, bei
 * geänderter Arbeitswoche oder geändertem Ort: `recountUpcomingRequests`).
 * Ein vergangener Antrag zählt deshalb weiter, wie er gezählt wurde, auch
 * wenn sich die Arbeitswoche seither geändert hat. Ein Ausschnitt
 * (Jahreswechsel, bis heute) ist ihr Anteil nach den Tagen der Arbeitswoche
 * (`shareOf`). Ohne gespeicherte Zahl (ein neuer Antrag) wird gezählt.
 */
export function requestDaysIn(
  r: { date_from: string; date_to: string; half_day_start: number; half_day_end: number; days_counted?: number | null },
  opts: Omit<CountOptions, 'dateFrom' | 'dateTo' | 'halfDayStart' | 'halfDayEnd'>,
): number {
  const base: CountOptions = {
    ...opts,
    dateFrom: r.date_from,
    dateTo: r.date_to,
    halfDayStart: r.half_day_start === 1,
    halfDayEnd: r.half_day_end === 1,
  };
  if (r.days_counted === undefined || r.days_counted === null) return countAbsenceDays(base);
  const from = opts.clipFrom && opts.clipFrom > r.date_from ? opts.clipFrom : r.date_from;
  const to = opts.clipTo && opts.clipTo < r.date_to ? opts.clipTo : r.date_to;
  const profile = () => {
    const closures = opts.closures ?? closureDates(r.date_from, r.date_to);
    const cached = profileCache.get(r);
    if (cached && cached.place === opts.place && cached.closures === closures) return cached.profile;
    const fresh = dayProfile(base, opts.place.schedule ?? DEFAULT_WORK_SCHEDULE, closures);
    profileCache.set(r, { place: opts.place, closures, profile: fresh });
    return fresh;
  };
  return shareOf(r.days_counted, base, profile, from, to);
}

/**
 * Betriebsruhe für from bis to und den ganzen Zeitraum jedes Antrags: Ein
 * Ausschnitt rechnet über den ganzen Antrag (`shareOf`), auch über den Teil
 * vor dem ersten betrachteten Jahr.
 */
export function closuresCovering(
  rows: readonly { date_from: string; date_to: string }[],
  from: string,
  to: string,
): Set<string> {
  let lo = from;
  let hi = to;
  for (const r of rows) {
    if (r.date_from < lo) lo = r.date_from;
    if (r.date_to > hi) hi = r.date_to;
  }
  return closureDates(lo, hi);
}

/**
 * Wert fuer `absence_requests.closure_covered`: 1 nur, wenn ERST die
 * Betriebsruhe den Zeitraum auf 0 Tage bringt, ohne sie also mindestens ein
 * Tag zaehlen wuerde. Eine 0 aus Wochenende oder Feiertag bleibt 0, auch
 * wenn der Zeitraum eine Betriebsruhe beruehrt. Die Clients zeigen bei 1
 * „Betriebsruhe“ statt der Zahl. Geschrieben an den beiden Stellen, die
 * `days_counted` schreiben (createRequest, recountRequestsOverlapping).
 */
export function closureCoveredFlag(days: number, opts: CountOptions): number {
  if (days !== 0) return 0;
  return countAbsenceDays({ ...opts, closures: new Set() }) > 0 ? 1 : 0;
}

/** Kaufmännisch auf halbe Tage runden. */
export function roundHalf(x: number): number {
  return Math.round(x * 2) / 2;
}

export interface BalanceRequestRow {
  date_from: string;
  date_to: string;
  half_day_start: number;
  half_day_end: number;
  status: string;
  /** Gespeicherte Tage (gezählt oder von Hand); fehlt nur bei einem neuen Antrag. */
  days_counted?: number;
  /** Nur fuer die Aufschluesselung (ctx.breakdown) noetig. */
  id?: number;
  type_name?: string;
  type_color?: string;
}

/**
 * Vorgeladener Kontext für Sammel-Aufrufe (z. B. die Saldo-Übersicht über die
 * gesamte Belegschaft): erspart die Queries je Person, die den synchronen
 * Prozess sonst für alle parallelen Requests blockieren. `closures` und
 * `requests` dürfen ein Superset (größerer Zeitraum bzw. eigener Antrag
 * ausgenommen) sein — Zeiträume außerhalb der Jahresfenster zählen über das
 * Clipping als 0. `closures` deckt dabei den ganzen Zeitraum jedes Antrags
 * ab (`closuresCovering`). Einzel-Aufrufe lassen den Kontext einfach weg.
 */
export interface BalanceContext {
  place?: EmployeeRegion;
  /** Verfallsstichtag "MM-TT" (getSetting('carryoverDeadline')). */
  carryoverDeadline?: string;
  closures?: Set<string>;
  requests?: BalanceRequestRow[];
  /**
   * Zeitabschnitte der Person (CONTRACT_PERIODS_SQL samt Grundlage, sortiert
   * nach valid_from, id), sonst selbst geladen (contractPeriodsOf).
   */
  contracts?: ContractPeriodRow[];
  /**
   * Aufschluesselung der Kacheln mitliefern (Personalakte). Verlangt Zeilen
   * mit id, type_name und type_color; die eigene Abfrage liefert sie.
   */
  breakdown?: boolean;
  /** Erstes Jahr der Urlaubskonten (leaveAccountsFromYear()). */
  accountsFrom?: number;
  /** Überträge von Hand der Person, Jahr → Tage (manualCarryoversOf). */
  carryovers?: ReadonlyMap<number, number>;
}

/**
 * Erstes Jahr der Urlaubskonten (Einstellung `leaveAccountsFromYear`,
 * Migration 215): Davor kennt oHRganize keine Anträge, also auch keinen Rest
 * des Vorjahres. Ohne Eintrag das Jahr der Inbetriebnahme, in Ortszeit wie
 * jedes andere Datum (created_at steht in UTC; kurz nach Mitternacht am
 * 1. Januar wäre es sonst noch das Vorjahr).
 */
export function leaveAccountsFromYear(): number {
  const stored = getSetting('leaveAccountsFromYear');
  if (typeof stored === 'number' && Number.isInteger(stored)) return stored;
  const row = getDb().prepare('SELECT created_at FROM installation WHERE id = 1').get() as
    | { created_at: string }
    | undefined;
  const installed = row ? new Date(`${row.created_at.replace(' ', 'T')}Z`).getFullYear() : NaN;
  return Number.isInteger(installed) ? installed : Number(todayIso().slice(0, 4));
}

/** Überträge von Hand einer Person (leave_carryovers): Jahr → Tage. */
export function manualCarryoversOf(employeeId: number): Map<number, number> {
  const rows = getDb()
    .prepare('SELECT year, days FROM leave_carryovers WHERE employee_id = ?')
    .all(employeeId) as { year: number; days: number }[];
  return new Map(rows.map((r) => [r.year, r.days]));
}

/**
 * Werte einer Vertragsversion, mit denen der Urlaubsanspruch ihren Zeitraum
 * rechnet, oder eines festgehaltenen Zeitraums ohne Version (CONTRACT_PERIODS_SQL).
 */
export interface ContractPeriodRow {
  employee_id: number;
  valid_from: string;
  valid_to: string | null;
  /** 0 = festgehaltener Zeitraum ohne Version (contract_gap_values), sonst Version. */
  kind?: number;
  employee_type: string | null;
  annual_leave_days: number | null;
  work_weekdays: string | null;
  work_days_per_week: number | null;
}

/**
 * Zeilen fuer ContractPeriodRow: die Vertragsversionen (`kind` 1) und,
 * solange es welche gibt, die festgehaltenen Zeitraeume ohne Version aus
 * `contract_gap_values` (`kind` 0, Migration 119, freezeEntitlementInputs).
 * Aufrufer filtern und sortieren nach CONTRACT_PERIODS_ORDER:
 * `SELECT * FROM (${CONTRACT_PERIODS_SQL}) WHERE employee_id = ? ORDER BY ${CONTRACT_PERIODS_ORDER}`.
 */
export const CONTRACT_PERIODS_SQL = `
  SELECT g.employee_id, g.valid_from, g.valid_to, g.employee_type, g.annual_leave_days,
         g.work_weekdays, g.work_days_per_week, 0 AS kind, g.id
    FROM contract_gap_values g
   WHERE EXISTS (SELECT 1 FROM contracts c WHERE c.employee_id = g.employee_id)
  UNION ALL
  SELECT employee_id, valid_from, valid_to, employee_type, annual_leave_days, work_weekdays,
         work_days_per_week, 1 AS kind, id
    FROM contracts`;

/** Reihenfolge der Zeilen aus CONTRACT_PERIODS_SQL je Person. */
export const CONTRACT_PERIODS_ORDER = 'valid_from, kind, id';

/** Zeitabschnitte einer Person fuer den Anspruch, aufsteigend (CONTRACT_PERIODS_SQL). */
export function contractPeriodsOf(employeeId: number): ContractPeriodRow[] {
  return getDb()
    .prepare(`SELECT * FROM (${CONTRACT_PERIODS_SQL}) WHERE employee_id = ? ORDER BY ${CONTRACT_PERIODS_ORDER}`)
    .all(employeeId) as ContractPeriodRow[];
}

/**
 * Spalten der Akte, mit denen Versionen ohne eigene Angabe und Zeitraeume ohne
 * Version den Anspruch rechnen (entitlementPeriods).
 */
export const ENTITLEMENT_EMPLOYEE_COLUMNS = [
  'employee_type',
  'annual_leave_days',
  'work_weekdays',
  'work_days_per_week',
] as const;

type EntitlementInputs = Pick<ContractPeriodRow, 'annual_leave_days' | 'work_weekdays' | 'work_days_per_week'>;

/**
 * Woche, mit der die Akte rechnet, als festes Paar: ihre Angabe, sonst bei
 * Vollzeit und Ausbildung Mo bis Fr (entitlementDaysPerWeek), sonst leer
 * (unbekannt). `type`: Art, deren Vorgabe gilt (die der Version, sonst der Akte).
 */
function akteWeekOf(
  emp: Pick<EntitlementInputs, 'work_weekdays' | 'work_days_per_week'>,
  type: string,
): Pick<EntitlementInputs, 'work_weekdays' | 'work_days_per_week'> {
  if (emp.work_weekdays !== null || emp.work_days_per_week !== null) {
    return { work_weekdays: emp.work_weekdays, work_days_per_week: emp.work_days_per_week };
  }
  return entitlementDaysPerWeek({ employee_type: type }) === 5
    ? { work_weekdays: '1,2,3,4,5', work_days_per_week: 5 }
    : { work_weekdays: null, work_days_per_week: null };
}

/**
 * Vor einer Aenderung von Beschaeftigungsart, Jahresurlaub oder Arbeitswoche
 * der Akte: Was bisher aus der Akte rechnete, bekommt ihre bisherigen Werte
 * fest, damit der Anspruch frueherer Zeitraeume bleibt. Das sind
 * - Jahresurlaub und Arbeitswoche ABGELAUFENER Vertragsversionen ohne eigene
 *   Angabe (Ende vor `today`; die heute geltende nicht, die korrigiert
 *   syncCurrentContract fuer ihren ganzen Zeitraum, und eine aus alten Werten
 *   abgeleitete Woche bliebe sonst neben der korrigierten Art stehen),
 *   vermerkt in `contracts.entitlement_frozen`. Nicht die Art: Sie ist die
 *   Historie der Beschaeftigungsart, und eine hier aus der heutigen Akte
 *   geschaetzte Art verfaelschte sie; die bekommt eine Version nur beim
 *   Abloesen (fillClosedVersion in employees/contractRoutes.ts, dann spiegelt
 *   die Akte genau sie). Eine Version ohne Art rechnet weiter mit der Art der
 *   Akte; das wirkt nur bei unbekannter Woche und freier Mitarbeit,
 * - und, sobald es Versionen gibt, jeder Zeitraum bis gestern, den weder eine
 *   Version noch ein schon festgehaltener Zeitraum abdeckt (vor der ersten,
 *   zwischen zwei, nach der letzten Version), als Zeile in
 *   `contract_gap_values`; schliesst er an eine Zeile mit denselben Werten
 *   an, waechst diese. Ab `today` gelten die neuen Werte.
 * Eine Akte ohne Arbeitswoche rechnet bei Vollzeit und Ausbildung mit Mo bis
 * Fr (entitlementDaysPerWeek) und wird so festgehalten (Vermerk
 * `work_week_default`, siehe frozenWeekIsTypeDefault); eine unbekannte Woche
 * bleibt leer und folgt weiter der Akte. Ohne Versionen rechnen alle Jahre mit
 * der Akte (so sagt es der Hinweis in den Stammdaten). Die geschriebenen Werte
 * sind die, mit denen ohnehin gerechnet wurde; am Anspruch aendert das
 * nichts. Aufrufen in der Transaktion der Aenderung und VOR dem UPDATE
 * (statisch geprueft: test/placeChangeCheck.ts). Liefert, was festgehalten
 * wurde, fuer den Audit-Eintrag des Aufrufers.
 */
export function freezeEntitlementInputs(
  employeeId: number,
  today = todayIso(),
): { contracts: number[]; gaps: { from: string; to: string }[] } {
  const db = getDb();
  const columns = ENTITLEMENT_EMPLOYEE_COLUMNS.join(', ');
  const emp = db.prepare(`SELECT ${columns}, hire_date FROM employees WHERE id = ?`).get(employeeId) as
    | (EntitlementInputs & { employee_type: string; hire_date: string | null })
    | undefined;
  const frozen = { contracts: [] as number[], gaps: [] as { from: string; to: string }[] };
  if (!emp) return frozen;
  const weekOf = (type: string) => akteWeekOf(emp, type);
  const versions = db
    .prepare(
      `SELECT id, ${columns}, entitlement_frozen FROM contracts
       WHERE employee_id = ? AND valid_to IS NOT NULL AND valid_to < ?`,
    )
    .all([employeeId, today]) as (EntitlementInputs & {
    id: number;
    employee_type: string | null;
    entitlement_frozen: string | null;
  })[];
  for (const v of versions) {
    const set: Record<string, unknown> = {};
    const fields: EntitlementFrozenField[] = [];
    if (v.annual_leave_days === null && emp.annual_leave_days !== null) {
      set.annual_leave_days = emp.annual_leave_days;
      fields.push('annual_leave_days');
    }
    if (v.work_weekdays === null && v.work_days_per_week === null) {
      const week = weekOf(v.employee_type ?? emp.employee_type);
      if (week.work_days_per_week !== null) {
        Object.assign(set, week);
        // Nannte die Akte keine Woche, folgt sie nur aus der Art (Mo bis Fr).
        fields.push(emp.work_weekdays !== null || emp.work_days_per_week !== null ? 'work_week' : 'work_week_default');
      }
    }
    if (fields.length === 0) continue;
    set.entitlement_frozen = withEntitlementFrozen(v.entitlement_frozen, fields);
    const cols = Object.keys(set);
    db.prepare(`UPDATE contracts SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run([
      ...cols.map((c) => set[c]),
      v.id,
    ]);
    frozen.contracts.push(v.id);
  }
  if (!db.prepare('SELECT 1 FROM contracts WHERE employee_id = ? LIMIT 1').get(employeeId)) return frozen;
  // Zeitraeume bis gestern ohne Version und ohne festgehaltene Werte.
  const yesterday = addDaysIso(today, -1);
  const covered = db
    .prepare(`SELECT valid_from, valid_to FROM (${CONTRACT_PERIODS_SQL}) WHERE employee_id = ? ORDER BY ${CONTRACT_PERIODS_ORDER}`)
    .all(employeeId) as { valid_from: string; valid_to: string | null }[];
  let cursor = '0000-01-01';
  for (const c of covered) {
    if (cursor > yesterday) break;
    if (c.valid_from > cursor) {
      const to = addDaysIso(c.valid_from, -1);
      frozen.gaps.push({ from: cursor, to: to < yesterday ? to : yesterday });
    }
    if (c.valid_to === null) {
      cursor = '9999-12-31';
      break;
    }
    const after = addDaysIso(c.valid_to, 1);
    if (after > cursor) cursor = after;
  }
  if (cursor <= yesterday) frozen.gaps.push({ from: cursor, to: yesterday });
  // Ganz vor dem Eintritt zaehlt nichts zum Anspruch; dort nichts festhalten.
  const hire = emp.hire_date;
  if (hire) frozen.gaps = frozen.gaps.filter((gap) => gap.to >= hire);
  const week = weekOf(emp.employee_type);
  const values = [emp.employee_type, emp.annual_leave_days, week.work_weekdays, week.work_days_per_week];
  // Schliesst die Luecke an eine Zeile mit denselben Werten an, waechst diese
  // (sonst legte jede Aenderung nach der letzten Version eine weitere an).
  const adjoining = db.prepare(
    `SELECT id FROM contract_gap_values
     WHERE employee_id = ? AND valid_to = ? AND employee_type IS ? AND annual_leave_days IS ?
       AND work_weekdays IS ? AND work_days_per_week IS ?`,
  );
  const extend = db.prepare('UPDATE contract_gap_values SET valid_to = ? WHERE id = ?');
  const insert = db.prepare(
    `INSERT INTO contract_gap_values
       (employee_id, valid_from, valid_to, employee_type, annual_leave_days, work_weekdays, work_days_per_week)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const gap of frozen.gaps) {
    const before = adjoining.get([employeeId, addDaysIso(gap.from, -1), ...values]) as { id: number } | undefined;
    if (before) extend.run([gap.to, before.id]);
    else insert.run([employeeId, gap.from, gap.to, ...values]);
  }
  return frozen;
}

/**
 * Gegenstueck zu freezeEntitlementInputs fuer eine abgelaufene Version, die
 * wieder gilt (eine Korrektur verschiebt den Beginn der Folgeversion nach
 * hinten, PATCH /api/contracts/:id verlaengert die angrenzende Vorversion und
 * spiegelt sie zurueck in die Akte): Festgehaltene Urlaubstage und Woche, die
 * jetzt genau dem entsprechen, was die Akte liefert, werden wieder leer,
 * damit die geltende Version wie jede andere der Akte folgt. Beim Abloesen
 * uebernommene Art und Stunden bleiben samt Vermerk: Geleert gingen sie beim
 * naechsten Abloesen verloren (gefuellt wird nur beim POST), und ein
 * spaeteres Neusetzen des Vermerks gibt es nicht; den Vermerk eines Feldes
 * entfernt erst eine Korrektur, die es setzt (syncCurrentContract). Liefert
 * die geleerten Felder fuer den Audit-Eintrag.
 */
export function unfreezeReopenedContract(contractId: number, today = todayIso()): EntitlementFrozenField[] {
  const db = getDb();
  const v = db
    .prepare(
      `SELECT employee_id, employee_type, annual_leave_days, work_weekdays, work_days_per_week, valid_to, entitlement_frozen
       FROM contracts WHERE id = ?`,
    )
    .get(contractId) as
    | (EntitlementInputs & {
        employee_id: number;
        employee_type: string | null;
        valid_to: string | null;
        entitlement_frozen: string | null;
      })
    | undefined;
  if (!v || v.entitlement_frozen === null || (v.valid_to !== null && v.valid_to < today)) return [];
  const emp = db
    .prepare(`SELECT ${ENTITLEMENT_EMPLOYEE_COLUMNS.join(', ')} FROM employees WHERE id = ?`)
    .get(v.employee_id) as (EntitlementInputs & { employee_type: string }) | undefined;
  if (!emp) return [];
  const held = parseEntitlementFrozen(v.entitlement_frozen);
  const cleared: EntitlementFrozenField[] = [];
  const set: Record<string, unknown> = {};
  if (held.includes('annual_leave_days') && v.annual_leave_days === emp.annual_leave_days) {
    set.annual_leave_days = null;
    cleared.push('annual_leave_days');
  }
  for (const field of ['work_week', 'work_week_default'] as const) {
    if (!held.includes(field)) continue;
    const week = akteWeekOf(emp, v.employee_type ?? emp.employee_type);
    if (week.work_weekdays === v.work_weekdays && week.work_days_per_week === v.work_days_per_week) {
      set.work_weekdays = null;
      set.work_days_per_week = null;
      cleared.push(field);
    }
  }
  if (cleared.length === 0) return [];
  set.entitlement_frozen = withoutEntitlementFrozen(v.entitlement_frozen, cleared);
  const cols = Object.keys(set);
  db.prepare(`UPDATE contracts SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run([
    ...cols.map((c) => set[c]),
    contractId,
  ]);
  return cleared;
}

/**
 * Ist die festgehaltene Woche einer Version nur aus der Art abgeleitet
 * (Vermerk `work_week_default`: Die Akte nannte keine Woche, Vollzeit und
 * Ausbildung zaehlen Mo bis Fr)? Dann geht sie beim Zurueckspiegeln nicht
 * als feste Woche in die Akte, sondern die Akte bleibt ohne Angabe wie vorher.
 */
export function frozenWeekIsTypeDefault(entitlementFrozen: string | null): boolean {
  return parseEntitlementFrozen(entitlementFrozen).includes('work_week_default');
}

/**
 * Zeitabschnitte eines Jahres fuer den Urlaubsanspruch: je Vertragsversion
 * ihr Zeitraum mit ihrer Arbeitswoche und ihrem Jahresurlaub, bis zum Beginn
 * der naechsten Version. Versionen gehen vor; was keine abdeckt, rechnet mit
 * festgehaltenen Werten (`kind` 0 aus contract_gap_values), wo es sie gibt,
 * sonst wie auch die leeren Felder einer Version mit den Werten der
 * Personalakte (freezeEntitlementInputs haelt fest, bevor die sich aendert).
 * `rows` aus CONTRACT_PERIODS_SQL, sortiert nach CONTRACT_PERIODS_ORDER
 * (contractPeriodsOf).
 */
export function entitlementPeriods(emp: EmployeeRow, rows: readonly ContractPeriodRow[], year: number): EntitlementPeriod[] {
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  const valuesOf = (c: ContractPeriodRow): Omit<EntitlementPeriod, 'from' | 'to'> => {
    const type = c.employee_type ?? emp.employee_type;
    const ownWeek = c.work_weekdays !== null || c.work_days_per_week !== null;
    return {
      annual_leave_days: c.annual_leave_days ?? emp.annual_leave_days,
      days_per_week: entitlementDaysPerWeek(
        ownWeek
          ? { employee_type: type, work_weekdays: c.work_weekdays, work_days_per_week: c.work_days_per_week }
          : { ...emp, employee_type: type },
      ),
    };
  };
  // Versionen gehen vor; was keine abdeckt, rechnet mit festgehaltenen Werten
  // (contract_gap_values), wo es sie gibt, sonst mit der Akte.
  const contracts = rows.filter((r) => r.kind !== 0);
  const gaps = rows.filter((r) => r.kind === 0);
  const fromEmployee = { annual_leave_days: emp.annual_leave_days, days_per_week: entitlementDaysPerWeek(emp) };
  const periods: EntitlementPeriod[] = [];
  const fill = (from: string, to: string) => {
    let at = from;
    for (const g of gaps) {
      const gFrom = g.valid_from > at ? g.valid_from : at;
      const gTo = g.valid_to !== null && g.valid_to < to ? g.valid_to : to;
      if (gFrom > gTo) continue;
      if (gFrom > at) periods.push({ from: at, to: addDaysIso(gFrom, -1), ...fromEmployee });
      periods.push({ from: gFrom, to: gTo, ...valuesOf(g) });
      at = addDaysIso(gTo, 1);
    }
    if (at <= to) periods.push({ from: at, to, ...fromEmployee });
  };
  let cursor = yearStart;
  contracts.forEach((c, i) => {
    const nextStart = contracts[i + 1]?.valid_from;
    let to = c.valid_to ?? yearEnd;
    if (nextStart && nextStart <= to) to = addDaysIso(nextStart, -1);
    const from = c.valid_from > yearStart ? c.valid_from : yearStart;
    if (to > yearEnd) to = yearEnd;
    if (from > to || from > yearEnd) return;
    if (from > cursor) fill(cursor, addDaysIso(from, -1));
    periods.push({ from, to, ...valuesOf(c) });
    cursor = addDaysIso(to, 1);
  });
  if (cursor <= yearEnd) fill(cursor, yearEnd);
  return periods;
}

/**
 * Ein Zeitabschnitt eines saldowirksamen Antrags: der bis heute genommene Teil
 * und der ab morgen verplante Teil sind ZWEI Abschnitte desselben Antrags,
 * beantragte Antraege ein einziger verplanter. Auf das Jahr geclippt.
 */
export interface BalanceBreakdownSegment {
  request_id: number;
  type_name: string;
  type_color: string;
  status: string;
  kind: 'taken' | 'planned';
  date_from: string;
  date_to: string;
  days: number;
}

export interface BalanceBreakdown {
  /** Letzter Tag, bis zu dem "genommen" zaehlt; null, wenn das Jahr noch nicht begonnen hat. */
  taken_until: string | null;
  segments: BalanceBreakdownSegment[];
}

export interface BalanceResult {
  employee_id: number;
  year: number;
  entitlement: number;
  /** Aufteilung des Anspruchs (gesetzlich, vertraglich, Zusatzurlaub, anteilig). */
  entitlement_detail: EntitlementDetail;
  carryover: number;
  carryover_expired: boolean;
  /** Übertrag aus dem Vorjahr zu Jahresbeginn, vor dem Verfall zum Stichtag. */
  carryover_initial: number;
  /** Der Übertrag ist von Hand gesetzt (leave_carryovers). */
  carryover_manual: boolean;
  /**
   * Übertrag, den die Kette ohne Eintrag von Hand ergäbe (vor dem Verfall);
   * null im ersten Jahr des Kontos, dessen Vorjahr oHRganize nicht kennt.
   */
  carryover_computed: number | null;
  /**
   * Teil des Übertrags, der zum Stichtag verfällt, wenn bis dahin nichts
   * weiter genommen oder verplant wird; nach dem Stichtag 0 (dann ist er
   * schon abgezogen, carryover_expired).
   */
  carryover_expiring: number;
  /** Verfallsstichtag des Übertrags in diesem Jahr (YYYY-MM-DD). */
  carryover_deadline: string;
  taken: number;
  planned: number;
  remaining: number;
  breakdown?: BalanceBreakdown;
}

/**
 * Urlaubssaldo eines Mitarbeitenden für ein Jahr:
 * remaining = entitlement + carryover − taken − planned.
 *
 * - entitlement: Anspruch nach BUrlG je Zeitabschnitt
 *   (leaveEntitlementForPeriods), bei Ein- oder Austritt im Jahr anteilig.
 * - carryover: Rest des Vorjahres (Übertrag). Die Kette beginnt im
 *   ersten Jahr des Kontos: Eintritt, Beginn der Urlaubskonten
 *   (leaveAccountsFromYear), höchstens fünf Jahre zurück. In dieses Jahr gibt
 *   es keinen gerechneten Übertrag, weil oHRganize das Vorjahr nicht kennt;
 *   sonst gälte es als ungenutzt. Ein Eintrag von Hand (leave_carryovers)
 *   ersetzt den Übertrag seines Jahres, auch den gerechneten. Nach dem
 *   Stichtag (getSetting 'carryoverDeadline', MM-TT) zählt vom Übertrag nur
 *   noch, was bis dahin genommen wurde, auch beim Eintrag von Hand. In den
 *   Rest eines Jahres und damit ins Folgejahr geht er immer nur so weit ein,
 *   wie genehmigte Tage bis zu seinem Stichtag ihn nutzen, auch wenn der
 *   Stichtag noch bevorsteht (der Rest verfällt dort).
 * - taken: genehmigte, saldowirksame Tage bis heute (einschließlich).
 * - planned: genehmigte zukünftige Tage + alle beantragten Tage des Jahres.
 *
 * Jahresübergreifende Anträge werden tagesgenau auf die Jahre aufgeteilt.
 */
export function computeBalance(
  emp: EmployeeRow,
  year: number,
  today = todayIso(),
  ctx?: BalanceContext,
): BalanceResult {
  const db = getDb();
  const place = ctx?.place ?? regionForEmployee(emp.id);
  const entitlementInput = {
    hire_date: emp.hire_date,
    exit_date: emp.exit_date,
    disability_degree: emp.disability_degree ?? null,
    disability_equal: emp.disability_equal === 1,
  };
  // Arbeitswoche und Jahresurlaub je Vertragsversion: ein Wechsel (etwa in
  // Teilzeit) aendert den Anspruch nur ab seinem Beginn, fruehere Jahre und der
  // Uebertrag bleiben (leaveEntitlementForPeriods).
  const contracts = ctx?.contracts ?? contractPeriodsOf(emp.id);
  const deadlineMmDd = ctx?.carryoverDeadline ?? getSetting('carryoverDeadline');
  const accountsFrom = ctx?.accountsFrom ?? leaveAccountsFromYear();
  const manualCarry = ctx?.carryovers ?? manualCarryoversOf(emp.id);

  // Erstes Jahr der Kette: Eintritt, Beginn der Urlaubskonten, höchstens fünf
  // Jahre zurück, nie nach dem betrachteten Jahr. Sein Vorjahr kennt
  // oHRganize nicht: Übertrag dorthinein nur von Hand. Ohne Eintrittsdatum
  // beginnt sie mit den Urlaubskonten, sonst hinge der Übertrag eines Jahres
  // davon ab, welches Jahr man ansieht.
  const hireYear = emp.hire_date ? Number(emp.hire_date.slice(0, 4)) : null;
  const startYear = Math.min(year, Math.max(hireYear ?? accountsFrom, year - 5, accountsFrom));

  const spanFrom = `${startYear}-01-01`;
  const spanTo = `${year}-12-31`;

  const rows =
    ctx?.requests ??
    (db
      .prepare(
        `SELECT r.id, r.date_from, r.date_to, r.half_day_start, r.half_day_end, r.status,
                r.days_counted,
                t.name AS type_name, t.color AS type_color
         FROM absence_requests r
         JOIN absence_types t ON t.id = r.type_id
         WHERE r.employee_id = ? AND t.affects_balance = 1
           AND r.status IN ('genehmigt', 'beantragt')
           AND r.date_from <= ? AND r.date_to >= ?
         ORDER BY r.date_from`,
      )
      .all([emp.id, spanTo, spanFrom]) as BalanceRequestRow[]);
  const closures = ctx?.closures ?? closuresCovering(rows, spanFrom, spanTo);

  const days = (r: BalanceRequestRow, clipFrom: string, clipTo: string) =>
    requestDaysIn(r, { place, clipFrom, clipTo, closures });

  // Anspruch je Jahr nach BUrlG (gesetzlich, vertraglich, Zusatzurlaub),
  // Regeln und Rundung in shared/leaveEntitlement.ts.
  const entitlementOf = (y: number) =>
    leaveEntitlementForPeriods(entitlementInput, entitlementPeriods(emp, contracts, y), y);
  const entitlementFor = (y: number): number => entitlementOf(y).total;

  const approved = rows.filter((r) => r.status === 'genehmigt');
  const takenAllIn = (y: number) =>
    approved.reduce((sum, r) => sum + days(r, `${y}-01-01`, `${y}-12-31`), 0);
  const takenUntil = (y: number, until: string) =>
    approved.reduce((sum, r) => sum + days(r, `${y}-01-01`, until), 0);

  // Übertrags-Kette vom ersten Jahr des Kontos bis zum Zieljahr aufbauen.
  // raw: Übertrag zu Beginn des Jahres y (von Hand oder Rest des Vorjahres).
  // lasting: der Teil, den genehmigte Tage bis zum Stichtag nutzen; nur er
  // geht in den Rest des Jahres und damit ins Folgejahr ein, auch solange der
  // Stichtag bevorsteht (alles andere verfällt dort).
  // carry: im Zieljahr nutzbar, vor dem Stichtag ganz, danach nur `lasting`.
  const deadlineOf = (y: number) => `${y}-${deadlineMmDd}`;
  const lasting = (y: number, initial: number) => Math.min(initial, takenUntil(y, deadlineOf(y)));
  let raw = manualCarry.get(startYear) ?? 0;
  let computedRaw: number | null = null; // ohne Eintrag von Hand, nur fürs Zieljahr
  for (let y = startYear + 1; y <= year; y++) {
    const rest = Math.max(0, entitlementFor(y - 1) + lasting(y - 1, raw) - takenAllIn(y - 1));
    if (y === year) computedRaw = rest;
    raw = manualCarry.get(y) ?? rest;
  }
  const carry = today > deadlineOf(year) ? lasting(year, raw) : raw;
  const carryoverExpired = round2(raw) > round2(carry);

  const entitlementDetail = entitlementOf(year);
  const entitlement = entitlementDetail.total;
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  // Was vom Übertrag zum Stichtag verfällt, wenn bis dahin nichts weiter
  // genommen oder verplant wird: Tage danach deckt er nicht.
  const deadline = deadlineOf(year);
  const usedUntilDeadline =
    today > deadline ? 0 : rows.reduce((sum, r) => sum + days(r, yearStart, deadline), 0);
  const carryoverExpiring = today > deadline ? 0 : Math.max(0, carry - usedUntilDeadline);
  const takenClipTo = today < yearEnd ? (today < yearStart ? null : today) : yearEnd;
  const taken = takenClipTo === null ? 0 : takenUntil(year, takenClipTo);
  const approvedFuture = approved.reduce((sum, r) => {
    const clipFrom = takenClipTo === null ? yearStart : nextDay(takenClipTo);
    return sum + days(r, clipFrom, yearEnd);
  }, 0);
  const requested = rows
    .filter((r) => r.status === 'beantragt')
    .reduce((sum, r) => sum + days(r, yearStart, yearEnd), 0);
  const planned = approvedFuture + requested;

  let breakdown: BalanceBreakdown | undefined;
  if (ctx?.breakdown) {
    // Dieselben Ausschnitte wie oben, nur je Antrag als Zeitabschnitt: Die
    // Tagessummen der Abschnitte ergeben exakt die Kacheln.
    const futureFrom = takenClipTo === null ? yearStart : nextDay(takenClipTo);
    const segments: BalanceBreakdownSegment[] = [];
    const push = (r: BalanceRequestRow, kind: 'taken' | 'planned', clipFrom: string, clipTo: string) => {
      const from = r.date_from > clipFrom ? r.date_from : clipFrom;
      const to = r.date_to < clipTo ? r.date_to : clipTo;
      if (from > to) return;
      const counted = days(r, clipFrom, clipTo);
      if (counted <= 0) return;
      segments.push({
        request_id: r.id ?? 0,
        type_name: r.type_name ?? '',
        type_color: r.type_color ?? '',
        status: r.status,
        kind,
        date_from: from,
        date_to: to,
        days: counted,
      });
    };
    for (const r of rows) {
      if (r.date_from > yearEnd || r.date_to < yearStart) continue;
      if (r.status === 'genehmigt') {
        if (takenClipTo !== null) push(r, 'taken', yearStart, takenClipTo);
        push(r, 'planned', futureFrom, yearEnd);
      } else {
        push(r, 'planned', yearStart, yearEnd);
      }
    }
    segments.sort((a, b) => a.date_from.localeCompare(b.date_from));
    breakdown = { taken_until: takenClipTo, segments };
  }

  // Zwei Stellen statt halber Tage (round2): Der gesetzliche Teilurlaub kann
  // Bruchteile unter einem halben Tag tragen (§ 5 Abs. 2 BUrlG rundet nur ab
  // einem halben Tag auf). Ganze und halbe Tage bleiben, was sie waren.
  return {
    employee_id: emp.id,
    year,
    entitlement,
    entitlement_detail: entitlementDetail,
    carryover: round2(carry),
    carryover_expired: carryoverExpired,
    carryover_initial: round2(raw),
    carryover_manual: manualCarry.has(year),
    carryover_computed: computedRaw === null ? null : round2(computedRaw),
    carryover_expiring: round2(carryoverExpiring),
    carryover_deadline: deadline,
    taken: round2(taken),
    planned: round2(planned),
    remaining: round2(entitlement + carry - taken - planned),
    ...(breakdown ? { breakdown } : {}),
  };
}

function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export interface AbsenceTypeRow {
  id: number;
  name: string;
  category: string;
  paid: number;
  affects_balance: number;
  requires_proof: number;
  requires_approval: number;
  color: string;
  max_days_per_year: number | null;
  active: number;
  /** Nur Krankheitsarten: ab welchem Tag der AU-Kette der Nachweis verlangt ist. */
  proof_from_day?: number | null;
}

/**
 * Berechtigung für eine Abwesenheitsart auflösen. Zwei Regelquellen:
 * eine Rollen-Allowlist je Art (keine Zeile bedeutet bewusst "alle dürfen",
 * damit bestehende Arten ohne Pflege offen bleiben) und eine Personenregel,
 * die die Rollenregel in beide Richtungen schlägt.
 */
function isTypeAllowed(employeeId: number, typeId: number, category: string): boolean {
  // Krankmeldungen dürfen nie an einer Berechtigung scheitern.
  if (category === 'krankheit') return true;
  const db = getDb();

  const rule = db
    .prepare('SELECT effect FROM absence_type_employee_rules WHERE type_id = ? AND employee_id = ?')
    .get([typeId, employeeId]) as { effect: string } | undefined;
  if (rule) return rule.effect === 'allow';

  // Ein Query statt "Allowlist laden, dann Rollen laden": der LEFT JOIN auf die
  // Rollen der Person liefert Umfang und Treffer der Allowlist in einem Zug.
  const row = db
    .prepare(
      `SELECT COUNT(*) AS listed,
              COALESCE(SUM(CASE WHEN er.employee_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS matched
       FROM absence_type_roles atr
       LEFT JOIN employee_roles er ON er.role_id = atr.role_id AND er.employee_id = ?
       WHERE atr.type_id = ?`,
    )
    .get([employeeId, typeId]) as { listed: number; matched: number };
  return row.listed === 0 || row.matched > 0;
}

/**
 * Wirft 403, wenn die Person diese Abwesenheitsart nicht beantragen darf.
 * `self` unterscheidet die Anrede: Wer fuer sich selbst beantragt (Portal),
 * liest "fuer Sie"; die HR-Erfassung fuer eine andere Person liest den Namen,
 * sonst suchte die Sachbearbeitung den Fehler bei sich selbst.
 */
export function assertTypeAllowed(employeeId: number, type: AbsenceTypeRow, self = true): void {
  if (isTypeAllowed(employeeId, type.id, type.category)) return;
  if (self) {
    throw forbidden(
      `Die Abwesenheitsart „${type.name}“ ist für Sie nicht freigegeben. Bitte wenden Sie sich an die Personalabteilung.`,
    );
  }
  const emp = getDb()
    .prepare('SELECT first_name, last_name FROM employees WHERE id = ?')
    .get(employeeId) as { first_name: string; last_name: string } | undefined;
  const name = emp ? `${emp.first_name} ${emp.last_name}` : 'diese Person';
  throw forbidden(
    `Die Abwesenheitsart „${type.name}“ ist für ${name} nicht freigegeben. Die Berechtigung lässt sich unter Abwesenheitsarten anpassen.`,
  );
}

/**
 * Rechnet `days_counted` und `closure_covered` der offenen und genehmigten
 * Antraege neu, die den
 * Zeitraum ueberlappen. Aufgerufen nach Anlegen oder Loeschen einer
 * Betriebsruhe, weil die gespeicherte Tageszahl sonst den alten Kalender
 * abbildet: Saldo, Jahresobergrenze und Listen laesen dann verschiedene
 * Wahrheiten. Gehoert in dieselbe Transaktion wie die Betriebsruhe-Aenderung.
 * Abgelehnte und stornierte Antraege bleiben als Historie unangetastet, mit
 * EINER Ausnahme: Stehen sie wegen einer Betriebsruhe auf 0
 * (`closure_covered = 1`), werden sie mitgerechnet. Sonst zeigte ein Antrag,
 * der in der Betriebsruhe auf 0 fiel und danach abgelehnt wurde, nach dem
 * Loeschen der Betriebsruhe dauerhaft 0 statt der beantragten Tage. Eine
 * nachtraeglich angelegte Betriebsruhe schreibt dagegen keine
 * abgeschlossene Entscheidung um.
 * Liefert die IDs der geaenderten Antraege (fuer Audit und Rueckmeldung).
 */
export function recountRequestsOverlapping(from: string, to: string): number[] {
  const rows = getDb()
    .prepare(
      `SELECT ${RECOUNT_COLUMNS}
       FROM absence_requests
       WHERE (status IN ('beantragt', 'genehmigt') OR closure_covered = 1)
         AND days_manual = 0
         AND date_from <= ? AND date_to >= ?`,
    )
    .all([to, from]) as RecountRow[];
  return recountRows(rows);
}

/**
 * Zählt die noch nicht begonnenen offenen und genehmigten Anträge dieser
 * Personen neu. Aufzurufen, wenn sich ihre Arbeitswoche oder ihr Ort
 * (Standort, dessen Region, Firmenvorgabe) ändert: Der Saldo liest die
 * gespeicherten Tage (`requestDaysIn`), ein Antrag für den nächsten Monat
 * gilt so schon nach der neuen Woche. Begonnene und vergangene Anträge
 * bleiben, wie sie gezählt wurden, sonst änderte eine neue Arbeitswoche
 * rückwirkend genommene Tage und den Übertrag. Tage von Hand bleiben stehen,
 * solange die Woche flexibel ist; bei festen Tagen gibt es sie nicht, der
 * Antrag wird gezählt und verliert die Kennzeichnung. Gehört in dieselbe
 * Transaktion wie die Änderung; liefert die IDs der geänderten Anträge.
 * Jede Schreibstelle für Woche oder Ort ruft das (statisch geprüft:
 * src/test/placeChangeCheck.ts).
 */
export function recountUpcomingRequests(employeeIds: readonly number[] | 'all', today = todayIso()): number[] {
  if (employeeIds !== 'all' && employeeIds.length === 0) return [];
  const rows = getDb()
    .prepare(
      `SELECT ${RECOUNT_COLUMNS}, days_manual
       FROM absence_requests
       WHERE status IN ('beantragt', 'genehmigt') AND date_from > ?
         ${employeeIds === 'all' ? '' : 'AND employee_id IN (SELECT value FROM json_each(?))'}`,
    )
    .all(employeeIds === 'all' ? [today] : [today, JSON.stringify(employeeIds)]) as RecountRow[];
  return recountRows(rows);
}

/**
 * Spalten einer Person, von denen die Zählung ihrer Anträge abhängt (Woche,
 * Standort und damit Feiertage). Wer sie schreibt, ruft
 * `recountUpcomingRequests`.
 */
export const COUNTING_EMPLOYEE_COLUMNS = ['work_weekdays', 'work_days_per_week', 'location_id'] as const;

/**
 * Feiertage sind Code (core/holidays.ts). Ändert ein Update die Regeln,
 * zählt der Start des Moduls die noch nicht begonnenen Anträge neu, denn der
 * Saldo liest die gespeicherten Tage. Erkannt am Fingerabdruck der Feiertage
 * aller Länder und Regionen für dieses und die nächsten zwei Jahre (Tabelle
 * `_holiday_rules_state`, Migration 208); dass ein Jahreswechsel das Fenster
 * verschiebt und einmal mehr zählt, ist harmlos. Liefert die geänderten
 * Anträge; ein Protokolleintrag ohne Konto nennt sie.
 */
export function recountAfterHolidayRuleChange(today = todayIso()): number[] {
  const year = Number(today.slice(0, 4));
  const parts: string[] = [];
  for (const country of COUNTRY_CODES) {
    const regions = regionCodesFor(country);
    for (const region of regions.length ? regions : ['']) {
      for (let y = year; y <= year + 2; y++) {
        parts.push(`${country}|${region}|${y}|${holidaysForYear(y, country, region).map((h) => h.date).join(',')}`);
      }
    }
  }
  const fingerprint = createHash('sha256').update(parts.join('\n')).digest('hex');
  const db = getDb();
  return inTransaction(() => {
    const stored = db.prepare('SELECT fingerprint FROM _holiday_rules_state WHERE id = 1').get() as
      | { fingerprint: string }
      | undefined;
    if (stored?.fingerprint === fingerprint) return [];
    const recounted = recountUpcomingRequests('all', today);
    db.prepare(
      `INSERT INTO _holiday_rules_state (id, fingerprint) VALUES (1, ?)
       ON CONFLICT(id) DO UPDATE SET fingerprint = excluded.fingerprint`,
    ).run(fingerprint);
    if (recounted.length > 0) {
      auditSystem('absence_request.recount_holidays', 'absence_request', { recounted_requests: recounted });
    }
    return recounted;
  });
}

const RECOUNT_COLUMNS =
  'id, employee_id, date_from, date_to, half_day_start, half_day_end, days_counted, closure_covered';

interface RecountRow {
  id: number;
  employee_id: number;
  date_from: string;
  date_to: string;
  half_day_start: number;
  half_day_end: number;
  days_counted: number;
  closure_covered: number;
  /** Nur bei recountUpcomingRequests geladen; 1 = Tage von Hand. */
  days_manual?: number;
}

function recountRows(rows: RecountRow[]): number[] {
  if (rows.length === 0) return [];
  const db = getDb();
  const placeCache = new Map<number, EmployeeRegion>();
  const update = db.prepare(
    'UPDATE absence_requests SET days_counted = ?, closure_covered = ?, days_manual = 0 WHERE id = ?',
  );
  // Liegt ein Antrag vollstaendig in der Betriebsruhe, faellt er auf 0 Tage,
  // bleibt aber in seinem Status: Die Listen kennzeichnen ihn als „in
  // Betriebsruhe“. Bewusst KEINE Stornierung: Krankmeldungen muessen auch in
  // einer Betriebsruhe dokumentiert bleiben (AU, Entgeltfortzahlung, § 9
  // BUrlG), und das Loeschen einer versehentlich angelegten Betriebsruhe
  // rechnet die Tage wieder zurueck, was nach einer Stornierung nicht ginge.
  const changed: number[] = [];
  for (const r of rows) {
    let place = placeCache.get(r.employee_id);
    if (!place) placeCache.set(r.employee_id, (place = regionForEmployee(r.employee_id)));
    // Tage von Hand gibt es nur bei flexibler Woche (createRequest prueft das).
    const manual = r.days_manual === 1;
    if (manual && (place.schedule ?? DEFAULT_WORK_SCHEDULE).weekdays === null) continue;
    const opts: CountOptions = {
      place,
      dateFrom: r.date_from,
      dateTo: r.date_to,
      halfDayStart: r.half_day_start === 1,
      halfDayEnd: r.half_day_end === 1,
    };
    const days = countAbsenceDays(opts);
    const covered = closureCoveredFlag(days, opts);
    if (days === r.days_counted && covered === r.closure_covered && !manual) continue;
    update.run(days, covered, r.id);
    changed.push(r.id);
  }
  return changed;
}

/**
 * Dieselbe Auflösung mengenweise für Lesefilter (z. B. die Auswahlliste im
 * Portal). Bewusst drei Queries statt einer je Art, damit die Anzahl der
 * Abfragen nicht mit der Anzahl der Arten wächst.
 */
export function allowedTypeIdsFor(employeeId: number): Set<number> {
  const db = getDb();

  const types = db.prepare('SELECT id, category FROM absence_types').all() as {
    id: number;
    category: string;
  }[];

  const rules = db
    .prepare('SELECT type_id, effect FROM absence_type_employee_rules WHERE employee_id = ?')
    .all(employeeId) as { type_id: number; effect: string }[];
  const ruleByType = new Map(rules.map((r) => [r.type_id, r.effect]));

  const listRows = db
    .prepare(
      `SELECT atr.type_id,
              MAX(CASE WHEN er.employee_id IS NOT NULL THEN 1 ELSE 0 END) AS matched
       FROM absence_type_roles atr
       LEFT JOIN employee_roles er ON er.role_id = atr.role_id AND er.employee_id = ?
       GROUP BY atr.type_id`,
    )
    .all(employeeId) as { type_id: number; matched: number }[];
  const matchedByType = new Map(listRows.map((r) => [r.type_id, r.matched]));

  const allowed = new Set<number>();
  for (const t of types) {
    if (t.category === 'krankheit') {
      allowed.add(t.id);
      continue;
    }
    const rule = ruleByType.get(t.id);
    if (rule) {
      if (rule === 'allow') allowed.add(t.id);
      continue;
    }
    const matched = matchedByType.get(t.id);
    // Keine Zeile in der Allowlist ⇒ die Art ist für alle offen.
    if (matched === undefined || matched === 1) allowed.add(t.id);
  }
  return allowed;
}

/**
 * Obergrenze der Spanne je Antrag/Vorschau in der HR-Erfassung. Schutz des
 * synchronen Backends vor absurden Zeiträumen (ein Jahres-Tippfehler wie
 * "20260" reicht, um die tageweise Zählung minutenlang laufen zu lassen und
 * damit ALLE parallelen Requests zu blockieren). Großzügiger als die
 * 731-Tage-Grenze des Portals, damit lange Elternzeit-Ketten erfassbar bleiben.
 */
const MAX_REQUEST_SPAN_DAYS = 5 * 366;

export function assertSpanWithinLimit(dateFrom: string, dateTo: string): void {
  const span =
    Math.round(
      (Date.parse(`${dateTo}T00:00:00Z`) - Date.parse(`${dateFrom}T00:00:00Z`)) / 86_400_000,
    ) + 1;
  if (span > MAX_REQUEST_SPAN_DAYS) {
    throw badRequest('Der Zeitraum ist zu lang (maximal 5 Jahre)');
  }
}

/**
 * Kontingentprüfung: Der Antrag darf den Restanspruch keines betroffenen
 * Kalenderjahres ins Minus ziehen (jahresübergreifend wird je Jahr geclippt
 * gezählt). computeBalance rechnet bereits beantragte Tage als geplant ein;
 * geprüft wird der Saldo MIT dem Antrag als genehmigter Zeile, damit auch
 * zählt, was er am Übertrag ändert (nachträglich erfasste Tage vor dem
 * Stichtag halten ihn, Tage im Vorjahr mindern den Übertrag ins nächste).
 * Kategorie 'krankheit' ist ausgenommen: Krankmeldungen dürfen nie an einer
 * Saldoprüfung scheitern.
 *
 * `excludeRequestId` dient der Neuprüfung bei der Genehmigung (der Saldo kann
 * sich seit Antragstellung geändert haben): Der zu genehmigende Antrag steckt
 * als 'beantragt' schon in der Planung und zählte sonst doppelt.
 *
 * `pre` reicht bereits geladene Werte des Aufrufers weiter (createRequest hat
 * Bundesland und Zeitraum-Betriebsruhe ohnehin in der Hand) — sonst wird
 * selbst geladen.
 */
export function assertBalanceCovers(
  employeeId: number,
  type: AbsenceTypeRow,
  span: {
    date_from: string;
    date_to: string;
    half_day_start?: boolean;
    half_day_end?: boolean;
    /** Arbeitstage von Hand (flexible Woche); gilt für den ganzen Zeitraum. */
    days_override?: number | null;
  },
  excludeRequestId?: number,
  pre?: { place?: EmployeeRegion; closures?: Set<string> },
): void {
  if (type.affects_balance !== 1 || type.category === 'krankheit') return;
  const db = getDb();
  const emp = db.prepare('SELECT * FROM employees WHERE id = ?').get(employeeId) as
    | EmployeeRow
    | undefined;
  if (!emp) return; // Existenz haben die Routen bereits geprüft
  const fromYear = Number(span.date_from.slice(0, 4));
  const toYear = Number(span.date_to.slice(0, 4));
  const today = todayIso();

  // Den vollständigen Rechen-Kontext EINMAL vor dem Jahres-Loop aufbauen:
  // ohne ihn lüde computeBalance je geprüftem Jahr Bundesland, Verfalls-
  // stichtag, Betriebsruhe und Anträge der gesamten Übertrags-Kette erneut.
  // Betriebsruhe und Anträge sind ein Superset über alle geprüften Jahre samt
  // maximaler Übertrags-Kette (computeBalance geht höchstens 5 Jahre zurück);
  // überzählige Tage/Zeilen clippen sich dort zu 0.
  const place = pre?.place ?? regionForEmployee(employeeId);
  const chainFrom = `${fromYear - 5}-01-01`;
  const chainTo = `${toYear}-12-31`;
  const requestParams: unknown[] = [employeeId, chainTo, chainFrom];
  let requestSql = `SELECT r.date_from, r.date_to, r.half_day_start, r.half_day_end, r.status,
              r.days_counted
       FROM absence_requests r
       JOIN absence_types t ON t.id = r.type_id
       WHERE r.employee_id = ? AND t.affects_balance = 1
         AND r.status IN ('genehmigt', 'beantragt')
         AND r.date_from <= ? AND r.date_to >= ?`;
  if (excludeRequestId !== undefined) {
    requestSql += ' AND r.id != ?';
    requestParams.push(excludeRequestId);
  }
  const requests = db.prepare(requestSql).all(requestParams) as BalanceRequestRow[];
  const chainClosures = closuresCovering([...requests, span], chainFrom, chainTo);
  const ctx: BalanceContext = {
    place,
    carryoverDeadline: getSetting('carryoverDeadline'),
    closures: chainClosures,
    requests,
    contracts: contractPeriodsOf(employeeId),
    accountsFrom: leaveAccountsFromYear(),
    carryovers: manualCarryoversOf(employeeId),
  };
  // Betriebsruhe des Antragszeitraums selbst: vom Aufrufer übernommen, sonst
  // deckt das Ketten-Superset sie mit ab (countAbsenceDays fragt nur `has`).
  const spanClosures = pre?.closures ?? chainClosures;
  // Der Antrag, wie er nach der Genehmigung im Saldo steht: als genehmigte
  // Zeile. So rechnet der Saldo auch mit, was er am Übertrag ändert.
  const approvedRequest: BalanceRequestRow = {
    date_from: span.date_from,
    date_to: span.date_to,
    half_day_start: span.half_day_start ? 1 : 0,
    half_day_end: span.half_day_end ? 1 : 0,
    status: 'genehmigt',
    ...(span.days_override != null ? { days_counted: span.days_override } : {}),
  };
  const withRequest: BalanceContext = { ...ctx, requests: [...requests, approvedRequest] };
  // `+ 0` macht aus einem -0 der Rundung eine 0 („-0 Tage“).
  const fmt = (n: number) => (n + 0).toLocaleString(localeFor(VARIANT.country));
  const daysIn = (clipFrom: string, clipTo: string) =>
    requestDaysIn(approvedRequest, { place, clipFrom, clipTo, closures: spanClosures });

  for (let y = fromYear; y <= toYear; y++) {
    const requested = daysIn(`${y}-01-01`, `${y}-12-31`);
    if (requested <= 0) continue;
    const after = computeBalance(emp, y, today, withRequest);
    if (after.remaining < 0) {
      // Was für diesen Antrag zur Verfügung stand: der Rest mit ihm plus seine Tage.
      const available = round2(after.remaining + requested);
      throw new AppError(
        409,
        'BALANCE_EXCEEDED',
        `Der Urlaubsanspruch für ${y} reicht nicht aus (Restanspruch: ${fmt(available)} Tage, beantragt: ${fmt(requested)} Tage)`,
        { year: y, remaining: available, requested_days: requested },
      );
    }
    // Der Übertrag gilt nur bis zum Stichtag. Was davon bis dahin nicht
    // genommen oder verplant ist, verfällt und deckt keine Tage danach: Mit
    // dem Antrag gerechnet, darf der Rest ohne diesen Teil nicht ins Minus
    // rutschen. Tage vor dem Stichtag, die nur den verfallenden Teil
    // verbrauchen, ändern diesen Rest nicht und bleiben erlaubt.
    const balance = computeBalance(emp, y, today, ctx);
    if (balance.carryover_expiring > 0) {
      const usable = round2(balance.remaining - balance.carryover_expiring);
      const usableAfter = round2(after.remaining - after.carryover_expiring);
      if (usableAfter < 0 && usableAfter < usable) {
        const deadline = balance.carryover_deadline;
        const left = Math.max(0, usable);
        // Hier fehlt es nur für die Tage nach dem Stichtag (die davor deckt der
        // Übertrag): Sie und was für sie bleibt stehen auch in `requested_days`
        // und `remaining`, damit ältere Clients eine stimmige Rückfrage zeigen.
        const afterDeadline = daysIn(nextDay(deadline), `${y}-12-31`);
        throw new AppError(
          409,
          'BALANCE_EXCEEDED',
          `Der Urlaubsanspruch für ${y} reicht nicht aus: Der Übertrag aus ${y - 1} gilt nur bis ${formatDate(deadline)}, für Tage danach bleiben ${fmt(left)} Tage (beantragt nach dem Stichtag: ${fmt(afterDeadline)} Tage)`,
          {
            year: y,
            remaining: left,
            requested_days: afterDeadline,
            carryover_deadline: deadline,
            usable_after_deadline: left,
          },
        );
      }
    }
  }
}

export interface CreateRequestBody {
  employee_id: number;
  type_id: number;
  date_from: string;
  date_to: string;
  half_day_start?: boolean;
  half_day_end?: boolean;
  comment?: string;
  /**
   * Überspringt die Saldoprüfung (BALANCE_EXCEEDED) — nur die HR-Erfassung
   * reicht das Feld durch, das Portal nimmt es bewusst nicht an. Die
   * Übersteuerung landet im Audit-Detail.
   */
  override_balance?: boolean;
  /**
   * Arbeitstage von Hand bei flexibler Arbeitswoche (keine festen Tage): wie
   * viele ihrer Arbeitstage im Zeitraum liegen. Höchstens die Werktage Mo bis Fr
   * des Zeitraums; bei fester Woche abgewiesen, dort zählt der Kalender.
   */
  days_override?: number | null;
  /**
   * Erfasst und genehmigt in einem Schritt (nachträgliche Erfassung durch die
   * HR: vergessener Antrag, Person ohne Portalzugang). Nur die HR-Erfassung
   * reicht das Feld durch; das Vier-Augen-Prinzip gilt wie beim Genehmigen,
   * die eigene Abwesenheit bleibt ausgenommen.
   */
  approve?: boolean;
}

/**
 * Legt einen Antrag an (gemeinsam für HR-Erfassung, Krankmeldungen und den
 * Self-Service des Web-Portals): Überlappungsprüfung, Tageszählung,
 * Jahres-Obergrenze der Art, Saldoprüfung (nur bei Auto-Genehmigung, s. u.),
 * Auto-Genehmigung bei Arten ohne Genehmigungspflicht oder auf Wunsch der HR.
 */
/**
 * Vier-Augen-Prinzip: Wer selbst die betroffene Person ist, entscheidet nicht
 * über die eigene Abwesenheit. Ein Konto ohne Personalprofil ist nie betroffen.
 */
export function assertNotOwnEmployee(
  req: Parameters<typeof audit>[0],
  employeeId: number,
  message: string,
): void {
  const actorEmployeeId = (req.user as { employee_id?: number | null } | undefined)?.employee_id ?? null;
  // Regel gemeinsam mit der Anzeige im Dashboard (shared/fourEyes.ts).
  if (isOwnPersonDecision(actorEmployeeId, employeeId)) throw forbidden(message);
}

/**
 * Kundenausgabe dronivo (PORTAL_ABSENCE_CAPTURE, packages/shared/src/dronivo.ts):
 * Im Portal erfasst niemand Abwesenheiten. Geprueft in createRequest, dem einen
 * Punkt, durch den jede Neuanlage laeuft, an der Route der Anfrage: /api/me/*
 * ist das Portal, die HR-Erfassung (/api/absences/*) bleibt offen. So trifft die
 * Sperre auch einen Portalweg, den ein Merge von main unter neuem Pfad oder
 * ueber eine Hilfsfunktion bringt. Der globale Hook in server.ts sperrt
 * zusaetzlich jede schreibende Portalroute ausser den geprueften
 * (PORTAL_OPEN_WRITES), also auch den Rueckzug, der createRequest nicht
 * durchlaeuft.
 */
export function assertNoPortalCapture(req: Parameters<typeof audit>[0]): void {
  const route = (req as { routeOptions?: { url?: string } }).routeOptions?.url ?? '';
  if (!PORTAL_ABSENCE_CAPTURE && route.startsWith('/api/me/')) {
    throw forbidden('Dieser Bereich ist der HR-Administration vorbehalten');
  }
}

/** Herkunft eines Antrags: 1, wenn das anlegende Konto nicht der betroffenen Person gehoert. */
export const CREATED_BY_PROXY_SQL = `
  CASE WHEN c.id IS NOT NULL AND (c.employee_id IS NULL OR c.employee_id != r.employee_id) THEN 1 ELSE 0 END
    AS created_by_proxy`;

interface OverlappingRequest {
  id: number;
  date_from: string;
  date_to: string;
  type_name: string;
  type_category: string;
}

/**
 * Offene und genehmigte Anträge der Person, die den Zeitraum schneiden;
 * `excludeRequestId` lässt den Antrag aus, der gerade geändert wird.
 * Neuanlage (createRequest) und neues Ende einer Krankmeldung
 * (changeSickNoteEnd) prüfen über dieselbe Abfrage.
 */
function overlappingRequests(
  employeeId: number,
  dateFrom: string,
  dateTo: string,
  excludeRequestId: number | null = null,
): OverlappingRequest[] {
  return getDb()
    .prepare(
      `SELECT r.id, r.date_from, r.date_to, t.name AS type_name, t.category AS type_category
       FROM absence_requests r
       JOIN absence_types t ON t.id = r.type_id
       WHERE r.employee_id = ? AND r.status IN ('beantragt', 'genehmigt')
         AND r.date_from <= ? AND r.date_to >= ? AND r.id != ?`,
    )
    .all([employeeId, dateTo, dateFrom, excludeRequestId ?? 0]) as OverlappingRequest[];
}

/**
 * Eine Krankmeldung darf Urlaub und Sonderabwesenheit überlappen (§ 9 BUrlG,
 * Begründung in createRequest), aber keine andere Krankmeldung; jede andere
 * Art blockiert jede Überschneidung.
 */
function assertNoBlockingOverlap(overlapping: OverlappingRequest[], sick: boolean): void {
  const o = sick ? overlapping.find((x) => x.type_category === 'krankheit') : overlapping[0];
  if (o) {
    throw conflict(
      `Überschneidung mit bestehender Abwesenheit (${o.type_name}, ${formatDate(o.date_from)} bis ${formatDate(o.date_to)})`,
    );
  }
}

/**
 * Jahresobergrenze einer Art (`max_days_per_year`), das Jahr über das
 * Startdatum (bewusste Vereinfachung). `excludeRequestId` zählt den Antrag
 * nicht mit, dessen Tage gerade neu gesetzt werden.
 */
function assertYearlyCap(
  employeeId: number,
  type: Pick<AbsenceTypeRow, 'id' | 'name' | 'max_days_per_year'>,
  dateFrom: string,
  days: number,
  excludeRequestId: number | null,
): void {
  if (type.max_days_per_year === null) return;
  const usedRow = getDb()
    .prepare(
      `SELECT COALESCE(SUM(days_counted), 0) AS used FROM absence_requests
       WHERE employee_id = ? AND type_id = ? AND status IN ('beantragt', 'genehmigt')
         AND substr(date_from, 1, 4) = ? AND id != ?`,
    )
    .get([employeeId, type.id, dateFrom.slice(0, 4), excludeRequestId ?? 0]) as { used: number };
  if (usedRow.used + days > type.max_days_per_year) {
    throw conflict(
      `Jahresobergrenze für "${type.name}" überschritten (maximal ${type.max_days_per_year} Tage, bereits ${usedRow.used} erfasst)`,
    );
  }
}

export function createRequest(
  req: Parameters<typeof audit>[0],
  body: CreateRequestBody,
  type: AbsenceTypeRow,
): number {
  assertNoPortalCapture(req); // PORTAL_ABSENCE_CAPTURE (Kundenausgabe dronivo)
  const db = getDb();
  // Die Berechtigungsprüfung sitzt hier und nicht in den Routen, weil
  // createRequest der einzige gemeinsame Engpass aller vier Erfassungswege ist
  // (HR-Erfassung, HR-Krankmeldung, Portal-Antrag, Portal-Krankmeldung). In den
  // Routen müsste dieselbe Prüfung viermal stehen und würde bei einem fünften
  // Weg vergessen. Geprüft wird ausschließlich die Neuanlage: bestehende
  // Anträge bleiben gültig, wenn eine Berechtigung später entzogen wird.
  const actorEmployeeId =
    (req.user as { employee_id?: number | null } | undefined)?.employee_id ?? null;
  assertTypeAllowed(body.employee_id, type, actorEmployeeId === body.employee_id);
  assertSpanWithinLimit(body.date_from, body.date_to);

  // Ein "halber Tag am Ende" eines eintägigen Antrags IST der halbe Tag am
  // Beginn — ohne Normalisierung zöge countAbsenceDays nichts ab (der
  // End-Abzug greift nur bei date_to !== date_from) und der gewollte Halbtag
  // würde still als voller Tag gezählt und persistiert.
  if (body.date_from === body.date_to && body.half_day_end) {
    body = { ...body, half_day_start: true, half_day_end: false };
  }

  // Prüfen und Schreiben in EINER Transaktion. Heute schützt bereits die
  // Ein-Prozess-Synchronität (kein await zwischen Prüfung und INSERT) vor
  // verschränkten Anträgen — die Transaktion sichert genau diese Invariante
  // ab, damit ein später eingeschobenes await oder ein zweiter Prozess auf
  // derselben DB keine stillen Doppelbuchungen ermöglicht. Die
  // Krankmeldungs-Routen verschachteln das (better-sqlite3 nutzt Savepoints).
  return inTransaction(() => {
    const overlapping = overlappingRequests(body.employee_id, body.date_from, body.date_to);
    // „Krank im Urlaub" (§ 9 BUrlG): Eine Krankmeldung muss sich mit Urlaub
    // oder Sonderabwesenheit überschneiden dürfen, sonst wäre der Fall gar
    // nicht erfassbar. Der überlappte Urlaub wird bewusst NICHT automatisch
    // gekürzt oder geteilt — die Gutschrift nach § 9 BUrlG setzt die Prüfung
    // der AU-Bescheinigung voraus und bleibt eine Entscheidung der HR; die
    // überlappten Anträge stehen dafür im Audit-Detail. Zwei Krankheits-
    // Zeiträume schließen sich weiterhin aus (Folgebescheinigungen laufen
    // über follow_up_of_id).
    const sick = type.category === 'krankheit';
    assertNoBlockingOverlap(overlapping, sick);
    const overlapped = sick ? overlapping : [];

    const place = regionForEmployee(body.employee_id);
    const closures = closureDates(body.date_from, body.date_to);
    const countOpts: CountOptions = {
      place,
      dateFrom: body.date_from,
      dateTo: body.date_to,
      halfDayStart: body.half_day_start,
      halfDayEnd: body.half_day_end,
      closures,
    };
    let days = countAbsenceDays(countOpts);
    const manual = body.days_override !== undefined && body.days_override !== null;
    if (manual) {
      if (place.schedule?.weekdays !== null) {
        throw badRequest('Arbeitstage lassen sich nur bei einer flexiblen Arbeitswoche ohne feste Tage angeben');
      }
      const weekdays = countWeekdays(countOpts);
      const value = body.days_override!;
      if (!(value > 0) || value > weekdays || Math.round(value * 2) !== value * 2) {
        throw badRequest(
          `Die Arbeitstage müssen zwischen 0,5 und ${String(weekdays).replace('.', ',')} liegen (Werktage im Zeitraum), in halben Tagen`,
        );
      }
      days = value;
    }
    // Krankmeldungen sind auch ohne zu zaehlenden Arbeitstag zu erfassen (etwa
    // vollstaendig in einer Betriebsruhe oder am Wochenende): AU-Frist,
    // Bescheinigung und Kette der Entgeltfortzahlung haengen am Kalender, nicht
    // an days_counted. Alle anderen Arten waeren ein Antrag auf nichts.
    if (days <= 0 && !sick) {
      throw badRequest('Der Zeitraum enthält keine zu zählenden Arbeitstage (Wochenende, Feiertage oder Betriebsruhe)');
    }

    assertYearlyCap(body.employee_id, type, body.date_from, days, null);

    // Saldoprüfung nur bei Auto-Genehmigung: Ein genehmigungspflichtiger
    // Antrag ist zunächst nur ein Wunsch — dort passiert die Saldo-Kontrolle
    // bei der Genehmigung (der approve-Handler in routes.ts prüft erneut).
    // Griffe sie schon hier, könnte niemand mit einem offenen Antrag einen
    // Alternativ-Zeitraum einreichen, weil 'beantragt' im Saldo bereits als
    // geplant zählt.
    const userId = (req.user as { id?: number } | undefined)?.id ?? null;
    if (body.approve) {
      assertNotOwnEmployee(
        req,
        body.employee_id,
        'Eigene Abwesenheiten dürfen nicht selbst genehmigt werden. Erfassen Sie den Antrag ohne Genehmigung und lassen Sie ihn von einer anderen Person der HR-Administration prüfen.',
      );
    }
    const autoApprove = type.requires_approval === 0 || body.approve === true;
    if (autoApprove && !body.override_balance) {
      assertBalanceCovers(body.employee_id, type, { ...body, days_override: manual ? days : null }, undefined, {
        place,
        closures,
      });
    }
    const result = db
      .prepare(
        `INSERT INTO absence_requests
         (employee_id, type_id, date_from, date_to, half_day_start, half_day_end, days_counted,
          days_manual, closure_covered, status, comment, decided_by_user_id, decided_at, created_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${autoApprove ? "datetime('now')" : 'NULL'}, ?)`,
      )
      .run(
        body.employee_id,
        body.type_id,
        body.date_from,
        body.date_to,
        body.half_day_start ? 1 : 0,
        body.half_day_end ? 1 : 0,
        days,
        manual ? 1 : 0,
        manual ? 0 : closureCoveredFlag(days, countOpts),
        autoApprove ? 'genehmigt' : 'beantragt',
        body.comment ?? null,
        autoApprove ? userId : null,
        userId,
      );
    const id = Number(result.lastInsertRowid);
    audit(req, 'create', 'absence_request', id, {
      employee_id: body.employee_id,
      type: type.name,
      date_from: body.date_from,
      date_to: body.date_to,
      days_counted: days,
      status: autoApprove ? 'genehmigt' : 'beantragt',
      ...(body.override_balance ? { override_balance: true } : {}),
      ...(body.approve ? { approved_on_create: true } : {}),
      ...(overlapped.length > 0
        ? {
            overlapped_requests: overlapped.map((o) => ({
              id: o.id,
              type: o.type_name,
              date_from: o.date_from,
              date_to: o.date_to,
            })),
          }
        : {}),
    });
    return id;
  });
}

/**
 * Krankmeldung, die eine neue nahtlos fortsetzt: die juengste nicht stornierte
 * derselben Person und derselben Art (Kind krank oder nicht), die genau am
 * Vortag von `dateFrom` endet; sonst null. Ohne diese Verkettung begaenne eine
 * neue AU-Kette, und die Entgeltfortzahlung (42 Kalendertage) zaehlte falsch.
 * Portal und HR-Erfassung (ohne ausdrueckliche Angabe) verketten ueber diese
 * eine Regel.
 */
export function seamlessPredecessorSickNoteId(employeeId: number, childSick: boolean, dateFrom: string): number | null {
  const previous = getDb()
    .prepare(
      `SELECT s.id FROM sick_notes s
       JOIN absence_requests r ON r.id = s.absence_request_id
       WHERE r.employee_id = ? AND r.status != 'storniert' AND s.child_sick = ?
         AND r.date_to = ?
       ORDER BY r.date_to DESC, s.id DESC LIMIT 1`,
    )
    .get([employeeId, childSick ? 1 : 0, addDaysIso(dateFrom, -1)]) as { id: number } | undefined;
  return previous?.id ?? null;
}

/** Was `changeSickNoteEnd` geändert hat, für den Audit-Eintrag der Route. */
export interface SickNoteEndChange {
  absence_request_id: number;
  date_to: { from: string; to: string };
  days_counted: { from: number; to: number };
  /** Überlappungen, die erst das neue Ende bringt (§ 9 BUrlG, Prüfung der HR). */
  overlapped_requests?: { id: number; type: string; date_from: string; date_to: string }[];
  /** Spätere Krankmeldung, die jetzt nahtlos anschließt und Folgebescheinigung wurde. */
  linked_follow_up_id?: number;
  /** Regel der Art, die die wieder laufende Meldung übernommen hat (followSickNoteRule). */
  rule?: {
    from: { requires_proof: number | null; proof_from_day: number | null };
    to: { requires_proof: number; proof_from_day: number | null };
  };
}

/**
 * Verschiebt das Ende einer Krankmeldung (länger oder kürzer krank als
 * zunächst angenommen). Bei der Erfassung ist das Ende oft nur geschätzt;
 * ohne diesen Weg blieb nur eine Folgebescheinigung oder Stornieren und neu
 * erfassen. Es gelten die Regeln der Neuanlage (`createRequest`): höchstens
 * die erlaubte Spanne, keine Überschneidung mit einer anderen Krankmeldung,
 * Urlaub darf überlappt werden (§ 9 BUrlG, im Ergebnis genannt), die
 * Jahresobergrenze der Art. Die Tage werden neu gezählt. Schließt eine
 * spätere Krankmeldung derselben Art danach nahtlos an und ist sie noch
 * Erstbescheinigung, wird sie Folgebescheinigung wie bei der Neuanlage
 * (`seamlessPredecessorSickNoteId`), sonst begänne die Entgeltfortzahlung
 * dort neu. Hat die Krankmeldung schon eine Folgebescheinigung, bleibt ihr
 * Ende fest: Kürzer risse eine Lücke in die AU-Kette, länger überschnitte die
 * Folgebescheinigung. Gehört in die Transaktion der Route, die auch den
 * Audit-Eintrag schreibt; liefert null, wenn sich nichts ändert.
 */
export function changeSickNoteEnd(sickNoteId: number, dateTo: string): SickNoteEndChange | null {
  const db = getDb();
  const note = db
    .prepare(
      `SELECT r.id AS request_id, r.employee_id, r.date_from, r.date_to, r.status,
              r.half_day_start, r.half_day_end, r.days_counted, s.child_sick,
              s.rule_requires_proof, s.rule_proof_from_day,
              t.id AS type_id, t.name AS type_name, t.max_days_per_year,
              t.requires_proof AS type_requires_proof, t.proof_from_day AS type_proof_from_day
       FROM sick_notes s
       JOIN absence_requests r ON r.id = s.absence_request_id
       JOIN absence_types t ON t.id = r.type_id
       WHERE s.id = ?`,
    )
    .get(sickNoteId) as
    | {
        request_id: number;
        employee_id: number;
        date_from: string;
        date_to: string;
        status: string;
        half_day_start: number;
        half_day_end: number;
        days_counted: number;
        child_sick: number;
        rule_requires_proof: number | null;
        rule_proof_from_day: number | null;
        type_id: number;
        type_name: string;
        max_days_per_year: number | null;
        type_requires_proof: number;
        type_proof_from_day: number | null;
      }
    | undefined;
  if (!note) throw notFound('Krankmeldung nicht gefunden');
  if (dateTo === note.date_to) return null;
  if (note.status === 'storniert') throw conflict('Eine stornierte Krankmeldung lässt sich nicht mehr ändern');
  if (dateTo < note.date_from) throw badRequest('Das Enddatum liegt vor dem Startdatum');
  assertSpanWithinLimit(note.date_from, dateTo);
  const followUp = db
    .prepare(
      `SELECT r.date_from FROM sick_notes s JOIN absence_requests r ON r.id = s.absence_request_id
       WHERE s.follow_up_of_id = ? AND r.status != 'storniert' LIMIT 1`,
    )
    .get(sickNoteId) as { date_from: string } | undefined;
  if (followUp) {
    throw conflict(
      `Diese Krankmeldung hat eine Folgebescheinigung ab ${formatDate(followUp.date_from)}. Ändern Sie das Ende der Folgebescheinigung.`,
    );
  }

  const overlapping = overlappingRequests(note.employee_id, note.date_from, dateTo, note.request_id);
  assertNoBlockingOverlap(overlapping, true);

  const opts: CountOptions = {
    place: regionForEmployee(note.employee_id),
    dateFrom: note.date_from,
    dateTo,
    halfDayStart: note.half_day_start === 1,
    halfDayEnd: note.half_day_end === 1 && dateTo !== note.date_from,
    closures: closureDates(note.date_from, dateTo),
  };
  const days = countAbsenceDays(opts);
  if (days > note.days_counted) {
    assertYearlyCap(
      note.employee_id,
      { id: note.type_id, name: note.type_name, max_days_per_year: note.max_days_per_year },
      note.date_from,
      days,
      note.request_id,
    );
  }
  db.prepare(
    `UPDATE absence_requests
     SET date_to = ?, half_day_end = ?, days_counted = ?, days_manual = 0, closure_covered = ?
     WHERE id = ?`,
  ).run(dateTo, opts.halfDayEnd ? 1 : 0, days, closureCoveredFlag(days, opts), note.request_id);

  const next = db
    .prepare(
      `SELECT s.id FROM sick_notes s JOIN absence_requests r ON r.id = s.absence_request_id
       WHERE r.employee_id = ? AND r.status != 'storniert' AND s.child_sick = ?
         AND s.follow_up_of_id IS NULL AND s.id != ? AND r.date_from = ?
       ORDER BY s.id LIMIT 1`,
    )
    .get([note.employee_id, note.child_sick, sickNoteId, addDaysIso(dateTo, 1)]) as { id: number } | undefined;
  if (next) db.prepare('UPDATE sick_notes SET follow_up_of_id = ? WHERE id = ?').run(sickNoteId, next.id);

  // Läuft die Meldung mit dem neuen Ende heute oder später noch, gilt die
  // heutige Regel ihrer Art wie für jede laufende (followSickNoteRule);
  // sonst trüge eine wieder laufende Meldung eine überholte Regel.
  const ruleBefore = { requires_proof: note.rule_requires_proof, proof_from_day: note.rule_proof_from_day };
  const ruleNow = { requires_proof: note.type_requires_proof, proof_from_day: note.type_proof_from_day };
  const ruleFollowed =
    dateTo >= todayIso() &&
    (ruleBefore.requires_proof !== ruleNow.requires_proof || ruleBefore.proof_from_day !== ruleNow.proof_from_day);
  if (ruleFollowed) {
    db.prepare('UPDATE sick_notes SET rule_requires_proof = ?, rule_proof_from_day = ? WHERE id = ?').run(
      ruleNow.requires_proof,
      ruleNow.proof_from_day,
      sickNoteId,
    );
  }

  // Neu für die HR sind nur Überlappungen, die erst nach dem bisherigen Ende
  // beginnen; was schon vorher überlappte, stand im Protokoll der Erfassung.
  const added = overlapping.filter((o) => o.date_from > note.date_to);
  return {
    absence_request_id: note.request_id,
    date_to: { from: note.date_to, to: dateTo },
    days_counted: { from: note.days_counted, to: days },
    ...(added.length > 0
      ? {
          overlapped_requests: added.map((o) => ({
            id: o.id,
            type: o.type_name,
            date_from: o.date_from,
            date_to: o.date_to,
          })),
        }
      : {}),
    ...(next ? { linked_follow_up_id: next.id } : {}),
    ...(ruleFollowed ? { rule: { from: ruleBefore, to: ruleNow } } : {}),
  };
}

/** Glied einer AU-Kette mit Person und Art (Kind krank), wie sickChainNotesFor/-OfSickOn es liefern. */
export interface SickChainRow extends SickChainNote {
  employee_id: number;
  child_sick: number;
}

/**
 * Glieder der AU-Ketten (sickChainSpans): alle nicht stornierten
 * Krankmeldungen der Personen aus `people` (Platzhalterliste oder feste
 * Unterabfrage dieses Moduls; Werte nur in `params`). Nicht exportiert:
 * Aufrufer nehmen sickChainNotesFor oder sickChainNotesOfSickOn, damit
 * Krankmeldungsliste (sick_pay_exceeded) und Zusatz „Langzeitkrank“ dieselben
 * Ketten sehen.
 */
function sickChainNotesOf(people: string, params: readonly unknown[]): SickChainRow[] {
  return getDb()
    .prepare(
      `SELECT s.id, s.follow_up_of_id, s.child_sick, r.employee_id, r.date_from, r.date_to
       FROM sick_notes s
       JOIN absence_requests r ON r.id = s.absence_request_id
       WHERE r.status != 'storniert' AND r.employee_id IN (${people})`,
    )
    .all([...params]) as SickChainRow[];
}

/** AU-Ketten dieser Personen (Krankmeldungsliste); ohne IDs keine. */
export function sickChainNotesFor(employeeIds: readonly number[]): SickChainRow[] {
  if (employeeIds.length === 0) return [];
  return sickChainNotesOf(
    employeeIds.map(() => '?').join(','),
    employeeIds,
  );
}

/**
 * Regel, die eine Krankmeldung trägt (SICK_SELECT, MY_SICK_SELECT): die beim
 * Anlegen festgehaltene Regel ihrer Art (Migration 211), sonst die heutige.
 * Eine spätere Änderung der Art erreicht nur Meldungen, die noch laufen
 * (followSickNoteRule), abgeschlossene bleiben, wie sie eingeordnet waren.
 */
export const SICK_NOTE_RULE_SQL =
  'COALESCE(s.rule_requires_proof, t.requires_proof) AS requires_proof, ' +
  'COALESCE(s.rule_proof_from_day, t.proof_from_day) AS proof_from_day';

/**
 * Neue Regel einer Art für ihre Krankmeldungen, die heute oder später noch
 * laufen; abgeschlossene behalten ihre Regel (sonst würden aus kurzen
 * Meldungen nachträglich überfällige und aus rechtzeitig eingereichten
 * verspätete). Liefert die Zahl der angepassten Meldungen. In der
 * Transaktion der Änderung aufrufen.
 */
export function followSickNoteRule(typeId: number, requiresProof: number, proofFromDay: number | null): number {
  return getDb()
    .prepare(
      `UPDATE sick_notes SET rule_requires_proof = ?, rule_proof_from_day = ?
       WHERE absence_request_id IN (SELECT id FROM absence_requests WHERE type_id = ? AND date_to >= ?)
         AND (rule_requires_proof IS NOT ? OR rule_proof_from_day IS NOT ?)`,
    )
    .run([requiresProof, proofFromDay, typeId, todayIso(), requiresProof, proofFromDay]).changes;
}

/** Was sickNoteCertificate an einer Krankmeldung braucht (Zeile mit Regel, siehe SICK_NOTE_RULE_SQL). */
export interface SickNoteCertificateRow {
  id: number;
  employee_id: number;
  date_from: string;
  date_to: string;
  certificate_file_id: number | null;
  certificate_status: SickNoteCertificateStatus | null;
  received_date: string | null;
  requires_proof: number;
  proof_from_day: number | null;
  /** Ort beim Anlegen (Migration 212); ohne ihn der heutige Ort der Person. */
  place_country?: string | null;
  place_region?: string | null;
  /** Arbeitswoche beim Anlegen (Migration 214; Bestand: die beim Update). */
  work_weekdays: string | null;
  work_days_per_week: number | null;
}

/**
 * Ort und Arbeitswoche, die eine neue Krankmeldung festhält, in der
 * Reihenfolge der Spalten place_country, place_region (Migration 212),
 * work_weekdays, work_days_per_week (Migration 214).
 */
export function sickNotePlaceOf(employeeId: number): [string, string, string | null, number] {
  const place = regionForEmployee(employeeId);
  const schedule = place.schedule ?? DEFAULT_WORK_SCHEDULE;
  return [place.country, place.region, schedule.weekdays ? formatWeekdays(schedule.weekdays) : null, schedule.daysPerWeek];
}

/**
 * Nachweisfelder der Krankmeldungen (shared sickNoteCertificate): wirksame
 * Frist in `certificate_due_date` statt des gespeicherten Erstwerts, dazu
 * `certificate_required` und `certificate_state`. Die AU-Ketten kommen aus
 * `chains` oder werden für die Personen der Zeilen geladen
 * (sickChainNotesFor, alle nicht stornierten Meldungen). Fällt die Frist
 * auf einen Tag, an dem im Betrieb nicht gearbeitet wird (Wochenende,
 * Feiertag der Region, Betriebsruhe), rückt sie auf den nächsten Arbeitstag
 * (§ 5 Abs. 1 EFZG: Arbeitstag im Betrieb, nicht der persönliche). Freie
 * Wochentage einer Teilzeitkraft verschieben sie deshalb nicht; ein Samstag
 * oder Sonntag, an dem die Person arbeitet, ist dagegen ein Arbeitstag des
 * Betriebs (Einzelhandel, Gastronomie; worksWeekendDay). Region und
 * Arbeitswoche sind die der Meldung beim Anlegen (Migrationen 212 und 214),
 * ohne Region der heutige Ort der Person aus `places` oder placesOf. Eine
 * Stelle für HR-Liste, fehlende Nachweise und Portal.
 */
export function withSickNoteCertificate<T extends SickNoteCertificateRow>(
  rows: readonly T[],
  chains?: Map<number, { from: string; to: string }>,
  places?: Map<number, EmployeeRegion>,
): (T & { certificate_due_date: string; certificate_required: boolean; certificate_state: SickNoteCertificateState })[] {
  if (rows.length === 0) return [];
  const employeeIds = [...new Set(rows.map((r) => r.employee_id))];
  const spans = chains ?? sickChainSpans(sickChainNotesFor(employeeIds));
  // Den heutigen Ort braucht nur eine Meldung ohne festgehaltenen (Bestand ohne Standort).
  const where = places ?? placesOf([...new Set(rows.filter((r) => !r.place_country).map((r) => r.employee_id))]);
  // Betriebsruhe für jede mögliche Frist: vom frühesten Beginn bis zum Tag 30
  // der spätesten Kette (proof_from_day höchstens 30), dazu Vorlauf für das
  // Verschieben über freie Tage.
  let from = rows[0]!.date_from;
  let to = rows[0]!.date_from;
  for (const row of rows) {
    const chainFrom = spans.get(row.id)?.from ?? row.date_from;
    const start = chainFrom < row.date_from ? chainFrom : row.date_from;
    const latest = addDaysIso(chainFrom, 29) > row.date_from ? addDaysIso(chainFrom, 29) : row.date_from;
    if (start < from) from = start;
    if (latest > to) to = latest;
  }
  const closures = closureDates(from, addDaysIso(to, 60));
  const today = todayIso();
  return rows.map((row) => {
    // Ort beim Anlegen (Migration 212), sonst der heutige.
    const place = row.place_country
      ? { country: row.place_country as CountryCode, region: row.place_region ?? '' }
      : (where.get(row.employee_id) ?? regionForEmployee(row.employee_id));
    // Arbeitswoche beim Anlegen (Migration 214).
    const schedule = workScheduleOf(row);
    const isOff = (d: string) =>
      (isWeekend(d) && !worksWeekendDay(schedule, d)) ||
      closures.has(d) ||
      Boolean(isHoliday(d, place.country, place.region));
    return { ...row, ...sickNoteCertificate(row, spans.get(row.id), today, isOff) };
  });
}

/**
 * AU-Ketten der aktiven Personen, die am Tag `day` selbst krankgemeldet sind
 * (Kind krank zählt nicht; Zusatz „Langzeitkrank“). Ohne `employeeIds` alle
 * solchen Personen, mit einer Liste nur diese, mit leerer Liste keine. Die
 * Unterabfrage nennt den Status als Liste statt mit `!=`, damit sie den Index
 * (status, date_to) nutzt statt die ganze Historie zu lesen.
 */
export function sickChainNotesOfSickOn(day: string, employeeIds?: readonly number[]): SickChainRow[] {
  if (employeeIds?.length === 0) return [];
  const only = employeeIds ? ` AND r2.employee_id IN (${employeeIds.map(() => '?').join(',')})` : '';
  return sickChainNotesOf(
    `SELECT r2.employee_id FROM sick_notes s2
       JOIN absence_requests r2 ON r2.id = s2.absence_request_id
       JOIN employees e ON e.id = r2.employee_id
       WHERE e.status = 'aktiv' AND r2.status IN ('beantragt', 'genehmigt', 'abgelehnt') AND s2.child_sick = 0
         AND r2.date_to >= ? AND r2.date_from <= ?${only}`,
    [day, day, ...(employeeIds ?? [])],
  );
}

/**
 * Lange Abwesenheiten, die heute andauern (longAbsenceFor in
 * shared/absences.ts): der Zusatz zum Status „Aktiv“ in Personalliste,
 * Personalakte und Gehaltsübersicht. Nur für Konten mit `abwesenheit: lesen`,
 * sonst leer: Dahinter stehen Krankmeldungen, also Gesundheitsdaten. Ohne
 * `employeeIds` für alle aktiven Personen, sonst nur für diese. Zwei
 * Abfragen für alle zusammen: die genehmigten Sonderabwesenheiten der Arten
 * mit „im Status zeigen“ (alle, damit aneinandergereihte Anträge als ein
 * Zeitraum zählen) der Personen, die heute eine haben, und die AU-Ketten der
 * Personen, die heute selbst krankgemeldet sind (sickChainNotesOfSickOn). Beide
 * Unterabfragen suchen über den Index (status, date_to) statt die ganze
 * Historie zu lesen.
 */
export function longAbsencesToday(req: FastifyRequest, employeeIds?: readonly number[]): Map<number, LongAbsence> {
  const found = new Map<number, LongAbsence>();
  if (!mayArea(req, 'abwesenheit', 'lesen')) return found;
  if (employeeIds?.length === 0) return found;
  const today = todayIso();
  const ids = employeeIds ?? [];
  const only = (column: string): string =>
    employeeIds ? ` AND ${column} IN (${employeeIds.map(() => '?').join(',')})` : '';
  // `+r.status`: Die äußere Abfrage soll über die Person suchen; mit dem Index
  // auf dem Status läse sie jeden genehmigten Antrag der Historie (gemessen:
  // 9 ms statt 0,3 ms bei 400 Personen über sechs Jahre).
  const leaves = getDb()
    .prepare(
      `SELECT r.employee_id, r.type_id, t.name AS type_name, r.date_from, r.date_to
       FROM absence_requests r
       JOIN absence_types t ON t.id = r.type_id
       WHERE +r.status = 'genehmigt' AND t.category = 'sonder' AND t.long_absence_hint = 1
         AND r.employee_id IN (
           SELECT r2.employee_id FROM absence_requests r2
           JOIN absence_types t2 ON t2.id = r2.type_id
           JOIN employees e ON e.id = r2.employee_id
           WHERE e.status = 'aktiv' AND r2.status = 'genehmigt' AND t2.category = 'sonder'
             AND t2.long_absence_hint = 1 AND r2.date_to >= ? AND r2.date_from <= ?${only('r2.employee_id')})`,
    )
    .all([today, today, ...ids]) as (LongLeaveRequest & { employee_id: number })[];
  const notes = sickChainNotesOfSickOn(today, employeeIds);
  const byEmployee = new Map<number, { leaves: LongLeaveRequest[]; notes: SickChainRow[] }>();
  const of = (employeeId: number) => {
    let entry = byEmployee.get(employeeId);
    if (!entry) {
      entry = { leaves: [], notes: [] };
      byEmployee.set(employeeId, entry);
    }
    return entry;
  };
  for (const leave of leaves) of(leave.employee_id).leaves.push(leave);
  for (const note of notes) of(note.employee_id).notes.push(note);
  for (const [employeeId, entry] of byEmployee) {
    const absence = longAbsenceFor(today, entry.leaves, entry.notes);
    if (absence) found.set(employeeId, absence);
  }
  return found;
}
