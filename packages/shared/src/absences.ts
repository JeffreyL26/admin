import type { EntitlementDetail } from './leaveEntitlement.js';
import type { HomeOfficeException } from './homeOffice.js';
import { addDaysIso, daysBetweenIso, formatDate } from './common.js';
// Typen des Moduls Abwesenheitsmanagement.

export type AbsenceCategory = 'urlaub' | 'krankheit' | 'sonder';

export const ABSENCE_CATEGORY_LABELS: Record<AbsenceCategory, string> = {
  urlaub: 'Urlaub',
  krankheit: 'Krankheit',
  sonder: 'Sonderabwesenheit',
};

export type AbsenceRequestStatus = 'beantragt' | 'genehmigt' | 'abgelehnt' | 'storniert';

export const ABSENCE_STATUS_LABELS: Record<AbsenceRequestStatus, string> = {
  beantragt: 'Beantragt',
  genehmigt: 'Genehmigt',
  abgelehnt: 'Abgelehnt',
  storniert: 'Storniert',
};

/**
 * Schwelle der Kalender-Konflikterkennung: Ist an einem Tag mehr als dieser
 * Anteil eines Teams gleichzeitig abwesend (beantragt oder genehmigt), wird
 * der Tag als Konflikt markiert. Bewusst hart kodiert (keine Einstellung).
 */
export const ABSENCE_CONFLICT_THRESHOLD = 0.5;

/**
 * Sichtbarkeit einer Abwesenheitsart im Firmenkalender des Portals:
 * `name` zeigt die Art im Klartext, `neutral` maskiert sie zu „Abwesend“.
 */
export type PortalVisibility = 'name' | 'neutral';

export const PORTAL_VISIBILITY_LABELS: Record<PortalVisibility, string> = {
  name: 'Art im Klartext',
  neutral: 'Nur „Abwesend“',
};

export interface AbsenceType {
  id: number;
  name: string;
  category: AbsenceCategory;
  paid: number; // SQLite-Bool (0/1)
  affects_balance: number;
  requires_proof: number;
  requires_approval: number;
  color: string;
  max_days_per_year: number | null;
  active: number;
  portal_visibility: PortalVisibility;
  /**
   * Nur Kategorie 'sonder': genehmigte Anträge ab sechs Wochen erscheinen als
   * Zusatz zum Status (longAbsenceFor). Ab Werk an, nur Home Office nicht.
   */
  long_absence_hint: number;
  /**
   * Nur Kategorie 'krankheit' mit Nachweispflicht (`requires_proof`): Ab diesem
   * Krankheitstag der AU-Kette verlangt die Art den Nachweis
   * (sickNoteCertificateDue). Leer heißt die gesetzliche Vorgabe
   * DEFAULT_PROOF_FROM_DAY. Migration 210_sick_note_certificate_rule.
   */
  proof_from_day: number | null;
  /**
   * Angereichert in der HR-Liste (GET /api/absences/types): Rollen-Allowlist
   * und Personenregeln zur Anzeige. Leere Rollenliste ⇒ alle Rollen dürfen
   * (die Liste filtert nicht). Feldnamen wie im Backend (absences/routes.ts).
   */
  eligible_role_ids?: number[];
  employee_rules?: AbsenceTypeEligibility['employee_rules'];
}

/**
 * Wer darf eine Abwesenheitsart beantragen? Rollen-Allowlist (leere Liste ⇒
 * alle Rollen dürfen) plus Personenregeln, die die Rollenregel schlagen.
 * Die Kategorie `krankheit` ist von der Prüfung ausgenommen.
 */
export interface AbsenceTypeEligibility {
  role_ids: number[];
  employee_rules: { employee_id: number; effect: 'allow' | 'deny' }[];
}

