import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarClock, Download, FilePlus2, FileWarning, Stethoscope, Upload } from 'lucide-react';
import {
  addDaysIso,
  DEFAULT_PROOF_FROM_DAY,
  formatDate,
  todayIsoLocal,
  SICK_NOTE_CERTIFICATE_STATE_LABELS,
  SICK_PAY_LIMIT_DAYS,
  type SickNote,
  type SickNoteCertificateState,
} from '@ohrganize/shared';
import { api, downloadFile, uploadFile } from '../../api/client';
import { Badge, Card, EmptyState, Field, PageHeader, Spinner } from '../../components/ui';
import { Modal } from '../../components/Modal';
import { FilePicker } from '../../components/FilePicker';
import { EmployeeSelect } from '../../components/EmployeeSelect';
import { useToast } from '../../components/Toast';
import { useMissingSickNotes, useSickNotes } from './api';
import { Select } from '../../components/Select';
import { Tooltip } from '../../components/Tooltip';
import { DaysCounted } from './DaysCounted';
import { LOCALE } from '../../lib/locale';
import { YearSelect } from './YearSelect';
import { SortableTh } from '../../components/SortableTh';
import { TableScroller } from '../../components/TableScroller';
import { useTableSort } from '../../lib/useTableSort';

/** Name mit Absprung in die Personalakte; Krankmeldungen ohne Profil-ID (Altbestand) bleiben Text. */
function personName(note: SickNote) {
  const label = `${note.last_name}, ${note.first_name}`;
  if (note.employee_id === undefined) return label;
  return (
    <Link className="hm-text-link" to={`/personal/mitarbeitende/${note.employee_id}`}>
      {label}
    </Link>
  );
}

/**
 * Stand des Nachweises, vom Server nach der Regel der Art gerechnet
 * (sickNoteCertificateState). Ältere Antworten ohne das Feld: Datei oder
 * Frist wie bisher.
 */
function certificateState(note: SickNote): SickNoteCertificateState {
  if (note.certificate_state) return note.certificate_state;
  if (note.certificate_file_id) {
    return note.received_date && note.received_date > note.certificate_due_date ? 'verspaetet' : 'eingereicht';
  }
  return note.certificate_due_date < todayIsoLocal() ? 'ueberfaellig' : 'offen';
}

const CERTIFICATE_TONES: Record<SickNoteCertificateState, 'green' | 'yellow' | 'red' | 'neutral'> = {
  eingereicht: 'green',
  verspaetet: 'yellow',
  vorliegend: 'green',
  nicht_noetig: 'neutral',
  nicht_erforderlich: 'neutral',
  offen: 'neutral',
  ueberfaellig: 'red',
};

/** Braucht die Meldung (noch) eine Frist? Ohne Pflicht oder mit Vermerk „nicht nötig“ nicht. */
function dueShown(state: SickNoteCertificateState): boolean {
  return state !== 'nicht_erforderlich' && state !== 'nicht_noetig';
}

/** Warum die Regel der Meldung keine AU verlangt (Tooltip und Nachweis-Dialog). */
function noProofReason(note: SickNote): string {
  return note.requires_proof === 0
    ? 'Art ohne Nachweispflicht'
    : `Nachweis erst ab dem ${note.proof_from_day ?? DEFAULT_PROOF_FROM_DAY}. Krankheitstag der AU-Kette`;
}

function certificateBadge(note: SickNote) {
  const state = certificateState(note);
  const badge = <Badge tone={CERTIFICATE_TONES[state]}>{SICK_NOTE_CERTIFICATE_STATE_LABELS[state]}</Badge>;
  if (state === 'nicht_erforderlich') {
    return (
      <Tooltip
        content={
          <>
            <span className="hm-tooltip__title">Keine AU nötig</span>
            <span className="hm-tooltip__line">{noProofReason(note)}</span>
          </>
        }
      >
        <span>{badge}</span>
      </Tooltip>
    );
  }
  if (state === 'vorliegend') {
    return (
      <Tooltip
        content={
          <>
            <span className="hm-tooltip__title">Nachweis liegt vor, ohne Datei</span>
            <span className="hm-tooltip__line">
              eAU abgerufen oder Papier liegt vor
              {note.received_date ? ` · eingegangen am ${formatDate(note.received_date)}` : ''}
            </span>
          </>
        }
      >
        <span>{badge}</span>
      </Tooltip>
    );
  }
  return badge;
}

