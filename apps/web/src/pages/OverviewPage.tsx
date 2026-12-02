import { Fragment, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  PORTAL_ABSENCE_CAPTURE,
  balanceCalculation,
  entitlementPartLabels,
  entitlementProrationNote,
  type AbsenceBalance,
  type AbsenceRequest,
  type MeCalendarEmployee,
} from '@ohrganize/shared';
import { Tooltip } from '../components/Tooltip';
import { useMyBalance, useMyCalendar, useMyChangeRequests, useMyProfile, useMyRequests } from '../api/hooks';
import { useAuth } from '../auth/AuthContext';
import { Card, ChangeStatusChip, EmptyState, LoadError, Skeleton, SkeletonRows, StatusChip } from '../components/ui';
import { NoticeSection } from '../features/communication/NoticeCards';
import {
  DASHBOARD_STYLE_LABELS, loadDashboardStyle, saveDashboardStyle, type DashboardStyle,
} from '../lib/dashboardStyle';
import {
  formatDate, formatDays, formatLocalDay, formatLongDate, formatRange, formatRequestDays, greeting, todayIso,
} from '../lib/format';

const STYLES = Object.keys(DASHBOARD_STYLE_LABELS) as DashboardStyle[];

/** Rechnung hinter dem Resturlaub (Spiegel von BalanceCalculationTip der Desktop-App). */
function BalanceCalculationTip({ balance }: { balance: AbsenceBalance }) {
  const { rows, notes } = balanceCalculation(balance, formatDays);
  return (
    <>
      <span className="pt-tooltip__title">Resturlaub {balance.year}</span>
      <span className="pt-tooltip__calc">
        {rows.map((r) => {
          const sum = r.sign === '=' ? ' pt-tooltip__calc-sum' : '';
          return (
            <Fragment key={r.label}>
              <span className={sum || undefined}>
                {r.sign && r.sign !== '=' ? `${r.sign} ` : ''}
                {r.label}
              </span>
              <span className={`pt-tooltip__calc-num${sum}`}>{formatDays(r.value)}</span>
            </Fragment>
          );
        })}
      </span>
      {notes.map((n) => (
        <span key={n} className="pt-tooltip__line">
          {n}
        </span>
      ))}
    </>
  );
}

function BalanceCard() {
  const year = Number(todayIso().slice(0, 4));
  const { data: balance, isLoading, error } = useMyBalance(year);

  if (error) {
    return (
      <Card title={`Urlaubskonto ${year}`} accent="--org-1">
        <LoadError error={error} />
      </Card>
    );
  }
  if (isLoading || !balance) {
    return (
      <Card title={`Urlaubskonto ${year}`} accent="--org-1">
        <Skeleton width={130} height={44} />
        <div style={{ marginTop: 18 }}>
          <Skeleton width="80%" height={16} />
        </div>
        <div style={{ marginTop: 14 }}>
          <Skeleton height={6} />
        </div>
      </Card>
    );
  }

  const available = Math.max(balance.entitlement + balance.carryover, 0.0001);
  const takenShare = Math.min(balance.taken / available, 1);
  const plannedShare = Math.min(balance.planned / available, 1 - takenShare);

  return (
    <Card title={`Urlaubskonto ${year}`} accent="--org-1">
      <div className="row" style={{ alignItems: 'baseline', gap: 12 }}>
        {/* Die Rechnung hinter der Zahl steht im Tooltip (balanceCalculation, wie in der Desktop-App). */}
        <Tooltip content={<BalanceCalculationTip balance={balance} />}>
          <span className="pt-big" tabIndex={0}>
            {formatDays(balance.remaining)}
          </span>
        </Tooltip>
        <span style={{ color: 'var(--text-secondary)' }}>
          {balance.remaining === 1 ? 'Tag verfügbar' : 'Tage verfügbar'}
        </span>
      </div>
      <div className="pt-meter" style={{ margin: '18px 0 16px' }} aria-hidden="true">
        <span className="pt-meter__taken" style={{ width: `${takenShare * 100}%` }} />
        <span className="pt-meter__planned" style={{ width: `${plannedShare * 100}%` }} />
      </div>
      <div className="pt-ledger">
        <div className="pt-ledger__item">
          <span className="pt-label">Anspruch</span>
          <span className="pt-ledger__value">{formatDays(balance.entitlement)}</span>
          {balance.entitlement_detail && (
            <span className="pt-ledger__note">
              {[
                entitlementPartLabels(balance.entitlement_detail, formatDays, false).join(' + '),
                entitlementProrationNote(balance.entitlement_detail, formatDays),
              ]
                .filter(Boolean)
                .join(', ')}
            </span>
          )}
        </div>
        <div className="pt-ledger__item">
          <span className="pt-label">Übertrag</span>
          <span className="pt-ledger__value">{formatDays(balance.carryover)}</span>
        </div>
        <div className="pt-ledger__item">
          <span className="pt-label">Genommen</span>
          <span className="pt-ledger__value">{formatDays(balance.taken)}</span>
        </div>
        <div className="pt-ledger__item">
          <span className="pt-label">Verplant</span>
          <span className="pt-ledger__value">{formatDays(balance.planned)}</span>
        </div>
      </div>
      {balance.carryover_expired && (
        <p className="pt-alert pt-alert--info" style={{ marginTop: 16 }}>
          Ein Teil Ihres Resturlaubs aus dem Vorjahr ist zum Stichtag verfallen. Wie viel, zeigt die
          Rechnung an der Zahl oben.
        </p>
      )}
      <div className="row" style={{ marginTop: 20 }}>
        <Link to="/antraege/neu" className="pt-btn pt-btn--primary">
          Urlaub beantragen
        </Link>
        <Link to="/antraege" className="pt-btn pt-btn--quiet">
          Alle Anträge
        </Link>
      </div>
    </Card>
  );
}

