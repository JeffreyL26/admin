// Typen des Moduls Personalverwaltung & Stammdaten.
import { addDaysIso, addMonthsIso, daysBetweenIso } from './common.js';
import { type CountryCode } from './country.js';
import type { LongAbsence } from './absences.js';

export type EmployeeType =
  | 'vollzeit'
  | 'teilzeit'
  | 'minijob'
  | 'werkstudent'
  | 'praktikant'
  | 'freiberufler'
  | 'auszubildender';

export const EMPLOYEE_TYPE_LABELS: Record<EmployeeType, string> = {
  vollzeit: 'Vollzeit',
  teilzeit: 'Teilzeit',
  minijob: 'Minijob',
  werkstudent: 'Werkstudent',
  praktikant: 'Praktikant',
  freiberufler: 'Freiberufler',
  auszubildender: 'Auszubildender',
};

export type EmployeeStatus = 'aktiv' | 'ausgeschieden';

export const EMPLOYEE_STATUS_LABELS: Record<EmployeeStatus, string> = {
  aktiv: 'Aktiv',
  ausgeschieden: 'Ausgeschieden',
};

export const TAX_CLASSES = ['I', 'II', 'III', 'IV', 'V', 'VI'] as const;
export type TaxClass = (typeof TAX_CLASSES)[number];

export const CHURCH_TAX_OPTIONS = ['keine', 'ev', 'rk'] as const;
export type ChurchTax = (typeof CHURCH_TAX_OPTIONS)[number];
export const CHURCH_TAX_LABELS: Record<ChurchTax, string> = {
  keine: 'Keine',
  ev: 'Evangelisch',
  rk: 'Römisch-katholisch',
};

// ---------------------------------------------------------------------------
// Kataloge je Land
// ---------------------------------------------------------------------------
//
// Das Datenbankschema ist variantenunabhängig: Dieselben Spalten gibt es in
// jedem Land, gefüllt werden sie aus dem Katalog des Landes. Ein LEERER
// Katalog heisst "gibt es in diesem Land nicht": Das Formular blendet das
// Feld aus und die Validierung weist einen Wert ab. Steuerklasse und
// Kirchensteuer sind deutsche Begriffe; AT und CH bekommen ihre Kataloge,
// wenn der Anbieter das Land verkauft.

/** Alle Beschäftigungsarten, die das Schema kennt (CHECK in Migration 100). */
export const EMPLOYEE_TYPES = Object.keys(EMPLOYEE_TYPE_LABELS) as EmployeeType[];

/**
 * Beschäftigungsarten je Land. AT und CH tragen vorerst denselben Katalog:
 * Ohne Art liesse sich kein Profil anlegen, der Katalog darf also nicht leer
 * sein. Die landesspezifischen Arten legt der Anbieter fest.
 */
export const EMPLOYEE_TYPES_BY_COUNTRY: Record<CountryCode, readonly EmployeeType[]> = {
  DE: EMPLOYEE_TYPES,
  AT: EMPLOYEE_TYPES,
  CH: EMPLOYEE_TYPES,
};

export function employeeTypesFor(country: CountryCode): readonly EmployeeType[] {
  return EMPLOYEE_TYPES_BY_COUNTRY[country];
}

/** Steuerklassen je Land. Nur DE kennt sie. */
export const TAX_CLASSES_BY_COUNTRY: Record<CountryCode, readonly TaxClass[]> = {
  DE: TAX_CLASSES,
  AT: [],
  CH: [],
};

export function taxClassesFor(country: CountryCode): readonly TaxClass[] {
  return TAX_CLASSES_BY_COUNTRY[country];
}

/** Kirchensteuermerkmale je Land. Nur DE kennt sie in dieser Form. */
export const CHURCH_TAX_BY_COUNTRY: Record<CountryCode, readonly ChurchTax[]> = {
  DE: CHURCH_TAX_OPTIONS,
  AT: [],
  CH: [],
};

export function churchTaxOptionsFor(country: CountryCode): readonly ChurchTax[] {
  return CHURCH_TAX_BY_COUNTRY[country];
}

/**
 * Typabhängige Pflichtfeld-Regeln (EINE Quelle für Backend-Validierung und
 * dynamische Pflichtfeld-Markierung im Frontend):
 * - vollzeit/teilzeit/auszubildender: weekly_hours, annual_leave_days, iban,
 *   tax_class, social_security_number sind Pflicht.
 * - minijob: weekly_hours Pflicht; Hinweis auf geringfügige Beschäftigung.
 * - werkstudent: weekly_hours Pflicht und maximal 20 Stunden/Woche.
 * - praktikant: hire_date und exit_date Pflicht (befristeter Zeitraum).
 * - freiberufler: keine Steuer-/SV-Pflichtangaben; weekly_hours und
 *   annual_leave_days bleiben optional bzw. leer.
 */
export interface EmployeeTypeRule {
  /** Feldnamen (snake_case wie in DB/API), die für diesen Typ Pflicht sind. */
  required: EmployeeRuleField[];
  /** Obergrenze für weekly_hours (z. B. Werkstudentenprivileg). */
  maxWeeklyHours?: number;
  /** Hinweistext für die Erfassung. */
  hint?: string;
}

export type EmployeeRuleField =
  | 'weekly_hours'
  | 'annual_leave_days'
  | 'iban'
  | 'tax_class'
  | 'social_security_number'
  | 'hire_date'
  | 'exit_date';

export const EMPLOYEE_TYPE_RULES: Record<EmployeeType, EmployeeTypeRule> = {
  vollzeit: {
    required: ['weekly_hours', 'annual_leave_days', 'iban', 'tax_class', 'social_security_number'],
  },
  teilzeit: {
    required: ['weekly_hours', 'annual_leave_days', 'iban', 'tax_class', 'social_security_number'],
  },
  auszubildender: {
    required: ['weekly_hours', 'annual_leave_days', 'iban', 'tax_class', 'social_security_number'],
  },
  minijob: {
    required: ['weekly_hours'],
    hint: 'Geringfügige Beschäftigung: Aktuelle Verdienstgrenze beachten (pauschale Abgaben über die Minijob-Zentrale).',
  },
  werkstudent: {
    required: ['weekly_hours'],
    maxWeeklyHours: 20,
    hint: 'Werkstudentenprivileg: maximal 20 Wochenstunden während der Vorlesungszeit.',
  },
  praktikant: {
    required: ['hire_date', 'exit_date'],
    hint: 'Praktika werden mit festem Zeitraum (Eintritt und Austritt) erfasst.',
  },
  freiberufler: {
    required: [],
    hint: 'Freie Mitarbeit: keine Steuerklasse/SV-Nummer, Abrechnung über Honorare.',
  },
};

