/**
 * Prueft Arbeitswoche (workSchedule.ts) und Urlaubsanspruch nach BUrlG
 * (leaveEntitlement.ts) aus @ohrganize/shared: Mindesturlaub je Arbeitstage,
 * Wartezeit und Zwoelftelung nach § 5 BUrlG samt Rundung, vertraglicher
 * Mehrurlaub, Zusatzurlaub bei Schwerbehinderung, flexible Woche.
 *
 * Aufruf: tsx src/test/leaveEntitlementTest.ts (Teil von npm test)
 */
import {
  entitlementDaysPerWeek,
  homeOfficeExceptionFor,
  homeOfficeOn,
  entitlementPartLabels,
  entitlementPeriodNote,
  entitlementProrationNote,
  flexibleDays,
  fullMonthsBetween,
  isScheduledDay,
  leaveEntitlementFor,
  leaveEntitlementForPeriods,
  maskDisabilityEntitlement,
  parseWeekdays,
  statutoryLeaveDays,
  workScheduleOf,
  worksWeekendDay,
  type EntitlementInput,
} from '@ohrganize/shared';

let failures = 0;
function check(label: string, ok: boolean, extra?: unknown) {
  if (!ok) {
    failures++;
    console.log(`FEHLER ${label}${extra === undefined ? '' : ` ${JSON.stringify(extra)}`}`);
  }
}

// --- Arbeitswoche ---------------------------------------------------------
check('Wochentage gelesen und sortiert', JSON.stringify(parseWeekdays('4,1,2,2,9')) === '[1,2,4]');
check('leer ist keine feste Woche', parseWeekdays('') === null && parseWeekdays(null) === null);
check('feste Tage bestimmen die Zahl', workScheduleOf({ work_weekdays: '1,3,5', work_days_per_week: 2 }).daysPerWeek === 3);
check('flexibel', JSON.stringify(workScheduleOf({ work_days_per_week: 3 })) === '{"daysPerWeek":3,"weekdays":null}');
check('ohne Angabe Mo bis Fr', workScheduleOf({}).weekdays?.join() === '1,2,3,4,5');
check('Samstag als fester Arbeitstag', isScheduledDay({ daysPerWeek: 1, weekdays: [6] }, '2026-11-07'));
check('Montag nicht bei Di bis Do', !isScheduledDay({ daysPerWeek: 3, weekdays: [2, 3, 4] }, '2026-11-02'));
// Wochenende als Arbeitstag (AU-Frist): 19.09.2026 ist ein Samstag.
check('Wochenende: Samstag als fester Tag', worksWeekendDay({ daysPerWeek: 5, weekdays: [2, 3, 4, 5, 6] }, '2026-09-19'));
check('Wochenende: Sonntag kein fester Tag', !worksWeekendDay({ daysPerWeek: 5, weekdays: [2, 3, 4, 5, 6] }, '2026-09-20'));
check('Wochenende: flexibel fuenf Tage ohne Samstag', !worksWeekendDay({ daysPerWeek: 5, weekdays: null }, '2026-09-19'));
check('Wochenende: flexibel sechs Tage mit Samstag', worksWeekendDay({ daysPerWeek: 6, weekdays: null }, '2026-09-19'));
check('Wochenende: flexibel sechs Tage ohne Sonntag', !worksWeekendDay({ daysPerWeek: 6, weekdays: null }, '2026-09-20'));
check('Wochenende: flexibel sieben Tage mit Sonntag', worksWeekendDay({ daysPerWeek: 7, weekdays: null }, '2026-09-20'));
check('Wochenende: Freitag ist keine Ausnahme', !worksWeekendDay({ daysPerWeek: 5, weekdays: [1, 2, 3, 4, 5] }, '2026-09-18'));
check('flexibel: Woche bei drei Tagen', flexibleDays(5, 3) === 3);
check('flexibel: zwei Wochen', flexibleDays(10, 3) === 6);
check('flexibel: einzelner Tag zaehlt voll', flexibleDays(1, 3) === 1);
check('flexibel: halber Tag bleibt halb', flexibleDays(0.5, 3) === 0.5);
check('flexibel: zwei Werktage mindestens einer', flexibleDays(2, 2) === 1);
check('flexibel: nie mehr als Werktage', flexibleDays(3, 7) === 3);