/**
 * Kundenausgabe dronivo (packages/shared/src/dronivo.ts): Kachel an der Stelle
 * des Urlaubskontos, im selben Aufbau (Kennzahl, Kontozeile, Hinweis, zwei
 * Knöpfe). Sie zeigt den jüngsten Änderungsantrag; Daten und Texte stammen
 * von der Seite Stammdaten ändern (dieselbe Abfrage, dieselben Wortlaute).
 */
function StammdatenCard() {
  const { data: requests, isLoading, error } = useMyChangeRequests();

  if (error) {
    return (
      <Card title="Stammdaten ändern" accent="--org-1">
        <LoadError error={error} />
      </Card>
    );
  }
  if (isLoading || !requests) {
    return (
      <Card title="Stammdaten ändern" accent="--org-1">
        <Skeleton width={130} height={44} />
        <div style={{ marginTop: 18 }}>
          <Skeleton width="80%" height={16} />
        </div>
      </Card>
    );
  }

  // Die Route liefert die jüngsten Anträge zuerst. Ein offener Antrag ist
  // immer der jüngste, denn solange er offen ist, entsteht kein neuer.
  const latest = requests[0];

  return (
    <Card title="Stammdaten ändern" accent="--org-1">
      {latest ? (
        <>
          <div className="row" style={{ alignItems: 'baseline', gap: 12 }}>
            <span className="pt-big">{latest.fields.length}</span>
            <span style={{ color: 'var(--text-secondary)' }}>
              {/* "beantragt", nicht "geändert": Auch ein abgelehnter Antrag zeigt seine Felder. */}
              {latest.fields.length === 1 ? 'beantragtes Feld' : 'beantragte Felder'}
            </span>
          </div>
          <div className="pt-ledger" style={{ marginTop: 18 }}>
            <div className="pt-ledger__item">
              <span className="pt-label">Gestellt am</span>
              <span className="pt-ledger__value">{formatLocalDay(latest.created_at)}</span>
            </div>
            <div className="pt-ledger__item">
              <span className="pt-label">Status</span>
              <span className="pt-ledger__value">
                <ChangeStatusChip status={latest.status} />
              </span>
            </div>
            {(latest.decided_at || latest.status === 'beantragt') && (
              <div className="pt-ledger__item">
                <span className="pt-label">Entscheidung</span>
                <span className="pt-ledger__value">
                  {latest.decided_at ? formatLocalDay(latest.decided_at) : 'ausstehend'}
                </span>
              </div>
            )}
          </div>
          {latest.status === 'abgelehnt' && latest.decision_note && (
            <p className="pt-alert pt-alert--danger" style={{ marginTop: 16 }}>
              {latest.decision_note}
            </p>
          )}
        </>
      ) : (
        <>
          <p style={{ fontWeight: 650 }}>Noch kein Änderungsantrag</p>
          <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)', marginTop: 4 }}>
            Gestellte Anträge erscheinen hier mit ihrem Bearbeitungsstand.
          </p>
        </>
      )}
      <div className="row" style={{ marginTop: 20 }}>
        <Link to="/stammdaten" className="pt-btn pt-btn--primary">
          Änderung beantragen
        </Link>
        <Link to="/profil" className="pt-btn pt-btn--quiet">
          Ihr Profil
        </Link>
      </div>
    </Card>
  );
}

