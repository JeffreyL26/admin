/**
 * Prueft die Regeln der Personalakte aus @ohrganize/shared, die Server und
 * Clients gemeinsam nutzen: Stand einer Qualifikation (qualificationState),
 * offene Arbeitsmittel (equipmentOutstanding), die Saetze der Fristen
 * (personnelDeadlineText), welche Dateien sich im Fenster ansehen lassen
 * (filePreviewType, decodeTextPreview) und den AU-Nachweis nach der Regel der Art
 * (sickNoteCertificateDue, sickNoteCertificateState, sickNoteCertificate).
 *
 * Aufruf: tsx src/test/recordRulesTest.ts (Teil von npm test)
 */
import {
  DEFAULT_PROOF_FROM_DAY,
  QUALIFICATION_WARN_DAYS,
  addDaysIso,
  decodeTextPreview,
  equipmentOutstanding,
  filePreviewType,
  personnelDeadlineText,
  qualificationState,
  sickNoteCertificate,
  sickNoteCertificateDue,
  sickNoteCertificateState,
} from '@ohrganize/shared';

let failures = 0;
function check(label: string, ok: boolean, extra?: unknown) {
  if (!ok) {
    failures++;
    console.log(`FEHLER ${label}${extra === undefined ? '' : ` ${JSON.stringify(extra)}`}`);
  }
}

const today = '2026-12-02';

// ---------------------------------------------------------- Qualifikationen ---
check('ohne Ablauf unbefristet', qualificationState(null, today) === 'unbefristet');
check('gestern abgelaufen', qualificationState('2026-12-01', today) === 'abgelaufen');
check('heute noch gueltig (bis einschliesslich)', qualificationState(today, today) === 'laeuft_ab');
check(
  'Warnung genau ab QUALIFICATION_WARN_DAYS',
  qualificationState(addDaysIso(today, QUALIFICATION_WARN_DAYS), today) === 'laeuft_ab' &&
    qualificationState(addDaysIso(today, QUALIFICATION_WARN_DAYS + 1), today) === 'gueltig',
);

// ------------------------------------------------------------ Arbeitsmittel ---
check('ohne Rueckgabe bei der Person', equipmentOutstanding({ returned_on: null }, today));
check('kuenftige Rueckgabe noch bei der Person', equipmentOutstanding({ returned_on: '2026-12-03' }, today));
check('heute zurueckgegeben', !equipmentOutstanding({ returned_on: today }, today));

// ------------------------------------------------------------------ Fristen ---
const person = { id: 1, first_name: 'Anna', last_name: 'Berg' };
check(
  'Qualifikation laeuft ab',
  personnelDeadlineText({ ...person, kind: 'qualifikation', date: '2026-12-09', label: 'Ersthelfer', item_id: 3 }, today) ===
    'Die Qualifikation „Ersthelfer“ von Anna Berg läuft in 7 Tagen ab.',
);
check(
  'Qualifikation abgelaufen',
  personnelDeadlineText({ ...person, kind: 'qualifikation', date: '2026-11-30', label: 'Ersthelfer', item_id: 3 }, today) ===
    'Die Qualifikation „Ersthelfer“ von Anna Berg ist abgelaufen.',
);
check(
  'Arbeitsmittel vor dem Austritt, Mehrzahl',
  personnelDeadlineText({ ...person, kind: 'arbeitsmittel', date: '2026-12-03', count: 2 }, today) ===
    'Anna Berg tritt morgen aus und hat noch 2 Arbeitsmittel nicht zurückgegeben.',
);
check(
  'Arbeitsmittel nach dem Austritt, eines',
  personnelDeadlineText({ ...person, kind: 'arbeitsmittel', date: '2026-11-30', count: 1 }, today) ===
    'Anna Berg ist ausgetreten und hat noch ein Arbeitsmittel nicht zurückgegeben.',
);

