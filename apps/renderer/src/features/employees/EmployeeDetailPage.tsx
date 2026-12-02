import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, Download, FileClock, FilePlus2, FileSearch, FileText, Network, Pencil, Plus, Trash2, Users,
} from 'lucide-react';
import {
  CONTRACT_STATE_LABELS,
  CONTRACT_TYPE_LABELS,
  DOCUMENT_CATEGORY_LABELS,
  EMPLOYEE_STATUS_LABELS,
  EMPLOYEE_TYPE_LABELS,
  RESIDENCE_PERMIT_LABELS,
  RESIDENCE_PERMIT_WARN_DAYS,
  addDaysIso,
  parseWeekdays,
  weekdaysLabel,
  contractCorrectable,
  contractNoteFor,
  contractState,
  entitlementFrozenNote,
  filePreviewType,
  formatDate,
  probationText,
  todayIsoLocal,
  type AdminArea,
  type ContractDto,
  type ContractState,
  type ResidencePermitType,
} from '@ohrganize/shared';
import { useAuth } from '../../auth/AuthContext';
import { LOCALE } from '../../lib/locale';
import { ApiRequestError, api, downloadFile } from '../../api/client';
import { Avatar, Badge, Card, EmptyState, PageHeader, Spinner, Tabs, type BadgeTone } from '../../components/ui';
import { LongAbsenceBadge } from '../../components/LongAbsenceBadge';
import { ConfirmDialog } from '../../components/Modal';
import { FilePreviewModal, fileSignPath, type FilePreviewTarget } from '../../components/FilePreview';
import { Tooltip } from '../../components/Tooltip';
import { useToast } from '../../components/Toast';
import { useContracts, useDocuments, useEmployee, usePhotoUrl, type DocumentRow, type EmployeeRow } from './api';
import { avatarFileId } from './avatarPhoto';
import { SourceBadge, VisibilityBadge, VisibilityToggle } from './documentVisibility';
import { DocumentEditModal } from './DocumentEditModal';
import {
  DisabilityFields,
  EmploymentFields,
  FinanceFields,
  PersonFields,
  employeeToForm,
  formToPayload,
  type EmployeeFormState,
} from './employeeForm';
import { ContractModal } from './ContractModal';
import { DocumentUploadModal } from './DocumentUploadModal';
import { EmployeeAbsenceTab, EmployeeCompensationTab } from './CrossModuleTabs';
import { EquipmentTab, QualificationsTab } from './RecordTabs';
import { TYPE_TONES } from './EmployeeListPage';
import { backToState, useBackTo } from '../../lib/backTo';

// Modulübergreifende Tabs nur, wenn das Konto den Bereich öffnen darf. `can` kennt auch
// die Variante: Fehlt das Modul im Build, fehlt der Tab (sonst 403 bzw. 404 beim Laden).
const ALL_DETAIL_TABS: { key: string; label: string; area?: AdminArea }[] = [
  { key: 'stammdaten', label: 'Stammdaten' },
  { key: 'vertrag', label: 'Vertrag' },
  { key: 'dokumente', label: 'Dokumente' },
  { key: 'qualifikationen', label: 'Qualifikationen' },
  { key: 'arbeitsmittel', label: 'Arbeitsmittel' },
  { key: 'organisation', label: 'Organisation' },
  { key: 'abwesenheit', label: 'Abwesenheit', area: 'abwesenheit' },
  { key: 'verguetung', label: 'Vergütung', area: 'verguetung' },
];

/** Tabs einer gekürzten Akte (Leitungsebene ohne das Recht, `restricted`). */
const RESTRICTED_TABS = new Set(['organisation', 'abwesenheit']);