/** Hinterlegte AU-Bescheinigung herunterladen (signierte URL aus dem Backend-Storage). */
function CertificateDownloadButton({ note }: { note: SickNote }) {
  const fileId = note.certificate_file_id;
  if (fileId === null) return null;
  return (
    <Tooltip
      content={
        <>
          <span className="hm-tooltip__title">AU-Bescheinigung herunterladen</span>
          {note.received_date && (
            <span className="hm-tooltip__line">Eingegangen am {formatDate(note.received_date)}</span>
          )}
        </>
      }
    >
      <button
        className="hm-btn hm-btn--sm hm-btn--ghost hm-btn--icon"
        aria-label="AU-Bescheinigung herunterladen"
        onClick={() => downloadFile(fileId)}
      >
        <Download size={15} />
      </button>
    </Tooltip>
  );
}

/** Bereits angefallene Fehltage; laufende Erkrankungen und überzogene Entgeltfortzahlung markieren. */
/** Rang des AU-Status für die Sortierung: zuerst, was Arbeit macht. */
const CERTIFICATE_RANK: Record<SickNoteCertificateState, number> = {
  ueberfaellig: 0,
  offen: 1,
  verspaetet: 2,
  eingereicht: 3,
  vorliegend: 3,
  nicht_noetig: 4,
  nicht_erforderlich: 4,
};
function certificateRank(note: SickNote): number {
  return CERTIFICATE_RANK[certificateState(note)];
}

const SICK_SORT = {
  name: (n: SickNote) => `${n.last_name} ${n.first_name}`,
  period: (n: SickNote) => n.date_from,
  days: (n: SickNote) => n.days_counted,
  missed: (n: SickNote) => n.days_absent_so_far ?? 0,
  kind: (n: SickNote) => n.child_sick,
  certificate: (n: SickNote) => certificateRank(n),
  due: (n: SickNote) => (dueShown(certificateState(n)) ? n.certificate_due_date : null),
};
const SICK_SORT_DEFAULT = { key: 'period', dir: 'desc' } as const;
const sickTieBreak = (n: SickNote) => `${n.last_name} ${n.first_name}`;

function missedDaysCell(note: SickNote) {
  const ongoing = note.date_to !== undefined && note.date_to >= todayIsoLocal();
  return (
    <span className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
      {(note.days_absent_so_far ?? 0).toLocaleString(LOCALE)}
      {ongoing && (
        <span style={{ color: 'var(--text-muted)', fontSize: 'var(--text-xs)' }}>laufend</span>
      )}
      {note.sick_pay_exceeded && (
        <Tooltip content={<><span className="hm-tooltip__title">Entgeltfortzahlung überzogen</span><span className="hm-tooltip__line">{note.sick_pay_days_used} von {SICK_PAY_LIMIT_DAYS} Kalendertagen seit Beginn der AU-Kette · Übergang ins Krankengeld prüfen</span></>}>
          <span
          >
            <Badge tone="red">Überzogen ❗</Badge>
          </span>
        </Tooltip>
      )}
    </span>
  );
}

