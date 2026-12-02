import React, { useState } from 'react';
import { DEFAULT_PROOF_FROM_DAY, type SickNote } from '@ohrganize/shared';
import { useCreateSickNote, useMySickNotes } from '../api/hooks';
import { useAuth } from '../auth/AuthContext';
import { Card, EmptyState, Field, LoadError, SkeletonRows } from '../components/ui';
import { useToast } from '../components/Toast';
import { formatDate, formatRange, todayIso } from '../lib/format';
import { apiErrorMessage, PORTAL_READ_ONLY_NOTICE } from '../lib/license';

/**
 * Stand der AU aus Sicht der Person. Der Server rechnet ihn nach der Regel
 * der Art (certificate_state): Eine kurze Krankmeldung braucht oft keine AU,
 * und die Personalabteilung kann eine eAU ohne Datei als vorliegend vermerken.
 */
function certificateState(note: SickNote): { label: string; tone: string } {
  const received = note.received_date ? ` am ${formatDate(note.received_date)}` : '';
  switch (note.certificate_state) {
    case 'eingereicht':
    case 'verspaetet':
      return { label: `AU eingegangen${received}`, tone: 'success' };
    case 'vorliegend':
      return { label: `AU liegt vor${received}`, tone: 'success' };
    case 'nicht_noetig':
    case 'nicht_erforderlich':
      return { label: 'Keine AU nötig', tone: 'neutral' };
    case 'ueberfaellig':
      return { label: `AU überfällig (Frist ${formatDate(note.certificate_due_date)})`, tone: 'danger' };
    case 'offen':
      return { label: `AU einreichen bis ${formatDate(note.certificate_due_date)}`, tone: 'warning' };
    default:
      // Ältere Server ohne certificate_state.
      if (note.received_date) return { label: `AU eingegangen${received}`, tone: 'success' };
      if (note.certificate_due_date < todayIso())
        return { label: `AU überfällig (Frist ${formatDate(note.certificate_due_date)})`, tone: 'danger' };
      return { label: `AU einreichen bis ${formatDate(note.certificate_due_date)}`, tone: 'warning' };
  }
}

/** Hinweis nach dem Absenden: ob und bis wann die AU nötig ist. */
function ConfirmationHint({ note }: { note: SickNote }) {
  if (note.certificate_required === false) {
    const fromDay = note.proof_from_day ?? DEFAULT_PROOF_FROM_DAY;
    return (
      <p className="pt-alert pt-alert--info" style={{ marginTop: 14 }}>
        {note.requires_proof === 0
          ? 'Für diese Krankmeldung brauchen Sie keine ärztliche Bescheinigung.'
          : `Eine ärztliche Bescheinigung brauchen Sie erst ab dem ${fromDay}. Krankheitstag. Dauert Ihre Krankheit länger, reichen Sie sie bis zum ${formatDate(note.certificate_due_date)} bei Ihrer Personalabteilung ein.`}
      </p>
    );
  }
  return (
    <p className="pt-alert pt-alert--info" style={{ marginTop: 14 }}>
      Bitte reichen Sie die ärztliche Bescheinigung bis zum <strong>{formatDate(note.certificate_due_date)}</strong>{' '}
      bei Ihrer Personalabteilung ein.
    </p>
  );
}