export function EmployeeDetailPage() {
  const { id } = useParams();
  const employeeId = Number(id);
  const navigate = useNavigate();
  const { data, isLoading } = useEmployee(employeeId);
  const { can } = useAuth();
  // Leitungsebene ohne das Recht: nur die Verzeichnisdaten (Organisation) und
  // die Abwesenheiten, die das Recht bewusst nicht sperrt.
  const restricted = data?.employee.restricted === true;
  const detailTabs = ALL_DETAIL_TABS.filter(
    (d) => (!d.area || can(d.area)) && (!restricted || RESTRICTED_TABS.has(d.key)),
  );
  // Der Tab steht in der URL (?tab=…), damit ein Rücksprung von einer anderen
  // Seite wieder im selben Tab landet, nicht auf den Stammdaten.
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const requested = params.get('tab');
  const tab =
    requested && detailTabs.some((d) => d.key === requested) ? requested : restricted ? 'organisation' : 'stammdaten';
  const setTab = (next: string) =>
    setParams(next === 'stammdaten' ? {} : { tab: next }, { replace: true, state: location.state });
  const backTo = useBackTo();
  // Aktuelle Vertragsversion für den Probezeit-Hinweis im Kopf; derselbe
  // Query-Key wie der Vertrag-Tab, also keine zweite Anfrage.
  const { data: contracts } = useContracts(employeeId, !restricted && !!data);
  // Kopf 56 px: Das Vorschaubild reicht bei jedem Zoom (Rechnung an PHOTO_THUMB_EDGE).
  const photo = usePhotoUrl(avatarFileId(data?.employee));

  if (isLoading || !data) return <Spinner center />;
  const e = data.employee;
  // Oben im Kopf und noch einmal unter dem Inhalt: Bei langen Akten muss
  // niemand zum Zurückgehen bis ganz nach oben scrollen.
  const backButton = backTo ? (
    <button className="hm-btn hm-btn--secondary" onClick={() => navigate(backTo.path)}>
      <ArrowLeft size={16} /> {backTo.label}
    </button>
  ) : (
    <button className="hm-btn hm-btn--secondary" onClick={() => navigate('/personal/mitarbeitende')}>
      <ArrowLeft size={16} /> Zur Übersicht
    </button>
  );

  return (
    <>
      <PageHeader
        title={`${e.first_name} ${e.last_name}`}
        subtitle={[e.job_title, e.department_name, e.location_name].filter(Boolean).join(' · ') || 'Personalakte'}
        actions={backButton}
      />
      <div className="row" style={{ marginBottom: 16 }}>
        <Avatar name={`${e.first_name} ${e.last_name}`} size={56} src={photo.data} />
        <Badge tone={TYPE_TONES[e.employee_type]}>{EMPLOYEE_TYPE_LABELS[e.employee_type]}</Badge>
        <Badge tone={e.status === 'aktiv' ? 'green' : 'neutral'}>{EMPLOYEE_STATUS_LABELS[e.status]}</Badge>
        <LongAbsenceBadge absence={e.long_absence} />
        {e.executive === 1 && <Badge tone="navy">Leitungsebene</Badge>}
        {e.hire_date && (
          <span style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
            Eintritt {formatDate(e.hire_date)}
          </span>
        )}
        <HeaderDeadlines employee={e} contracts={contracts} />
      </div>

      {restricted && (
        <div className="hm-notice" role="status" style={{ marginBottom: 16 }}>
          Diese Person gehört zur Leitungsebene. Stammdaten, Verträge, Dokumente und Vergütung sind nur mit dem
          Recht „Leitungsebene“ einsehbar; Verzeichnis, Organigramm und Abwesenheiten bleiben sichtbar.
        </div>
      )}
      <Tabs
        tabs={detailTabs.map(({ key, label }) => ({ key, label }))}
        active={tab}
        onChange={setTab}
      />
      <div style={{ marginTop: 16 }}>
        {/* key: Ein Personenwechsel setzt das Formular immer frisch auf — auch
            mitten in einer offenen Bearbeitung. Der dirty-Schutz im Tab gilt
            nur für Refetches DERSELBEN Person. */}
        {tab === 'stammdaten' && <MasterDataTab key={e.id} employee={e} contracts={contracts} />}
        {tab === 'vertrag' && <ContractsTab employeeId={employeeId} employee={e} />}
        {tab === 'dokumente' && <DocumentsTab employeeId={employeeId} />}
        {tab === 'qualifikationen' && <QualificationsTab employeeId={employeeId} />}
        {tab === 'arbeitsmittel' && <EquipmentTab employeeId={employeeId} employee={e} />}
        {tab === 'organisation' && <OrgTab employee={e} reportingLine={data.reporting_line} />}
        {tab === 'abwesenheit' && <EmployeeAbsenceTab employeeId={employeeId} />}
        {tab === 'verguetung' && (
          <EmployeeCompensationTab employeeId={employeeId} employeeName={`${e.first_name} ${e.last_name}`} />
        )}
      </div>
      <div className="page__foot">{backButton}</div>
    </>
  );
}