// ---------------------------------------------------------------- Vorschau ---
check('PDF', filePreviewType('application/pdf')?.kind === 'pdf');
check('JPEG unter altem Namen', filePreviewType('image/pjpeg')?.contentType === 'image/jpeg');
check(
  'Grossschreibung und Parameter, Text immer als UTF-8',
  filePreviewType('Text/Plain; charset=iso-8859-1')?.contentType === 'text/plain; charset=utf-8',
);
for (const unsafe of ['text/html', 'image/svg+xml', 'application/xml', 'text/xml', 'application/javascript']) {
  check(`kein Fenster fuer ${unsafe}`, filePreviewType(unsafe) === null);
}
check('Word nur zum Herunterladen', filePreviewType('application/vnd.openxmlformats-officedocument.wordprocessingml.document') === null);
check('ohne Typ nur zum Herunterladen', filePreviewType(null) === null && filePreviewType('') === null);
for (const key of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
  check(`Schluessel des Prototyps ${key} ist kein Typ`, filePreviewType(key) === null);
}

// Textvorschau: UTF-8, sonst Windows-1252, UTF-16 nach BOM.
const bytes = (...b: number[]) => new Uint8Array(b);
check('UTF-8 Umlaut', decodeTextPreview(bytes(0x47, 0x72, 0xc3, 0xbc, 0xc3, 0x9f)) === 'Grüß');
check('UTF-8 mit BOM ohne BOM-Zeichen', decodeTextPreview(bytes(0xef, 0xbb, 0xbf, 0x41)) === 'A');
check('Windows-1252 statt Ersatzzeichen', decodeTextPreview(bytes(0x47, 0x72, 0xfc, 0xdf, 0x80)) === 'Grüß€');
check('UTF-16 LE nach BOM', decodeTextPreview(bytes(0xff, 0xfe, 0xe4, 0x00, 0x41, 0x00)) === 'äA');
check('UTF-16 BE nach BOM', decodeTextPreview(bytes(0xfe, 0xff, 0x00, 0xe4, 0x00, 0x41)) === 'äA');

// ------------------------------------------------------------- AU-Nachweis ---
const sickness = { requires_proof: 1, proof_from_day: null };
check('gesetzliche Vorgabe ist der 4. Tag', DEFAULT_PROOF_FROM_DAY === 4);

{
  // Drei Tage krank: kein Nachweis noetig, Frist waere der 4. Tag.
  const rule = sickNoteCertificateDue({ date_from: '2026-11-02' }, { from: '2026-11-02', to: '2026-11-04' }, sickness);
  check('drei Tage: nicht erforderlich', !rule.required && rule.due === '2026-11-05', rule);
}
{
  // Vier Tage: erforderlich, Frist am 4. Tag der Kette.
  const rule = sickNoteCertificateDue({ date_from: '2026-11-02' }, { from: '2026-11-02', to: '2026-11-05' }, sickness);
  check('vier Tage: erforderlich bis zum 4. Tag', rule.required && rule.due === '2026-11-05', rule);
}
{
  // Folgebescheinigung: Die Kette zaehlt, die Frist ist frühestens ihr Beginn.
  const rule = sickNoteCertificateDue({ date_from: '2026-11-09' }, { from: '2026-11-02', to: '2026-11-20' }, sickness);
  check('Folgebescheinigung: Frist frühestens der eigene Beginn', rule.required && rule.due === '2026-11-09', rule);
}
{
  const rule = sickNoteCertificateDue(
    { date_from: '2026-11-02' },
    { from: '2026-11-02', to: '2026-11-02' },
    { requires_proof: 1, proof_from_day: 1 },
  );
  check('Nachweis ab dem 1. Tag', rule.required && rule.due === '2026-11-02', rule);
}
{
  const rule = sickNoteCertificateDue(
    { date_from: '2026-11-02' },
    { from: '2026-11-02', to: '2026-11-30' },
    { requires_proof: 0, proof_from_day: null },
  );
  check('Art ohne Nachweis: nie erforderlich', !rule.required, rule);
}
{
  // Faellt der Tag auf einen freien Tag, gilt der darauffolgende Arbeitstag
  // (§ 5 Abs. 1 EFZG). Kette ab Mittwoch: der 4. Tag ist ein Samstag.
  const weekend = (d: string) => [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay());
  const chain = { from: '2026-11-04', to: '2026-11-12' };
  const plain = sickNoteCertificateDue({ date_from: '2026-11-04' }, chain, sickness);
  check('ohne Kalender bleibt der Samstag', plain.due === '2026-11-07', plain);
  const shifted = sickNoteCertificateDue({ date_from: '2026-11-04' }, chain, sickness, weekend);
  check('Samstag wird zum Montag', shifted.required && shifted.due === '2026-11-09', shifted);
  const holiday = (d: string) => weekend(d) || d === '2026-11-09';
  const later = sickNoteCertificateDue({ date_from: '2026-11-04' }, chain, sickness, holiday);
  check('Feiertag am Montag: Dienstag', later.due === '2026-11-10', later);
  const workday = sickNoteCertificateDue({ date_from: '2026-11-02' }, { from: '2026-11-02', to: '2026-11-05' }, sickness, weekend);
  check('Arbeitstag bleibt', workday.due === '2026-11-05', workday);
  const out = sickNoteCertificate(
    { date_from: '2026-11-04', date_to: '2026-11-12', ...{ certificate_file_id: null, certificate_status: null, received_date: null }, requires_proof: 1, proof_from_day: null },
    undefined,
    '2026-11-09',
    weekend,
  );
  check('verschobene Frist ist am Montag noch offen', out.certificate_state === 'offen' && out.certificate_due_date === '2026-11-09', out);
}

