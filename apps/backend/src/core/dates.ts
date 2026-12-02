/** Datumshelfer — alle Datumswerte in DB und API sind ISO-Strings (YYYY-MM-DD). */

/**
 * Heutiges Datum in LOKALER Serverzeit (Serverzeit = Firmenzeit) — delegiert
 * an @ohrganize/shared; das Warum (UTC wäre nachts noch der Vortag) steht dort.
 */
export { todayIsoLocal as todayIso } from '@ohrganize/shared';

/** Tagesarithmetik: eine Fassung fuer Backend und Clients, Definition in @ohrganize/shared. */
export { addDaysIso } from '@ohrganize/shared';
import { addDaysIso } from '@ohrganize/shared';

export function isWeekend(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

/** Alle ISO-Daten von from bis to (einschließlich). */
export function eachDay(from: string, to: string): string[] {
  const days: string[] = [];
  for (let d = from; d <= to; d = addDaysIso(d, 1)) days.push(d);
  return days;
}

/**
 * Form UND Kalender: Date.parse allein nimmt '2026-02-31' an (rechnet auf den
 * 3. März weiter, gemessen unter Node 26), deshalb der Vergleich mit dem
 * zurückgerechneten Datum.
 */
export function isValidIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const ms = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === s;
}
