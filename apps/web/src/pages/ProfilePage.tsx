import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  EMPLOYEE_TYPE_LABELS,
  EQUIPMENT_KIND_LABELS,
  HIGHEST_DEGREE_LABELS,
  RESIDENCE_PERMIT_LABELS,
  nationalitiesLabel,
  qualificationState,
  todayIsoLocal,
  type EmployeeType,
  type MeEquipment,
  type MeQualification,
  type HighestDegree,
  type ResidencePermitType,
} from '@ohrganize/shared';
import { ApiRequestError } from '../api/client';
import { useMyProfile } from '../api/hooks';
import { useAuth } from '../auth/AuthContext';
import { Card, Field, LoadError, Skeleton } from '../components/ui';
import { ThemeCard } from '../components/ThemeCard';
import { useToast } from '../components/Toast';
import { formatDate, formatDays } from '../lib/format';

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div
      className="row row--between"
      style={{ padding: '11px 0', borderBottom: '1px solid var(--gray-100)', gap: 24 }}
    >
      {/* Höchstens 45 % breit und dort umbrochen: Qualifikationen tragen freien
          Text als Beschriftung, kurze Beschriftungen bleiben ganz. */}
      <span
        style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)', flex: '0 0 auto', maxWidth: '45%', overflowWrap: 'anywhere' }}
      >
        {label}
      </span>
      <span style={{ fontSize: 'var(--text-sm)', fontWeight: 600, textAlign: 'right', minWidth: 0, overflowWrap: 'anywhere' }}>
        {value ?? '-'}
      </span>
    </div>
  );
}

/** Mindestlänge wie in core/auth.ts (assertPasswordAcceptable). */
const MIN_PASSWORD_CHARS = 12;

function PasswordCard() {
  // Bewusst über den Auth-Kontext statt über useChangePassword(): Der Wechsel
  // entwertet serverseitig alle älteren Tokens (users.sessions_valid_from).
  // Wer das mitgelieferte frische Token nicht übernimmt, wird beim nächsten
  // Request mit 401 abgemeldet.
  const { changePassword } = useAuth();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const mismatch = next.length > 0 && repeat.length > 0 && next !== repeat;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (mismatch || next.length < MIN_PASSWORD_CHARS) return;
    setError(null);
    setBusy(true);
    try {
      await changePassword(current, next);
      toast.success('Passwort geändert');
      setCurrent('');
      setNext('');
      setRepeat('');
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Passwortänderung fehlgeschlagen');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Passwort ändern">
      <form onSubmit={submit} className="stack" style={{ gap: 14 }}>
        <Field label="Aktuelles Passwort" required error={error ?? undefined}>
          <input
            className="pt-input"
            type="password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            autoComplete="current-password"
            required
          />
        </Field>
        <Field
          label="Neues Passwort"
          required
          hint={
            next.length > 0 && next.length < MIN_PASSWORD_CHARS
              ? undefined
              : `Mindestens ${MIN_PASSWORD_CHARS} Zeichen, ohne Firmennamen oder Ihren E-Mail-Anfang.`
          }
          error={
            next.length > 0 && next.length < MIN_PASSWORD_CHARS
              ? `Mindestens ${MIN_PASSWORD_CHARS} Zeichen erforderlich`
              : undefined
          }
        >
          <input
            className="pt-input"
            type="password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            autoComplete="new-password"
            required
          />
        </Field>
        <Field
          label="Neues Passwort wiederholen"
          required
          error={mismatch ? 'Die Passwörter stimmen nicht überein' : undefined}
        >
          <input
            className="pt-input"
            type="password"
            value={repeat}
            onChange={(e) => setRepeat(e.target.value)}
            aria-invalid={mismatch || undefined}
            autoComplete="new-password"
            required
          />
        </Field>
        <div>
          <button
            type="submit"
            className="pt-btn pt-btn--secondary"
            disabled={
              busy || mismatch || next.length < MIN_PASSWORD_CHARS || current.length === 0
            }
          >
            {busy ? 'Wird gespeichert …' : 'Passwort speichern'}
          </button>
        </div>
      </form>
    </Card>
  );
}

/**
 * Qualifikationen aus der Personalakte, nur lesend (gepflegt von der
 * Personalabteilung). Erscheint nur mit Inhalt.
 */
function QualificationsCard({ qualifications }: { qualifications: MeQualification[] }) {
  const today = todayIsoLocal();
  return (
    <Card title="Qualifikationen">
      <div style={{ marginTop: -6 }}>
        {qualifications.map((q, i) => {
          const state = qualificationState(q.valid_until, today);
          return (
            <Row
              key={`${q.name}-${i}`}
              label={q.detail ? `${q.name} (${q.detail})` : q.name}
              value={
                <span className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                  {q.valid_until ? `gültig bis ${formatDate(q.valid_until)}` : 'unbefristet'}
                  {state === 'abgelaufen' && <span className="pt-chip pt-chip--danger">abgelaufen</span>}
                  {state === 'laeuft_ab' && <span className="pt-chip pt-chip--warning">läuft bald ab</span>}
                </span>
              }
            />
          );
        })}
      </div>
    </Card>
  );
}

/**
 * Arbeitsmittel, die heute bei der Person sind (Firmenhandy, Laptop,
 * Dienstwagen ...), nur lesend. Erscheint nur mit Inhalt.
 */
function EquipmentCard({ equipment }: { equipment: MeEquipment[] }) {
  return (
    <Card title="Arbeitsmittel">
      <div style={{ marginTop: -6 }}>
        {equipment.map((e, i) => (
          <Row
            key={`${e.kind}-${e.label}-${i}`}
            label={EQUIPMENT_KIND_LABELS[e.kind] ?? e.kind}
            value={[e.label, e.identifier, e.issued_on ? `seit ${formatDate(e.issued_on)}` : null]
              .filter(Boolean)
              .join(', ')}
          />
        ))}
      </div>
    </Card>
  );
}

