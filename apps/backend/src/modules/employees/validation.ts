import { z } from 'zod';
import {
  COUNTRY_CODES,
  COUNTRY_LABELS,
  DISABILITY_DEGREES,
  DOCUMENT_CATEGORIES,
  EMPLOYEE_RULE_FIELD_LABELS,
  HIGHEST_DEGREES,
  MAX_FURTHER_NATIONALITIES,
  NATIONALITY_CODES,
  RESIDENCE_PERMIT_TYPES,
  churchTaxOptionsFor,
  formatWeekdays,
  parseNationalities,
  parseWeekdays,
  settleNationalities,
  employeeTypeRulesFor,
  employeeTypesFor,
  isRegionOf,
  isValidKvnr,
  normalizeKvnr,
  regionCodesFor,
  residencePermitFields,
  taxClassesFor,
  type CountryCode,
  type EmployeeType,
  type NationalityCode,
} from '@ohrganize/shared';
import { VARIANT } from '@variant-manifest';
import { badRequest } from '../../core/errors.js';
import { isoDateString } from '../../core/validation.js';

// Kalenderprüfung inklusive (core/validation.ts) — ein Regex allein ließe
// '2026-02-31' durch, was in der Vertragsanlage bis zum 500er führt.
const isoDate = isoDateString;

/**
 * Kataloge des Variantenlandes statt fester Listen. Ein LEERER Katalog heisst
 * "gibt es in diesem Land nicht": Das Feld darf dann nur leer bleiben, sonst
 * landete ein deutsches Steuermerkmal in einer Schweizer Personalakte.
 */
const COUNTRY = VARIANT.country;

function enumOfCatalog<T extends string>(values: readonly T[]) {
  return values.length === 0
    ? z.null()
    : z.enum(values as unknown as [T, ...T[]]);
}

const employeeTypeEnum = enumOfCatalog(employeeTypesFor(COUNTRY));
const taxClassField = enumOfCatalog(taxClassesFor(COUNTRY)).nullish();
const churchTaxField = enumOfCatalog(churchTaxOptionsFor(COUNTRY)).nullish();

/** Land einer Anschrift (ISO-2, Katalog aus country.ts). */
const countryField = z
  .enum(COUNTRY_CODES as unknown as [CountryCode, ...CountryCode[]])
  .nullish();

const nullableString = z.string().trim().max(500).nullish();