export function SickNotePage() {
  const toast = useToast();
  const { readOnly } = useAuth();
  const { data: sickNotes, isLoading, error: listError } = useMySickNotes();
  const create = useCreateSickNote();

  const today = todayIso();
  const [dateFrom, setDateFrom] = useState(today);
  const [dateTo, setDateTo] = useState(today);
  const [childSick, setChildSick] = useState(false);
  const [comment, setComment] = useState('');
  const [apiError, setApiError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<SickNote | null>(null);

  const rangeInvalid = !!dateFrom && !!dateTo && dateTo < dateFrom;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly || !dateFrom || !dateTo || rangeInvalid) return;
    setApiError(null);
    create.mutate(
      { date_from: dateFrom, date_to: dateTo, child_sick: childSick, comment: comment.trim() || undefined },
      {
        onSuccess: (res) => {
          setConfirmation(res.sick_note);
          setComment('');
          toast.success('Krankmeldung übermittelt');
        },
        onError: (err) => {
          setApiError(apiErrorMessage(err, 'Krankmeldung konnte nicht übermittelt werden'));
        },
      },
    );
  }

  return (
    <div style={{ maxWidth: 720 }}>
      <header className="portal-page-header">
        <h1 className="portal-title">Krankmeldung</h1>
        {/* Kein Versprechen einer Benachrichtigung: oHRganize verschickt keine
            E-Mails. Die Meldung wird erfasst und ist für die Personalabteilung
            sichtbar — mehr passiert technisch nicht. */}
        <p className="portal-subtitle">
          Melden Sie sich hier krank, sobald Sie ausfallen. Ihre Meldung wird sofort erfasst und ist
          damit für die Personalabteilung sichtbar. Ob und bis wann Sie eine ärztliche Bescheinigung
          einreichen, steht nach dem Absenden hier.
        </p>
      </header>

      <div className="stack">
        {confirmation ? (
          <Card title="Gute Besserung">
            <p>
              Ihre Krankmeldung für den Zeitraum{' '}
              <strong>{formatRange(confirmation.date_from ?? dateFrom, confirmation.date_to ?? dateTo)}</strong>{' '}
              ist erfasst.
            </p>
            <ConfirmationHint note={confirmation} />
            <div className="row" style={{ marginTop: 18 }}>
              <button type="button" className="pt-btn pt-btn--secondary" onClick={() => setConfirmation(null)}>
                Weitere Krankmeldung erfassen
              </button>
            </div>
          </Card>
        ) : (
          <form onSubmit={submit}>
            <Card>
              <div className="pt-form-grid">
                <Field label="Krank von" required>
                  <input
                    className="pt-input"
                    type="date"
                    value={dateFrom}
                    onChange={(e) => {
                      setDateFrom(e.target.value);
                      if (!dateTo || dateTo < e.target.value) setDateTo(e.target.value);
                    }}
                    required
                  />
                </Field>
                <Field
                  label="Voraussichtlich bis"
                  required
                  error={rangeInvalid ? 'Das Enddatum liegt vor dem Startdatum' : undefined}
                  hint="Lässt sich später über die Personalabteilung verlängern."
                >
                  <input
                    className="pt-input"
                    type="date"
                    value={dateTo}
                    min={dateFrom || undefined}
                    onChange={(e) => setDateTo(e.target.value)}
                    aria-invalid={rangeInvalid || undefined}
                    required
                  />
                </Field>
                <label className="pt-check span-2">
                  <input type="checkbox" checked={childSick} onChange={(e) => setChildSick(e.target.checked)} />
                  Mein Kind ist krank (Kinderkrankentage)
                </label>
                <Field label="Hinweis an die Personalabteilung" span2>
                  <textarea
                    className="pt-textarea"
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    maxLength={2000}
                    placeholder="Optional, z. B. Übergabe liegt im Teamkanal."
                  />
                </Field>
              </div>

              {apiError && (
                <p className="pt-alert pt-alert--danger" style={{ marginTop: 18 }} role="alert">
                  {apiError}
                </p>
              )}

              <div className="row" style={{ marginTop: 22 }}>
                <button
                  type="submit"
                  className="pt-btn pt-btn--primary"
                  disabled={readOnly || create.isPending || !dateFrom || !dateTo || rangeInvalid}
                >
                  {create.isPending ? 'Wird übermittelt …' : 'Krank melden'}
                </button>
              </div>
              {readOnly && (
                <p style={{ marginTop: 12, color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
                  {PORTAL_READ_ONLY_NOTICE}
                </p>
              )}
            </Card>
          </form>
        )}

        <Card title="Ihre Krankmeldungen" flush>
          {listError ? (
            <div className="pt-card__body">
              <LoadError error={listError} />
            </div>
          ) : isLoading ? (
            <div className="pt-card__body">
              <SkeletonRows rows={2} />
            </div>
          ) : !sickNotes || sickNotes.length === 0 ? (
            <EmptyState title="Keine Krankmeldungen erfasst" />
          ) : (
            <div>
              {sickNotes.map((note) => {
                const cert = certificateState(note);
                return (
                  <div key={note.id} style={{ padding: '13px 22px', borderTop: '1px solid var(--gray-100)' }}>
                    <div className="row row--between">
                      <p style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>
                        {formatRange(note.date_from ?? '', note.date_to ?? '')}
                        {note.child_sick === 1 && (
                          <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}> · Kind krank</span>
                        )}
                      </p>
                      <span className={`pt-chip pt-chip--${cert.tone}`}>{cert.label}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