const required = { required: true, due: '2026-11-05' };
const none = { certificate_file_id: null, certificate_status: null, received_date: null };
check('Datei rechtzeitig: eingereicht', sickNoteCertificateState({ ...none, certificate_file_id: 7, received_date: '2026-11-05' }, required, today) === 'eingereicht');
check('Datei zu spaet: verspaetet', sickNoteCertificateState({ ...none, certificate_file_id: 7, received_date: '2026-11-06' }, required, today) === 'verspaetet');
check('Vermerk liegt vor', sickNoteCertificateState({ ...none, certificate_status: 'vorliegend', received_date: '2026-11-04' }, required, today) === 'vorliegend');
check('Vermerk liegt vor, zu spaet', sickNoteCertificateState({ ...none, certificate_status: 'vorliegend', received_date: '2026-11-09' }, required, today) === 'verspaetet');
check('Vermerk nicht noetig', sickNoteCertificateState({ ...none, certificate_status: 'nicht_noetig' }, required, today) === 'nicht_noetig');
check('ohne alles, Frist vorbei: ueberfaellig', sickNoteCertificateState(none, required, today) === 'ueberfaellig');
check('ohne alles, Frist heute: offen', sickNoteCertificateState(none, { required: true, due: today }, today) === 'offen');
check('nicht verlangt: nicht erforderlich', sickNoteCertificateState(none, { required: false, due: '2026-11-05' }, today) === 'nicht_erforderlich');
check(
  'Datei ohne Pflicht ist nie verspaetet',
  sickNoteCertificateState({ ...none, certificate_file_id: 7, received_date: '2026-11-30' }, { required: false, due: '2026-11-05' }, today) === 'eingereicht',
);

{
  // Ohne Kette rechnet sickNoteCertificate mit der Bescheinigung allein.
  const out = sickNoteCertificate(
    { date_from: '2026-11-02', date_to: '2026-11-03', ...none, requires_proof: 1, proof_from_day: null },
    undefined,
    today,
  );
  check(
    'ohne Kette: zwei Tage nicht erforderlich',
    out.certificate_state === 'nicht_erforderlich' && !out.certificate_required && out.certificate_due_date === '2026-11-05',
    out,
  );
}

if (failures > 0) {
  console.error(`${failures} Pruefungen der Personalakte fehlgeschlagen`);
  process.exit(1);
}
console.log('Regeln der Personalakte (Qualifikationen, Arbeitsmittel, Vorschau, AU-Nachweis) bestanden.');