/** Alle beschreibbaren Stammdatenfelder (snake_case wie in der DB). */
export const employeeBodySchema = z.object({
  first_name: z.string().trim().min(1, 'Vorname ist Pflicht'),
  last_name: z.string().trim().min(1, 'Nachname ist Pflicht'),
  // Freiwillig und als Text: Betriebe übernehmen sie aus der Lohnbuchhaltung
  // oder pflegen ein eigenes Schema, oft mit führenden Nullen oder Präfix
  // ("P-0042"). Als Zahl gespeichert ginge diese Form verloren.
  // Eindeutigkeit erzwingt ein partieller UNIQUE-Index (Migration 104).
  // Leer heisst „keine Personalnummer“ (NULL): Ein gespeichertes '' fiele
  // durch den Ersatz auf die Profil-ID in Exporten und Bescheinigungen.
  personnel_number: z
    .string()
    .trim()
    .max(40)
    .nullish()
    .transform((v) => (v === '' ? null : v)),
  email: nullableString,
  phone: nullableString,
  photo_file_id: z.number().int().positive().nullish(),
  // Vorschaubild zum Foto (quadratisch, im Client erzeugt, Migration 111):
  // Listen, Karten und Avatare zeigen es, das Original bleibt daneben. Gehoert
  // immer zum aktuellen Foto; die Regeln dazu in employeeRoutes.ts.
  photo_thumb_file_id: z.number().int().positive().nullish(),
  birth_date: isoDate.nullish(),
  private_street: nullableString,
  private_zip: nullableString,
  private_city: nullableString,
  // Land der Privatanschrift. Bewusst NICHT in
  // EMPLOYEE_SELF_EDITABLE_FIELDS: Das Portal-Formular kennt nur Textfelder,
  // ein Landeswechsel gehoert ausserdem zur Meldung und damit in die Hand
  // der Personalabteilung.
  private_country: countryField,
  private_phone: nullableString,
  private_email: nullableString,
  iban: nullableString,
  bic: nullableString,
  tax_id: nullableString,
  tax_class: taxClassField,
  church_tax: churchTaxField,
  child_allowances: z.number().min(0).max(20).multipleOf(0.5).nullish(),
  social_security_number: nullableString,
  health_insurance: nullableString,
  // Krankenversichertennummer (Gesundheitskarte, Migration 124): normalisiert
  // wie im Portal-Antrag, leer heisst NULL, sonst mit Pruefziffer.
  health_insurance_number: z
    .string()
    .transform(normalizeKvnr)
    .refine(
      (v) => v === '' || isValidKvnr(v),
      'Krankenversicherungsnummer ungültig: ein Buchstabe und neun Ziffern, die letzte ist eine Prüfziffer',
    )
    .transform((v) => (v === '' ? null : v))
    .nullish(),
  employee_type: employeeTypeEnum,
  status: z.enum(['aktiv', 'ausgeschieden']).default('aktiv'),
  job_title: nullableString,
  department_id: z.number().int().positive().nullish(),
  team_id: z.number().int().positive().nullish(),
  location_id: z.number().int().positive().nullish(),
  manager_id: z.number().int().positive().nullish(),
  hire_date: isoDate.nullish(),
  exit_date: isoDate.nullish(),
  weekly_hours: z.number().min(0).max(60).nullish(),
  annual_leave_days: z.number().min(0).max(100).nullish(),
  nationality: z.enum(NATIONALITY_CODES).nullish(),
  // Weitere Staatsangehoerigkeiten "TR,US" (shared/nationality.ts), Form wie
  // work_weekdays; settleNationalityFields ordnet sie.
  further_nationalities: z
    .string()
    .regex(
      new RegExp(`^[A-Z]{2}(,[A-Z]{2}){0,${MAX_FURTHER_NATIONALITIES - 1}}$`),
      `Weitere Staatsangehörigkeiten als Ländercodes, durch Komma getrennt (höchstens ${MAX_FURTHER_NATIONALITIES})`,
    )
    .refine(
      (value) => parseNationalities(value).every((code) => (NATIONALITY_CODES as readonly string[]).includes(code)),
      'Unbekannte Staatsangehörigkeit',
    )
    .nullish(),
  residence_permit: z.enum(RESIDENCE_PERMIT_TYPES).nullish(),
  residence_permit_until: isoDate.nullish(),
  highest_degree: z.enum(HIGHEST_DEGREES).nullish(),
  degree_field: nullableString,
  // Arbeitswoche (shared/workSchedule.ts): feste Tage "1,2,4" oder nur die
  // Zahl; settleWorkSchedule gleicht beides an.
  work_weekdays: z
    .string()
    .regex(/^[1-7](,[1-7]){0,6}$/, 'Wochentage als Liste von 1 (Montag) bis 7 (Sonntag)')
    .nullish(),
  work_days_per_week: z.number().min(0.5).max(7).multipleOf(0.5).nullish(),
  // Home-Office-Tage als Muster (shared/homeOffice.ts), Form wie work_weekdays.
  home_office_weekdays: z
    .string()
    .regex(/^[1-7](,[1-7]){0,6}$/, 'Wochentage als Liste von 1 (Montag) bis 7 (Sonntag)')
    .nullish(),
  // Schwerbehinderung: nur mit dem Recht 'schwerbehinderung' (disability.ts).
  disability_degree: z
    .number()
    .int()
    .refine((n) => (DISABILITY_DEGREES as readonly number[]).includes(n), 'Grad der Behinderung in Zehnerstufen von 20 bis 100')
    .nullish(),
  disability_equal: z.union([z.literal(0), z.literal(1)]).optional(),
  disability_valid_until: isoDate.nullish(),
  disability_note: nullableString,
  // Leitungsebene (C-Level): setzen und entfernen nur mit "Leitungsebene:
  // Bearbeiten" (employeeRoutes.ts, core/executiveGate.ts).
  executive: z.union([z.literal(0), z.literal(1)]).optional(),
});

/**
 * Arbeitswoche vereinheitlichen: Feste Tage werden sortiert und bestimmen die
 * Zahl je Woche; wer die festen Tage entfernt und eine Zahl schickt, arbeitet
 * flexibel. Aufgerufen nach dem Parsen von POST und PATCH. Beim PATCH mit
 * dem Bestand (`existing`): Kommt nur die Zahl und passt sie nicht zu den
 * bestehenden festen Tagen (oder kommt nur eine leere Zahl), fallen die
 * festen Tage weg, sonst stuenden Tage und Zahl im Widerspruch.
 */