export interface AbsenceRequest {
  id: number;
  employee_id: number;
  type_id: number;
  date_from: string; // ISO YYYY-MM-DD
  date_to: string;
  half_day_start: number;
  half_day_end: number;
  days_counted: number;
  status: AbsenceRequestStatus;
  comment: string | null;
  rejection_reason: string | null;
  decided_by_user_id: number | null;
  decided_at: string | null;
  created_by_user_id: number | null;
  created_at: string;
  // Angereichert in Listen-Antworten:
  first_name?: string;
  last_name?: string;
  type_name?: string;
  type_color?: string;
  type_category?: AbsenceCategory;
  /** Nur Self-Service (/api/me/leave-requests): Name der entscheidenden Person. */
  decided_by_name?: string | null;
  /**
   * Anlegende Person in Listen-Antworten. `created_by_proxy` 1 heisst: das
   * anlegende Konto gehoert nicht der betroffenen Person, die HR hat also
   * stellvertretend erfasst (ein Admin mit eigenem Profil, der fuer sich
   * selbst beantragt, zaehlt nicht als stellvertretend).
   */
  created_by_name?: string | null;
  created_by_proxy?: number;
  /** 1: erst die Betriebsruhe bringt den Zeitraum auf 0 Tage (Anzeige „Betriebsruhe“ statt 0; beim Zaehlen gespeichert). */
  closure_covered?: number;
}

/**
 * Zeitabschnitt eines saldowirksamen Antrags im Jahr: genehmigte Anträge
 * zerfallen in den bis heute genommenen und den ab morgen verplanten Teil,
 * beantragte sind ein einziger verplanter Abschnitt.
 */
export interface AbsenceBalanceBreakdownSegment {
  request_id: number;
  type_name: string;
  type_color: string;
  status: AbsenceRequestStatus;
  kind: 'taken' | 'planned';
  date_from: string;
  date_to: string;
  days: number;
}

/** Wann was genommen/verplant ist; liefert nur GET /api/absences/balance/:employeeId/:year. */
export interface AbsenceBalanceBreakdown {
  /** Letzter Tag, bis zu dem "genommen" zählt; null, wenn das Jahr noch nicht begonnen hat. */
  taken_until: string | null;
  segments: AbsenceBalanceBreakdownSegment[];
}

export interface AbsenceBalance {
  employee_id: number;
  year: number;
  entitlement: number;
  /** Aufteilung des Anspruchs nach BUrlG (leaveEntitlement.ts). */
  entitlement_detail?: EntitlementDetail;
  /** Nutzbarer Übertrag aus dem Vorjahr (nach dem Stichtag nur der bis dahin genommene Teil). */
  carryover: number;
  carryover_expired: boolean;
  /** Übertrag zu Jahresbeginn, vor dem Verfall. */
  carryover_initial: number;
  /** Übertrag von Hand gesetzt (Abwesenheit, Saldenübersicht). */
  carryover_manual: boolean;
  /** Übertrag ohne Eintrag von Hand; null im ersten Jahr des Urlaubskontos. */
  carryover_computed: number | null;
  /** Teil des Übertrags, der zum Stichtag verfällt, wenn bis dahin nicht genommen oder verplant. */
  carryover_expiring: number;
  /** Verfallsstichtag dieses Jahres (YYYY-MM-DD). */
  carryover_deadline: string;
  taken: number;
  planned: number;
  /** Rest = Anspruch + Übertrag − Genommen − Verplant (computeBalance). */
  remaining: number;
  first_name?: string;
  last_name?: string;
  breakdown?: AbsenceBalanceBreakdown;
}

/** Eine Zeile der Saldo-Rechnung: Vorzeichen, Bezeichnung, Betrag (immer ≥ 0 außer beim Rest). */
export interface BalanceCalculationRow {
  sign: '' | '+' | '−' | '=';
  label: string;
  value: number;
}

/**
 * Die Rechnung hinter dem Rest, für den Tooltip in Personalakte,
 * Saldenübersicht und Portal: Anspruch + Übertrag − Genommen − Verplant =
 * Rest, dazu Hinweise zum Übertrag (von Hand, verfallen, verfällt). Die
 * Zeilen ergeben zusammen genau `remaining` (bis auf Rundung je Zeile auf
 * zwei Stellen). Ohne Übertrag entfällt seine Zeile. Fehlende Felder (Antwort
 * eines älteren Servers an die Desktop-App) ergeben nur weniger Hinweise.
 */
