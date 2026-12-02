import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Award, Download, FileSearch, Laptop, Pencil, Plus, Trash2, Undo2 } from 'lucide-react';
import {
  EQUIPMENT_IDENTIFIER_HINTS,
  EQUIPMENT_KINDS,
  EQUIPMENT_KIND_LABELS,
  EQUIPMENT_RETURN_NOTICE_DAYS,
  QUALIFICATION_SUGGESTIONS,
  addDaysIso,
  equipmentOutstanding,
  formatDate,
  qualificationState,
  todayIsoLocal,
  type EmployeeEquipment,
  type EmployeeQualification,
  type EquipmentKind,
  type QualificationState,
} from '@ohrganize/shared';
import { api, downloadFile, uploadFile } from '../../api/client';
import { Badge, Card, EmptyState, Field, Spinner, type BadgeTone } from '../../components/ui';
import { ConfirmDialog, Modal } from '../../components/Modal';
import { FilePicker } from '../../components/FilePicker';
import { FilePreviewModal, fileSignPath, type FilePreviewTarget } from '../../components/FilePreview';
import { Select } from '../../components/Select';
import { Tooltip } from '../../components/Tooltip';
import { useToast } from '../../components/Toast';
import { LOCALE } from '../../lib/locale';
import type { EmployeeRow } from './api';

/*
 * Qualifikationen und Arbeitsmittel in der Personalakte (Routen in
 * backend/modules/employees/recordRoutes.ts). Die Query-Keys liegen unter
 * dem Präfix 'employees', damit eine Invalidierung der Personaldaten sie
 * mitnimmt; nach einer Änderung zusätzlich das Dashboard (Fristen-Widget).
 */

const qualificationsKey = (employeeId: number) => ['employees', 'qualifications', employeeId] as const;
const equipmentKey = (employeeId: number) => ['employees', 'equipment', employeeId] as const;

function useInvalidateRecords() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ['employees'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
}

const QUALIFICATION_TONES: Record<QualificationState, BadgeTone> = {
  unbefristet: 'neutral',
  gueltig: 'green',
  laeuft_ab: 'yellow',
  abgelaufen: 'red',
};

function QualificationBadge({ validUntil }: { validUntil: string | null }) {
  const state = qualificationState(validUntil, todayIsoLocal());
  if (state === 'unbefristet' || state === 'gueltig') return null;
  return <Badge tone={QUALIFICATION_TONES[state]}>{state === 'abgelaufen' ? 'abgelaufen' : 'läuft bald ab'}</Badge>;
}

// ---------------------------------------------------------------------------
// Qualifikationen
// ---------------------------------------------------------------------------