export function ProfilePage() {
  const { data: profile, isLoading, error } = useMyProfile();

  return (
    <div>
      <header className="portal-page-header">
        <h1 className="portal-title">Ihr Profil</h1>
        <p className="portal-subtitle">
          Diese Daten führt Ihre Personalabteilung. Anschrift, private Erreichbarkeit, Krankenkasse,
          Krankenversicherungsnummer und Bankverbindung können Sie unter{' '}
          <Link to="/stammdaten">Stammdaten</Link> selbst zur Änderung beantragen; alles Übrige
          melden Sie bitte direkt der Personalabteilung.
        </p>
      </header>

      {error && (
        <div style={{ marginBottom: 20 }}>
          <LoadError error={error} />
        </div>
      )}

      <div className="grid-overview">
        <div className="stack">
          <Card title="Tätigkeit">
            {error ? null : isLoading || !profile ? (
              <div className="stack" style={{ gap: 12 }}>
                <Skeleton />
                <Skeleton width="80%" />
                <Skeleton width="70%" />
              </div>
            ) : (
              <div style={{ marginTop: -6 }}>
                <Row label="Position" value={profile.job_title} />
                {/* Der Katalog ist je Land definiert; ein unbekannter Wert
                    erscheint roh statt als leeres Feld. */}
                <Row
                  label="Beschäftigungsart"
                  value={EMPLOYEE_TYPE_LABELS[profile.employee_type as EmployeeType] ?? profile.employee_type}
                />
                <Row label="Abteilung" value={profile.department_name} />
                <Row label="Team" value={profile.team_name} />
                <Row label="Standort" value={profile.location_name} />
                <Row label="Führungskraft" value={profile.manager_name} />
                <Row label="Im Unternehmen seit" value={profile.hire_date ? formatDate(profile.hire_date) : null} />
                {profile.probation_end && profile.probation_end >= todayIsoLocal() && (
                  <Row label="Probezeit bis" value={formatDate(profile.probation_end)} />
                )}
                <Row
                  label="Wochenstunden"
                  value={profile.weekly_hours !== null ? formatDays(profile.weekly_hours) : null}
                />
                <Row
                  label="Urlaubsanspruch"
                  value={
                    profile.annual_leave_days !== null
                      ? `${formatDays(profile.annual_leave_days)} Tage/Jahr`
                      : null
                  }
                />
                <Row
                  label="Höchster Abschluss"
                  value={
                    profile.highest_degree
                      ? [
                          HIGHEST_DEGREE_LABELS[profile.highest_degree as HighestDegree] ?? profile.highest_degree,
                          profile.degree_field,
                        ]
                          .filter(Boolean)
                          .join(', ')
                      : profile.degree_field
                  }
                />
                <Row
                  // Gespeichert ist die geordnete Form (settleNationalities):
                  // Weitere gibt es nur neben einer ersten.
                  label={profile.further_nationalities ? 'Staatsangehörigkeiten' : 'Staatsangehörigkeit'}
                  value={nationalitiesLabel(profile.nationality, profile.further_nationalities)}
                />
                {profile.residence_permit && (
                  <Row
                    label="Aufenthaltstitel"
                    value={[
                      RESIDENCE_PERMIT_LABELS[profile.residence_permit as ResidencePermitType] ??
                        profile.residence_permit,
                      profile.residence_permit_until ? `gültig bis ${formatDate(profile.residence_permit_until)}` : null,
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  />
                )}
              </div>
            )}
          </Card>
          <Card
            title="Kontakt"
            actions={
              <Link to="/stammdaten" className="pt-btn pt-btn--quiet pt-btn--sm">
                Änderung beantragen
              </Link>
            }
          >
            {error ? null : isLoading || !profile ? (
              <div className="stack" style={{ gap: 12 }}>
                <Skeleton />
                <Skeleton width="75%" />
              </div>
            ) : (
              <div style={{ marginTop: -6 }}>
                <Row label="E-Mail (dienstlich)" value={profile.email} />
                <Row label="Telefon (dienstlich)" value={profile.phone} />
                <Row label="E-Mail (privat)" value={profile.private_email} />
                <Row label="Telefon (privat)" value={profile.private_phone} />
                <Row
                  label="Anschrift"
                  value={
                    profile.private_street
                      ? `${profile.private_street}, ${profile.private_zip ?? ''} ${profile.private_city ?? ''}`.trim()
                      : null
                  }
                />
              </div>
            )}
          </Card>
        </div>

        <div className="stack">
          <Card title="Person">
            {error ? null : isLoading || !profile ? (
              <div className="stack" style={{ gap: 12 }}>
                <Skeleton />
                <Skeleton width="60%" />
              </div>
            ) : (
              <div style={{ marginTop: -6 }}>
                <Row label="Name" value={`${profile.first_name} ${profile.last_name}`} />
                <Row label="Geburtsdatum" value={profile.birth_date ? formatDate(profile.birth_date) : null} />
                <Row label="Krankenkasse" value={profile.health_insurance} />
                <Row label="Krankenversicherungsnummer" value={profile.health_insurance_number} />
              </div>
            )}
          </Card>
          {profile && profile.qualifications && profile.qualifications.length > 0 && (
            <QualificationsCard qualifications={profile.qualifications} />
          )}
          {profile && profile.equipment && profile.equipment.length > 0 && (
            <EquipmentCard equipment={profile.equipment} />
          )}
          <ThemeCard />
          <PasswordCard />
        </div>
      </div>
    </div>
  );
}
