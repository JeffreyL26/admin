import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowDownAZ, ArrowUpAZ, Columns3, Download, Plus, Search, UserCog, Users } from 'lucide-react';
import {
  EMPLOYEE_LIST_COLUMNS,
  EMPLOYEE_SORT_LABELS,
  EMPLOYEE_STATUS_LABELS,
  EMPLOYEE_TYPE_LABELS,
  HIGHEST_DEGREE_LABELS,
  SENIORITY_FORMAT_LABELS,
  nationalitiesLabel,
  nextSort,
  formatDate,
  formatSeniority,
  type EmployeeColumnDef,
  type EmployeeSortField,
  type EmployeeStatus,
  type EmployeeType,
  type SeniorityFormat,
} from '@ohrganize/shared';
import { Avatar, Badge, Card, EmptyState, PageHeader, Spinner, type BadgeTone } from '../../components/ui';
import { LongAbsenceBadge } from '../../components/LongAbsenceBadge';
import { MultiSelect } from '../../components/MultiSelect';
import { Popover } from '../../components/Popover';
import { useToast } from '../../components/Toast';
import { useDebounced } from '../../components/useDebounced';
import {
  EMPTY_FILTERS,
  downloadEmployeesCsv,
  useDepartments,
  useEmployeeList,
  useJobTitles,
  useQualificationNames,
  useLocations,
  useTeams,
  type EmployeeFilters,
  type EmployeeRow,
} from './api';
import { EmployeeCreateModal } from './EmployeeCreateModal';
import { BulkEditModal } from './BulkEditModal';
import { Select } from '../../components/Select';
import { Tooltip } from '../../components/Tooltip';
import { SortableTh } from '../../components/SortableTh';
import { TableScroller } from '../../components/TableScroller';
import { readJson, writeJson } from '../../lib/localStore';

export const TYPE_TONES: Record<EmployeeType, BadgeTone> = {
  vollzeit: 'blue',
  teilzeit: 'navy',
  minijob: 'yellow',
  werkstudent: 'green',
  praktikant: 'neutral',
  freiberufler: 'red',
  auszubildender: 'green',
};

/**
 * Spaltenauswahl und Senioritätsformat sind eine Arbeitsplatz-Einstellung, kein
 * Firmenstammdatum — sie liegen deshalb wie die Dashboard-Konfiguration lokal
 * je Gerät und nicht in der Datenbank.
 */
const VIEW_KEY = 'ohrganize.employeeList';

interface ViewConfig {
  columns: string[];
  seniorityFormat: SeniorityFormat;
}

const DEFAULT_VIEW: ViewConfig = {
  columns: EMPLOYEE_LIST_COLUMNS.filter((c) => c.defaultVisible).map((c) => c.id),
  seniorityFormat: 'jahre',
};

function loadView(): ViewConfig {
  try {
    const raw = localStorage.getItem(VIEW_KEY);
    if (!raw) return DEFAULT_VIEW;
    const parsed = JSON.parse(raw) as Partial<ViewConfig>;
    const known = new Set(EMPLOYEE_LIST_COLUMNS.map((c) => c.id));
    // Unbekannte Spalten aus einer älteren Version stillschweigend verwerfen,
    // damit ein Umbenennen später keine kaputte Ansicht hinterlässt.
    const columns = Array.isArray(parsed.columns)
      ? parsed.columns.filter((c) => known.has(c))
      : DEFAULT_VIEW.columns;
    return {
      columns: columns.length ? columns : DEFAULT_VIEW.columns,
      seniorityFormat: parsed.seniorityFormat === 'monate' ? 'monate' : 'jahre',
    };
  } catch {
    return DEFAULT_VIEW;
  }
}

/**
 * Filter und Sortierung, je Gerät gespeichert wie die Spaltenauswahl: Sie
 * überleben den Wechsel in eine Personalakte und zurück ebenso wie einen
 * Neustart. Die Suche bewusst nicht, ein alter Suchbegriff blendete beim
 * nächsten Öffnen still fast alle aus.
 */
const FILTERS_KEY = 'ohrganize.employeeList.filters';

type StoredFilters = Omit<EmployeeFilters, 'search'>;