// --- Mindesturlaub --------------------------------------------------------
check('§ 3: fuenf Tage = 20', statutoryLeaveDays(5) === 20);
check('§ 3: drei Tage = 12', statutoryLeaveDays(3) === 12);
check('§ 3: sechs Tage = 24', statutoryLeaveDays(6) === 24);
check('§ 3: zweieinhalb Tage = 10', statutoryLeaveDays(2.5) === 10);

check('volle Monate ganzes Jahr', fullMonthsBetween('2026-01-01', '2026-12-31') === 12);
check('volle Monate ab 15.07.', fullMonthsBetween('2026-07-15', '2026-12-31') === 5);
check('volle Monate ab 01.07.', fullMonthsBetween('2026-07-01', '2026-12-31') === 6);
check('volle Monate bis 15.10.', fullMonthsBetween('2026-01-01', '2026-10-15') === 9);

const base: EntitlementInput = { hire_date: '2020-01-01', exit_date: null, annual_leave_days: 30, days_per_week: 5 };
const full = leaveEntitlementFor(base, 2026);
check('ganzes Jahr: 20 + 10', full.statutory === 20 && full.contractual === 10 && full.total === 30 && !full.prorated, full);

// Beispiel des Kunden: Eintritt im Juli, 32 Tage vertraglich.
const julyFirst = leaveEntitlementFor({ ...base, hire_date: '2026-07-01', annual_leave_days: 32 }, 2026);
check(
  'Eintritt 01.07.: Wartezeit am 31.12. erfuellt, gesetzlich voll, vertraglich 6/12',
  julyFirst.statutory === 20 && julyFirst.contractual === 6 && julyFirst.total === 26,
  julyFirst,
);
const julySecond = leaveEntitlementFor({ ...base, hire_date: '2026-07-02', annual_leave_days: 32 }, 2026);
check(
  'Eintritt 02.07.: Teilurlaub 5/12 von 20 = 8,33, vertraglich 5/12 von 12 = 5',
  julySecond.statutory === 8.33 && julySecond.contractual === 5 && julySecond.total === 13.33,
  julySecond,
);
const augFirst = leaveEntitlementFor({ ...base, hire_date: '2026-08-01', annual_leave_days: 20 }, 2026);
check('Eintritt 01.08.: 5/12 von 20 = 8,33 bleibt stehen', augFirst.statutory === 8.33 && augFirst.total === 8.33, augFirst);
const septFirst = leaveEntitlementFor({ ...base, hire_date: '2026-09-01', annual_leave_days: 20 }, 2026);
check('Eintritt 01.09.: 4/12 von 20 = 6,67 wird 7', septFirst.statutory === 7, septFirst);
const followYear = leaveEntitlementFor({ ...base, hire_date: '2026-09-01' }, 2027);
check('Folgejahr nach spaetem Eintritt: voll', followYear.total === 30 && !followYear.prorated, followYear);

const exitMarch = leaveEntitlementFor({ ...base, exit_date: '2026-03-31' }, 2026);
check('Austritt 31.03. nach Wartezeit: erste Jahreshaelfte, 3/12', exitMarch.statutory === 5 && exitMarch.contractual === 2.5, exitMarch);
const exitAugust = leaveEntitlementFor({ ...base, exit_date: '2026-08-31' }, 2026);
check(
  'Austritt 31.08. nach Wartezeit: gesetzlich voll, vertraglich 8/12',
  exitAugust.statutory === 20 && exitAugust.contractual === 6.5,
  exitAugust,
);
const shortStay = leaveEntitlementFor({ ...base, hire_date: '2026-02-01', exit_date: '2026-05-31' }, 2026);
check('vor erfuellter Wartezeit ausgeschieden: 4/12', shortStay.statutory === 7 && shortStay.months === 4, shortStay);

const threeDays = leaveEntitlementFor({ ...base, days_per_week: 3, annual_leave_days: 18 }, 2026);
check('drei Tage: 12 gesetzlich + 6 vertraglich', threeDays.statutory === 12 && threeDays.contractual === 6, threeDays);
const belowMinimum = leaveEntitlementFor({ ...base, annual_leave_days: 15 }, 2026);
check('Eintrag unter dem Minimum: Minimum gilt', belowMinimum.total === 20 && belowMinimum.contractual === 0, belowMinimum);
const noValue = leaveEntitlementFor({ ...base, annual_leave_days: null }, 2026);
check('ohne Eintrag: Minimum', noValue.total === 20, noValue);