export function QualificationsTab({ employeeId }: { employeeId: number }) {
  const toast = useToast();
  const invalidate = useInvalidateRecords();
  const { data, isLoading } = useQuery({
    queryKey: qualificationsKey(employeeId),
    queryFn: () =>
      api.get<{ qualifications: EmployeeQualification[] }>(`/api/employees/${employeeId}/qualifications`),
  });
  const [editing, setEditing] = useState<EmployeeQualification | 'new' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<EmployeeQualification | null>(null);
  const [preview, setPreview] = useState<FilePreviewTarget | null>(null);

  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/api/employees/${employeeId}/qualifications/${id}`),
    onSuccess: () => {
      invalidate();
      toast.success('Qualifikation gelöscht');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (isLoading) return <Spinner center />;
  const rows = data?.qualifications ?? [];

  return (
    <Card
      title="Qualifikationen"
      flush
      actions={
        <button className="hm-btn hm-btn--primary hm-btn--sm" onClick={() => setEditing('new')}>
          <Plus size={15} /> Qualifikation hinzufügen
        </button>
      }
    >
      {rows.length === 0 ? (
        <EmptyState
          icon={<Award size={40} />}
          title="Noch keine Qualifikationen"
          hint="Zum Beispiel Führerscheinklassen, Ersthelfer- oder Staplerschein, mit Gültigkeit und Nachweis."
        />
      ) : (
        <div className="hm-table-wrap">
          <table className="hm-table">
            <thead>
              <tr>
                <th>Qualifikation</th>
                <th>Erworben</th>
                <th>Gültig bis</th>
                <th>Nachweis</th>
                <th style={{ width: 96 }} />
              </tr>
            </thead>
            <tbody>
              {rows.map((q) => (
                <tr key={q.id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{q.name}</div>
                    {(q.detail || q.note) && (
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                        {[q.detail, q.note].filter(Boolean).join(' · ')}
                      </div>
                    )}
                  </td>
                  <td>{q.acquired_on ? formatDate(q.acquired_on) : '—'}</td>
                  <td>
                    <span className="row" style={{ gap: 6 }}>
                      {q.valid_until ? formatDate(q.valid_until) : 'unbefristet'}
                      <QualificationBadge validUntil={q.valid_until} />
                    </span>
                  </td>
                  <td>
                    {q.file_id ? (
                      <span className="row" style={{ gap: 2 }}>
                        <Tooltip content="Nachweis ansehen">
                          <button
                            className="hm-btn hm-btn--ghost hm-btn--sm hm-btn--icon"
                            aria-label="Nachweis ansehen"
                            onClick={() =>
                              setPreview({ signPath: fileSignPath(q.file_id!), title: `Nachweis: ${q.name}` })
                            }
                          >
                            <FileSearch size={15} />
                          </button>
                        </Tooltip>
                        <Tooltip content="Nachweis herunterladen">
                          <button
                            className="hm-btn hm-btn--ghost hm-btn--sm hm-btn--icon"
                            aria-label="Nachweis herunterladen"
                            onClick={() => downloadFile(q.file_id!).catch((e: Error) => toast.error(e.message))}
                          >
                            <Download size={15} />
                          </button>
                        </Tooltip>
                      </span>
                    ) : (
                      <span style={{ color: 'var(--text-muted)' }}>—</span>
                    )}
                  </td>
                  <td>
                    <div className="row" style={{ justifyContent: 'flex-end' }}>
                      <Tooltip content="Bearbeiten">
                        <button
                          className="hm-btn hm-btn--ghost hm-btn--sm hm-btn--icon"
                          aria-label="Bearbeiten"
                          onClick={() => setEditing(q)}
                        >
                          <Pencil size={15} />
                        </button>
                      </Tooltip>
                      <Tooltip content="Löschen">
                        <button
                          className="hm-btn hm-btn--ghost hm-btn--sm hm-btn--icon"
                          aria-label="Löschen"
                          onClick={() => setConfirmDelete(q)}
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
      <QualificationModal
        employeeId={employeeId}
        editing={editing}
        onClose={() => setEditing(null)}
        onSaved={invalidate}
      />
      <FilePreviewModal target={preview} onClose={() => setPreview(null)} />
      <ConfirmDialog
        open={confirmDelete !== null}
        title="Qualifikation löschen?"
        message={`„${confirmDelete?.name ?? ''}“ wird${
          confirmDelete?.file_id ? ' samt Nachweis' : ''
        } aus der Personalakte gelöscht.`}
        onConfirm={() => confirmDelete && remove.mutate(confirmDelete.id)}
        onClose={() => setConfirmDelete(null)}
      />
    </Card>
  );
}

interface QualificationForm {
  name: string;
  detail: string;
  acquired_on: string;
  valid_until: string;
  file_id: number | null;
  note: string;
}

function QualificationModal({
  employeeId,
  editing,
  onClose,
  onSaved,
}: {
  employeeId: number;
  editing: EmployeeQualification | 'new' | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [form, setForm] = useState<QualificationForm>(emptyQualification());
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  // Nachweis vor der ersten neuen Auswahl: Wer die Auswahl wieder entfernt,
  // kehrt zu ihm zurück. Entfernen des hinterlegten Nachweises geht nur über
  // „Nachweis entfernen“ (beim Speichern löscht der Server die Datei).
  const fileIdBeforePick = useRef<number | null>(null);
  const open = editing !== null;
  const existing = editing !== null && editing !== 'new' ? editing : null;
  // Solange hochgeladen oder gespeichert wird, bleibt der Dialog offen: Das
  // Ergebnis landete sonst im nächsten geöffneten Formular (andere
  // Qualifikation), und dessen Eingaben gingen mit dem Erfolg verloren.
  const close = () => {
    if (!uploading && !save.isPending) onClose();
  };
  // Schon vergebene Arten als Vorschlag, damit dieselbe Qualifikation überall
  // gleich heißt (Filter der Personalliste).
  const { data: names } = useQuery({
    queryKey: ['employees', 'qualification-names'],
    queryFn: () => api.get<{ names: { name: string; count: number }[] }>('/api/employees/qualification-names'),
    enabled: open,
  });
  const suggestions = [...new Set([...QUALIFICATION_SUGGESTIONS, ...(names?.names.map((n) => n.name) ?? [])])].sort(
    (a, b) => a.localeCompare(b, LOCALE),
  );

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setForm(
      existing
        ? {
            name: existing.name,
            detail: existing.detail ?? '',
            acquired_on: existing.acquired_on ?? '',
            valid_until: existing.valid_until ?? '',
            file_id: existing.file_id,
            note: existing.note ?? '',
          }
        : emptyQualification(),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, existing?.id]);

  const set = (patch: Partial<QualificationForm>) => setForm((f) => ({ ...f, ...patch }));

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: form.name.trim(),
        detail: form.detail.trim() || null,
        acquired_on: form.acquired_on || null,
        valid_until: form.valid_until || null,
        file_id: form.file_id,
        note: form.note.trim() || null,
      };
      return existing
        ? api.patch(`/api/employees/${employeeId}/qualifications/${existing.id}`, body)
        : api.post(`/api/employees/${employeeId}/qualifications`, body);
    },
    onSuccess: () => {
      onSaved();
      toast.success('Qualifikation gespeichert');
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Modal
      title={existing ? `Qualifikation bearbeiten: ${existing.name}` : 'Qualifikation hinzufügen'}
      open={open}
      onClose={close}
      footer={
        <>
          <button className="hm-btn hm-btn--secondary" onClick={close} disabled={uploading || save.isPending}>
            Abbrechen
          </button>
          <button
            className="hm-btn hm-btn--primary"
            disabled={!form.name.trim() || uploading || save.isPending}
            onClick={() => save.mutate()}
          >
            Speichern
          </button>
        </>
      }
    >
      <div className="hm-form-grid">
        <Field label="Art" required hint="Auswahl oder eigener Name">
          <input
            className="hm-input"
            list="qualification-names"
            value={form.name}
            maxLength={100}
            onChange={(e) => set({ name: e.target.value })}
          />
          <datalist id="qualification-names">
            {suggestions.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </Field>
        <Field label="Genauer" hint="z. B. Klassen B, BE oder Aussteller">
          <input
            className="hm-input"
            value={form.detail}
            maxLength={200}
            onChange={(e) => set({ detail: e.target.value })}
          />
        </Field>
        <Field label="Erworben am">
          <input
            className="hm-input"
            type="date"
            value={form.acquired_on}
            onChange={(e) => set({ acquired_on: e.target.value })}
          />
        </Field>
        <Field label="Gültig bis" hint="Leer = unbefristet">
          <input
            className="hm-input"
            type="date"
            value={form.valid_until}
            onChange={(e) => set({ valid_until: e.target.value })}
          />
        </Field>
        <Field label="Nachweis (optional)" span2>
          <FilePicker
            file={file}
            busy={uploading}
            hint="Scan oder Foto, zum Beispiel des Führerscheins"
            existingLabel={form.file_id && !file ? 'Nachweis hinterlegt' : undefined}
            onFile={async (picked) => {
              if (!picked) {
                setFile(null);
                set({ file_id: fileIdBeforePick.current });
                return;
              }
              if (!file) fileIdBeforePick.current = form.file_id;
              setFile(picked);
              setUploading(true);
              try {
                const res = await uploadFile(picked);
                set({ file_id: res.file.id });
              } catch (err) {
                setFile(null);
                toast.error(err instanceof Error ? err.message : 'Upload fehlgeschlagen');
              } finally {
                setUploading(false);
              }
            }}
          />
          {form.file_id && !file && (
            <button
              type="button"
              className="hm-btn hm-btn--ghost hm-btn--sm"
              style={{ marginTop: 6 }}
              onClick={() => set({ file_id: null })}
            >
              Nachweis entfernen
            </button>
          )}
        </Field>
        <Field label="Notiz" span2>
          <textarea className="hm-textarea" value={form.note} onChange={(e) => set({ note: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

function emptyQualification(): QualificationForm {
  return { name: '', detail: '', acquired_on: '', valid_until: '', file_id: null, note: '' };
}

// ---------------------------------------------------------------------------
// Arbeitsmittel
// ---------------------------------------------------------------------------

export function EquipmentTab({ employeeId, employee }: { employeeId: number; employee: EmployeeRow }) {
  const toast = useToast();
  const invalidate = useInvalidateRecords();
  const today = todayIsoLocal();
  const { data, isLoading } = useQuery({
    queryKey: equipmentKey(employeeId),
    queryFn: () => api.get<{ equipment: EmployeeEquipment[] }>(`/api/employees/${employeeId}/equipment`),
  });
  const [editing, setEditing] = useState<EmployeeEquipment | 'new' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<EmployeeEquipment | null>(null);

  const returned = useMutation({
    mutationFn: (id: number) => api.patch(`/api/employees/${employeeId}/equipment/${id}`, { returned_on: today }),
    onSuccess: () => {
      invalidate();
      toast.success('Rückgabe vermerkt');
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/api/employees/${employeeId}/equipment/${id}`),
    onSuccess: () => {
      invalidate();
      toast.success('Arbeitsmittel gelöscht');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (isLoading) return <Spinner center />;
  const rows = data?.equipment ?? [];
  const outstanding = rows.filter((r) => equipmentOutstanding(r, today)).length;
  // Dieselbe Grenze wie das Dashboard: erst ab EQUIPMENT_RETURN_NOTICE_DAYS
  // vor dem Austritt, sonst stuende der Hinweis bei einer Befristung ab dem
  // ersten Tag in der Akte.
  const exitNotice =
    employee.exit_date !== null && employee.exit_date !== undefined &&
    employee.exit_date <= addDaysIso(today, EQUIPMENT_RETURN_NOTICE_DAYS);

  return (
    <Card
      title="Arbeitsmittel"
      flush
      actions={
        <button className="hm-btn hm-btn--primary hm-btn--sm" onClick={() => setEditing('new')}>
          <Plus size={15} /> Arbeitsmittel ausgeben
        </button>
      }
    >
      {exitNotice && employee.exit_date && outstanding > 0 && (
        <div className="hm-notice" role="status" style={{ margin: '0 20px 12px' }}>
          {employee.exit_date >= today ? 'Austritt am' : 'Ausgetreten am'} {formatDate(employee.exit_date)}:{' '}
          {outstanding === 1 ? 'ein Arbeitsmittel ist' : `${outstanding} Arbeitsmittel sind`} noch nicht
          zurückgegeben.
        </div>
      )}
      {rows.length === 0 ? (
        <EmptyState
          icon={<Laptop size={40} />}
          title="Keine Arbeitsmittel ausgegeben"
          hint="Firmenhandy, Laptop, Dienstwagen, Schlüssel: was die Person bekommen hat und wann es zurückkam."
        />
      ) : (
        <div className="hm-table-wrap">
          <table className="hm-table">
            <thead>
              <tr>
                <th>Arbeitsmittel</th>
                <th>Kennung</th>
                <th>Ausgegeben</th>
                <th>Rückgabe</th>
                <th style={{ width: 150 }} />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const open = equipmentOutstanding(r, today);
                return (
                  <tr key={r.id} style={{ opacity: open ? 1 : 0.6 }}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{r.label}</div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                        {[EQUIPMENT_KIND_LABELS[r.kind], r.note].filter(Boolean).join(' · ')}
                      </div>
                    </td>
                    <td>{r.identifier ?? '—'}</td>
                    <td>{r.issued_on ? formatDate(r.issued_on) : '—'}</td>
                    <td>
                      {r.returned_on && !open ? (
                        formatDate(r.returned_on)
                      ) : r.returned_on ? (
                        <Badge tone="blue">Rückgabe am {formatDate(r.returned_on)}</Badge>
                      ) : (
                        <Badge tone="neutral">bei der Person</Badge>
                      )}
                    </td>
                    <td>
                      <div className="row" style={{ justifyContent: 'flex-end' }}>
                        {r.returned_on === null && (
                          <button
                            className="hm-btn hm-btn--secondary hm-btn--sm"
                            disabled={returned.isPending}
                            onClick={() => returned.mutate(r.id)}
                          >
                            <Undo2 size={14} /> Zurück
                          </button>
                        )}
                        <Tooltip content="Bearbeiten">
                          <button
                            className="hm-btn hm-btn--ghost hm-btn--sm hm-btn--icon"
                            aria-label="Bearbeiten"
                            onClick={() => setEditing(r)}
                          >
                            <Pencil size={15} />
                          </button>
                        </Tooltip>
                        <Tooltip content="Löschen">
                          <button
                            className="hm-btn hm-btn--ghost hm-btn--sm hm-btn--icon"
                            aria-label="Löschen"
                            onClick={() => setConfirmDelete(r)}
                          >
                            <Trash2 size={15} />
                          </button>
                        </Tooltip>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <EquipmentModal employeeId={employeeId} editing={editing} onClose={() => setEditing(null)} onSaved={invalidate} />
      <ConfirmDialog
        open={confirmDelete !== null}
        title="Arbeitsmittel löschen?"
        message={`„${confirmDelete?.label ?? ''}“ wird aus der Personalakte gelöscht. Für eine Rückgabe genügt „Zurück“, dann bleibt die Ausgabe nachvollziehbar.`}
        onConfirm={() => confirmDelete && remove.mutate(confirmDelete.id)}
        onClose={() => setConfirmDelete(null)}
      />
    </Card>
  );
}

interface EquipmentForm {
  kind: EquipmentKind;
  label: string;
  identifier: string;
  issued_on: string;
  returned_on: string;
  note: string;
}

function EquipmentModal({
  employeeId,
  editing,
  onClose,
  onSaved,
}: {
  employeeId: number;
  editing: EmployeeEquipment | 'new' | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const open = editing !== null;
  const existing = editing !== null && editing !== 'new' ? editing : null;
  const [form, setForm] = useState<EquipmentForm>(emptyEquipment());

  useEffect(() => {
    if (!open) return;
    setForm(
      existing
        ? {
            kind: existing.kind,
            label: existing.label,
            identifier: existing.identifier ?? '',
            issued_on: existing.issued_on ?? '',
            returned_on: existing.returned_on ?? '',
            note: existing.note ?? '',
          }
        : emptyEquipment(),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, existing?.id]);

  const set = (patch: Partial<EquipmentForm>) => setForm((f) => ({ ...f, ...patch }));

  const save = useMutation({
    mutationFn: () => {
      const body = {
        kind: form.kind,
        label: form.label.trim(),
        identifier: form.identifier.trim() || null,
        issued_on: form.issued_on || null,
        returned_on: form.returned_on || null,
        note: form.note.trim() || null,
      };
      return existing
        ? api.patch(`/api/employees/${employeeId}/equipment/${existing.id}`, body)
        : api.post(`/api/employees/${employeeId}/equipment`, body);
    },
    onSuccess: () => {
      onSaved();
      toast.success('Arbeitsmittel gespeichert');
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Modal
      title={existing ? `Arbeitsmittel bearbeiten: ${existing.label}` : 'Arbeitsmittel ausgeben'}
      open={open}
      onClose={onClose}
      footer={
        <>
          <button className="hm-btn hm-btn--secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button
            className="hm-btn hm-btn--primary"
            disabled={!form.label.trim() || save.isPending}
            onClick={() => save.mutate()}
          >
            Speichern
          </button>
        </>
      }
    >
      <div className="hm-form-grid">
        <Field label="Art" required>
          <Select className="hm-select" value={form.kind} onChange={(e) => set({ kind: e.target.value as EquipmentKind })}>
            {EQUIPMENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {EQUIPMENT_KIND_LABELS[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Bezeichnung" required hint="z. B. iPhone 15 oder VW Golf">
          <input
            className="hm-input"
            value={form.label}
            maxLength={200}
            onChange={(e) => set({ label: e.target.value })}
          />
        </Field>
        <Field label="Kennung" hint={EQUIPMENT_IDENTIFIER_HINTS[form.kind]}>
          <input
            className="hm-input"
            value={form.identifier}
            maxLength={200}
            onChange={(e) => set({ identifier: e.target.value })}
          />
        </Field>
        <Field label="Ausgegeben am">
          <input
            className="hm-input"
            type="date"
            value={form.issued_on}
            onChange={(e) => set({ issued_on: e.target.value })}
          />
        </Field>
        <Field label="Zurückgegeben am" hint="Leer = noch bei der Person">
          <input
            className="hm-input"
            type="date"
            value={form.returned_on}
            onChange={(e) => set({ returned_on: e.target.value })}
          />
        </Field>
        {form.kind === 'pkw' && (
          <div className="hm-notice span-2" role="note">
            Darf die Person den Dienstwagen privat nutzen, ist das ein geldwerter Vorteil. Den Sachbezug erfassen
            Sie unter Vergütung (Komponente „Sachbezug Dienstwagen“), damit er in die Lohnabrechnung geht.
          </div>
        )}
        <Field label="Notiz" span2>
          <textarea className="hm-textarea" value={form.note} onChange={(e) => set({ note: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

function emptyEquipment(): EquipmentForm {
  return { kind: 'firmenhandy', label: '', identifier: '', issued_on: todayIsoLocal(), returned_on: '', note: '' };
}