export function settleWorkSchedule(
  body: {
    work_weekdays?: string | null;
    work_days_per_week?: number | null;
    home_office_weekdays?: string | null;
  },
  existing?: { work_weekdays?: unknown },
): void {
  if (body.home_office_weekdays) {
    const office = parseWeekdays(body.home_office_weekdays);
    body.home_office_weekdays = office ? formatWeekdays(office) : null;
  }
  if (existing && body.work_weekdays === undefined && body.work_days_per_week !== undefined) {
    const fixed = parseWeekdays(typeof existing.work_weekdays === 'string' ? existing.work_weekdays : null);
    if (fixed && fixed.length !== body.work_days_per_week) body.work_weekdays = null;
  }
  if (body.work_weekdays === undefined || body.work_weekdays === null) return;
  const days = parseWeekdays(body.work_weekdays);
  body.work_weekdays = days ? formatWeekdays(days) : null;
  body.work_days_per_week = days ? days.length : (body.work_days_per_week ?? null);
}

/**
 * Staatsangehoerigkeiten in die gespeicherte Form bringen (shared
 * settleNationalities): ohne Doppel, ohne die erste unter den weiteren,
 * weitere sortiert, und ohne erste rueckt die erste weitere nach. Danach der
 * Aufenthaltstitel: Bringt eine der Staatsangehoerigkeiten Freizuegigkeit,
 * wird er geleert (residencePermitFields), wie im Formular; sonst warnten Dashboard
 * und Aktenkopf weiter vor seinem Ablauf. Ohne erfasste Staatsangehoerigkeit
 * bleibt er, wie er kommt: Unbekannt heisst nicht frei.
 * Aufgerufen nach dem Parsen von POST und PATCH, beim PATCH nur, wenn eines
 * der vier Felder kommt, mit dem Bestand fuer die anderen. Gesetzt wird nur,
 * was kam oder sich dadurch aendert, damit das Protokoll keine unveraenderten
 * Felder nennt.
 */
export function settleNationalityFields(
  body: {
    nationality?: NationalityCode | null;
    further_nationalities?: string | null;
    residence_permit?: string | null;
    residence_permit_until?: string | null;
  },
  existing?: {
    nationality?: unknown;
    further_nationalities?: unknown;
    residence_permit?: unknown;
    residence_permit_until?: unknown;
  },
): void {
  const stored = (value: unknown) => (typeof value === 'string' ? value : null);
  let nationality = body.nationality !== undefined ? body.nationality : stored(existing?.nationality);
  let further = body.further_nationalities !== undefined ? body.further_nationalities : stored(existing?.further_nationalities);
  if (body.nationality !== undefined || body.further_nationalities !== undefined) {
    const settled = settleNationalities(nationality, further);
    if (body.nationality !== undefined || settled.nationality !== nationality) {
      body.nationality = settled.nationality as NationalityCode | null;
    }
    if (body.further_nationalities !== undefined || settled.further_nationalities !== further) {
      body.further_nationalities = settled.further_nationalities;
    }
    nationality = settled.nationality as NationalityCode | null;
    further = settled.further_nationalities;
  } else if (body.residence_permit === undefined && body.residence_permit_until === undefined) {
    return;
  }
  // Dieselbe Feldregel wie im Formular (shared residencePermitFields); gesetzt
  // wird nur, was kam oder sich dadurch aendert.
  const current = {
    residence_permit: body.residence_permit !== undefined ? body.residence_permit : stored(existing?.residence_permit),
    residence_permit_until:
      body.residence_permit_until !== undefined ? body.residence_permit_until : stored(existing?.residence_permit_until),
  };
  const target = residencePermitFields(nationality, further, current.residence_permit, current.residence_permit_until);
  for (const key of ['residence_permit', 'residence_permit_until'] as const) {
    if (body[key] !== undefined || target[key] !== current[key]) body[key] = target[key];
  }
}

export const employeePatchSchema = employeeBodySchema.partial();

export type EmployeeBody = z.infer<typeof employeeBodySchema>;

/** Spalten, die per PATCH/POST geschrieben werden dürfen (Reihenfolge egal). */
export const EMPLOYEE_COLUMNS = Object.keys(employeeBodySchema.shape) as (keyof EmployeeBody)[];