export function balanceCalculation(
  b: Pick<
    AbsenceBalance,
    | 'year'
    | 'entitlement'
    | 'carryover'
    | 'carryover_initial'
    | 'carryover_manual'
    | 'carryover_expired'
    | 'carryover_expiring'
    | 'carryover_deadline'
    | 'taken'
    | 'planned'
    | 'remaining'
  >,
  fmt: (n: number) => string,
): { rows: BalanceCalculationRow[]; notes: string[] } {
  const initial = b.carryover_initial ?? b.carryover;
  const expiring = b.carryover_expiring ?? 0;
  const rows: BalanceCalculationRow[] = [{ sign: '', label: 'Anspruch', value: b.entitlement }];
  if (b.carryover > 0 || initial > 0 || b.carryover_manual) {
    rows.push({ sign: '+', label: `Übertrag aus ${b.year - 1}`, value: b.carryover });
  }
  rows.push({ sign: '−', label: 'Genommen', value: b.taken });
  rows.push({ sign: '−', label: 'Verplant und beantragt', value: b.planned });
  rows.push({ sign: '=', label: 'Rest', value: b.remaining });

  const notes: string[] = [];
  const deadline = b.carryover_deadline ? formatDate(b.carryover_deadline) : null;
  if (b.carryover_manual) notes.push('Übertrag eingetragen, nicht gerechnet');
  const lapsed = Math.round((initial - b.carryover) * 100) / 100;
  if (b.carryover_expired && lapsed > 0) {
    const when = deadline ? ` am ${deadline}` : '';
    notes.push(`Übertrag ${fmt(initial)} · ${fmt(lapsed)}${when} verfallen`);
  }
  if (expiring > 0 && deadline) {
    notes.push(`Übertrag gilt bis ${deadline} · ${fmt(expiring)} davon noch nicht verplant`);
  }
  return { rows, notes };
}

/**
 * Antwort der Antragsvorschau (`GET /api/absences/preview`,
 * `GET /api/me/leave-preview`). Bei flexibler Arbeitswoche ist
 * `days_counted` ein Vorschlag; das Formular fragt nach den tatsächlichen
 * Arbeitstagen (höchstens `weekdays`) und schickt sie als `days_override`.
 */
export interface LeavePreview {
  days_counted: number;
  bundesland: string;
  region: string;
  country: string;
  flexible: boolean;
  days_per_week: number;
  weekdays: number | null;
}

export interface SickNote {
  id: number;
  absence_request_id: number;
  certificate_file_id: number | null;
  /**
   * Wirksame Frist für den Nachweis. In den Antworten der API gerechnet
   * (sickNoteCertificateDue nach der Regel der Art und der AU-Kette), nicht
   * der gespeicherte Erstwert der Spalte.
   */
  certificate_due_date: string;
  /** Vermerk ohne Datei: 'vorliegend' (eAU oder Papier liegt vor) oder 'nicht_noetig'. */
  certificate_status: SickNoteCertificateStatus | null;
  /** Verlangt die Art für diese Meldung einen Nachweis (Dauer der AU-Kette)? Gerechnet. */
  certificate_required?: boolean;
  /** Stand des Nachweises (sickNoteCertificateState). Gerechnet. */
  certificate_state?: SickNoteCertificateState;
  /** Regel der Art (absence_types), mitgeliefert für Hinweistexte. */
  requires_proof?: number;
  proof_from_day?: number | null;
  received_date: string | null;
  follow_up_of_id: number | null;
  child_sick: number;
  created_at: string;
  // Angereichert:
  employee_id?: number;
  first_name?: string;
  last_name?: string;
  date_from?: string;
  date_to?: string;
  days_counted?: number;
  request_status?: AbsenceRequestStatus;
  /** 1: erst die Betriebsruhe bringt den Zeitraum auf 0 Tage (Anzeige „Betriebsruhe“ statt 0; beim Zaehlen gespeichert). */
  closure_covered?: number;
  /** Bereits angefallene Fehltage (Arbeitstage von Beginn bis heute). */
  days_absent_so_far?: number;
  /** Kalendertage seit Beginn der AU-Kette (Erst- + Folgebescheinigungen), bis heute. */
  sick_pay_days_used?: number;
  /** Entgeltfortzahlung (42 Kalendertage) überzogen. */
  sick_pay_exceeded?: boolean;
}