export const EMPLOYEE_RULE_FIELD_LABELS: Record<EmployeeRuleField, string> = {
  weekly_hours: 'Wochenstunden',
  annual_leave_days: 'Jahresurlaub (Tage)',
  iban: 'IBAN',
  tax_class: 'Steuerklasse',
  social_security_number: 'SV-Nummer',
  hire_date: 'Eintrittsdatum',
  exit_date: 'Austrittsdatum',
};

/**
 * Pflichtfeld-Regeln des Landes. Grundlage sind die deutschen Regeln oben;
 * für ein Land ohne den passenden Katalog fällt die Pflicht weg (ohne
 * Steuerklassen lässt sich `tax_class` nicht ausfüllen, die Regel wäre
 * unerfüllbar und jedes Anlegen schüge fehl). Das Ergebnis wird je Land
 * einmal gebaut und danach wiederverwendet.
 */
const rulesByCountry = new Map<CountryCode, Record<EmployeeType, EmployeeTypeRule>>();

export function employeeTypeRulesFor(country: CountryCode): Record<EmployeeType, EmployeeTypeRule> {
  const cached = rulesByCountry.get(country);
  if (cached) return cached;
  const hasTaxClasses = taxClassesFor(country).length > 0;
  const built = Object.fromEntries(
    (Object.entries(EMPLOYEE_TYPE_RULES) as [EmployeeType, EmployeeTypeRule][]).map(
      ([type, rule]) => [
        type,
        hasTaxClasses ? rule : { ...rule, required: rule.required.filter((f) => f !== 'tax_class') },
      ],
    ),
  ) as Record<EmployeeType, EmployeeTypeRule>;
  rulesByCountry.set(country, built);
  return built;
}

// ---------------------------------------------------------------------------
// Verträge
// ---------------------------------------------------------------------------

export type ContractType = 'unbefristet' | 'befristet' | 'ausbildung' | 'werkvertrag' | 'praktikum';

export const CONTRACT_TYPE_LABELS: Record<ContractType, string> = {
  unbefristet: 'Unbefristet',
  befristet: 'Befristet',
  ausbildung: 'Ausbildung',
  werkvertrag: 'Werkvertrag',
  praktikum: 'Praktikum',
};

/** Übliche Längen der Probezeit in Monaten (§ 622 Abs. 3 BGB: höchstens sechs). */
export const PROBATION_MONTH_OPTIONS = [1, 2, 3, 4, 5, 6] as const;

/**
 * Ende einer Frist von `months` Monaten ab Beginn `validFrom` (§§ 187 Abs. 2,
 * 188 Abs. 2 BGB): der Tag vor demselben Kalendertag. Gibt es diesen Tag im
 * Zielmonat nicht (Beginn 31.01., ein Monat), endet sie am letzten Tag des
 * Monats (§ 188 Abs. 3 BGB).
 */
export function probationEndFor(validFrom: string, months: number): string {
  const target = addMonthsIso(validFrom, months);
  if (target.slice(8) !== validFrom.slice(8)) return target;
  return addDaysIso(target, -1);
}

/**
 * Länge der Probezeit in vollen Monaten, wenn das Ende genau so fällt (sonst
 * null; dann zeigt die Oberfläche nur das Datum).
 */
export function probationMonths(validFrom: string, probationEnd: string): number | null {
  for (let months = 1; months <= 24; months++) {
    const end = probationEndFor(validFrom, months);
    if (end === probationEnd) return months;
    if (end > probationEnd) return null;
  }
  return null;
}

/** So viele Tage vor dem Ende einer Probezeit nennt das Dashboard sie (acht Wochen). */
export const PROBATION_NOTICE_DAYS = 56;

/** Frist der Personalakte im Dashboard (GET /api/dashboard, `personnel_deadlines`). */
export interface PersonnelDeadline {
  id: number;
  first_name: string;
  last_name: string;
  /**
   * probezeit: Ende der Probezeit; aufenthaltstitel: Ablauf des Titels;
   * qualifikation: Ablauf einer Qualifikation (`label` = ihr Name, `item_id`);
   * arbeitsmittel: Austritt mit noch nicht zurückgegebenen Arbeitsmitteln
   * (`count`).
   */
  kind: 'probezeit' | 'aufenthaltstitel' | 'qualifikation' | 'arbeitsmittel';
  date: string;
  /** Name der Qualifikation (kind qualifikation). */
  label?: string | null;
  /** Zeile der Qualifikation, damit mehrere je Person unterscheidbar sind. */
  item_id?: number | null;
  /** Anzahl noch nicht zurückgegebener Arbeitsmittel (kind arbeitsmittel). */
  count?: number | null;
}

/**
 * Satz zu einer Frist, z. B. "Für Anna Berg endet die Probezeit in 4 Wochen."
 * Bis 13 Tage in Tagen, darunter "heute"/"morgen", sonst in vollen Wochen.
 */
export function personnelDeadlineText(d: PersonnelDeadline, today: string): string {
  const name = `${d.first_name} ${d.last_name}`;
  const days = daysBetweenIso(today, d.date);
  const when =
    days < 0
      ? null
      : days === 0
        ? 'heute'
        : days === 1
          ? 'morgen'
          : days < 14
            ? `in ${days} Tagen`
            : `in ${Math.round(days / 7)} Wochen`;
  if (d.kind === 'probezeit') return `Für ${name} endet die Probezeit ${when ?? 'heute'}.`;
  if (d.kind === 'qualifikation') {
    const what = `„${d.label ?? 'Qualifikation'}“`;
    return when === null
      ? `Die Qualifikation ${what} von ${name} ist abgelaufen.`
      : `Die Qualifikation ${what} von ${name} läuft ${when} ab.`;
  }
  if (d.kind === 'arbeitsmittel') {
    const count = d.count ?? 1;
    const items = count === 1 ? 'ein Arbeitsmittel' : `${count} Arbeitsmittel`;
    return when === null
      ? `${name} ist ausgetreten und hat noch ${items} nicht zurückgegeben.`
      : `${name} tritt ${when} aus und hat noch ${items} nicht zurückgegeben.`;
  }
  return when === null
    ? `Der Aufenthaltstitel von ${name} ist abgelaufen.`
    : `Der Aufenthaltstitel von ${name} läuft ${when} ab.`;
}

