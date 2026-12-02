// Qualifikationen und Arbeitsmittel in der Personalakte (Migrationen
// 122_employee_qualifications und 123_employee_equipment).
import { addDaysIso } from './common.js';

/** Qualifikation einer Person, z. B. Führerschein oder Ersthelferausbildung. */
export interface EmployeeQualification {
  id: number;
  employee_id: number;
  /** Art, z. B. "Führerschein" oder "Ersthelfer". */
  name: string;
  /** Genauer, z. B. Klassen "B, BE" oder der Aussteller. */
  detail: string | null;
  acquired_on: string | null;
  /** Gültig bis einschließlich; leer = unbefristet. */
  valid_until: string | null;
  /** Nachweis (Scan), in FILE_REFERENCES unter `personal`. */
  file_id: number | null;
  /** Dateiname des Nachweises (aus `files`), nur zur Anzeige. */
  file_name?: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Vorschläge für die Art im Formular. Eigene Namen sind erlaubt; schon
 * vergebene schlägt das Formular zusätzlich vor (GET
 * /api/employees/qualification-names), damit dieselbe Qualifikation überall
 * gleich heißt und sich in der Personalliste filtern lässt.
 */
export const QUALIFICATION_SUGGESTIONS: readonly string[] = [
  'Führerschein',
  'Ersthelfer',
  'Brandschutzhelfer',
  'Evakuierungshelfer',
  'Sicherheitsbeauftragter',
  'Gabelstaplerschein',
  'Hygieneschulung',
];

/** Tage vor Ablauf einer Qualifikation, ab denen Personalakte und Dashboard warnen. */
export const QUALIFICATION_WARN_DAYS = 90;

export type QualificationState = 'unbefristet' | 'gueltig' | 'laeuft_ab' | 'abgelaufen';

/** Stand einer Qualifikation am Tag `today`; gültig ist sie bis einschließlich `valid_until`. */
export function qualificationState(validUntil: string | null | undefined, today: string): QualificationState {
  if (!validUntil) return 'unbefristet';
  if (validUntil < today) return 'abgelaufen';
  if (validUntil <= addDaysIso(today, QUALIFICATION_WARN_DAYS)) return 'laeuft_ab';
  return 'gueltig';
}

/** Art eines Arbeitsmittels. Fest, damit Liste, Portal und Dashboard sie benennen können. */
export const EQUIPMENT_KINDS = [
  'firmenhandy',
  'laptop',
  'tablet',
  'pkw',
  'schluessel',
  'zugangskarte',
  'werkzeug',
  'sonstiges',
] as const;
export type EquipmentKind = (typeof EQUIPMENT_KINDS)[number];

export const EQUIPMENT_KIND_LABELS: Record<EquipmentKind, string> = {
  firmenhandy: 'Firmenhandy',
  laptop: 'Laptop',
  tablet: 'Tablet',
  pkw: 'Dienstwagen',
  schluessel: 'Schlüssel',
  zugangskarte: 'Zugangskarte',
  werkzeug: 'Werkzeug',
  sonstiges: 'Sonstiges',
};

/** Was die Kennung je Art meint (Platzhalter im Formular). */
export const EQUIPMENT_IDENTIFIER_HINTS: Record<EquipmentKind, string> = {
  firmenhandy: 'IMEI oder Rufnummer',
  laptop: 'Seriennummer oder Inventarnummer',
  tablet: 'Seriennummer oder Inventarnummer',
  pkw: 'Kennzeichen',
  schluessel: 'Schlüsselnummer',
  zugangskarte: 'Kartennummer',
  werkzeug: 'Inventarnummer',
  sonstiges: 'Inventarnummer',
};

/** Arbeitsmittel, das eine Person bekommen hat (Firmenhandy, Laptop, Dienstwagen ...). */
export interface EmployeeEquipment {
  id: number;
  employee_id: number;
  kind: EquipmentKind;
  /** Bezeichnung, z. B. "iPhone 15" oder "VW Golf". */
  label: string;
  /** Seriennummer, IMEI, Kennzeichen oder Inventarnummer. */
  identifier: string | null;
  issued_on: string | null;
  /** Rückgabe; leer = noch bei der Person. */
  returned_on: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * So viele Tage vor dem Austritt nennt das Dashboard Arbeitsmittel, die noch
 * nicht zurückgegeben sind (und danach, bis sie zurück sind).
 */
export const EQUIPMENT_RETURN_NOTICE_DAYS = 30;

/** Ist das Arbeitsmittel am Tag `today` noch bei der Person (keine oder eine künftige Rückgabe)? */
export function equipmentOutstanding(e: Pick<EmployeeEquipment, 'returned_on'>, today: string): boolean {
  return e.returned_on === null || e.returned_on > today;
}

/** Was das Portal von einer Qualifikation zeigt (ohne Notiz und Nachweis). */
export interface MeQualification {
  name: string;
  detail: string | null;
  acquired_on: string | null;
  valid_until: string | null;
}

/** Was das Portal von einem Arbeitsmittel zeigt (nur, was noch bei der Person ist; ohne Notiz). */
export interface MeEquipment {
  kind: EquipmentKind;
  label: string;
  identifier: string | null;
  issued_on: string | null;
}