/**
 * Serverseitige Prüfung der typabhängigen Pflichtfelder (Regeln:
 * EMPLOYEE_TYPE_RULES aus @ohrganize/shared — gespiegelt im Frontend).
 * Erwartet den VOLLSTÄNDIG gemergten Datensatz (bei PATCH: Bestand + Änderung).
 */
export function assertTypeRules(employee: Record<string, unknown>): void {
  const type = employee.employee_type as EmployeeType;
  const rule = employeeTypeRulesFor(COUNTRY)[type];
  if (!rule) throw badRequest(`Unbekannter Mitarbeitertyp: ${String(type)}`);

  const missing = rule.required.filter((field) => {
    const value = employee[field];
    return value === null || value === undefined || value === '';
  });
  if (missing.length > 0) {
    throw badRequest(
      `Für den Typ „${type}“ sind Pflichtangaben unvollständig: ${missing
        .map((f) => EMPLOYEE_RULE_FIELD_LABELS[f])
        .join(', ')}`,
      { missing_fields: missing },
    );
  }

  assertWeeklyHoursWithinRule(employee);
}

/**
 * Nur die Stundenobergrenze der Beschaeftigungsart (Teil von assertTypeRules).
 * Einzeln nutzbar, wo nur die Stunden neu gesetzt werden (Vertragsspiegelung).
 */
export function assertWeeklyHoursWithinRule(employee: Record<string, unknown>): void {
  const type = employee.employee_type as EmployeeType;
  const rule = employeeTypeRulesFor(COUNTRY)[type];
  if (!rule) return;
  const hours = employee.weekly_hours;
  if (
    rule.maxWeeklyHours !== undefined &&
    typeof hours === 'number' &&
    hours > rule.maxWeeklyHours
  ) {
    throw badRequest(
      `Für den Typ „${type}“ sind maximal ${rule.maxWeeklyHours} Wochenstunden zulässig`,
      { field: 'weekly_hours', max: rule.maxWeeklyHours },
    );
  }
}

/**
 * Reihenfolge-Prüfung Eintritt/Austritt — bewusst NICHT Teil von
 * assertTypeRules: Die läuft auf dem gemergten Datensatz auch bei Änderungen,
 * die die Datumsfelder gar nicht anfassen (z. B. ein Telefonnummer-Patch),
 * und würde Bestandszeilen mit Altlast (exit < hire) für jede unbeteiligte
 * Änderung sperren — in der Massenbearbeitung bräche eine einzige
 * Altlast-Zeile den ganzen Batch. Deshalb nur aufrufen, wenn der
 * Schreibvorgang hire_date oder exit_date tatsächlich setzt; erwartet dann
 * den vollständig gemergten Datensatz (bei PATCH: Bestand + Änderung), damit
 * die Regel auch greift, wenn nur eines der beiden Daten geändert wird.
 * Ein Datensatz mit Austritt vor Eintritt fällt sonst still aus jeder
 * Anspruchs- und Abrechnungslogik.
 */
export function assertExitNotBeforeHire(employee: Record<string, unknown>): void {
  const hire = employee.hire_date;
  const exit = employee.exit_date;
  if (typeof hire === 'string' && typeof exit === 'string' && hire && exit && exit < hire) {
    throw badRequest('Das Austrittsdatum darf nicht vor dem Eintrittsdatum liegen', {
      field: 'exit_date',
    });
  }
}

// ---------------------------------------------------------------------------
// Verträge
// ---------------------------------------------------------------------------

export const contractBodySchema = z.object({
  contract_type: z.enum(['unbefristet', 'befristet', 'ausbildung', 'werkvertrag', 'praktikum']),
  // Beschaeftigungsart dieser Version; geprueft gegen den Katalog des Landes
  // wie employee_type der Stammdaten (employeeTypeEnum).
  employee_type: employeeTypeEnum.nullish(),
  valid_from: isoDate,
  valid_to: isoDate.nullish(),
  probation_end: isoDate.nullish(),
  notice_period_weeks: z.number().int().min(0).max(104).nullish(),
  weekly_hours: z.number().min(0).max(60).nullish(),
  annual_leave_days: z.number().min(0).max(100).nullish(),
  // Arbeitswoche dieser Version (Form wie in den Stammdaten, settleWorkSchedule):
  // Der Urlaubsanspruch rechnet je Zeitabschnitt mit ihr.
  work_weekdays: z
    .string()
    .regex(/^[1-7](,[1-7]){0,6}$/, 'Wochentage als Liste von 1 (Montag) bis 7 (Sonntag)')
    .nullish(),
  work_days_per_week: z.number().min(0.5).max(7).multipleOf(0.5).nullish(),
  fixed_term_reason: nullableString,
  document_file_id: z.number().int().positive().nullish(),
  note: nullableString,
});