export function SickNotesPage() {
  const [childFilter, setChildFilter] = useState<'' | '0' | '1'>('');
  // Vorgabe laufendes Jahr: Die Liste aller Jahre ist bei großer Belegschaft
  // fünfstellig. „Alle Jahre“ zeigt die ganze Historie wie bisher. Fehlende
  // Bescheinigungen kommen unabhängig davon aus eigener Abfrage über alle Jahre.
  const [year, setYear] = useState<number | null>(() => new Date().getFullYear());
  const { data: notes, isLoading } = useSickNotes({ childSick: childFilter === '' ? null : childFilter, year });
  const { data: missing } = useMissingSickNotes();
  const { sort, toggle: sortBy, sorted } = useTableSort('sickNotes', notes, SICK_SORT, SICK_SORT_DEFAULT, sickTieBreak);
  // Erfassen-Dialog ueber ?neu=1 wie auf der Antragsseite: So oeffnet ihn auch
  // der Knopf „Krankmeldung erfassen“ im Dashboard direkt.
  const [params, setParams] = useSearchParams();
  const createOpen = params.get('neu') === '1';
  // replace: Oeffnen und Schliessen legen keinen Verlaufseintrag an, sonst
  // oeffnete Zurueck nach dem Speichern den Dialog erneut.
  const setCreateOpen = (open: boolean) => setParams(open ? { neu: '1' } : {}, { replace: true });
  const [uploadFor, setUploadFor] = useState<SickNote | null>(null);
  const [endFor, setEndFor] = useState<SickNote | null>(null);
  // Mit Folgebescheinigung bleibt das Ende fest (changeSickNoteEnd im Backend);
  // liegt sie in einem anderen Jahr, antwortet der Server mit dem Hinweis.
  const continued = new Set((notes ?? []).map((n) => n.follow_up_of_id).filter((id): id is number => id !== null));

  return (
    <>
      <PageHeader
        title="Krankmeldungen"
        subtitle="Arbeitsunfähigkeiten erfassen und AU-Bescheinigungen überwachen."
        actions={
          <button className="hm-btn hm-btn--primary" onClick={() => setCreateOpen(true)}>
            <FilePlus2 size={16} /> Krankmeldung erfassen
          </button>
        }
      />
      <div className="stack">
        {(() => {
          // Überzogene Entgeltfortzahlung: je Mitarbeiter:in nur einmal warnen
          // (die Kette teilt sich sick_pay_days_used über alle Bescheinigungen).
          const exceeded = new Map<number, SickNote>();
          for (const n of notes ?? []) {
            if (!n.sick_pay_exceeded || n.employee_id === undefined) continue;
            const prev = exceeded.get(n.employee_id);
            if (!prev || (n.sick_pay_days_used ?? 0) > (prev.sick_pay_days_used ?? 0)) {
              exceeded.set(n.employee_id, n);
            }
          }
          if (exceeded.size === 0) return null;
          return (
            <Card
              title={
                <span className="row" style={{ gap: 8, color: 'var(--danger)' }}>
                  <AlertTriangle size={17} /> Entgeltfortzahlung überzogen{year !== null ? ` ${year}` : ''} ({exceeded.size})
                </span>
              }
            >
              <div className="stack" style={{ gap: 8 }}>
                {[...exceeded.values()].map((n) => (
                  <div key={n.id} className="row row--between">
                    <span style={{ fontWeight: 600 }}>{personName(n)}</span>
                    <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
                      {n.sick_pay_days_used} von {SICK_PAY_LIMIT_DAYS} Kalendertagen — Übergang ins
                      Krankengeld prüfen
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          );
        })()}
        {missing && missing.length > 0 && (
          <Card
            title={
              <span className="row" style={{ gap: 8, color: 'var(--danger)' }}>
                <FileWarning size={17} /> Fehlende Bescheinigungen ({missing.length})
              </span>
            }
            flush
          >
            <div className="hm-table-wrap">
              <table className="hm-table">
                <thead>
                  <tr>
                    <th>Mitarbeiter:in</th>
                    <th>Zeitraum</th>
                    <th>AU fällig seit</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {missing.map((n) => (
                    <tr key={n.id}>
                      <td>
                        {personName(n)}
                        {n.child_sick === 1 && (
                          <span style={{ marginLeft: 8 }}>
                            <Badge tone="blue">Kind krank</Badge>
                          </span>
                        )}
                      </td>
                      <td>
                        {formatDate(n.date_from)} – {formatDate(n.date_to)}
                      </td>
                      <td style={{ color: 'var(--danger)', fontWeight: 600 }}>{formatDate(n.certificate_due_date)}</td>
                      <td>
                        <div className="row" style={{ justifyContent: 'flex-end' }}>
                          <button className="hm-btn hm-btn--sm hm-btn--secondary" onClick={() => setUploadFor(n)}>
                            <Upload size={14} /> Nachweis
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        <Card
          title={year === null ? 'Alle Krankmeldungen' : `Krankmeldungen ${year}`}
          actions={
            <>
              <YearSelect value={year} onChange={setYear} style={{ width: 140 }} aria-label="Jahr" />
              <Select
                className="hm-select"
                style={{ width: 170 }}
                value={childFilter}
                onChange={(e) => setChildFilter(e.target.value as typeof childFilter)}
              >
                <option value="">Alle</option>
                <option value="0">Nur eigene Erkrankung</option>
                <option value="1">Nur Kind krank</option>
              </Select>
            </>
          }
          flush
        >
          {isLoading ? (
            <Spinner center />
          ) : !notes || notes.length === 0 ? (
            <EmptyState
              icon={<Stethoscope size={40} />}
              title="Keine Krankmeldungen"
              hint={
                year !== null
                  ? `Im Jahr ${year} liegen keine Krankmeldungen vor. Andere Jahre oder alle Jahre über die Jahresauswahl.`
                  : 'Erfassen Sie eine Krankmeldung über den Button oben rechts.'
              }
            />
          ) : (
            <TableScroller>
              <table className="hm-table">
                <thead>
                  <tr>
                    <SortableTh label="Mitarbeiter:in" sortKey="name" sort={sort} onSort={sortBy} />
                    <SortableTh label="Zeitraum" sortKey="period" sort={sort} onSort={sortBy} />
                    <SortableTh className="num" label="Tage" sortKey="days" sort={sort} onSort={sortBy} />
                    <SortableTh className="num" label="Bereits fehlend" sortKey="missed" sort={sort} onSort={sortBy} />
                    <SortableTh label="Art" sortKey="kind" sort={sort} onSort={sortBy} />
                    <SortableTh label="AU-Status" sortKey="certificate" sort={sort} onSort={sortBy} />
                    <SortableTh label="AU-Frist" sortKey="due" sort={sort} onSort={sortBy} />
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {(sorted ?? notes).map((n) => (
                    <tr key={n.id}>
                      <td>{personName(n)}</td>
                      <td>
                        {formatDate(n.date_from)} – {formatDate(n.date_to)}
                      </td>
                      <td className="num"><DaysCounted days={n.days_counted} closureCovered={n.closure_covered} /></td>
                      <td className="num">{missedDaysCell(n)}</td>
                      <td>
                        <span className="row" style={{ gap: 6 }}>
                          {n.child_sick === 1 ? <Badge tone="blue">Kind krank</Badge> : <Badge tone="neutral">Krankheit</Badge>}
                          {n.follow_up_of_id !== null && <Badge tone="navy">Folge-AU</Badge>}
                        </span>
                      </td>
                      <td>{certificateBadge(n)}</td>
                      <td>{dueShown(certificateState(n)) ? formatDate(n.certificate_due_date) : '—'}</td>
                      <td>
                        <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                          <CertificateDownloadButton note={n} />
                          {!continued.has(n.id) && (
                            <button className="hm-btn hm-btn--sm hm-btn--ghost" onClick={() => setEndFor(n)}>
                              <CalendarClock size={14} /> Ende ändern
                            </button>
                          )}
                          {!n.certificate_file_id && (
                            <button className="hm-btn hm-btn--sm hm-btn--ghost" onClick={() => setUploadFor(n)}>
                              <Upload size={14} /> Nachweis
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroller>
          )}
        </Card>
      </div>

      <CreateSickNoteDialog open={createOpen} onClose={() => setCreateOpen(false)} />
      <UploadCertificateDialog note={uploadFor} onClose={() => setUploadFor(null)} />
      <ChangeEndDialog note={endFor} onClose={() => setEndFor(null)} />
    </>
  );
}

function CreateSickNoteDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [employeeId, setEmployeeId] = useState<number | null>(null);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  // „Krank bis“ folgt „Krank von“, bis die HR es selbst setzt: Ein Tag ist der
  // Normalfall, ein laengeres Ende laesst sich spaeter unter „Ende ändern“ setzen.
  const [dateToTouched, setDateToTouched] = useState(false);
  const [childSick, setChildSick] = useState(false);
  const [followUpOf, setFollowUpOf] = useState<number | null>(null);
  // Hat die HR die Folgebescheinigung selbst gewaehlt (auch "keine"), gilt ihre Wahl.
  const [followUpTouched, setFollowUpTouched] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [receivedDate, setReceivedDate] = useState('');
  // Erstbescheinigungen nur der gewählten Person (alle Jahre) und nur bei
  // offenem Dialog: Der Dialog ist immer gemountet und lud früher beim
  // Seitenaufruf die Krankmeldungen der ganzen Belegschaft aller Jahre.
  const { data: personNotes } = useSickNotes({ employeeId }, open && employeeId !== null);
  const employeeNotes = (personNotes ?? []).filter((n) => n.employee_id === employeeId);
  // Als Erstbescheinigung taugt nur eine Meldung derselben Art (eigene
  // Erkrankung oder Kind krank), die nicht storniert ist; das Backend lehnt
  // andere ab.
  const chainNotes = employeeNotes.filter(
    (n) => n.child_sick === (childSick ? 1 : 0) && n.request_status !== 'storniert',
  );
  const previousNote = followUpOf === null ? null : (chainNotes.find((n) => n.id === followUpOf) ?? null);
  // Nahtlose Fortsetzung vorauswaehlen: dieselbe Regel wie das Backend ohne
  // Angabe (seamlessPredecessorSickNoteId in absences/service.ts), damit die
  // Entgeltfortzahlung (42 Kalendertage) ueber die ganze AU-Kette zaehlt.
  const dayBefore = dateFrom ? addDaysIso(dateFrom, -1) : null;
  const seamlessId =
    chainNotes.filter((n) => n.date_to === dayBefore).sort((a, b) => b.id - a.id)[0]?.id ?? null;
  useEffect(() => {
    if (!followUpTouched) setFollowUpOf(seamlessId);
  }, [seamlessId, followUpTouched]);

  const reset = () => {
    setEmployeeId(null);
    setDateFrom('');
    setDateTo('');
    setDateToTouched(false);
    setChildSick(false);
    setFollowUpOf(null);
    setFollowUpTouched(false);
    setFile(null);
    setReceivedDate('');
  };

  // Die Folgebescheinigung geht nur mit, wenn die HR sie gewählt hat (auch
  // „keine“), und dann genau so, wie die Auswahl sie zeigt. Sonst entscheidet
  // das Backend nach derselben Regel wie die Vorauswahl
  // (seamlessPredecessorSickNoteId), auch wenn die Meldungen der Person hier
  // noch nicht geladen sind. „Kind krank“ setzt die Wahl zurück, weil sie nur
  // zu Meldungen derselben Art passt.
  const followUpField = followUpTouched ? { follow_up_of_id: previousNote?.id ?? null } : {};

  const create = useMutation({
    mutationFn: async () => {
      let certificateFileId: number | null = null;
      if (file) {
        const uploaded = await uploadFile(file);
        certificateFileId = uploaded.file.id;
      }
      return api.post('/api/absences/sick-notes', {
        employee_id: employeeId,
        date_from: dateFrom,
        date_to: dateTo,
        child_sick: childSick,
        certificate_file_id: certificateFileId,
        received_date: certificateFileId ? receivedDate || todayIsoLocal() : null,
        ...followUpField,
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['absences'] });
      toast.success('Krankmeldung erfasst');
      reset();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const valid = !!employeeId && !!dateFrom && !!dateTo && dateFrom <= dateTo;
  // Solange hochgeladen und gespeichert wird, bleibt der Dialog offen: Sonst
  // entstünde die Meldung trotz Abbrechen, und ihr Erfolg leerte und schlösse
  // einen inzwischen neu geöffneten Dialog.
  const close = () => {
    if (!create.isPending) onClose();
  };

  return (
    <Modal
      title="Krankmeldung erfassen"
      open={open}
      onClose={close}
      footer={
        <>
          <button className="hm-btn hm-btn--secondary" onClick={close} disabled={create.isPending}>
            Abbrechen
          </button>
          <button className="hm-btn hm-btn--primary" disabled={!valid || create.isPending} onClick={() => create.mutate()}>
            Erfassen
          </button>
        </>
      }
    >
      <div className="hm-form-grid">
        <Field label="Mitarbeiter:in" required span2>
          <EmployeeSelect
            value={employeeId}
            onChange={(id) => {
              setEmployeeId(id);
              setFollowUpTouched(false);
            }}
          />
        </Field>
        <Field label="Krank von" required>
          <input
            className="hm-input"
            type="date"
            value={dateFrom}
            onChange={(e) => {
              const value = e.target.value;
              setDateFrom(value);
              if (!dateToTouched || (value && dateTo < value)) setDateTo(value);
            }}
          />
        </Field>
        <Field
          label="Krank bis"
          required
          hint="Steht das Ende noch nicht fest, den ersten Tag lassen und später „Ende ändern“."
          error={dateFrom && dateTo && dateTo < dateFrom ? 'Enddatum liegt vor dem Startdatum' : undefined}
        >
          <input
            className="hm-input"
            type="date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setDateToTouched(true);
            }}
          />
        </Field>
        <label className="hm-checkbox span-2">
          <input
            type="checkbox"
            checked={childSick}
            onChange={(e) => {
              setChildSick(e.target.checked);
              setFollowUpTouched(false);
            }}
          />
          Kind krank (Betreuung eines erkrankten Kindes)
        </label>
        <Field
          label="Folgebescheinigung von"
          span2
          hint="Nur bei nahtloser Fortsetzung einer bestehenden Krankmeldung. Schließt eine Krankmeldung derselben Art direkt an, ist sie vorausgewählt."
        >
          <div className="row" style={{ gap: 6 }}>
            <Select
              className="hm-select"
              style={{ flex: 1 }}
              value={previousNote?.id ?? ''}
              onChange={(e) => {
                setFollowUpOf(e.target.value ? Number(e.target.value) : null);
                setFollowUpTouched(true);
              }}
              disabled={!employeeId || chainNotes.length === 0}
            >
              <option value="">— keine (Erstbescheinigung) —</option>
              {chainNotes.map((n) => (
                <option key={n.id} value={n.id}>
                  {formatDate(n.date_from)} – {formatDate(n.date_to)}
                  {n.certificate_file_id !== null || n.certificate_status === 'vorliegend' ? ' · AU liegt vor' : ''}
                </option>
              ))}
            </Select>
            {previousNote && <CertificateDownloadButton note={previousNote} />}
          </div>
        </Field>
        <Field
          label="AU-Bescheinigung (optional)"
          span2
          hint={`Ab welchem Krankheitstag die AU nötig ist, legt die Abwesenheitsart fest (ab Werk ab dem ${DEFAULT_PROOF_FROM_DAY}.).`}
        >
          <FilePicker file={file} onFile={setFile} accept=".pdf,.jpg,.jpeg,.png" hint="PDF oder Bild" />
        </Field>
        {file && (
          <Field label="Eingangsdatum der AU" span2>
            <input className="hm-input" type="date" value={receivedDate} onChange={(e) => setReceivedDate(e.target.value)} />
          </Field>
        )}
      </div>
    </Modal>
  );
}

type CertificateMode = 'datei' | 'vorliegend' | 'nicht_noetig';

/**
 * Nachweis einer Krankmeldung: Bescheinigung hochladen, ohne Datei als
 * vorliegend vermerken (eAU bei der Krankenkasse abgerufen, Papier liegt vor)
 * oder als nicht nötig. Ein Vermerk lässt sich zurücknehmen.
 */
function UploadCertificateDialog({ note, onClose }: { note: SickNote | null; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [mode, setMode] = useState<CertificateMode>('datei');
  const [file, setFile] = useState<File | null>(null);
  const [receivedDate, setReceivedDate] = useState(todayIsoLocal());
  useEffect(() => {
    if (!note) return;
    setMode(note.certificate_status ?? 'datei');
    setFile(null);
    setReceivedDate(note.received_date ?? todayIsoLocal());
  }, [note]);

  // Meldung und Datei kommen als Variablen: Sie gelten für den Klick, nicht
  // für die Meldung, die der Dialog hält, wenn ein langer Upload endet. Der
  // Upload läuft in der Mutation, damit isPending ihn mit abdeckt (kein
  // doppeltes Hochladen per Doppelklick).
  const patch = useMutation({
    mutationFn: async ({ id, file: picked, body }: { id: number; file?: File; body: Record<string, unknown> }) => {
      const upload = picked ? { certificate_file_id: (await uploadFile(picked)).file.id } : {};
      return api.patch(`/api/absences/sick-notes/${id}`, { ...body, ...upload });
    },
    onSuccess: (_d, { file: picked, body }) => {
      qc.invalidateQueries({ queryKey: ['absences'] });
      toast.success(
        picked
          ? 'AU-Bescheinigung hinterlegt'
          : body.certificate_status === null
            ? 'Vermerk zurückgenommen'
            : 'Nachweis vermerkt',
      );
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const busy = patch.isPending;
  // Solange gespeichert wird, bleibt der Dialog offen: Sonst ließe sich
  // inzwischen der Nachweis einer anderen Krankmeldung öffnen, und deren
  // Dialog schlösse sich mit der Meldung dieses Erfolgs.
  const close = () => {
    if (!busy) onClose();
  };
  const save = () => {
    if (!note || busy) return;
    if (mode === 'datei') {
      if (!file) return;
      patch.mutate({ id: note.id, file, body: { received_date: receivedDate, certificate_status: null } });
      return;
    }
    patch.mutate({
      id: note.id,
      body: { certificate_status: mode, received_date: mode === 'vorliegend' ? receivedDate || null : null },
    });
  };

  const state = note ? certificateState(note) : null;
  const ready = mode === 'datei' ? !!file && !!receivedDate : mode === 'vorliegend' ? !!receivedDate : true;

  return (
    <Modal
      title="Nachweis der Krankmeldung"
      open={note !== null}
      onClose={close}
      footer={
        <>
          {note?.certificate_status && (
            <button
              className="hm-btn hm-btn--ghost"
              style={{ marginRight: 'auto' }}
              disabled={busy}
              onClick={() => patch.mutate({ id: note.id, body: { certificate_status: null, received_date: null } })}
            >
              Vermerk zurücknehmen
            </button>
          )}
          <button className="hm-btn hm-btn--secondary" onClick={close} disabled={busy}>
            Abbrechen
          </button>
          <button className="hm-btn hm-btn--primary" disabled={!ready || busy} onClick={save}>
            Speichern
          </button>
        </>
      }
    >
      {note && (
        <div className="stack" style={{ gap: 12 }}>
          <p style={{ color: 'var(--text-secondary)' }}>
            {note.first_name} {note.last_name}, krank {formatDate(note.date_from)} bis {formatDate(note.date_to)}.{' '}
            {note.certificate_required === false || state === 'nicht_erforderlich'
              ? `Keine AU nötig: ${noProofReason(note)}.`
              : state === 'nicht_noetig'
                ? 'Die AU ist als nicht nötig vermerkt.'
                : `AU fällig am ${formatDate(note.certificate_due_date)}.`}
          </p>
          <Field label="Nachweis">
            <Select className="hm-select" value={mode} onChange={(e) => setMode(e.target.value as CertificateMode)}>
              <option value="datei">Bescheinigung hochladen</option>
              <option value="vorliegend">Liegt vor, ohne Datei (eAU abgerufen oder Papier)</option>
              <option value="nicht_noetig">Nicht nötig</option>
            </Select>
          </Field>
          {mode === 'datei' && (
            <Field label="Bescheinigung" required span2>
              <FilePicker file={file} onFile={setFile} accept=".pdf,.jpg,.jpeg,.png" hint="PDF oder Bild" />
            </Field>
          )}
          {mode !== 'nicht_noetig' && (
            <Field label="Eingangsdatum" required>
              <input
                className="hm-input"
                type="date"
                value={receivedDate}
                onChange={(e) => setReceivedDate(e.target.value)}
              />
            </Field>
          )}
          {mode === 'nicht_noetig' && (
            <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
              Die Krankmeldung erscheint dann nicht mehr unter den fehlenden Bescheinigungen.
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}

/**
 * Ende einer Krankmeldung verschieben, wenn die Person länger oder kürzer
 * krank ist als bei der Erfassung angenommen. Prüfung und Neuzählung im
 * Backend (changeSickNoteEnd).
 */
function ChangeEndDialog({ note, onClose }: { note: SickNote | null; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [dateTo, setDateTo] = useState('');
  useEffect(() => {
    if (note) setDateTo(note.date_to ?? '');
  }, [note]);

  const save = useMutation({
    mutationFn: async () => {
      if (!note) return;
      return api.patch(`/api/absences/sick-notes/${note.id}`, { date_to: dateTo });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['absences'] });
      toast.success('Ende der Krankmeldung geändert');
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const tooEarly = !!note?.date_from && !!dateTo && dateTo < note.date_from;
  const valid = !!note && !!dateTo && !tooEarly && dateTo !== note.date_to;

  return (
    <Modal
      title="Ende der Krankmeldung ändern"
      open={note !== null}
      onClose={onClose}
      footer={
        <>
          <button className="hm-btn hm-btn--secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button className="hm-btn hm-btn--primary" disabled={!valid || save.isPending} onClick={() => save.mutate()}>
            Speichern
          </button>
        </>
      }
    >
      {note && (
        <div className="stack" style={{ gap: 12 }}>
          <p style={{ color: 'var(--text-secondary)' }}>
            {note.first_name} {note.last_name}, krank seit {formatDate(note.date_from)}, bisher bis{' '}
            {formatDate(note.date_to)}. Die Tage werden neu gezählt.
          </p>
          <Field label="Krank bis" required error={tooEarly ? 'Enddatum liegt vor dem Startdatum' : undefined}>
            <input
              className="hm-input"
              type="date"
              min={note.date_from}
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
            />
          </Field>
        </div>
      )}
    </Modal>
  );
}