/** Text zur Probezeit, z. B. "6 Monate, bis 31.12.2026" (Datum im Format der Anzeige). */
export function probationText(validFrom: string, probationEnd: string, formatDay: (iso: string) => string): string {
  const months = probationMonths(validFrom, probationEnd);
  const until = `bis ${formatDay(probationEnd)}`;
  if (months === null) return until;
  return `${months} ${months === 1 ? 'Monat' : 'Monate'}, ${until}`;
}

/** Höchster Abschluss (Stammdaten): Schule, Ausbildung und Hochschule auf einer Leiter. */
export const HIGHEST_DEGREES = [
  'ohne_abschluss',
  'hauptschule',
  'mittlere_reife',
  'fachhochschulreife',
  'abitur',
  'berufsausbildung',
  'meister_techniker',
  'bachelor',
  'master_diplom',
  'promotion',
  'sonstiges',
] as const;
export type HighestDegree = (typeof HIGHEST_DEGREES)[number];

export const HIGHEST_DEGREE_LABELS: Record<HighestDegree, string> = {
  ohne_abschluss: 'Ohne Abschluss',
  hauptschule: 'Hauptschulabschluss',
  mittlere_reife: 'Mittlere Reife',
  fachhochschulreife: 'Fachhochschulreife',
  abitur: 'Abitur',
  berufsausbildung: 'Abgeschlossene Berufsausbildung',
  meister_techniker: 'Meister, Techniker, Fachwirt',
  bachelor: 'Bachelor',
  master_diplom: 'Master, Diplom, Magister, Staatsexamen',
  promotion: 'Promotion',
  sonstiges: 'Sonstiger Abschluss',
};

// ---------------------------------------------------------------------------
// Dokumente
// ---------------------------------------------------------------------------

export type DocumentCategory = 'vertrag' | 'zeugnis' | 'zertifikat' | 'bescheinigung' | 'abmahnung' | 'sonstiges';

export const DOCUMENT_CATEGORIES = [
  'vertrag',
  'zeugnis',
  'zertifikat',
  'bescheinigung',
  'abmahnung',
  'sonstiges',
] as const satisfies readonly DocumentCategory[];

export const DOCUMENT_CATEGORY_LABELS: Record<DocumentCategory, string> = {
  vertrag: 'Vertrag',
  zeugnis: 'Zeugnis',
  zertifikat: 'Zertifikat',
  bescheinigung: 'Bescheinigung',
  abmahnung: 'Abmahnung',
  sonstiges: 'Sonstiges',
};

/** Herkunft eines Dokuments: von der HR abgelegt oder aus dem Portal hochgeladen. */
export type DocumentSource = 'hr' | 'portal';

/**
 * Sichtbarkeit eines zugeordneten Dokuments: `portal` = die Person sieht es
 * unter Dokumente im Portal, `hr` = nur die Personalabteilung (Ablage und
 * Protokoll, etwa eine Abmahnung). Das Portal filtert serverseitig.
 */
export type DocumentVisibility = 'portal' | 'hr';

export const DOCUMENT_VISIBILITY_LABELS: Record<DocumentVisibility, string> = {
  portal: 'Im Portal sichtbar',
  hr: 'HR-intern',
};

export const DOCUMENT_VISIBILITY_HR_HINT =
  'Die zugeordnete Person kann dieses Dokument nicht im Portal aufgelistet sehen. Es dient zu internen HR-Zwecken.';

// ---------------------------------------------------------------------------
// API-Formen (snake_case wie in der DB)
// ---------------------------------------------------------------------------

export interface EmployeeLiteDto {
  id: number;
  first_name: string;
  last_name: string;
  employee_type: EmployeeType;
  status: EmployeeStatus;
  job_title: string | null;
  department_id: number | null;
  team_id: number | null;
  location_id: number | null;
}