export const contractPatchSchema = contractBodySchema.partial();

export type ContractBody = z.infer<typeof contractBodySchema>;

// ---------------------------------------------------------------------------
// Organisation
// ---------------------------------------------------------------------------

export const departmentBodySchema = z.object({
  name: z.string().trim().min(1, 'Name ist Pflicht'),
  parent_id: z.number().int().positive().nullish(),
  head_employee_id: z.number().int().positive().nullish(),
});

export const teamBodySchema = z.object({
  name: z.string().trim().min(1, 'Name ist Pflicht'),
  department_id: z.number().int().positive().nullish(),
  lead_employee_id: z.number().int().positive().nullish(),
});

/**
 * Standort. `country` traegt das Land des Standorts (Vorgabe: Land der
 * Variante), `bundesland` den Regionscode DIESES Landes. Beides steuert die
 * Feiertagsberechnung der zugeordneten Mitarbeitenden, deshalb wird die
 * Region gegen den Katalog des gewaehlten Landes geprueft und nicht gegen
 * eine feste Liste.
 *
 * Die Pruefung steht als eigene Funktion daneben und nicht als `superRefine`
 * im Schema: Beim PATCH kann das Land im Rumpf fehlen und muss aus dem
 * Bestand kommen, und ein `superRefine` machte aus dem Schema ein
 * ZodEffects, auf dem es kein `.partial()` gibt.
 */
export const locationBodySchema = z.object({
  name: z.string().trim().min(1, 'Name ist Pflicht'),
  street: nullableString,
  zip: nullableString,
  city: nullableString,
  country: z.enum(COUNTRY_CODES as unknown as [CountryCode, ...CountryCode[]]).default(COUNTRY),
  bundesland: z.string(),
});

export const locationPatchSchema = locationBodySchema.partial();

/** Passt der Regionscode zum Land des Standorts? Sonst 400. */
export function assertLocationRegion(country: CountryCode, bundesland: string): void {
  if (isRegionOf(country, bundesland)) return;
  const codes = regionCodesFor(country);
  throw badRequest(
    codes.length === 0
      ? `Für ${COUNTRY_LABELS[country]} sind keine Regionen hinterlegt; das Feld bleibt leer.`
      : `Unbekannte Region für ${COUNTRY_LABELS[country]}: ${bundesland}`,
    { field: 'bundesland' },
  );
}

// ---------------------------------------------------------------------------
// Dokumente
// ---------------------------------------------------------------------------

export const documentCategorySchema = z.enum(DOCUMENT_CATEGORIES);

export const documentBodySchema = z.object({
  employee_id: z.number().int().positive().nullish(),
  file_id: z.number().int().positive(),
  category: documentCategorySchema,
  title: z.string().trim().min(1, 'Titel ist Pflicht').max(300),
  note: nullableString,
  expiry_date: isoDate.nullish(),
  reminder_days: z.number().int().min(0).max(730).default(30),
  supersedes_id: z.number().int().positive().nullish(),
  visibility: z.enum(['portal', 'hr']).default('portal'),
});

export const documentPatchSchema = documentBodySchema.omit({ supersedes_id: true }).partial();

// ---------------------------------------------------------------------------
// Massenbearbeitung
// ---------------------------------------------------------------------------

export const bulkBodySchema = z.object({
  ids: z.array(z.number().int().positive()).min(1, 'Mindestens eine ID erforderlich'),
  set: z
    .object({
      department_id: z.number().int().positive().nullable().optional(),
      team_id: z.number().int().positive().nullable().optional(),
      location_id: z.number().int().positive().nullable().optional(),
      manager_id: z.number().int().positive().nullable().optional(),
      status: z.enum(['aktiv', 'ausgeschieden']).optional(),
      weekly_hours: z.number().min(0).max(60).nullable().optional(),
      annual_leave_days: z.number().min(0).max(100).nullable().optional(),
    })
    .strict(),
});