/** Entgeltfortzahlung im Krankheitsfall: 6 Wochen = 42 Kalendertage. */
export const SICK_PAY_LIMIT_DAYS = 42;

/**
 * Ab diesem Krankheitstag verlangt eine Art mit Nachweispflicht die AU, wenn
 * an der Art nichts anderes steht: § 5 Abs. 1 EFZG verlangt sie, wenn die
 * Arbeitsunfähigkeit länger als drei Kalendertage dauert, also ab dem
 * vierten. Der Arbeitgeber darf sie früher verlangen (Feld an der Art).
 */
export const DEFAULT_PROOF_FROM_DAY = 4;

/** Vermerk der HR an einer Krankmeldung ohne hochgeladene Datei. */
export const SICK_NOTE_CERTIFICATE_STATUSES = ['vorliegend', 'nicht_noetig'] as const;
export type SickNoteCertificateStatus = (typeof SICK_NOTE_CERTIFICATE_STATUSES)[number];

/** Stand des Nachweises einer Krankmeldung (sickNoteCertificateState). */
export type SickNoteCertificateState =
  | 'eingereicht'
  | 'verspaetet'
  | 'vorliegend'
  | 'nicht_noetig'
  | 'nicht_erforderlich'
  | 'offen'
  | 'ueberfaellig';

export const SICK_NOTE_CERTIFICATE_STATE_LABELS: Record<SickNoteCertificateState, string> = {
  eingereicht: 'eingereicht',
  verspaetet: 'verspätet eingereicht',
  vorliegend: 'liegt vor',
  nicht_noetig: 'nicht nötig',
  nicht_erforderlich: 'nicht erforderlich',
  offen: 'offen',
  ueberfaellig: 'überfällig',
};

/**
 * Nachweispflicht einer Krankmeldung nach der Regel ihrer Art: erforderlich,
 * wenn die Art einen Nachweis verlangt (`requires_proof`) und die AU-Kette
 * (sickChainSpans; ohne Kette die Meldung selbst) mindestens bis zum Tag
 * `proof_from_day` reicht. Fällig am ersten Tag, ab dem er verlangt ist,
 * frühestens am ersten Tag der Meldung selbst (eine Folgebescheinigung
 * braucht ihren Nachweis ab ihrem Beginn). Fällt dieser Tag auf einen Tag,
 * an dem im Betrieb nicht gearbeitet wird (`isOff`: Wochenende, außer an
 * Tagen der Arbeitswoche der Person, Feiertag, Betriebsruhe), rückt die
 * Frist auf den nächsten Arbeitstag (§ 5 Abs. 1 EFZG: „an dem
 * darauffolgenden Arbeitstag“, gemeint ist der Arbeitstag im Betrieb, nicht
 * der persönliche; freie Wochentage einer Teilzeitkraft schieben die Frist
 * deshalb nicht). Eine einzige Regel für HR-Liste, fehlende
 * Nachweise, Dashboard und Portal.
 */
export function sickNoteCertificateDue(
  note: { date_from: string },
  chain: { from: string; to: string },
  type: { requires_proof: number; proof_from_day: number | null },
  isOff?: (iso: string) => boolean,
): { required: boolean; due: string } {
  const fromDay = Math.max(1, type.proof_from_day ?? DEFAULT_PROOF_FROM_DAY);
  const required = type.requires_proof === 1 && daysBetweenIso(chain.from, chain.to) + 1 >= fromDay;
  const firstDue = addDaysIso(chain.from, fromDay - 1);
  let due = firstDue > note.date_from ? firstDue : note.date_from;
  // Höchstens zehn Jahre weit: ein `isOff`, das jeden Tag ablehnt, hält so nicht an.
  for (let i = 0; isOff && i < 3660 && isOff(due); i++) due = addDaysIso(due, 1);
  return { required, due };
}