function loadFilters(): EmployeeFilters {
  const raw = readJson<Partial<StoredFilters>>(FILTERS_KEY);
  if (!raw || typeof raw !== 'object') return EMPTY_FILTERS;
  const strings = <T extends string>(v: unknown, allowed: readonly string[]): T[] =>
    Array.isArray(v) ? (v.filter((x) => typeof x === 'string' && allowed.includes(x)) as T[]) : [];
  const ids = (v: unknown): number[] =>
    Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x) && x > 0) : [];
  return {
    search: '',
    status: Array.isArray(raw.status)
      ? strings<EmployeeStatus>(raw.status, Object.keys(EMPLOYEE_STATUS_LABELS))
      : EMPTY_FILTERS.status,
    employee_type: strings<EmployeeType>(raw.employee_type, Object.keys(EMPLOYEE_TYPE_LABELS)),
    job_title: Array.isArray(raw.job_title) ? raw.job_title.filter((x): x is string => typeof x === 'string') : [],
    department_id: ids(raw.department_id),
    team_id: ids(raw.team_id),
    location_id: ids(raw.location_id),
    qualification: Array.isArray(raw.qualification)
      ? raw.qualification.filter((x): x is string => typeof x === 'string')
      : [],
    sort: typeof raw.sort === 'string' && raw.sort in EMPLOYEE_SORT_LABELS ? raw.sort : EMPTY_FILTERS.sort,
    dir: raw.dir === 'desc' ? 'desc' : 'asc',
  };
}

/**
 * Zusatz zum Status (Elternzeit, Mutterschutz, Langzeitkrank): in der Spalte
 * Status, ohne sie beim Namen, damit er auch in der Vorgabeansicht steht.
 */
function cellContent(
  e: EmployeeRow,
  columnId: string,
  seniorityFormat: SeniorityFormat,
  statusShown: boolean,
): React.ReactNode {
  const longAbsence = <LongAbsenceBadge absence={e.long_absence} />;
  switch (columnId) {
    case 'name':
      return (
        <div className="row">
          <Avatar name={`${e.first_name} ${e.last_name}`} size={30} />
          <span style={{ fontWeight: 600 }}>
            {e.first_name} {e.last_name}
          </span>
          {e.executive === 1 && <Badge tone="navy">Leitungsebene</Badge>}
          {!statusShown && longAbsence}
        </div>
      );
    case 'personnel_number':
      return e.personnel_number ? (
        <span style={{ fontVariantNumeric: 'tabular-nums', fontFamily: 'var(--font-numeric)' }}>{e.personnel_number}</span>
      ) : (
        <span style={{ color: 'var(--text-muted)' }}>—</span>
      );
    case 'employee_type':
      return <Badge tone={TYPE_TONES[e.employee_type]}>{EMPLOYEE_TYPE_LABELS[e.employee_type]}</Badge>;
    case 'department':
      return (
        <>
          <div>{e.department_name ?? '—'}</div>
          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{e.team_name ?? ''}</div>
        </>
      );
    case 'job_title':
      return e.job_title ?? '—';
    case 'hire_date':
      return formatDate(e.hire_date);
    case 'seniority':
      return formatSeniority(e.hire_date, seniorityFormat);
    case 'location':
      return e.location_name ?? '—';
    case 'status':
      return (
        <div className="row">
          <Badge tone={e.status === 'aktiv' ? 'green' : 'neutral'}>{EMPLOYEE_STATUS_LABELS[e.status]}</Badge>
          {longAbsence}
        </div>
      );
    case 'email':
      return e.email ?? '—';
    case 'phone':
      return e.phone ?? '—';
    case 'manager':
      return e.manager_name ?? '—';
    case 'weekly_hours':
      return e.weekly_hours != null ? `${e.weekly_hours} h` : '—';
    case 'annual_leave_days':
      return e.annual_leave_days != null ? `${e.annual_leave_days} Tage` : '—';
    case 'exit_date':
      return formatDate(e.exit_date);
    case 'nationality':
      return nationalitiesLabel(e.nationality, e.further_nationalities) ?? '—';
    case 'highest_degree':
      return e.highest_degree ? HIGHEST_DEGREE_LABELS[e.highest_degree] : '—';
    case 'qualifications':
      // Der Server trennt schon mit Komma und Leerzeichen (BASE_SELECT).
      return e.qualifications || '—';
    default:
      return null;
  }
}