const unknown = leaveEntitlementFor({ ...base, days_per_week: null, hire_date: '2026-07-02' }, 2026);
check(
  'Arbeitswoche unbekannt: alles vertraglich, gezwoelftelt wie frueher (5/12 von 30 = 12,5)',
  !unknown.statutory_known && unknown.statutory === 0 && unknown.total === 12.5,
  unknown,
);

const disabled = leaveEntitlementFor({ ...base, disability_degree: 50 }, 2026);
check('GdB 50: fuenf Tage Zusatzurlaub', disabled.disability === 5 && disabled.total === 35, disabled);
const disabledThree = leaveEntitlementFor({ ...base, days_per_week: 3, annual_leave_days: 12, disability_degree: 80 }, 2026);
check('GdB 80 bei drei Tagen: drei Tage', disabledThree.disability === 3, disabledThree);
const equal = leaveEntitlementFor({ ...base, disability_degree: 40, disability_equal: true }, 2026);
check('Gleichstellung: kein Zusatzurlaub', equal.disability === 0, equal);
const disabledLate = leaveEntitlementFor({ ...base, hire_date: '2026-10-01', disability_degree: 60 }, 2026);
check('Zusatzurlaub unterjaehrig: 3/12 von 5 = 1,25', disabledLate.disability === 1.25, disabledLate);
const disabledUnknown = leaveEntitlementFor({ ...base, days_per_week: null, annual_leave_days: 0, disability_degree: 50 }, 2026);
check(
  'Zusatzurlaub ohne bekannte Woche (freie Mitarbeit, Teilzeit ohne Angabe): keiner',
  disabledUnknown.disability === 0 && disabledUnknown.total === 0,
  disabledUnknown,
);

check('vor dem Eintritt: nichts', leaveEntitlementFor({ ...base, hire_date: '2027-03-01' }, 2026).total === 0);
check('nach dem Austritt: nichts', leaveEntitlementFor({ ...base, exit_date: '2025-12-31' }, 2026).total === 0);

check('Vollzeit ohne Angabe: fuenf Tage', entitlementDaysPerWeek({ employee_type: 'vollzeit' }) === 5);
check('Teilzeit ohne Angabe: unbekannt', entitlementDaysPerWeek({ employee_type: 'teilzeit' }) === null);
check('Teilzeit mit festen Tagen', entitlementDaysPerWeek({ employee_type: 'teilzeit', work_weekdays: '1,2' }) === 2);
check('Freie Mitarbeit: kein Anspruch', entitlementDaysPerWeek({ employee_type: 'freiberufler', work_days_per_week: 5 }) === null);

// --- Home Office (homeOffice.ts) ------------------------------------------
// 02.11.2026 ist ein Montag, 03.11. ein Dienstag.
const noExceptions = new Map<string, 'buero' | 'homeoffice'>();
check('Muster Mo: Home Office', homeOfficeOn('1,3', noExceptions, '2026-11-02'));
check('Muster Mo: Dienstag nicht', !homeOfficeOn('1,3', noExceptions, '2026-11-03'));
check('Buerotag schlaegt Muster', !homeOfficeOn('1,3', new Map([['2026-11-02', 'buero' as const]]), '2026-11-02'));
check('Zusatztag schlaegt Muster', homeOfficeOn('1,3', new Map([['2026-11-03', 'homeoffice' as const]]), '2026-11-03'));
check('ohne Muster kein Home Office', !homeOfficeOn(null, noExceptions, '2026-11-02'));
check('Klick auf Muster-Tag legt Buerotag an', homeOfficeExceptionFor('1', '2026-11-02', false) === 'buero');
check('Rueckkehr zum Muster entfernt die Ausnahme', homeOfficeExceptionFor('1', '2026-11-02', true) === null);
check('Zusaetzlicher Tag', homeOfficeExceptionFor('1', '2026-11-03', true) === 'homeoffice');