/**
 * Stand des Nachweises am Tag `today`: eine Datei zählt als eingereicht
 * (verspätet, wenn sie nach der Frist einging, obwohl er verlangt war), ein
 * Vermerk der HR ohne Datei als „liegt vor“ oder „nicht nötig“; ohne beides
 * entscheidet die Regel der Art (offen, überfällig oder nicht erforderlich).
 */
export function sickNoteCertificateState(
  note: {
    certificate_file_id: number | null;
    certificate_status: SickNoteCertificateStatus | null;
    received_date: string | null;
  },
  rule: { required: boolean; due: string },
  today: string,
): SickNoteCertificateState {
  const late = rule.required && note.received_date !== null && note.received_date > rule.due;
  if (note.certificate_file_id !== null) return late ? 'verspaetet' : 'eingereicht';
  if (note.certificate_status === 'vorliegend') return late ? 'verspaetet' : 'vorliegend';
  if (note.certificate_status === 'nicht_noetig') return 'nicht_noetig';
  if (!rule.required) return 'nicht_erforderlich';
  return rule.due < today ? 'ueberfaellig' : 'offen';
}

/** Glied einer AU-Kette: Erst- oder Folgebescheinigung (follow_up_of_id). */
export interface SickChainNote {
  id: number;
  follow_up_of_id: number | null;
  date_from: string;
  date_to: string;
}

/**
 * Umfang der AU-Kette jeder Krankmeldung: frühester Beginn und spätestes Ende
 * aller Bescheinigungen, die über follow_up_of_id an derselben
 * Erstbescheinigung hängen. Ein Verweis auf eine Bescheinigung außerhalb der
 * Liste (storniert, nicht geladen) beendet die Kette dort, ein Ring bricht ab.
 * Die Liste enthält deshalb alle nicht stornierten Krankmeldungen der
 * Personen, nicht nur die angezeigten.
 */
export function sickChainSpans(notes: readonly SickChainNote[]): Map<number, { from: string; to: string }> {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const rootOf = (note: SickChainNote): number => {
    let cur = note;
    const seen = new Set<number>();
    while (cur.follow_up_of_id !== null && byId.has(cur.follow_up_of_id) && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = byId.get(cur.follow_up_of_id)!;
    }
    return cur.id;
  };
  const byRoot = new Map<number, { from: string; to: string }>();
  const spans = new Map<number, { from: string; to: string }>();
  for (const n of notes) {
    const root = rootOf(n);
    let chain = byRoot.get(root);
    if (!chain) {
      chain = { from: n.date_from, to: n.date_to };
      byRoot.set(root, chain);
    } else {
      if (n.date_from < chain.from) chain.from = n.date_from;
      if (n.date_to > chain.to) chain.to = n.date_to;
    }
    spans.set(n.id, chain);
  }
  return spans;
}

/**
 * Kalendertage der Entgeltfortzahlung, die eine AU-Kette verbraucht hat: vom
 * Beginn der Kette bis zu ihrem Ende, höchstens bis heute. EINE Zählung für
 * sick_pay_days_used/sick_pay_exceeded der Krankmeldungen und den Zusatz
 * „Langzeitkrank“ (longAbsenceFor); überzogen ist sie über SICK_PAY_LIMIT_DAYS.
 */
export function sickPayDaysUsed(chain: { from: string; to: string }, today: string): number {
  const end = chain.to < today ? chain.to : today;
  return chain.from > end ? 0 : daysBetweenIso(chain.from, end) + 1;
}

/** Ab sechs Wochen (42 Kalendertagen) gilt eine Sonderabwesenheit als lang, wie bei der Entgeltfortzahlung. */
const LONG_ABSENCE_DAYS = SICK_PAY_LIMIT_DAYS;

/**
 * Heißt eine Abwesenheitsart wie Home Office? Home Office ist ein Arbeitsort
 * und keine Abwesenheit, deshalb steht es nicht im Status (long_absence_hint
 * ab Werk aus, Migration 209, und beim Anlegen ohne Angabe). Erkannt auch
 * unter den üblichen anderen Namen: Homeoffice, Work from Home, Mobiles
 * Arbeiten, Mobile Office, Mobiles Büro, Remote, Telearbeit; „mobil“ nur am
 * Wortanfang, damit etwa „Immobilienkauf“ nicht darunter fällt.
 */