/**
 * Eine Tabellenzeile. `memo`, weil die Seite auch aus Gründen neu rendert, die
 * eine Zeile nicht betreffen (Häkchen einer anderen Zeile, Spaltenmenü,
 * Export), und jede Zeile einen Avatar samt Tooltip trägt; bei mehreren
 * hundert Personen bremste das die Bedienung. Wirkt nur mit stabilen Props:
 * Zeilenobjekte kommen unverändert aus dem Query-Cache, die Spaltenliste aus
 * useMemo, die Callbacks aus useCallback, die Auswahl als boolean je Zeile.
 */
const EmployeeTableRow = React.memo(function EmployeeTableRow({
  employee: e,
  columns,
  seniorityFormat,
  checked,
  onToggle,
  onOpen,
}: {
  employee: EmployeeRow;
  columns: EmployeeColumnDef[];
  seniorityFormat: SeniorityFormat;
  checked: boolean;
  onToggle: (id: number) => void;
  onOpen: (id: number) => void;
}) {
  const statusShown = columns.some((c) => c.id === 'status');
  return (
    <tr className="clickable" onClick={() => onOpen(e.id)}>
      <td onClick={(ev) => ev.stopPropagation()}>
        <input
          type="checkbox"
          checked={checked}
          // Leitungsebene ohne das Recht: keine Massenbearbeitung (403 im Backend).
          disabled={e.restricted === true}
          onChange={() => onToggle(e.id)}
          aria-label={`${e.first_name} ${e.last_name} auswählen`}
        />
      </td>
      {columns.map((c) => (
        <td key={c.id}>{cellContent(e, c.id, seniorityFormat, statusShown)}</td>
      ))}
    </tr>
  );
});

/**
 * Suchfeld mit eigenem Eingabe-State. Ein Tastendruck rendert nur dieses
 * Feld; lag der State in der Seite, zeichnete jeder Anschlag die ganze
 * Tabelle neu, obwohl sich die Treffer erst mit der Serverantwort ändern.
 * Nach oben geht nur der entprellte Wert (und damit in Filter und Query-Key):
 * Ohne Tipppause ginge pro Tastenanschlag ein LIKE-Scan an das synchrone
 * Backend und blockierte dort alle anderen Arbeitsplätze mit.
 * `onSearch` muss stabil sein, sonst feuert der Effekt ohne neue Eingabe.
 */
const EmployeeSearchField = React.memo(function EmployeeSearchField({
  onSearch,
}: {
  onSearch: (search: string) => void;
}) {
  const [searchInput, setSearchInput] = useState(EMPTY_FILTERS.search);
  const debouncedSearch = useDebounced(searchInput);

  useEffect(() => {
    onSearch(debouncedSearch);
  }, [debouncedSearch, onSearch]);

  return (
    <div style={{ position: 'relative', flex: '1 1 220px', minWidth: 200 }}>
      <Search size={15} style={{ position: 'absolute', left: 11, top: 11, color: 'var(--text-muted)' }} />
      <input
        className="hm-input"
        style={{ paddingLeft: 34 }}
        placeholder="Suchen (Name, E-Mail, Ort, IBAN, …)"
        value={searchInput}
        onChange={(e) => setSearchInput(e.target.value)}
      />
    </div>
  );
});