function RequestRow({ request }: { request: AbsenceRequest }) {
  return (
    <div className="row" style={{ padding: '13px 22px', borderTop: '1px solid var(--gray-100)', alignItems: 'flex-start' }}>
      <span className="pt-dot" style={{ background: request.type_color ?? 'var(--brand-primary)' }} />
      <div style={{ minWidth: 0 }}>
        <p style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{request.type_name}</p>
        <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
          {formatRange(request.date_from, request.date_to)} · {formatRequestDays(request)}
        </p>
      </div>
      <span style={{ marginLeft: 'auto' }}>
        <StatusChip status={request.status} />
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Widget „Diese Woche abwesend“
// ---------------------------------------------------------------------------

/** Länge des Vorschaufensters in Tagen, heute eingeschlossen. */
const WEEK_WINDOW_DAYS = 7;

/** Höchstzahl gezeigter Einträge; der Rest wird nur noch gezählt. */
const MAX_AWAY_ITEMS = 5;

/**
 * Anzeigename maskierter Einträge. Bewusst hier gesetzt und nicht aus
 * `type_name` übernommen: bei `type_id === null` hat niemand — auch nicht bei
 * einer späteren Backend-Änderung — Anspruch auf mehr als dieses eine Wort.
 */
const MASKED_LABEL = 'Abwesend';

/**
 * Datumsarithmetik über UTC-Mitternacht, damit die Sommerzeitumstellung keinen
 * Tag verschluckt oder verdoppelt.
 */
function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

interface AwayItem {
  /** `request_id` ist über alle Anträge eindeutig — taugt als Schlüssel und zur Entdopplung. */
  requestId: number;
  name: string;
  label: string;
  color: string;
  dateFrom: string;
  dateTo: string;
}

/** Alle Abwesenheiten einer Monatsantwort, die ins Fenster [from, to] fallen. */
function collectAway(
  employees: MeCalendarEmployee[],
  ownEmployeeId: number | null,
  from: string,
  to: string,
  seen: Set<number>,
  into: AwayItem[],
): void {
  for (const employee of employees) {
    // Die eigene Person steht schon in „Nächste Abwesenheit“ nebenan.
    if (ownEmployeeId !== null && employee.id === ownEmployeeId) continue;
    for (const entry of employee.absences) {
      // Überlappung mit dem Fenster; die Route liefert den vollen Zeitraum des
      // Antrags, nicht den auf den Monat beschnittenen.
      if (entry.date_from > to || entry.date_to < from) continue;
      // Ein über die Monatsgrenze laufender Antrag steckt in beiden Antworten.
      if (seen.has(entry.request_id)) continue;
      seen.add(entry.request_id);
      into.push({
        requestId: entry.request_id,
        name: `${employee.first_name} ${employee.last_name}`,
        label: entry.type_id === null ? MASKED_LABEL : entry.type_name,
        color: entry.color,
        dateFrom: entry.date_from,
        dateTo: entry.date_to,
      });
    }
  }
}

/**
 * Wer ist in den nächsten sieben Tagen nicht da? Grundlage für Vertretungen
 * und Terminplanung.
 *
 * Der Firmenkalender wird monatsweise geladen (harte Deckelung im Backend).
 * Ein Sieben-Tage-Fenster kann über die Monatsgrenze laufen — dann wird der
 * Folgemonat als zweite Abfrage nachgeholt, sonst fehlten die Abwesenheiten
 * der letzten Fenstertage stillschweigend. Liegt das Fenster ganz im
 * laufenden Monat, bleibt die zweite Abfrage über den ungültigen Monat 0
 * abgeschaltet (siehe `enabled` in useMyCalendar).
 */
function AwayThisWeekCard() {
  const today = todayIso();
  const windowEnd = addDays(today, WEEK_WINDOW_DAYS - 1);

  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const endYear = Number(windowEnd.slice(0, 4));
  const endMonth = Number(windowEnd.slice(5, 7));
  const crossesMonth = endYear !== year || endMonth !== month;

  const { data: profile, isLoading: profileLoading } = useMyProfile();
  const current = useMyCalendar(year, month);
  const next = useMyCalendar(endYear, crossesMonth ? endMonth : 0);

  const ownEmployeeId = profile?.id ?? null;
  const items = useMemo(() => {
    const seen = new Set<number>();
    const out: AwayItem[] = [];
    for (const page of [current.data, next.data]) {
      if (page) collectAway(page.employees, ownEmployeeId, today, windowEnd, seen, out);
    }
    out.sort(
      (a, b) =>
        a.dateFrom.localeCompare(b.dateFrom) ||
        a.name.localeCompare(b.name, 'de') ||
        a.dateTo.localeCompare(b.dateTo),
    );
    return out;
  }, [current.data, next.data, ownEmployeeId, today, windowEnd]);

  // Fehlt eine der beiden Monatsantworten, wäre die Liste unvollständig, ohne
  // dass man es ihr ansieht — deshalb lieber gar keine Liste als eine falsche.
  const error = current.error ?? next.error;
  const isLoading = profileLoading || current.isLoading || next.isLoading;
  const rest = items.length - MAX_AWAY_ITEMS;

  return (
    <Card
      title="Diese Woche abwesend"
      flush
      accent="--org-6"
      actions={
        <Link to="/kalender" className="pt-btn pt-btn--quiet pt-btn--sm">
          Alle ansehen
        </Link>
      }
    >
      {error ? (
        <div className="pt-card__body">
          <LoadError error={error} />
        </div>
      ) : isLoading ? (
        <div className="pt-card__body">
          <SkeletonRows rows={3} />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title="Alle an Bord"
          hint="In den nächsten sieben Tagen ist niemand abwesend gemeldet."
        />
      ) : (
        <div style={{ marginTop: -1 }}>
          {items.slice(0, MAX_AWAY_ITEMS).map((item) => (
            <div
              key={item.requestId}
              className="row"
              style={{
                padding: '13px 22px',
                borderTop: '1px solid var(--gray-100)',
                alignItems: 'flex-start',
              }}
            >
              {/* Farbe der Abwesenheitsart kommt aus den Daten, nicht aus den Tokens. */}
              <span className="pt-dot" style={{ background: item.color }} />
              <div style={{ minWidth: 0 }}>
                <p style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{item.name}</p>
                <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
                  {item.label} · {formatRange(item.dateFrom, item.dateTo)}
                </p>
              </div>
            </div>
          ))}
          {rest > 0 && (
            <p
              style={{
                padding: '11px 22px',
                borderTop: '1px solid var(--gray-100)',
                color: 'var(--text-muted)',
                fontSize: 'var(--text-sm)',
              }}
            >
              … und {rest} weitere
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

export function OverviewPage() {
  const { canViewCalendar } = useAuth();
  const { data: profile, isLoading: profileLoading } = useMyProfile();
  const { data: requests, isLoading: requestsLoading, error: requestsError } = useMyRequests();
  const [style, setStyle] = useState<DashboardStyle>(loadDashboardStyle);
  const changeStyle = (next: DashboardStyle) => {
    setStyle(next);
    saveDashboardStyle(next);
  };

  const today = todayIso();
  const open = (requests ?? []).filter((r) => r.status === 'beantragt');
  const upcoming = (requests ?? [])
    .filter((r) => r.status === 'genehmigt' && r.date_to >= today)
    .sort((a, b) => a.date_from.localeCompare(b.date_from));
  const next = upcoming[0];
  const decided = (requests ?? [])
    .filter((r) => (r.status === 'genehmigt' || r.status === 'abgelehnt') && r.decided_at)
    .sort((a, b) => (b.decided_at ?? '').localeCompare(a.decided_at ?? ''))
    .slice(0, 3);

  return (
    <div className={`pt-dash${style === 'farbenfroh' ? ' pt-dash--bunt' : ''}`}>
      <header className="portal-page-header portal-page-header--split">
        <div>
          {profileLoading || !profile ? (
            <Skeleton width={280} height={30} />
          ) : (
            <h1 className="portal-title">{greeting(profile.first_name)}</h1>
          )}
          <p className="portal-subtitle">{formatLongDate(today)}</p>
        </div>
        <div className="pt-seg" role="group" aria-label="Darstellung der Übersicht">
          {STYLES.map((key) => (
            <button
              key={key}
              type="button"
              className="pt-seg__btn"
              aria-pressed={style === key}
              onClick={() => changeStyle(key)}
            >
              {DASHBOARD_STYLE_LABELS[key]}
            </button>
          ))}
        </div>
      </header>

      {/* Hinweise an diese Person: erscheinen nur mit Inhalt (NoticeCards). */}
      <NoticeSection />

      <div className="grid-overview">
        <div className="stack">
          {/* Kundenausgabe dronivo: Stammdaten statt Urlaubskonto. "Offene Anträge"
              entfällt dort mit der Antragsseite; die Karte zählte nur
              Abwesenheitsanträge und widerspräche der Stammdaten-Kachel darüber. */}
          {PORTAL_ABSENCE_CAPTURE ? <BalanceCard /> : <StammdatenCard />}
          {PORTAL_ABSENCE_CAPTURE && (
            <Card title="Offene Anträge" flush accent="--org-4">
              {requestsError ? (
                <div className="pt-card__body">
                  <LoadError error={requestsError} />
                </div>
              ) : requestsLoading ? (
                <div className="pt-card__body">
                  <SkeletonRows rows={2} />
                </div>
              ) : open.length === 0 ? (
                <EmptyState
                  title="Keine offenen Anträge"
                  hint="Neue Anträge erscheinen hier, bis Ihre Personalabteilung entschieden hat."
                />
              ) : (
                <div style={{ marginTop: -1 }}>
                  {open.map((r) => (
                    <RequestRow key={r.id} request={r} />
                  ))}
                </div>
              )}
            </Card>
          )}
        </div>

        <div className="stack">
          <Card title="Nächste Abwesenheit" accent="--org-2">
            {requestsError ? (
              <LoadError error={requestsError} />
            ) : requestsLoading ? (
              <>
                <Skeleton width={160} height={22} />
                <div style={{ marginTop: 10 }}>
                  <Skeleton width={200} />
                </div>
              </>
            ) : next ? (
              <>
                <div className="row" style={{ alignItems: 'flex-start' }}>
                  <span className="pt-dot" style={{ background: next.type_color ?? 'var(--brand-primary)' }} />
                  <div>
                    <p style={{ fontWeight: 650 }}>{next.type_name}</p>
                    <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)', marginTop: 2 }}>
                      {formatRange(next.date_from, next.date_to)}
                    </p>
                    <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)', marginTop: 2 }}>
                      {formatRequestDays(next, { one: 'Arbeitstag', many: 'Arbeitstage' })}
                    </p>
                  </div>
                </div>
              </>
            ) : (
              <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
                Hallo, {profile?.first_name ?? ''}! Was steht an?
              </p>
            )}
          </Card>

          <Card title="Zuletzt entschieden" flush accent="--org-3">
            {requestsError ? (
              <div className="pt-card__body">
                <LoadError error={requestsError} />
              </div>
            ) : requestsLoading ? (
              <div className="pt-card__body">
                <SkeletonRows rows={3} />
              </div>
            ) : decided.length === 0 ? (
              <EmptyState title="Noch keine Entscheidungen" />
            ) : (
              <div style={{ marginTop: -1 }}>
                {decided.map((r) => (
                  <div key={r.id} style={{ padding: '13px 22px', borderTop: '1px solid var(--gray-100)' }}>
                    <div className="row">
                      <p style={{ fontWeight: 600, fontSize: 'var(--text-sm)', minWidth: 0 }}>
                        {r.type_name} · {formatRange(r.date_from, r.date_to)}
                      </p>
                      <span style={{ marginLeft: 'auto' }}>
                        <StatusChip status={r.status} />
                      </span>
                    </div>
                    <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-xs)', marginTop: 4 }}>
                      {r.decided_by_name ? `${r.decided_by_name}, ` : ''}
                      {r.decided_at ? formatLocalDay(r.decided_at) : ''}
                      {r.status === 'abgelehnt' && r.rejection_reason ? ` · ${r.rejection_reason}` : ''}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Nur mit Kalenderrecht der Fachrolle — das Widget liest denselben Kalender. */}
          {canViewCalendar && <AwayThisWeekCard />}
        </div>
      </div>
    </div>
  );
}