export function looksLikeHomeOffice(name: string): boolean {
  return /home.*office|work.*from.*home|(^|\s)mobil|remote|telearbeit/i.test(name);
}

/** Genehmigter Antrag einer Art mit „im Status zeigen“ (absence_types.long_absence_hint). */
export interface LongLeaveRequest {
  type_id: number;
  type_name: string;
  date_from: string;
  date_to: string;
}

/**
 * Aneinandergereihte Anträge derselben Art als ein Zeitraum: Beginnt einer
 * spätestens am Tag nach dem Ende des vorigen, gehören beide zusammen. Eine
 * Verlängerung entsteht als neuer Antrag (genehmigte lassen sich nicht
 * verlängern), und Elternzeit wird oft in Blöcken eingetragen.
 */
function joinedLeaves(leaves: readonly LongLeaveRequest[]): { type_name: string; from: string; to: string }[] {
  const sorted = [...leaves].sort((a, b) => a.type_id - b.type_id || a.date_from.localeCompare(b.date_from));
  const spans: { type_id: number; type_name: string; from: string; to: string }[] = [];
  for (const r of sorted) {
    const last = spans[spans.length - 1];
    if (last && last.type_id === r.type_id && r.date_from <= addDaysIso(last.to, 1)) {
      if (r.date_to > last.to) last.to = r.date_to;
    } else {
      spans.push({ type_id: r.type_id, type_name: r.type_name, from: r.date_from, to: r.date_to });
    }
  }
  return spans;
}

/**
 * Lange Abwesenheit, die heute andauert: Zusatz zum Status „Aktiv“ in
 * Personalliste, Personalakte und Gehaltsübersicht (longAbsenceFor). Die
 * Antworten tragen ihn nur für Konten mit `abwesenheit: lesen`.
 */
export interface LongAbsence {
  /** 'sonder': Sonderabwesenheit wie Elternzeit oder Mutterschutz; 'krankheit': eigene AU-Kette. */
  kind: 'sonder' | 'krankheit';
  /** Name der Abwesenheitsart, bei Krankheit „Langzeitkrank“. */
  label: string;
  /** Beginn des Antrags bzw. der AU-Kette. */
  since: string;
  /** Ende des Antrags bzw. der letzten Bescheinigung der Kette. */
  until: string;
}

/**
 * Regel des Zusatzes für EINE Person. `specialLeaves` sind ihre genehmigten
 * Anträge der Kategorie 'sonder' aus Arten mit „im Status zeigen“ (ab Werk
 * alle außer Home Office, das ein Arbeitsort ist), `sickNotes` alle nicht
 * stornierten Krankmeldungen (für die Kette, siehe sickChainSpans).
 * - Sonderabwesenheit: ein Zeitraum aus aneinandergereihten Anträgen derselben
 *   Art (joinedLeaves) deckt heute ab und dauert mindestens sechs Wochen;
 *   kurze Arten wie Umzug oder Bildungsurlaub bleiben außen vor. Bei mehreren
 *   gilt der, der am längsten reicht.
 * - Krankheit: eine eigene Krankmeldung (nicht Kind krank) deckt heute ab,
 *   und ihre AU-Kette läuft seit mehr als sechs Wochen, die
 *   Entgeltfortzahlung ist also vorbei (dieselbe Zählung wie
 *   sick_pay_exceeded der Krankmeldungen).
 * Die Sonderabwesenheit geht vor: Wer in Elternzeit krank wird, bleibt in
 * Elternzeit.
 */
export function longAbsenceFor(
  today: string,
  specialLeaves: readonly LongLeaveRequest[],
  sickNotes: readonly (SickChainNote & { child_sick: number })[],
): LongAbsence | null {
  let leave: LongAbsence | null = null;
  for (const span of joinedLeaves(specialLeaves)) {
    if (span.from > today || span.to < today) continue;
    if (daysBetweenIso(span.from, span.to) + 1 < LONG_ABSENCE_DAYS) continue;
    if (!leave || span.to > leave.until) {
      leave = { kind: 'sonder', label: span.type_name, since: span.from, until: span.to };
    }
  }
  if (leave) return leave;
  const spans = sickChainSpans(sickNotes);
  for (const n of sickNotes) {
    if (n.child_sick !== 0 || n.date_from > today || n.date_to < today) continue;
    const chain = spans.get(n.id);
    if (chain && sickPayDaysUsed(chain, today) > SICK_PAY_LIMIT_DAYS) {
      return { kind: 'krankheit', label: 'Langzeitkrank', since: chain.from, until: chain.to };
    }
  }
  return null;
}