export function EmployeeListPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [filters, setFilters] = useState<EmployeeFilters>(loadFilters);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [view, setView] = useState<ViewConfig>(loadView);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const columnsButtonRef = useRef<HTMLButtonElement>(null);

  const createOpen = searchParams.get('neu') === '1';
  const setCreateOpen = (open: boolean) => setSearchParams(open ? { neu: '1' } : {}, { replace: true });

  const { data: employees, isLoading } = useEmployeeList(filters);
  const { data: departments } = useDepartments();
  const { data: teams } = useTeams();
  const { data: locations } = useLocations();
  const { data: jobTitles } = useJobTitles();
  const { data: allQualificationNames } = useQualificationNames();
  // Im Filter nur Arten, die heute für jemanden gelten (count zählt wie der Filter).
  const qualificationNames = allQualificationNames?.filter((q) => q.count > 0);

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify(view));
    } catch {
      /* Speicher voll oder gesperrt — die Ansicht funktioniert trotzdem. */
    }
  }, [view]);

  useEffect(() => {
    const { search: _search, ...stored } = filters;
    writeJson(FILTERS_KEY, stored);
  }, [filters]);

  // Gespeicherte Auswahl, die es nicht mehr gibt (gelöschte Abteilung, kein
  // Titel mehr vergeben, keine gültige Qualifikation dieser Art mehr), fällt
  // weg, sobald die Listen da sind; sonst bliebe die Tabelle ohne sichtbaren
  // Grund leer (ohne gültige Qualifikation fehlt sogar das Auswahlfeld).
  useEffect(() => {
    if (!departments || !teams || !locations || !jobTitles) return;
    const dept = new Set(departments.map((d) => d.id));
    const team = new Set(teams.map((t) => t.id));
    const loc = new Set(locations.map((l) => l.id));
    const title = new Set(jobTitles.map((t) => t.title));
    // Ohne die Namen (noch nicht geladen) bleibt die Auswahl stehen.
    const qualification = allQualificationNames
      ? new Set(allQualificationNames.filter((q) => q.count > 0).map((q) => q.name))
      : null;
    setFilters((f) => {
      const next = {
        ...f,
        department_id: f.department_id.filter((id) => dept.has(id)),
        team_id: f.team_id.filter((id) => team.has(id)),
        location_id: f.location_id.filter((id) => loc.has(id)),
        job_title: f.job_title.filter((t) => title.has(t)),
        qualification: qualification ? f.qualification.filter((n) => qualification.has(n)) : f.qualification,
      };
      const same =
        next.department_id.length === f.department_id.length &&
        next.team_id.length === f.team_id.length &&
        next.location_id.length === f.location_id.length &&
        next.job_title.length === f.job_title.length &&
        next.qualification.length === f.qualification.length;
      return same ? f : next;
    });
  }, [departments, teams, locations, jobTitles, allQualificationNames]);

  const sortBy = (field: EmployeeSortField) => {
    const next = nextSort({ key: filters.sort, dir: filters.dir }, field);
    set({ sort: next.key, dir: next.dir });
  };

  const set = (patch: Partial<EmployeeFilters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setSelected(new Set());
  };

  // Kommt aus EmployeeSearchField, je entprelltem Suchbegriff einmal. Stabil
  // (nur Setter), sonst feuerte der Effekt dort bei jedem Render der Seite.
  const applySearch = useCallback((search: string) => {
    setFilters((f) => (f.search === search ? f : { ...f, search }));
    // Auswahl wie bei jedem anderen Filterwechsel verwerfen: Sie bezöge sich
    // sonst auf Zeilen, die gar nicht mehr sichtbar sind.
    setSelected((s) => (s.size ? new Set<number>() : s));
  }, []);

  useEffect(() => {
    // keepPreviousData zeigt während des Fetch noch die ALTEN Zeilen — dort
    // angehakte IDs können in der neuen Antwort fehlen, blieben aber in
    // `selected` stehen; eine Massenbearbeitung träfe dann unsichtbare
    // Personen. Die Auswahl wird deshalb bei jeder Antwort auf die tatsächlich
    // gelieferten IDs beschnitten.
    if (!employees) return;
    setSelected((s) => {
      if (s.size === 0) return s;
      const current = new Set(employees.map((e) => e.id));
      const next = new Set([...s].filter((id) => current.has(id)));
      return next.size === s.size ? s : next;
    });
  }, [employees]);

  const visible = useMemo(() => {
    const chosen = new Set(view.columns);
    return EMPLOYEE_LIST_COLUMNS.filter((c) => c.fixed || chosen.has(c.id));
  }, [view.columns]);

  const toggleColumn = (id: string) => {
    setView((v) => {
      const next = new Set(v.columns);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return { ...v, columns: [...next] };
    });
  };

  // Gesperrte Zeilen (Leitungsebene ohne das Recht) sind nicht auswählbar;
  // mitgewählt lehnte die Sammeländerung den ganzen Vorgang mit 403 ab.
  const selectable = useMemo(() => (employees ?? []).filter((e) => !e.restricted), [employees]);
  const allSelected = useMemo(
    () => selectable.length > 0 && selectable.every((e) => selected.has(e.id)),
    [selectable, selected],
  );

  const toggleAll = () => {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(selectable.map((e) => e.id)));
  };

  // Beide Callbacks gehen an jede EmployeeTableRow und müssen deshalb stabil
  // sein, sonst rendert memo dort trotzdem alle Zeilen neu.
  const toggle = useCallback((id: number) => {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const openEmployee = useCallback((id: number) => navigate(`/personal/mitarbeitende/${id}`), [navigate]);

  const exportCsv = async () => {
    setExporting(true);
    try {
      await downloadEmployeesCsv(filters);
      toast.success('CSV-Export gestartet');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Export fehlgeschlagen');
    } finally {
      setExporting(false);
    }
  };

  /**
   * Abweichungen von der Standardansicht — NICHT einfach alle gesetzten Werte.
   *
   * Die Liste startet mit status = ['aktiv'], zeigt also von Haus aus keine
   * Ausgeschiedenen. Zählte man das als gesetzten Filter, stünde schon beim
   * Öffnen „1 Filter zurücksetzen“, ohne dass jemand etwas eingestellt hat —
   * und der Knopf würde ausgerechnet die sinnvolle Vorbelegung entfernen.
   * Gezählt wird deshalb nur, was von EMPTY_FILTERS abweicht.
   */
  const abweichendeFilter = useMemo(() => {
    const felder: { key: keyof EmployeeFilters; label: string }[] = [
      { key: 'status', label: 'Status' },
      { key: 'employee_type', label: 'Typ' },
      { key: 'job_title', label: 'Titel' },
      { key: 'department_id', label: 'Abteilung' },
      { key: 'team_id', label: 'Team' },
      { key: 'location_id', label: 'Standort' },
      { key: 'qualification', label: 'Qualifikation' },
    ];
    const gleich = (a: (string | number)[], b: (string | number)[]) =>
      a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|');
    return felder
      .filter((f) => !gleich(filters[f.key] as (string | number)[], EMPTY_FILTERS[f.key] as (string | number)[]))
      .map((f) => f.label);
  }, [filters]);

  return (
    <>
      <PageHeader
        title="Mitarbeitende"
        subtitle="Stammdaten, Suche und Massenbearbeitung der Personalakte."
        actions={
          <>
            {selected.size > 0 && (
              <button className="hm-btn hm-btn--secondary" onClick={() => setBulkOpen(true)}>
                <UserCog size={16} /> Massenbearbeitung ({selected.size})
              </button>
            )}
            <button className="hm-btn hm-btn--secondary" disabled={exporting} onClick={exportCsv}>
              <Download size={16} /> CSV-Export
            </button>
            <button className="hm-btn hm-btn--primary" onClick={() => setCreateOpen(true)}>
              <Plus size={16} /> Mitarbeiter:in anlegen
            </button>
          </>
        }
      />

      <Card flush style={{ marginBottom: 16 }}>
        <div className="row row--wrap" style={{ padding: 14 }}>
          <EmployeeSearchField onSearch={applySearch} />

          <MultiSelect
            allLabel="Alle Status"
            width={150}
            value={filters.status}
            onChange={(v) => set({ status: v as EmployeeStatus[] })}
            options={Object.entries(EMPLOYEE_STATUS_LABELS).map(([value, label]) => ({
              value: value as EmployeeStatus,
              label,
            }))}
          />
          <MultiSelect
            allLabel="Alle Typen"
            width={160}
            value={filters.employee_type}
            onChange={(v) => set({ employee_type: v as EmployeeType[] })}
            options={Object.entries(EMPLOYEE_TYPE_LABELS).map(([value, label]) => ({
              value: value as EmployeeType,
              label,
            }))}
          />
          <MultiSelect
            allLabel="Alle Abteilungen"
            width={175}
            value={filters.department_id}
            onChange={(v) => set({ department_id: v as number[], team_id: [] })}
            options={(departments ?? []).map((d) => ({ value: d.id, label: d.name }))}
          />
          <MultiSelect
            allLabel="Alle Teams"
            width={150}
            value={filters.team_id}
            onChange={(v) => set({ team_id: v as number[] })}
            options={(teams ?? [])
              .filter((t) => filters.department_id.length === 0 || filters.department_id.includes(t.department_id ?? -1))
              .map((t) => ({ value: t.id, label: t.name }))}
          />
          <MultiSelect
            allLabel="Alle Titel"
            width={175}
            searchable
            value={filters.job_title}
            onChange={(v) => set({ job_title: v as string[] })}
            options={(jobTitles ?? []).map((t) => ({ value: t.title, label: t.title, hint: String(t.count) }))}
          />
          <MultiSelect
            allLabel="Alle Standorte"
            width={160}
            value={filters.location_id}
            onChange={(v) => set({ location_id: v as number[] })}
            options={(locations ?? []).map((l) => ({ value: l.id, label: l.name }))}
          />
          {(qualificationNames?.length ?? 0) > 0 && (
            <MultiSelect
              allLabel="Alle Qualifikationen"
              width={190}
              searchable
              value={filters.qualification}
              onChange={(v) => set({ qualification: v as string[] })}
              options={(qualificationNames ?? []).map((q) => ({ value: q.name, label: q.name, hint: String(q.count) }))}
            />
          )}
        </div>

        <div
          className="row row--wrap"
          style={{
            padding: '10px 14px',
            borderTop: '1px solid var(--border)',
            gap: 8,
          }}
        >
          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Sortieren nach</span>
          <Select
            className="hm-select"
            style={{ width: 160 }}
            value={filters.sort}
            onChange={(e) => set({ sort: e.target.value as EmployeeSortField })}
            aria-label="Sortierfeld"
          >
            {Object.entries(EMPLOYEE_SORT_LABELS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
          <button
            className="hm-btn hm-btn--secondary hm-btn--sm"
            onClick={() => set({ dir: filters.dir === 'asc' ? 'desc' : 'asc' })}
            aria-label={filters.dir === 'asc' ? 'Aufsteigend, klicken für absteigend' : 'Absteigend, klicken für aufsteigend'}
          >
            {filters.dir === 'asc' ? <ArrowDownAZ size={15} /> : <ArrowUpAZ size={15} />}
            {filters.dir === 'asc' ? 'A – Z' : 'Z – A'}
          </button>

          <div style={{ flex: 1 }} />

          {abweichendeFilter.length > 0 && (
            <Tooltip content={<><span className="hm-tooltip__title">Filter zurücksetzen</span><span className="hm-tooltip__line">Gesetzt: {abweichendeFilter.join(', ')}</span><span className="hm-tooltip__line">Zurück zur Standardansicht · nur aktive Mitarbeitende</span></>}>
              <button
                className="hm-btn hm-btn--quiet hm-btn--sm"
                // Nennt beim Überfahren, WELCHE Filter greifen, sonst sucht man
                // bei sieben Auswahlfeldern, welches den Bestand ausblendet.
                // Zurück auf die Standardansicht, nicht auf "gar kein Filter":
                // Alles zu leeren würde Ausgeschiedene einblenden, das erwartet
                // niemand hinter „zurücksetzen“.
                onClick={() =>
                  set({
                    status: EMPTY_FILTERS.status,
                    employee_type: EMPTY_FILTERS.employee_type,
                    job_title: EMPTY_FILTERS.job_title,
                    department_id: EMPTY_FILTERS.department_id,
                    team_id: EMPTY_FILTERS.team_id,
                    location_id: EMPTY_FILTERS.location_id,
                    qualification: EMPTY_FILTERS.qualification,
                  })
                }
              >
                {abweichendeFilter.length === 1
                  ? `Filter „${abweichendeFilter[0]}“ zurücksetzen`
                  : `${abweichendeFilter.length} Filter zurücksetzen`}
              </button>
            </Tooltip>
          )}

          <div className="hm-multi" style={{ width: 150 }}>
            <button
              ref={columnsButtonRef}
              type="button"
              className="hm-multi__button"
              onClick={() => setColumnsOpen((o) => !o)}
              aria-expanded={columnsOpen}
            >
              <Columns3 size={14} />
              <span className="hm-multi__label">Spalten</span>
            </button>
            {/* Portal statt eingebettetem Panel: Die Filterkarte hat
                `overflow: hidden` und schnitt das Panel vorher vollständig ab.
                Der frühere bildschirmfüllende Klickfänger entfällt damit — er
                hat auch das Scrollen der Seite geschluckt. */}
            <Popover
              open={columnsOpen}
              onClose={() => setColumnsOpen(false)}
              anchorRef={columnsButtonRef}
              align="right"
              minWidth={280}
            >
              <div>
                <div className="hm-multi__list">
                    {EMPLOYEE_LIST_COLUMNS.map((c) => {
                      const on = c.fixed || view.columns.includes(c.id);
                      return (
                        <Tooltip key={c.id} content={c.fixed ? <><span className="hm-tooltip__title">Immer sichtbar</span><span className="hm-tooltip__line">Ohne Name und Personalnummer wäre keine Zeile zuzuordnen</span></> : null}>
                          <label
                            className={`hm-multi__option${on ? ' hm-multi__option--on' : ''}`}
                            style={c.fixed ? { opacity: 0.65, cursor: 'default' } : undefined}
                          >
                            <input
                              type="checkbox"
                              checked={on}
                              disabled={c.fixed}
                              onChange={() => !c.fixed && toggleColumn(c.id)}
                            />
                            <span className="hm-multi__text">{c.label}</span>
                            {c.fixed && <span className="hm-multi__hint">immer</span>}
                          </label>
                        </Tooltip>
                      );
                    })}
                  </div>
                  {view.columns.includes('seniority') && (
                    <div style={{ padding: '8px', borderTop: '1px solid var(--border)' }}>
                      <div
                        style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginBottom: 5 }}
                      >
                        Betriebszugehörigkeit anzeigen
                      </div>
                      <Select
                        className="hm-select"
                        style={{ width: '100%' }}
                        value={view.seniorityFormat}
                        onChange={(e) =>
                          setView((v) => ({ ...v, seniorityFormat: e.target.value as SeniorityFormat }))
                        }
                      >
                        {Object.entries(SENIORITY_FORMAT_LABELS).map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </Select>
                    </div>
                  )}
                  <button
                    type="button"
                    className="hm-multi__reset"
                    onClick={() => setView(DEFAULT_VIEW)}
                  >
                  Auf Standard zurücksetzen
                </button>
              </div>
            </Popover>
          </div>
        </div>
      </Card>

      <Card flush>
        {isLoading ? (
          <Spinner center />
        ) : (employees?.length ?? 0) === 0 ? (
          <EmptyState
            icon={<Users size={40} />}
            title="Keine Mitarbeitenden gefunden"
            hint="Passen Sie Suche oder Filter an. Alternativ legen Sie die erste Person an."
            action={
              <button className="hm-btn hm-btn--primary" onClick={() => setCreateOpen(true)}>
                <Plus size={16} /> Mitarbeiter:in anlegen
              </button>
            }
          />
        ) : (
          <TableScroller>
            <table className="hm-table">
              <thead>
                <tr>
                  <th style={{ width: 36 }}>
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleAll}
                      disabled={selectable.length === 0}
                      aria-label="Alle sichtbaren auswählen"
                    />
                  </th>
                  {visible.map((c) =>
                    c.sort ? (
                      <SortableTh
                        key={c.id}
                        label={c.label}
                        sortKey={c.sort}
                        sort={{ key: filters.sort, dir: filters.dir }}
                        onSort={sortBy}
                      />
                    ) : (
                      <th key={c.id}>{c.label}</th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {employees!.map((e) => (
                  <EmployeeTableRow
                    key={e.id}
                    employee={e}
                    columns={visible}
                    seniorityFormat={view.seniorityFormat}
                    checked={selected.has(e.id)}
                    onToggle={toggle}
                    onOpen={openEmployee}
                  />
                ))}
              </tbody>
            </table>
          </TableScroller>
        )}
      </Card>

      <EmployeeCreateModal open={createOpen} onClose={() => setCreateOpen(false)} />
      <BulkEditModal
        open={bulkOpen}
        ids={[...selected]}
        onClose={() => setBulkOpen(false)}
        onDone={() => setSelected(new Set())}
      />
    </>
  );
}