export interface EmployeeDto extends EmployeeLiteDto {
  /**
   * Freiwillige Personalnummer; Text, weil führende Nullen und Präfixe üblich
   * sind. Bewusst NICHT Teil der schlanken Form (fields=lite) — die ist
   * Kontrakt für andere Module und bleibt unverändert.
   */
  personnel_number: string | null;
  email: string | null;
  phone: string | null;
  /** Foto im Original, unverändert wie hochgeladen. */
  photo_file_id: number | null;
  /**
   * Vorschaubild zum Foto (quadratisch, höchstens PHOTO_THUMB_EDGE Pixel),
   * für Listen, Karten und Avatare. `null`: keins vorhanden (Bestand von
   * vorher, Bild im Client nicht lesbar), dann zeigt die Anzeige das Original.
   */
  photo_thumb_file_id: number | null;
  birth_date: string | null;
  private_street: string | null;
  private_zip: string | null;
  private_city: string | null;
  private_phone: string | null;
  private_email: string | null;
  iban: string | null;
  bic: string | null;
  tax_id: string | null;
  tax_class: string | null;
  church_tax: string | null;
  child_allowances: number | null;
  social_security_number: string | null;
  health_insurance: string | null;
  /** Krankenversichertennummer (Gesundheitskarte), geprüft mit isValidKvnr (datev.ts). */
  health_insurance_number: string | null;
  manager_id: number | null;
  hire_date: string | null;
  exit_date: string | null;
  weekly_hours: number | null;
  annual_leave_days: number | null;
  /** Staatsangehörigkeit, ISO-2 (nationality.ts). */
  nationality: string | null;
  /** Weitere Staatsangehörigkeiten "TR,US", ohne die erste (settleNationalities). */
  further_nationalities: string | null;
  /** Art des Aufenthaltstitels (RESIDENCE_PERMIT_TYPES), nur außerhalb von EU, EWR und Schweiz. */
  residence_permit: string | null;
  residence_permit_until: string | null;
  highest_degree: HighestDegree | null;
  /** Fachrichtung des Abschlusses, frei. */
  degree_field: string | null;
  /** Feste Arbeitstage "1,2,4" (Mo = 1), NULL = keine festen Tage (workSchedule.ts). */
  work_weekdays: string | null;
  /** Arbeitstage je Woche; bei festen Tagen deren Anzahl. Beides NULL = nicht hinterlegt. */
  work_days_per_week: number | null;
  /** Home-Office-Tage als Muster "1,3,5" (homeOffice.ts); NULL = keine. */
  home_office_weekdays: string | null;
  /**
   * Leitungsebene (C-Level): Stammdaten, Verträge, Dokumente und Vergütung nur
   * mit dem Recht "Leitungsebene" (core/executiveGate.ts). 0/1.
   */
  executive: number;
  /**
   * true: Die Antwort ist auf Verzeichnisdaten gekürzt (Leitungsebene ohne
   * das Recht); übrige Felder sind null.
   */
  restricted?: true;
  /**
   * Schwerbehinderung (disability.ts). Fehlen ohne das Recht
   * "Schwerbehinderung: lesen" ganz in der Antwort, daher optional.
   */
  disability_degree?: number | null;
  disability_equal?: number;
  disability_valid_until?: string | null;
  disability_note?: string | null;
  /**
   * Lange Abwesenheit, die heute andauert (Elternzeit, Mutterschutz,
   * Langzeitkrank; longAbsenceFor in absences.ts): Zusatz zum Status. Nur in
   * Liste und Einzelabruf, null ohne Recht "Abwesenheit: lesen".
   */
  long_absence?: LongAbsence | null;
  /**
   * Heute gültige Qualifikationen (Namen, kommagetrennt, alphabetisch), nur in
   * der Personalliste; bei Leitungspersonen ohne Recht `leitung` null.
   */
  qualifications?: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Kantenlänge des Vorschaubilds eines Mitarbeiterfotos in Pixeln. Das
 * Vorschaubild ist ein mittiger quadratischer Ausschnitt: Alle Avatare sind
 * rund und quadratisch mit `object-fit: cover` (Mitte), zeigen also genau
 * diesen Ausschnitt. Kleinere Fotos werden nicht hochgerechnet.
 *
 * Rechnung (größte Anzeige je Stelle, maximaler Zoom, devicePixelRatio 2):
 * - Organigramm-Karte, Desktop `.orgc-card__avatar` und Portal (OrgPage.tsx)
 *   46 px, auf der Zoomfläche bis MAX_ZOOM 2. Desktop zusätzlich App-Zoom
 *   (Strg+, `app:zoom` in apps/desktop/src/main.ts) bis Stufe 4, also
 *   Faktor 1,2^4 = 2,07: 46 × 2 × 2,07 × 2 = 382 px. Portal mit Browserzoom
 *   200 %: 46 × 2 × 2 × 2 = 368 px.
 * - Außerhalb der Zoomfläche: Bewertungsmaske und Foto-Auswahl 64 px,
 *   Personalakte und Detailspalte 56 px, Verzeichnis, Mein Team und Report
 *   48 px; größte davon 64 × 2,07 × 2 = 265 px.
 * 512 deckt 382 mit Reserve, auch bei Windows-Skalierung 250 % (dpr 2,5:
 * 46 × 2 × 2,07 × 2,5 = 477). Reicht es nicht mehr (Karte × Flächenzoom ×
 * devicePixelRatio über 512, also ab etwa dpr 2,7 bei vollem Zoom), nimmt
 * das Organigramm der Desktop-App für die Karten das Original. Das Portal
 * bekommt kein Original in der Liste; dort reicht 512 bis zu einem
 * devicePixelRatio von 5,5 bei Flächenzoom 2 (Browserzoom eingerechnet).
 * Wer einen Avatar vergrößert, rechnet hier nach.
 */
export const PHOTO_THUMB_EDGE = 512;

export interface ContractDto {
  id: number;
  employee_id: number;
  contract_type: ContractType;
  /**
   * Beschäftigungsart dieser Version (Vollzeit, Werkstudent, …). Die Folge
   * der Versionen ist die Historie "seit wann Vollzeit"; die aktuelle Version
   * spiegelt sie auf `employees.employee_type`. NULL bei alten Versionen.
   */
  employee_type: EmployeeType | null;
  valid_from: string;
  valid_to: string | null;
  probation_end: string | null;
  notice_period_weeks: number | null;
  weekly_hours: number | null;
  annual_leave_days: number | null;
  /**
   * Arbeitswoche dieser Version (Form wie in den Stammdaten); der
   * Urlaubsanspruch rechnet je Zeitabschnitt mit ihr. Beides NULL = nicht
   * hinterlegt, dann gelten die Werte der Personalakte.
   */
  work_weekdays: string | null;
  work_days_per_week: number | null;
  /**
   * Felder, die aus der Personalakte kamen, weil die Version sie nicht
   * nannte (Liste wie "employee_type,work_week", ENTITLEMENT_FROZEN_FIELDS):
   * Art und Stunden beim Abloesen, Urlaub und Woche beim Festhalten. Der Tab
   * Vertrag nennt sie (entitlementFrozenNote).
   */
  entitlement_frozen: string | null;
  fixed_term_reason: string | null;
  document_file_id: number | null;
  note: string | null;
  /**
   * 1: geplante Version, Stunden, Urlaub und Art gehen erst zum Beginn in die
   * Personalakte (contractRoutes.ts#mirrorDueContracts).
   */
  mirror_pending: number;
  /** Warum die fällige Übernahme scheiterte (Typregeln); wird stündlich erneut versucht. */
  mirror_error: string | null;
  created_at: string;
}

/**
 * Zustand einer Vertragsversion, für Server (contractRoutes.ts) und
 * Oberfläche gleich: Abgelaufen ist sie nach ihrem Ende; beginnt sie erst
 * künftig, ist sie geplant (auch eine geplante vor einer weiteren geplanten);
 * sonst gilt sie, als jüngste Version „aktuell“, sonst bis zur geplanten
 * Version „gilt noch“. Eine Befristung allein macht sie nicht zur Historie.
 */
export type ContractState = 'aktuell' | 'geplant' | 'gilt' | 'abgelaufen';

export function contractState(
  c: Pick<ContractDto, 'valid_from' | 'valid_to'>,
  newest: boolean,
  today: string,
): ContractState {
  if (c.valid_to !== null && c.valid_to < today) return 'abgelaufen';
  if (c.valid_from > today) return 'geplant';
  return newest ? 'aktuell' : 'gilt';
}

/** Korrigieren lässt sich nur die jüngste Version, solange sie nicht abgelaufen ist. */
export function contractCorrectable(state: ContractState, newest: boolean): boolean {
  return newest && state !== 'abgelaufen';
}

/**
 * Felder einer Vertragsversion, die sie aus der Personalakte uebernommen hat,
 * weil sie sie nicht nannte (`contracts.entitlement_frozen`): Art und
 * Wochenstunden beim Abloesen durch eine neue Version (fillClosedVersion in
 * employees/contractRoutes.ts; genau dann spiegelt die Akte sie), Jahresurlaub
 * und Arbeitswoche, bevor sich die Akte aendert (freezeEntitlementInputs in
 * absences/service.ts; nie die Art, die waere dort nur geschaetzt).
 * `work_week` steht fuer feste Tage und Zahl zusammen, wie die Akte sie
 * nannte; `work_week_default` fuer eine Woche, die die Akte nicht nannte
 * und die nur aus der Art folgte (Vollzeit und Ausbildung: Mo bis Fr). Gilt
 * die Version wieder, geht diese nicht als feste Woche zurueck in die Akte.
 */
export const ENTITLEMENT_FROZEN_FIELDS = [
  'employee_type',
  'weekly_hours',
  'annual_leave_days',
  'work_week',
  'work_week_default',
] as const;
export type EntitlementFrozenField = (typeof ENTITLEMENT_FROZEN_FIELDS)[number];

/**
 * Spalten der Version je uebernommenem Feld; als Felder von ContractDto
 * typisiert, damit eine umbenannte Spalte hier am Typecheck scheitert
 * (employees/smoke.ts prueft sie zusaetzlich gegen die Tabelle). `as const`,
 * damit sich die Spalten als Typ ableiten lassen (ContractMirroredColumn).
 */
export const ENTITLEMENT_FROZEN_COLUMNS = {
  employee_type: ['employee_type'],
  weekly_hours: ['weekly_hours'],
  annual_leave_days: ['annual_leave_days'],
  work_week: ['work_weekdays', 'work_days_per_week'],
  work_week_default: ['work_weekdays', 'work_days_per_week'],
} as const satisfies Record<EntitlementFrozenField, readonly (keyof ContractDto)[]>;

const ENTITLEMENT_FROZEN_LABELS: Record<EntitlementFrozenField, string> = {
  employee_type: 'Beschäftigungsart',
  weekly_hours: 'Wochenstunden',
  annual_leave_days: 'Urlaubstage',
  work_week: 'Arbeitswoche',
  work_week_default: 'Arbeitswoche',
};

/** Gespeicherte Liste lesen: bekannte Felder, ohne Doppel, in fester Reihenfolge. */
export function parseEntitlementFrozen(value: string | null | undefined): EntitlementFrozenField[] {
  const given = new Set((value ?? '').split(',').map((s) => s.trim()));
  return ENTITLEMENT_FROZEN_FIELDS.filter((f) => given.has(f));
}

/** Liste zum Speichern; leer wird NULL. */
export function formatEntitlementFrozen(fields: readonly EntitlementFrozenField[]): string | null {
  const set = new Set(fields);
  const list = ENTITLEMENT_FROZEN_FIELDS.filter((f) => set.has(f));
  return list.length ? list.join(',') : null;
}

/** Vermerk um Felder ergaenzt (fillClosedVersion, freezeEntitlementInputs). */
export function withEntitlementFrozen(
  marker: string | null | undefined,
  fields: readonly EntitlementFrozenField[],
): string | null {
  return formatEntitlementFrozen([...parseEntitlementFrozen(marker), ...fields]);
}

/** Vermerk ohne diese Felder (unfreezeReopenedContract). */
export function withoutEntitlementFrozen(
  marker: string | null | undefined,
  fields: readonly EntitlementFrozenField[],
): string | null {
  return formatEntitlementFrozen(parseEntitlementFrozen(marker).filter((f) => !fields.includes(f)));
}

/**
 * Vermerk ohne die Felder, deren Spalten eine Korrektur selbst setzt
 * (syncCurrentContract, PATCH einer Version): Sie sind dann keine Uebernahme
 * aus der Akte mehr. Eine der beiden Wochenspalten genuegt fuer die Woche.
 */
export function withoutEntitlementFrozenColumns(
  marker: string | null | undefined,
  columns: readonly string[],
): string | null {
  const touched = new Set(columns);
  return formatEntitlementFrozen(
    parseEntitlementFrozen(marker).filter((f) => !ENTITLEMENT_FROZEN_COLUMNS[f].some((c) => touched.has(c))),
  );
}

/**
 * Hinweis im Tab Vertrag, z. B. "Beschäftigungsart und Arbeitswoche aus der
 * Personalakte übernommen, weil die Version sie nicht nannte; so bleibt
 * dieser Zeitraum gleich, auch wenn sich die Akte ändert." Ohne übernommene
 * Felder null.
 */
export function entitlementFrozenNote(value: string | null | undefined): string | null {
  const list = entitlementFieldsLabel(parseEntitlementFrozen(value));
  if (list === null) return null;
  return `${list} aus der Personalakte übernommen, weil die Version sie nicht nannte; so bleibt dieser Zeitraum gleich, auch wenn sich die Akte ändert.`;
}

/** Felder als Aufzaehlung ("Beschäftigungsart, Urlaubstage und Arbeitswoche"); leer null. */
export function entitlementFieldsLabel(fields: readonly EntitlementFrozenField[]): string | null {
  const labels = [...new Set(fields.map((f) => ENTITLEMENT_FROZEN_LABELS[f]))];
  if (labels.length === 0) return null;
  return labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(', ')} und ${labels[labels.length - 1]}`;
}

/**
 * Felder der Akte, die eine Version setzen kann (mirrorToEmployee im
 * Backend), je mit ihren Spalten in ENTITLEMENT_FROZEN_COLUMNS; die Woche als
 * Paar. Die EINE Liste fuer Uebernahme, Protokoll und 409 beim Speichern.
 */
export const CONTRACT_MIRRORED_FIELDS = [
  'employee_type',
  'weekly_hours',
  'annual_leave_days',
  'work_week',
] as const satisfies readonly EntitlementFrozenField[];

/**
 * Spalten dieser Felder, gleich in Version und Akte (employees): Die
 * geltende Version spiegelt sie auf die Akte (mirrorToEmployee), das
 * Personalformular schreibt sie auf die Version zurueck
 * (syncCurrentContract). Ein neues gespiegeltes Feld gehoert in
 * CONTRACT_MIRRORED_FIELDS und ENTITLEMENT_FROZEN_COLUMNS, sonst nirgends.
 */
export type ContractMirroredColumn = (typeof ENTITLEMENT_FROZEN_COLUMNS)[(typeof CONTRACT_MIRRORED_FIELDS)[number]][number];
export const CONTRACT_MIRRORED_COLUMNS: readonly ContractMirroredColumn[] = CONTRACT_MIRRORED_FIELDS.flatMap(
  (f) => ENTITLEMENT_FROZEN_COLUMNS[f],
);

/**
 * Felder, die eine Version beim Uebernehmen in die Akte schreibt: was sie
 * nennt. Was sie offen laesst, bleibt in der Akte stehen.
 */
export function contractMirroredFields(c: Pick<ContractDto, ContractMirroredColumn>): EntitlementFrozenField[] {
  return CONTRACT_MIRRORED_FIELDS.filter((f) =>
    ENTITLEMENT_FROZEN_COLUMNS[f].some((col: ContractMirroredColumn) => (c[col] ?? null) !== null),
  );
}

/** Felder, in denen sich zwei Staende der Akte unterscheiden (vor und nach einer Uebernahme). */
export function changedMirroredFields(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): EntitlementFrozenField[] {
  return CONTRACT_MIRRORED_FIELDS.filter((f) =>
    ENTITLEMENT_FROZEN_COLUMNS[f].some((col) => (before[col] ?? null) !== (after[col] ?? null)),
  );
}

/** Gilt die Version heute (begonnen und nicht abgelaufen)? Wie contractInEffect im Backend. */
export function contractInEffectOn(c: Pick<ContractDto, 'valid_from' | 'valid_to'>, today: string): boolean {
  return c.valid_from <= today && (c.valid_to === null || c.valid_to >= today);
}

/**
 * Hinweis der Stammdaten, wie Stunden, Arbeitswoche und Urlaub mit den
 * Vertragsversionen zusammenhängen: 'versioned' (heute gilt eine Version,
 * Änderungen in den Stammdaten korrigieren sie, syncCurrentContract),
 * 'uncovered' (es gibt Versionen, aber heute gilt keine: nur abgelaufene oder
 * geplante) und 'none' (keine Version, die Werte gelten für alle Jahre).
 */
export type ContractNote = 'versioned' | 'uncovered' | 'none';

export function contractNoteFor(
  contracts: readonly Pick<ContractDto, 'valid_from' | 'valid_to'>[],
  today: string,
): ContractNote {
  if (contracts.length === 0) return 'none';
  return contracts.some((c) => contractInEffectOn(c, today)) ? 'versioned' : 'uncovered';
}

export const CONTRACT_STATE_LABELS: Record<ContractState, string> = {
  aktuell: 'Aktuell',
  geplant: 'Geplant',
  gilt: 'Gilt noch',
  abgelaufen: 'Abgelaufen',
};

export interface DocumentDto {
  id: number;
  employee_id: number | null;
  file_id: number;
  category: DocumentCategory;
  title: string;
  note: string | null;
  expiry_date: string | null;
  reminder_days: number;
  version: number;
  supersedes_id: number | null;
  source: DocumentSource;
  visibility: DocumentVisibility;
  /** Hochladendes Konto — bei Bestand und HR-Uploads ohne Zuordnung null. */
  uploaded_by_user_id: number | null;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Organigramm
// ---------------------------------------------------------------------------

/**
 * Knoten des Abteilungsbaums (`GET /api/org/tree`, `GET /api/me/org-tree`):
 * Struktur-Tab und Abteilungsansicht der Desktop-App, Abteilungsfilter des
 * Portal-Kalenders. Teams hängen als Blätter an ihrer Abteilung.
 * `employee_count` zählt nur aktive Mitarbeitende der Abteilung selbst,
 * `total_employee_count` zusätzlich alle untergeordneten Abteilungen.
 */
export interface OrgTreeNode {
  id: number;
  name: string;
  parent_id: number | null;
  head_employee_id: number | null;
  head_name: string | null;
  employee_count: number;
  total_employee_count: number;
  teams: {
    id: number;
    name: string;
    department_id: number | null;
    lead_employee_id: number | null;
    lead_name: string | null;
    employee_count: number;
  }[];
  children: OrgTreeNode[];
}

/**
 * Woran eine Karte im Personen-Organigramm hängt. `manager` ist das gepflegte
 * Feld „Vorgesetzte:r"; die beiden anderen springen ersatzweise ein.
 */
export type OrgChartParentSource = 'manager' | 'team_lead' | 'department_head';

/**
 * Eine Person im Personen-Organigramm (`GET /api/org/chart`).
 *
 * `parent_id` ist die Person, unter der die Karte hängt: der hinterlegte
 * Vorgesetzte, sonst die Teamleitung, sonst die nächste Abteilungsleitung
 * aufwärts (`parent_source` nennt die Quelle). Ohne diesen Ersatz stünde jede
 * Person ohne gepflegtes Feld „Vorgesetzte:r" als eigener Baum neben der
 * Geschäftsführung. Zyklen in `manager_id` trennt der Server auf; der Baum
 * ist also immer zeichenbar. `manager_id` bleibt daneben roh erhalten, damit
 * die Oberfläche gepflegte und abgeleitete Linien unterscheiden kann.
 * `photo_url` zeigt auf das Vorschaubild (sonst das Original) und ist
 * befristet signiert, stabil innerhalb eines Zeitfensters (signPhotoUrl in
 * core/files.ts, höchstens etwa elf Minuten): bald laden, nicht merken.
 */
export interface OrgChartPerson {
  id: number;
  first_name: string;
  last_name: string;
  job_title: string | null;
  employee_type: EmployeeType;
  personnel_number: string | null;
  email: string | null;
  phone: string | null;
  hire_date: string | null;
  manager_id: number | null;
  parent_id: number | null;
  parent_source: OrgChartParentSource | null;
  department_id: number | null;
  department_name: string | null;
  team_id: number | null;
  team_name: string | null;
  location_id: number | null;
  location_name: string | null;
  photo_file_id: number | null;
  photo_thumb_file_id: number | null;
  photo_url: string | null;
}

/**
 * GET /api/org/chart/originals: signierte Links auf die Originale je Person
 * (Schlüssel: Personen-ID), nur für Personen mit Vorschaubild, befristet wie
 * photo_url. Das Organigramm der HR-Administration holt sie erst bei hohem
 * Zoom; das Portal erreicht die Route nicht.
 */
export interface OrgChartOriginalsResponse {
  originals: Record<number, string>;
}

export interface OrgChartResponse {
  /** Nur aktive Mitarbeitende, nach Nachname sortiert. */
  people: OrgChartPerson[];
  /** Alle Abteilungen, nach Name sortiert (stabile Farbzuordnung, auch ohne Personen). */
  departments: { id: number; name: string; parent_id: number | null; head_employee_id: number | null }[];
}

// ---------------------------------------------------------------------------
// Mitarbeiterliste: Spalten, Sortierung, Seniorität
// ---------------------------------------------------------------------------

/**
 * Betriebszugehörigkeit als Anzahl voller Monate seit Eintritt.
 * Angefangene Monate zählen nicht — „2 Jahre 1 Monat“ soll am Monatstag
 * umspringen, nicht schon Tage vorher.
 */
export function seniorityMonths(hireDate: string | null, today = new Date()): number | null {
  if (!hireDate) return null;
  const [y, m, d] = hireDate.split('-').map(Number);
  if (!y || !m || !d) return null;
  let months = (today.getFullYear() - y) * 12 + (today.getMonth() + 1 - m);
  if (today.getDate() < d) months -= 1; // Monatstag noch nicht erreicht
  return months < 0 ? 0 : months;
}

export type SeniorityFormat = 'monate' | 'jahre';

export const SENIORITY_FORMAT_LABELS: Record<SeniorityFormat, string> = {
  monate: 'In Monaten (z. B. 25 Monate)',
  jahre: 'In Jahren und Monaten (z. B. 2 Jahre 1 Monat)',
};

/** Betriebszugehörigkeit als deutscher Text. */
export function formatSeniority(
  hireDate: string | null,
  format: SeniorityFormat = 'jahre',
  today = new Date(),
): string {
  const months = seniorityMonths(hireDate, today);
  if (months === null) return '—';
  if (format === 'monate') return months === 1 ? '1 Monat' : `${months} Monate`;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const yearPart = years === 1 ? '1 Jahr' : `${years} Jahre`;
  const monthPart = rest === 1 ? '1 Monat' : `${rest} Monate`;
  if (years === 0) return monthPart;
  if (rest === 0) return yearPart;
  return `${yearPart} ${monthPart}`;
}

/**
 * Wählbare Spalten der Mitarbeiterliste. `fixed` bleibt immer sichtbar —
 * ohne Name und Personalnummer wäre eine Zeile nicht mehr zuzuordnen.
 */
export interface EmployeeColumnDef {
  id: string;
  label: string;
  fixed?: boolean;
  defaultVisible?: boolean;
  /** Sortierfeld des Servers, das ein Klick auf den Spaltenkopf setzt. */
  sort?: EmployeeSortField;
}

export const EMPLOYEE_LIST_COLUMNS: EmployeeColumnDef[] = [
  { id: 'name', label: 'Name', fixed: true, defaultVisible: true, sort: 'last_name' },
  { id: 'personnel_number', label: 'Personalnummer', fixed: true, defaultVisible: true, sort: 'personnel_number' },
  { id: 'employee_type', label: 'Typ', defaultVisible: true, sort: 'employee_type' },
  { id: 'department', label: 'Abteilung / Team', defaultVisible: true, sort: 'department' },
  { id: 'job_title', label: 'Titel', defaultVisible: true, sort: 'job_title' },
  { id: 'hire_date', label: 'Eintritt', defaultVisible: true, sort: 'hire_date' },
  { id: 'seniority', label: 'Betriebszugehörigkeit', sort: 'seniority' },
  { id: 'location', label: 'Standort', sort: 'location' },
  { id: 'status', label: 'Status', sort: 'status' },
  { id: 'email', label: 'E-Mail', sort: 'email' },
  { id: 'phone', label: 'Telefon', sort: 'phone' },
  { id: 'manager', label: 'Vorgesetzte:r', sort: 'manager' },
  { id: 'weekly_hours', label: 'Wochenstunden', sort: 'weekly_hours' },
  { id: 'annual_leave_days', label: 'Urlaubsanspruch', sort: 'annual_leave_days' },
  { id: 'exit_date', label: 'Austritt', sort: 'exit_date' },
  { id: 'nationality', label: 'Staatsangehörigkeit', sort: 'nationality' },
  { id: 'highest_degree', label: 'Höchster Abschluss', sort: 'highest_degree' },
  // Heute gültige Qualifikationen (Personalakte, Tab Qualifikationen); ohne Sortierung.
  { id: 'qualifications', label: 'Qualifikationen' },
];

export type EmployeeSortField =
  | 'last_name'
  | 'first_name'
  | 'personnel_number'
  | 'hire_date'
  | 'job_title'
  | 'department'
  | 'employee_type'
  | 'seniority'
  | 'location'
  | 'status'
  | 'email'
  | 'phone'
  | 'manager'
  | 'weekly_hours'
  | 'annual_leave_days'
  | 'exit_date'
  | 'nationality'
  | 'highest_degree';

export const EMPLOYEE_SORT_LABELS: Record<EmployeeSortField, string> = {
  last_name: 'Nachname',
  first_name: 'Vorname',
  personnel_number: 'Personalnummer',
  hire_date: 'Eintritt',
  job_title: 'Titel',
  department: 'Abteilung',
  employee_type: 'Typ',
  seniority: 'Betriebszugehörigkeit',
  location: 'Standort',
  status: 'Status',
  email: 'E-Mail',
  phone: 'Telefon',
  manager: 'Vorgesetzte:r',
  weekly_hours: 'Wochenstunden',
  annual_leave_days: 'Urlaubsanspruch',
  exit_date: 'Austritt',
  nationality: 'Staatsangehörigkeit',
  highest_degree: 'Höchster Abschluss',
};

// ===========================================================================
// Änderungsanträge zu den eigenen Stammdaten (Portal → Personalabteilung)
// ===========================================================================

/**
 * Ein Feld der Personalakte, das Mitarbeitende im Portal selbst zur Änderung
 * BEANTRAGEN dürfen — geändert wird es erst durch die Personalabteilung.
 *
 * Die Liste ist der einzige Ort, an dem diese Auswahl steht: Das Backend baut
 * daraus seine Zod-Prüfung UND die SET-Klausel des UPDATE, das Portal sein
 * Formular, die Personalabteilung ihre Gegenüberstellung. Ein Feld, das hier
 * nicht steht, ist damit weder beantragbar noch schreibbar — die Feldnamen
 * landen im SQL, eine zweite Liste wäre eine Einladung zum Auseinanderlaufen.
 */
export interface EmployeeSelfEditableField {
  /** Spaltenname in `employees`. Geht direkt ins SQL — nur aus dieser Liste. */
  field: string;
  label: string;
  group: 'adresse' | 'kontakt' | 'versicherung' | 'bank';
  input: 'text' | 'email' | 'tel' | 'zip' | 'iban' | 'bic' | 'kvnr';
  maxLength: number;
  /**
   * Der Klartext geht NIE ins Portal zurück (nur an die Personalabteilung).
   * Betrifft die Bankverbindung: Sie steht bewusst nicht in der
   * Profil-Projektion von `GET /api/me/profile`, und ein Antrag darf diese
   * Grenze nicht durch die Hintertür aufweichen.
   */
  confidential?: boolean;
  hint?: string;
}

export const EMPLOYEE_SELF_EDITABLE_FIELDS: readonly EmployeeSelfEditableField[] = [
  { field: 'private_street', label: 'Straße und Hausnummer', group: 'adresse', input: 'text', maxLength: 120 },
  { field: 'private_zip', label: 'Postleitzahl', group: 'adresse', input: 'zip', maxLength: 10 },
  { field: 'private_city', label: 'Ort', group: 'adresse', input: 'text', maxLength: 80 },
  { field: 'private_phone', label: 'Telefon (privat)', group: 'kontakt', input: 'tel', maxLength: 40 },
  { field: 'private_email', label: 'E-Mail (privat)', group: 'kontakt', input: 'email', maxLength: 120 },
  { field: 'health_insurance', label: 'Krankenkasse', group: 'versicherung', input: 'text', maxLength: 120 },
  {
    field: 'health_insurance_number',
    label: 'Krankenversicherungsnummer',
    group: 'versicherung',
    input: 'kvnr',
    maxLength: 10,
    hint: 'Steht auf der Gesundheitskarte: ein Buchstabe und neun Ziffern.',
  },
  {
    field: 'iban',
    label: 'IBAN',
    group: 'bank',
    input: 'iban',
    maxLength: 34,
    confidential: true,
    hint: 'Die hinterlegte Bankverbindung wird im Portal nicht angezeigt. Eine Änderung wirkt erst nach der Freigabe durch die Personalabteilung.',
  },
  { field: 'bic', label: 'BIC', group: 'bank', input: 'bic', maxLength: 11, confidential: true },
];

export const EMPLOYEE_SELF_EDITABLE_FIELD_NAMES: readonly string[] =
  EMPLOYEE_SELF_EDITABLE_FIELDS.map((f) => f.field);

export const EMPLOYEE_SELF_EDITABLE_GROUP_LABELS: Record<EmployeeSelfEditableField['group'], string> = {
  adresse: 'Privatanschrift',
  kontakt: 'Private Erreichbarkeit',
  versicherung: 'Versicherung',
  bank: 'Bankverbindung',
};

export function selfEditableField(field: string): EmployeeSelfEditableField | undefined {
  return EMPLOYEE_SELF_EDITABLE_FIELDS.find((f) => f.field === field);
}

/**
 * Vertraulichen Wert für die Anzeige kürzen: nur die letzten vier Zeichen
 * bleiben stehen. Für die IBAN reicht das, um einen Zahlendreher zu erkennen,
 * ohne die vollständige Kontonummer erneut über den Bildschirm zu schicken.
 */
export function maskConfidential(value: string | null | undefined): string | null {
  if (!value) return value ?? null;
  const clean = value.replace(/\s+/g, '');
  if (clean.length <= 4) return '•'.repeat(clean.length);
  return `${'•'.repeat(Math.min(clean.length - 4, 12))}${clean.slice(-4)}`;
}

export type EmployeeChangeRequestStatus = 'beantragt' | 'genehmigt' | 'abgelehnt' | 'zurueckgezogen';

export const EMPLOYEE_CHANGE_REQUEST_STATUS_LABELS: Record<EmployeeChangeRequestStatus, string> = {
  beantragt: 'Beantragt',
  genehmigt: 'Genehmigt',
  abgelehnt: 'Abgelehnt',
  zurueckgezogen: 'Zurückgezogen',
};

/** Eine beantragte Feldänderung. `old_value` ist der Stand bei Antragstellung. */
export interface EmployeeChangeRequestField {
  field: string;
  label: string;
  old_value: string | null;
  new_value: string | null;
  /** true, wenn old_value/new_value gekürzt sind (Bankverbindung im Portal). */
  masked?: boolean;
}

export interface EmployeeChangeRequest {
  id: number;
  employee_id: number;
  status: EmployeeChangeRequestStatus;
  /** Begründung der antragstellenden Person. */
  note: string | null;
  decided_at: string | null;
  /** Begründung der Entscheidung (bei Ablehnung Pflicht). */
  decision_note: string | null;
  created_at: string;
  fields: EmployeeChangeRequestField[];
}

/** Zusätzliche Felder für die Liste in der Personalabteilung. */
export interface EmployeeChangeRequestForHr extends EmployeeChangeRequest {
  first_name: string;
  last_name: string;
  personnel_number: string | null;
  requested_by_name: string | null;
  decided_by_name: string | null;
}