/** Text des Zusatzes: „Elternzeit bis 31.03.2027“ bzw. „Langzeitkrank seit 01.09.2026“. */
export function longAbsenceText(a: LongAbsence): string {
  return a.kind === 'krankheit' ? `${a.label} seit ${formatDate(a.since)}` : `${a.label} bis ${formatDate(a.until)}`;
}

/**
 * Felder des Nachweises einer Krankmeldung, wie die API sie liefert: wirksame
 * Frist (`certificate_due_date`), Pflicht und Stand nach der Regel, die die
 * Meldung trägt (`requires_proof`, `proof_from_day`: die Regel ihrer Art beim
 * Anlegen), der AU-Kette (`chain`, ohne Kette die Meldung selbst) und den
 * Tagen, an denen im Betrieb nicht gearbeitet wird (`isOff`, siehe
 * sickNoteCertificateDue). HR-Liste,
 * fehlende Nachweise und Portal rechnen so.
 */
export function sickNoteCertificate(
  note: {
    date_from: string;
    date_to: string;
    certificate_file_id: number | null;
    certificate_status: SickNoteCertificateStatus | null;
    received_date: string | null;
    requires_proof: number;
    proof_from_day: number | null;
  },
  chain: { from: string; to: string } | undefined,
  today: string,
  isOff?: (iso: string) => boolean,
): { certificate_due_date: string; certificate_required: boolean; certificate_state: SickNoteCertificateState } {
  const rule = sickNoteCertificateDue(note, chain ?? { from: note.date_from, to: note.date_to }, note, isOff);
  return {
    certificate_due_date: rule.due,
    certificate_required: rule.required,
    certificate_state: sickNoteCertificateState(note, rule, today),
  };
}

export interface CompanyClosure {
  id: number;
  date_from: string;
  date_to: string;
  name: string;
}

export interface CalendarAbsenceEntry {
  request_id: number;
  type_id: number;
  type_name: string;
  color: string;
  status: AbsenceRequestStatus;
  date_from: string;
  date_to: string;
  half_day_start: number;
  half_day_end: number;
  /** Gezählte Tage wie in der Antragsliste (ohne Wochenenden/Feiertage/Betriebsruhe, halbe Tage 0,5). */
  days_counted: number;
  /** 1: erst die Betriebsruhe bringt den Zeitraum auf 0 Tage (Anzeige „Betriebsruhe“ statt 0; beim Zaehlen gespeichert). */
  closure_covered?: number;
}

export interface CalendarEmployee {
  id: number;
  first_name: string;
  last_name: string;
  department_id: number | null;
  team_id: number | null;
  bundesland: string;
  /** Arbeitswoche (workSchedule.ts): Tage außerhalb fester Wochentage zeigt der Kalender wie Wochenenden. */
  work_weekdays?: string | null;
  work_days_per_week?: number | null;
  /** Home-Office-Muster und abweichende Tage im Zeitraum (homeOffice.ts). */
  home_office_weekdays?: string | null;
  home_office?: HomeOfficeException[];
  absences: CalendarAbsenceEntry[];
}

export interface CalendarConflict {
  date: string;
  team_id: number;
  absent: number;
  team_size: number;
  ratio: number;
}

/**
 * Schrift der Artbezeichnung im Kalenderbalken — identisch in Desktop-App
 * (.hm-cal__bar-label) und Portal (.pt-cal__bar-label); die Clients messen
 * damit, ob ein Balken breit genug für seinen Schriftzug ist.
 */
export const ABSENCE_BAR_LABEL_FONT = "650 11px 'Creato Display', 'Plus Jakarta Sans Variable', 'Segoe UI', system-ui, sans-serif";