/**
 * Fristen im Kopf der Akte: laufende Probezeit der aktuellen Vertragsversion
 * und ein Aufenthaltstitel, der in RESIDENCE_PERMIT_WARN_DAYS abläuft oder
 * abgelaufen ist (dieselben Grenzen wie das Dashboard-Widget).
 */
function HeaderDeadlines({ employee, contracts }: { employee: EmployeeRow; contracts: ContractDto[] | undefined }) {
  const today = todayIsoLocal();
  const current = contracts?.find((c) => c.valid_from <= today && (c.valid_to === null || c.valid_to >= today));
  const probation =
    current?.probation_end && current.probation_end >= today
      ? probationText(current.valid_from, current.probation_end, formatDate)
      : null;
  const permitUntil = employee.residence_permit_until;
  const permitWarn = permitUntil !== null && permitUntil <= addDaysIso(today, RESIDENCE_PERMIT_WARN_DAYS);
  const permitLabel = employee.residence_permit
    ? (RESIDENCE_PERMIT_LABELS[employee.residence_permit as ResidencePermitType] ?? 'Aufenthaltstitel')
    : 'Aufenthaltstitel';
  return (
    <>
      {probation && <Badge tone="yellow">Probezeit {probation}</Badge>}
      {/* Fällige Vertragsversion, deren Übernahme an den Typregeln scheiterte (Tab Vertrag nennt den Grund). */}
      {contracts?.some((c) => c.mirror_pending === 1 && c.mirror_error) && (
        <Badge tone="red">Vertragsversion nicht übernommen</Badge>
      )}
      {permitWarn && permitUntil && (
        <Tooltip
          content={
            <>
              <span className="hm-tooltip__title">{permitLabel}</span>
              <span className="hm-tooltip__line">gültig bis {formatDate(permitUntil)}</span>
            </>
          }
        >
          <span>
            <Badge tone={permitUntil < today ? 'red' : 'yellow'}>
              {permitUntil < today ? 'Aufenthaltstitel abgelaufen' : `Aufenthaltstitel bis ${formatDate(permitUntil)}`}
            </Badge>
          </span>
        </Tooltip>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Stammdaten
// ---------------------------------------------------------------------------

/** `contracts`: Versionen aus dem Kopf der Akte (derselbe Query), für den Hinweis unter dem Jahresurlaub. */
function MasterDataTab({ employee, contracts }: { employee: EmployeeRow; contracts: ContractDto[] | undefined }) {
  const toast = useToast();
  const { can } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [form, setForm] = useState<EmployeeFormState>(() => employeeToForm(employee));
  const [dirty, setDirty] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Stand, auf dem die aktuellen Eingaben basieren: liefert das Feld-Diff beim
  // Speichern und den expected_updated_at-Wert für die optimistische Sperre.
  const [base, setBase] = useState(() => ({
    updated_at: employee.updated_at,
    form: employeeToForm(employee),
  }));
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  useEffect(() => {
    // Fokus-Refetches (staleTime 500 ms, Mehrplatzbetrieb) geben `employee`
    // laufend neue Identitäten. Bei offenen Eingaben darf das Formular dem
    // Server NICHT folgen — sonst verschwindet Getipptes kommentarlos.
    if (dirtyRef.current) return;
    setForm(employeeToForm(employee));
    setBase({ updated_at: employee.updated_at, form: employeeToForm(employee) });
  }, [employee]);

  const set = (patch: Partial<EmployeeFormState>) => {
    setForm((f) => ({ ...f, ...patch }));
    setDirty(true);
  };

  // Ausdrückliche Nutzeraktion — nur hier dürfen offene Eingaben verworfen werden.
  const adoptServerState = () => {
    setConflictMessage(null);
    setForm(employeeToForm(employee));
    setBase({ updated_at: employee.updated_at, form: employeeToForm(employee) });
    setDirty(false);
    qc.invalidateQueries({ queryKey: ['employees', 'detail', employee.id] });
  };

  const save = useMutation({
    mutationFn: async (): Promise<{ employee: EmployeeRow; contract_notice?: string }> => {
      const changes = formToPayload(form, base.form);
      // Zurückgetippte Eingaben ergeben ein leeres Diff — nichts zu speichern.
      if (Object.keys(changes).length === 0) return { employee };
      return api.patch<{ employee: EmployeeRow; contract_notice?: string }>(`/api/employees/${employee.id}`, {
        ...changes,
        expected_updated_at: base.updated_at,
      });
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['employees'] });
      qc.invalidateQueries({ queryKey: ['org'] });
      // Stunden, Urlaub und Art korrigieren auch die geltende Vertragsversion.
      qc.invalidateQueries({ queryKey: ['contracts'] });
      // Eine geplante Vertragsversion bleibt; der Hinweis verlangt eine Pruefung
      // und steht deshalb laenger als die Erfolgsmeldung.
      if (res.contract_notice) toast.success(`Stammdaten gespeichert. ${res.contract_notice}`, { duration: 15000 });
      else toast.success('Stammdaten gespeichert');
      setConflictMessage(null);
      setDirty(false);
      // Snapshot direkt aus der PATCH-Antwort setzen statt auf den Refetch zu
      // warten — sonst trüge ein schneller Folge-Save den alten updated_at.
      setForm(employeeToForm(res.employee));
      setBase({ updated_at: res.employee.updated_at, form: employeeToForm(res.employee) });
    },
    onError: (e: Error) => {
      if (e instanceof ApiRequestError && e.status === 409) {
        // Die Eingaben bleiben stehen; ob neu geladen wird, entscheidet die
        // Person im Banner — nie automatisch.
        setConflictMessage(e.message);
        return;
      }
      toast.error(e.message);
    },
  });

  // Ein Refetch hat während der Bearbeitung einen neueren Stand gebracht:
  // vorwarnen, damit der 409 beim Speichern nicht überraschend kommt.
  // Nur „neuer als“, nicht „ungleich“: Direkt nach dem Speichern setzt die
  // PATCH-Antwort base.updated_at sofort, während der `employee`-Prop bis zum
  // Refetch den ÄLTEREN Cache-Stand trägt — bloße Ungleichheit zeigte dann
  // fälschlich „zwischenzeitlich geändert“. Das Format 'YYYY-MM-DD HH:MM:SS'
  // sortiert lexikografisch korrekt.
  const remoteChanged = dirty && employee.updated_at > base.updated_at;

  const remove = useMutation({
    mutationFn: () => api.delete(`/api/employees/${employee.id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['employees'] });
      toast.success('Mitarbeitende Person wurde gelöscht.');
      navigate('/personal/mitarbeitende');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="stack">
      {conflictMessage ? (
        <Notice tone="danger">
          {conflictMessage} „Neu laden“ ersetzt das Formular durch den aktuellen Serverstand. Ihre nicht
          gespeicherten Eingaben gehen dabei verloren.{' '}
          <button className="hm-btn hm-btn--sm hm-btn--secondary" style={{ marginTop: 6 }} onClick={adoptServerState}>
            Personalakte neu laden
          </button>
        </Notice>
      ) : remoteChanged ? (
        <Notice tone="warning">
          Dieser Datensatz wurde zwischenzeitlich geändert. Ihre Eingaben bleiben erhalten. Beim Speichern wird
          geprüft, ob sich die Änderungen überschneiden.
        </Notice>
      ) : null}
      <Card title="Person & Kontakt">
        <PersonFields form={form} set={set} />
      </Card>
      <Card title="Beschäftigung">
        <EmploymentFields
          form={form}
          set={set}
          contractNote={contracts === undefined ? undefined : contractNoteFor(contracts, todayIsoLocal())}
        />
      </Card>
      <Card title="Finanzen, Steuer & Sozialversicherung">
        <FinanceFields form={form} set={set} />
      </Card>
      {can('schwerbehinderung') && (
        <Card title="Schwerbehinderung">
          <DisabilityFields form={form} set={set} readOnly={!can('schwerbehinderung', 'bearbeiten')} />
        </Card>
      )}
      <div className="row row--between">
        <button className="hm-btn hm-btn--danger" onClick={() => setConfirmDelete(true)}>
          <Trash2 size={16} /> Löschen
        </button>
        <button
          className="hm-btn hm-btn--primary"
          disabled={!dirty || save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending ? 'Wird gespeichert…' : 'Änderungen speichern'}
        </button>
      </div>
      <ConfirmDialog
        open={confirmDelete}
        title="Mitarbeitende Person löschen?"
        confirmLabel="Endgültig löschen"
        message={
          <>
            <p>
              {employee.first_name} {employee.last_name} wird endgültig gelöscht. Das lässt sich nicht rückgängig
              machen.
            </p>
            <p style={{ marginTop: 8 }}>Gelöscht werden alle zugehörigen Daten:</p>
            <ul style={{ margin: '6px 0 0 18px' }}>
              <li>Abwesenheiten, Anträge und Krankmeldungen</li>
              <li>Verträge und Vertragsdokumente</li>
              <li>Dokumente der Personalakte samt Dateien</li>
              <li>Gehaltsdaten, Rechnungen und Bescheinigungen</li>
              <li>Bewertungen, Beurteilungen und Schulungen</li>
            </ul>
            <p style={{ marginTop: 8 }}>
              Für die Aufbewahrung nach dem Austritt setzen Sie stattdessen den Status auf „ausgeschieden“.
            </p>
          </>
        }
        onConfirm={() => remove.mutate()}
        onClose={() => setConfirmDelete(false)}
      />
    </div>
  );
}

/** Hinweis-/Konfliktbanner der Stammdaten-Maske (Töne aus den Theme-Variablen). */
function Notice({ tone, children }: { tone: 'warning' | 'danger'; children: React.ReactNode }) {
  const accent = tone === 'danger' ? 'var(--danger)' : 'var(--warning)';
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      style={{
        display: 'flex',
        gap: 9,
        alignItems: 'flex-start',
        padding: '9px 12px',
        borderRadius: 'var(--radius-sm)',
        borderLeft: `3px solid ${accent}`,
        background: tone === 'danger' ? 'var(--danger-bg)' : 'var(--warning-bg)',
        color: 'var(--text-secondary)',
        fontSize: 'var(--text-sm)',
        lineHeight: 1.5,
      }}
    >
      <span style={{ color: accent, flexShrink: 0, marginTop: 1 }} aria-hidden="true">
        <AlertTriangle size={15} />
      </span>
      <span>{children}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Verträge (Historie als Timeline)
// ---------------------------------------------------------------------------

/** Arbeitswoche einer Version für die Zeile im Tab Vertrag; ohne Angabe nichts. */
function contractWeekLabel(c: ContractDto): string | null {
  const fixed = parseWeekdays(c.work_weekdays);
  if (fixed) return `Arbeitstage ${weekdaysLabel(fixed)}`;
  if (c.work_days_per_week !== null) return `${c.work_days_per_week.toLocaleString(LOCALE)} Tage je Woche, flexibel`;
  return null;
}

/** Farbe je Zustand (Regel und Texte: contractState in @ohrganize/shared, wie im Backend). */
const CONTRACT_STATE_TONES: Record<ContractState, BadgeTone> = {
  aktuell: 'green',
  geplant: 'blue',
  gilt: 'green',
  abgelaufen: 'neutral',
};

function ContractsTab({ employeeId, employee }: { employeeId: number; employee: EmployeeRow }) {
  const { data: contracts, isLoading } = useContracts(employeeId);
  const [modalOpen, setModalOpen] = useState(false);
  const [correct, setCorrect] = useState<ContractDto | null>(null);
  const [preview, setPreview] = useState<FilePreviewTarget | null>(null);
  const today = todayIsoLocal();

  if (isLoading) return <Spinner center />;

  return (
    <Card
      title="Vertragshistorie"
      actions={
        <button
          className="hm-btn hm-btn--primary hm-btn--sm"
          onClick={() => {
            setCorrect(null);
            setModalOpen(true);
          }}
        >
          <Plus size={15} /> Neue Version
        </button>
      }
    >
      {(contracts?.length ?? 0) === 0 ? (
        <EmptyState
          icon={<FileText size={40} />}
          title="Noch kein Vertrag hinterlegt"
          hint="Legen Sie die erste Vertragsversion an. Spätere Änderungen erzeugen neue Versionen mit lückenloser Historie."
        />
      ) : (
        <div className="stack">
          {contracts!.map((c, i) => {
            const state = contractState(c, i === 0, today);
            // Aus der Akte festgehaltene Werte (freezeEntitlementInputs): sonst saehen sie wie Eingaben aus.
            const frozenNote = entitlementFrozenNote(c.entitlement_frozen);
            return (
            <div
              key={c.id}
              className="row"
              style={{
                alignItems: 'flex-start',
                gap: 14,
                paddingBottom: i < contracts!.length - 1 ? 16 : 0,
                borderBottom: i < contracts!.length - 1 ? '1px solid var(--border)' : undefined,
              }}
            >
              <div style={{ paddingTop: 3 }}>
                <Badge tone={CONTRACT_STATE_TONES[state]}>{CONTRACT_STATE_LABELS[state]}</Badge>
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 600 }}>
                  {c.employee_type ? `${EMPLOYEE_TYPE_LABELS[c.employee_type]} · ` : ''}
                  {CONTRACT_TYPE_LABELS[c.contract_type]} · {formatDate(c.valid_from)} bis{' '}
                  {c.valid_to ? formatDate(c.valid_to) : 'unbefristet'}
                </div>
                <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', marginTop: 3 }}>
                  {[
                    c.weekly_hours !== null ? `${c.weekly_hours} Std./Woche` : null,
                    c.annual_leave_days !== null ? `${c.annual_leave_days} Urlaubstage` : null,
                    contractWeekLabel(c),
                    c.notice_period_weeks !== null ? `Kündigungsfrist ${c.notice_period_weeks} Wochen` : null,
                    c.probation_end ? `Probezeit ${probationText(c.valid_from, c.probation_end, formatDate)}` : null,
                    c.fixed_term_reason ? `Befristung: ${c.fixed_term_reason}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || '—'}
                </div>
                {c.note && (
                  <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', marginTop: 3 }}>
                    {c.note}
                  </div>
                )}
                {frozenNote && (
                  <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', marginTop: 3 }}>
                    {frozenNote}
                  </div>
                )}
                {c.mirror_pending === 1 && !c.mirror_error && state === 'geplant' && (
                  <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', marginTop: 3 }}>
                    Stunden, Urlaub und Beschäftigungsart gehen am {formatDate(c.valid_from)} in die Personalakte.
                  </div>
                )}
                {c.mirror_pending === 1 && c.mirror_error && (
                  <div style={{ marginTop: 8 }}>
                    <Notice tone="danger">
                      Noch nicht in die Personalakte übernommen: {c.mirror_error}. Sobald die Stammdaten passen,
                      gilt die Version (nach dem Speichern der Stammdaten sofort, sonst beim nächsten stündlichen
                      Versuch).
                    </Notice>
                  </div>
                )}
              </div>
              <div className="row">
                {c.document_file_id && (
                  <Tooltip content={<span className="hm-tooltip__title">Vertragsdokument ansehen</span>}>
                    <button
                      className="hm-btn hm-btn--ghost hm-btn--sm"
                      aria-label="Vertragsdokument ansehen"
                      onClick={() =>
                        setPreview({
                          signPath: fileSignPath(c.document_file_id!),
                          title: `Vertrag ab ${formatDate(c.valid_from)}`,
                        })
                      }
                    >
                      <FileSearch size={15} />
                    </button>
                  </Tooltip>
                )}
                {c.document_file_id && (
                  <Tooltip content={<span className="hm-tooltip__title">Vertragsdokument herunterladen</span>}>
                    <button
                      className="hm-btn hm-btn--ghost hm-btn--sm"
                      aria-label="Vertragsdokument herunterladen"
                      onClick={() => downloadFile(c.document_file_id!)}
                    >
                      <Download size={15} />
                    </button>
                  </Tooltip>
                )}
                {contractCorrectable(state, i === 0) && (
                  <button
                    className="hm-btn hm-btn--secondary hm-btn--sm"
                    onClick={() => {
                      setCorrect(c);
                      setModalOpen(true);
                    }}
                  >
                    <Pencil size={14} /> Korrigieren
                  </button>
                )}
              </div>
            </div>
            );
          })}
        </div>
      )}
      <ContractModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        employeeId={employeeId}
        correct={correct}
        employee={employee}
      />
      <FilePreviewModal target={preview} onClose={() => setPreview(null)} />
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Dokumente des Mitarbeitenden
// ---------------------------------------------------------------------------