const fmt = (n: number) => n.toLocaleString('de-DE');
check('Teile benannt', entitlementPartLabels(julyFirst, fmt).join(' + ') === 'gesetzlich 20 + vertraglich 6', entitlementPartLabels(julyFirst, fmt));
check('anteilig benannt', entitlementProrationNote(julyFirst, fmt) === 'anteilig, 6 von 12 Monaten (ganzes Jahr 32)', entitlementProrationNote(julyFirst, fmt));
check('ganzes Jahr ohne Hinweis', entitlementProrationNote(full, fmt) === null);
check('Zusatzurlaub benannt', entitlementPartLabels(disabled, fmt).join(' + ') === 'gesetzlich 20 + vertraglich 10 + Zusatzurlaub 5');
check('Zusatzurlaub ohne Recht im vertraglichen Teil', entitlementPartLabels(disabled, fmt, false).join(' + ') === 'gesetzlich 20 + vertraglich 15');
check('unbekannte Woche nur vertraglich', entitlementPartLabels(unknown, fmt).join() === 'vertraglich 12,5', entitlementPartLabels(unknown, fmt));

// Zeitabschnitte (Vertragsversionen): Wechsel von Vollzeit (5 Tage, 30
// Urlaubstage) auf Teilzeit (3 Tage, 18) zum 01.10.: 9/12 und 3/12.
{
  const person = { hire_date: '2020-01-01', exit_date: null };
  const changeOctober = leaveEntitlementForPeriods(
    person,
    [
      { from: '2026-01-01', to: '2026-09-30', annual_leave_days: 30, days_per_week: 5 },
      { from: '2026-10-01', to: '2026-12-31', annual_leave_days: 18, days_per_week: 3 },
    ],
    2026,
  );
  check(
    'Abschnitte: 30 x 9/12 + 18 x 3/12 = 27 (gesetzlich 18, vertraglich 9)',
    changeOctober.total === 27 && changeOctober.statutory === 18 && changeOctober.contractual === 9 && changeOctober.periods?.length === 2,
    changeOctober,
  );
  check(
    'Abschnitte: Beitrag je Abschnitt 22,5 und 4,5',
    changeOctober.periods?.[0].total === 22.5 && changeOctober.periods?.[1].total === 4.5,
    changeOctober.periods,
  );
  const periodNote = entitlementPeriodNote(changeOctober, fmt);
  check(
    'Abschnitte: Hinweis im Saldo',
    periodNote ===
      'je Zeitraum: 22,5 bis 30.09.2026 (5 Tage je Woche, 30 Urlaubstage) + 4,5 ab 01.10.2026 (3 Tage je Woche, 18 Urlaubstage)',
    periodNote,
  );
  const one =leaveEntitlementForPeriods(person, [{ from: '2026-01-01', to: '2026-12-31', annual_leave_days: 30, days_per_week: 5 }], 2026);
  const plain = leaveEntitlementFor({ ...person, annual_leave_days: 30, days_per_week: 5 }, 2026);
  check('Abschnitte: ein Abschnitt rechnet wie bisher, ohne periods', JSON.stringify(one) === JSON.stringify(plain), one);
  // Abschnitte ausserhalb des Jahres und der Beschaeftigung zaehlen nicht.
  const lateHire = leaveEntitlementForPeriods(
    { hire_date: '2026-07-01', exit_date: null },
    [
      { from: '2025-01-01', to: '2026-06-30', annual_leave_days: 40, days_per_week: 5 },
      { from: '2026-07-01', to: '2026-12-31', annual_leave_days: 32, days_per_week: 5 },
    ],
    2026,
  );
  check(
    'Abschnitte: nur die Beschaeftigungszeit zaehlt (Eintritt 01.07., wie ohne Abschnitte)',
    lateHire.total === leaveEntitlementFor({ ...base, hire_date: '2026-07-01', annual_leave_days: 32 }, 2026).total,
    lateHire,
  );
  // Eine Version, die nur Stunden aendert: gleiche Woche, gleicher Urlaub, ein Abschnitt.
  const sameValues = leaveEntitlementForPeriods(
    person,
    [
      { from: '2026-01-01', to: '2026-06-30', annual_leave_days: 30, days_per_week: 5 },
      { from: '2026-07-01', to: '2026-12-31', annual_leave_days: 30, days_per_week: 5 },
    ],
    2026,
  );
  check('Abschnitte: gleiche Nachbarn sind ein Abschnitt, ohne periods', sameValues.periods === undefined && sameValues.total === 30, sameValues);
  // Krummer Wechsel (15.10.): Die Beitraege ergeben genau den Anspruch.
  const midMonth = leaveEntitlementForPeriods(
    person,
    [
      { from: '2026-01-01', to: '2026-10-14', annual_leave_days: 30, days_per_week: 5 },
      { from: '2026-10-15', to: '2026-12-31', annual_leave_days: 18, days_per_week: 3 },
    ],
    2026,
  );
  const partSum = Math.round((midMonth.periods ?? []).reduce((s, p) => s + p.total, 0) * 100) / 100;
  check('Abschnitte: Beitraege ergeben den Anspruch', partSum === midMonth.total, { partSum, midMonth });
  // Wechsel in freie Mitarbeit (kein Anspruch): Der Abschnitt traegt genau 0
  // bei, den Rundungsrest traegt der groesste (nachgestellt: sonst -0,01).
  const toFreelance = leaveEntitlementForPeriods(
    person,
    [
      { from: '2026-01-01', to: '2026-07-09', annual_leave_days: 30, days_per_week: 5 },
      { from: '2026-07-10', to: '2026-12-31', annual_leave_days: 0, days_per_week: null },
    ],
    2026,
  );
  const freelanceSum = Math.round((toFreelance.periods ?? []).reduce((s, p) => s + p.total, 0) * 100) / 100;
  check(
    'Abschnitte: Abschnitt ohne Anspruch bleibt 0, Summe stimmt',
    toFreelance.periods?.[1].total === 0 && freelanceSum === toFreelance.total,
    toFreelance.periods,
  );
  // Ohne Recht "Schwerbehinderung": Abschnitte bleiben, aber ohne Urlaubstage,
  // und das fuer jede Person (sonst verriete der Unterschied den Grad);
  // Zusatzurlaub ungenannt im vertraglichen Teil, gerundet.
  const withExtra = leaveEntitlementForPeriods(
    { ...person, disability_degree: 50 },
    [
      { from: '2026-01-01', to: '2026-09-30', annual_leave_days: 30, days_per_week: 5 },
      { from: '2026-10-01', to: '2026-12-31', annual_leave_days: 18, days_per_week: 3 },
    ],
    2026,
  );
  const masked = maskDisabilityEntitlement(withExtra);
  const twoDecimals = (n: number) => Math.round(n * 100) / 100 === n;
  const totalsOf = (d: typeof masked) => JSON.stringify(d.periods?.map((p) => p.total));
  check(
    'Abschnitte: Maskierung behaelt die Beitraege ohne Urlaubstage, Summe gleich, Teile gerundet',
    withExtra.disability > 0 &&
      masked.periods?.length === 2 &&
      masked.periods.every((p) => p.annual_leave_days === null) &&
      totalsOf(masked) === totalsOf(withExtra) &&
      masked.total === withExtra.total &&
      masked.disability === 0 &&
      twoDecimals(masked.contractual) &&
      twoDecimals(masked.full_year.contractual),
    masked,
  );
  // Gleitkommarest der Maskierung (nachgestellt: 15.879999999999999).
  const odd = maskDisabilityEntitlement(
    leaveEntitlementForPeriods(
      { ...person, disability_degree: 50 },
      [
        { from: '2026-01-01', to: '2026-01-31', annual_leave_days: 28, days_per_week: 4.5 },
        { from: '2026-02-01', to: '2026-12-31', annual_leave_days: 31, days_per_week: 5 },
      ],
      2026,
    ),
  );
  check('Maskierung: vertraglicher Teil auf zwei Stellen', twoDecimals(odd.contractual) && twoDecimals(odd.full_year.contractual), odd);
  // Ohne Zusatzurlaub gleich behandelt: ebenfalls ohne Urlaubstage, Hinweis ohne sie.
  const maskedPlain = maskDisabilityEntitlement(changeOctober);
  const plainNote = entitlementPeriodNote(maskedPlain, fmt);
  check(
    'Maskierung: auch ohne Zusatzurlaub Abschnitte ohne Urlaubstage',
    maskedPlain.periods?.every((p) => p.annual_leave_days === null) === true &&
      plainNote === 'je Zeitraum: 22,5 bis 30.09.2026 (5 Tage je Woche) + 4,5 ab 01.10.2026 (3 Tage je Woche)' &&
      maskedPlain.total === changeOctober.total,
    plainNote,
  );
}

if (failures > 0) {
  console.log(`leaveEntitlementTest: ${failures} Fehler`);
  process.exit(1);
}
console.log('leaveEntitlementTest: alle Pruefungen bestanden');