export function expiryBadge(doc: DocumentRow): React.ReactNode {
  if (doc.days_until_expiry === null || doc.expiry_date === null) return null;
  if (doc.days_until_expiry < 0) return <Badge tone="red">abgelaufen</Badge>;
  if (doc.days_until_expiry <= doc.reminder_days)
    return <Badge tone="yellow">läuft in {doc.days_until_expiry} Tagen ab</Badge>;
  return null;
}

function DocumentsTab({ employeeId }: { employeeId: number }) {
  const { data: documents, isLoading } = useDocuments({ employee_id: employeeId, include_superseded: true });
  const [uploadOpen, setUploadOpen] = useState(false);
  const [newVersionOf, setNewVersionOf] = useState<DocumentRow | null>(null);
  const [editing, setEditing] = useState<DocumentRow | null>(null);
  const [preview, setPreview] = useState<FilePreviewTarget | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<DocumentRow | null>(null);
  const qc = useQueryClient();
  const toast = useToast();
  // Wie in der zentralen Ablage (DocumentsPage): DELETE /api/documents/:id
  // entfernt mit dem Eintrag auch die Datei, sofern nichts anderes auf sie zeigt.
  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/api/documents/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['documents'] });
      toast.success('Dokument gelöscht');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (isLoading) return <Spinner center />;

  return (
    <Card
      title="Dokumente"
      flush
      actions={
        <button
          className="hm-btn hm-btn--primary hm-btn--sm"
          onClick={() => {
            setNewVersionOf(null);
            setUploadOpen(true);
          }}
        >
          <Plus size={15} /> Dokument hochladen
        </button>
      }
    >
      {(documents?.length ?? 0) === 0 ? (
        <EmptyState
          icon={<FileClock size={40} />}
          title="Keine Dokumente vorhanden"
          hint="Verträge, Zeugnisse und Bescheinigungen werden hier versioniert abgelegt."
        />
      ) : (
        <div className="hm-table-wrap">
          <table className="hm-table">
            <thead>
              <tr>
                <th>Titel</th>
                <th>Kategorie</th>
                <th>Version</th>
                <th>Ablauf</th>
                <th>Hochgeladen</th>
                <th style={{ width: 150 }} />
              </tr>
            </thead>
            <tbody>
              {documents!.map((d) => (
                <tr key={d.id} style={{ opacity: d.is_superseded ? 0.55 : 1 }}>
                  <td>
                    {filePreviewType(d.mime_type) ? (
                      <button
                        type="button"
                        className="hm-title-button"
                        onClick={() => setPreview({ signPath: fileSignPath(d.file_id), title: d.title })}
                      >
                        {d.title}
                      </button>
                    ) : (
                      <div style={{ fontWeight: 600 }}>{d.title}</div>
                    )}
                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                      {d.original_name}
                      {d.note ? ` · ${d.note}` : ''}
                    </div>
                  </td>
                  <td>
                    <span className="row" style={{ gap: 6 }}>
                      <Badge tone="neutral">{DOCUMENT_CATEGORY_LABELS[d.category]}</Badge>
                      <SourceBadge source={d.source} />
                      <VisibilityBadge visibility={d.visibility} />
                    </span>
                  </td>
                  <td>
                    v{d.version} {d.is_superseded ? <Badge tone="neutral">abgelöst</Badge> : null}
                  </td>
                  <td>
                    {d.expiry_date ? formatDate(d.expiry_date) : '—'} {expiryBadge(d)}
                  </td>
                  <td>{formatDate(d.created_at.slice(0, 10))}</td>
                  <td>
                    <div className="row" style={{ justifyContent: 'flex-end' }}>
                      <VisibilityToggle doc={d} />
                      {filePreviewType(d.mime_type) && (
                        <Tooltip content="Ansehen">
                          <button
                            className="hm-btn hm-btn--ghost hm-btn--sm hm-btn--icon"
                            aria-label="Ansehen"
                            onClick={() => setPreview({ signPath: fileSignPath(d.file_id), title: d.title })}
                          >
                            <FileSearch size={15} />
                          </button>
                        </Tooltip>
                      )}
                      <Tooltip content="Herunterladen">
                        <button
                          className="hm-btn hm-btn--ghost hm-btn--sm hm-btn--icon"
                          aria-label="Herunterladen"
                          onClick={() => downloadFile(d.file_id)}
                        >
                          <Download size={15} />
                        </button>
                      </Tooltip>
                      <Tooltip content={<span className="hm-tooltip__title">Metadaten bearbeiten</span>}>
                        <button
                          className="hm-btn hm-btn--ghost hm-btn--sm hm-btn--icon"
                          aria-label="Metadaten bearbeiten"
                          onClick={() => setEditing(d)}
                        >
                          <Pencil size={15} />
                        </button>
                      </Tooltip>
                      {!d.is_superseded && (
                        <Tooltip content="Neue Version hochladen">
                          <button
                            className="hm-btn hm-btn--ghost hm-btn--sm hm-btn--icon"
                            aria-label="Neue Version hochladen"
                            onClick={() => {
                              setNewVersionOf(d);
                              setUploadOpen(true);
                            }}
                          >
                            <FilePlus2 size={15} />
                          </button>
                        </Tooltip>
                      )}
                      <Tooltip content="Löschen">
                        <button
                          className="hm-btn hm-btn--ghost hm-btn--sm hm-btn--icon"
                          aria-label="Löschen"
                          onClick={() => setConfirmDelete(d)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </Tooltip>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <DocumentUploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        fixedEmployeeId={employeeId}
        supersedes={newVersionOf}
      />
      <DocumentEditModal doc={editing} onClose={() => setEditing(null)} />
      <FilePreviewModal target={preview} onClose={() => setPreview(null)} />
      <ConfirmDialog
        open={confirmDelete !== null}
        title="Dokument löschen?"
        message={`„${confirmDelete?.title ?? ''}“${
          confirmDelete?.is_superseded ? ` (Version ${confirmDelete.version})` : ''
        } wird mit seiner Datei aus der Personalakte gelöscht. Das lässt sich nicht rückgängig machen.`}
        onConfirm={() => confirmDelete && remove.mutate(confirmDelete.id)}
        onClose={() => setConfirmDelete(null)}
      />
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Organisation & Reporting-Line
// ---------------------------------------------------------------------------

function OrgTab({
  employee,
  reportingLine,
}: {
  employee: EmployeeRow;
  reportingLine: { id: number; name: string; job_title: string | null }[];
}) {
  const navigate = useNavigate();
  return (
    <div className="stack">
      <Card
        title="Organisatorische Zuordnung"
        actions={
          // Das Organigramm zeigt nur aktive Personen; der Sprung liefe bei
          // Ausgeschiedenen ins Leere.
          employee.status === 'aktiv' ? (
            <button
              className="hm-btn hm-btn--secondary hm-btn--sm"
              onClick={() => navigate(`/personal/organisation?tab=organigramm&person=${employee.id}`)}
            >
              <Network size={14} /> Im Organigramm zeigen
            </button>
          ) : undefined
        }
      >
        <div className="hm-form-grid">
          <ReadonlyField label="Abteilung" value={employee.department_name} />
          <ReadonlyField label="Team" value={employee.team_name} />
          <ReadonlyField label="Standort" value={employee.location_name} />
          <ReadonlyField label="Vorgesetzte:r" value={employee.manager_name} />
        </div>
        <p style={{ marginTop: 12, fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
          Zuordnungen ändern Sie im Tab „Stammdaten“ (Bereich Beschäftigung) oder per
          Massenbearbeitung in der Übersicht.
        </p>
      </Card>
      <Card title="Reporting-Line">
        {reportingLine.length === 0 ? (
          <EmptyState
            icon={<Users size={40} />}
            title="Keine Vorgesetzten hinterlegt"
            hint="Diese Person steht an der Spitze der Reporting-Line oder hat noch keine Zuordnung."
          />
        ) : (
          <div className="stack" style={{ gap: 10 }}>
            <div className="row">
              <Avatar name={`${employee.first_name} ${employee.last_name}`} size={30} />
              <div>
                <div style={{ fontWeight: 600 }}>
                  {employee.first_name} {employee.last_name}
                </div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                  {employee.job_title ?? '—'}
                </div>
              </div>
            </div>
            {reportingLine.map((m, i) => (
              <div key={m.id} className="row" style={{ paddingLeft: (i + 1) * 22 }}>
                <span style={{ color: 'var(--text-muted)' }}>↳</span>
                <Avatar name={m.name} size={30} />
                <button
                  className="hm-btn hm-btn--ghost hm-btn--sm"
                  onClick={() =>
                    navigate(`/personal/mitarbeitende/${m.id}`, {
                      state: backToState(
                        `/personal/mitarbeitende/${employee.id}?tab=organisation`,
                        `Zurück zu ${employee.first_name} ${employee.last_name}`,
                      ),
                    })
                  }
                >
                  <span style={{ fontWeight: 600 }}>{m.name}</span>
                  <span style={{ color: 'var(--text-muted)' }}>{m.job_title ?? ''}</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

function ReadonlyField({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="hm-field">
      <span className="hm-field__label">{label}</span>
      <div style={{ fontWeight: 550 }}>{value ?? '—'}</div>
    </div>
  );
}
