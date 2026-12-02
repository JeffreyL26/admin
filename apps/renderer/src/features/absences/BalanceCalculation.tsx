import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { balanceCalculation, formatDate, type AbsenceBalance } from '@ohrganize/shared';
import { api } from '../../api/client';
import { Field } from '../../components/ui';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { LOCALE } from '../../lib/locale';

const fmt = (n: number) => n.toLocaleString(LOCALE);

/**
 * Inhalt des Tooltips am Rest (Personalakte, Saldenübersicht): die Rechnung
 * Anspruch + Übertrag − Genommen − Verplant = Rest und die Hinweise zum
 * Übertrag, beides aus `balanceCalculation` (shared, wie im Portal).
 */
export function BalanceCalculationTip({ balance }: { balance: AbsenceBalance }) {
  const { rows, notes } = balanceCalculation(balance, fmt);
  return (
    <>
      <span className="hm-tooltip__title">Resturlaub {balance.year}</span>
      <span className="hm-tooltip__calc">
        {rows.map((r) => {
          const sum = r.sign === '=' ? ' hm-tooltip__calc-sum' : '';
          return (
            <React.Fragment key={r.label}>
              <span className={sum || undefined}>
                {r.sign && r.sign !== '=' ? `${r.sign} ` : ''}
                {r.label}
              </span>
              <span className={`hm-tooltip__calc-num${sum}`}>{fmt(r.value)}</span>
            </React.Fragment>
          );
        })}
      </span>
      {notes.map((n) => (
        <span key={n} className="hm-tooltip__line">
          {n}
        </span>
      ))}
    </>
  );
}

/**
 * Übertrag aus dem Vorjahr von Hand festlegen (Saldenübersicht): vor allem
 * der Resturlaub aus der Zeit vor oHRganize im ersten Jahr des Kontos. Er
 * ersetzt den gerechneten Übertrag dieses Jahres und verfällt wie dieser zum
 * Stichtag, soweit bis dahin nicht genommen (computeBalance im Backend).
 */
export function CarryoverDialog({
  balance,
  name,
  onClose,
}: {
  balance: AbsenceBalance | null;
  name: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [days, setDays] = useState('');
  // Der Dialog bleibt gemountet; ein anderer Eintrag beginnt mit seinem Wert,
  // ebenso derselbe, wenn sich der gespeicherte Wert inzwischen geändert hat.
  const key = balance
    ? `${balance.employee_id}-${balance.year}-${balance.carryover_manual}-${balance.carryover_initial}`
    : null;
  const [lastKey, setLastKey] = useState<string | null>(null);
  if (key !== lastKey) {
    setLastKey(key);
    setDays(balance?.carryover_manual ? String(balance.carryover_initial).replace('.', ',') : '');
  }

  const done = (message: string) => {
    qc.invalidateQueries({ queryKey: ['absences'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    toast.success(message);
    onClose();
  };
  const save = useMutation({
    mutationFn: (value: number) =>
      api.put(`/api/absences/carryovers/${balance!.employee_id}/${balance!.year}`, { days: value }),
    onSuccess: () => done('Übertrag gespeichert'),
    onError: (e: Error) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/api/absences/carryovers/${balance!.employee_id}/${balance!.year}`),
    onSuccess: () => done('Übertrag wird wieder gerechnet'),
    onError: (e: Error) => toast.error(e.message),
  });

  // Nur Ziffern mit höchstens zwei Nachkommastellen: Number() nähme auch
  // "0x10" oder "1e2" an.
  const input = days.trim();
  const value = /^\d{1,3}([.,]\d{1,2})?$/.test(input) ? Number(input.replace(',', '.')) : NaN;
  const valid = Number.isFinite(value) && value <= 366;
  const busy = save.isPending || remove.isPending;
  const year = balance?.year ?? 0;

  return (
    <Modal
      title={`Übertrag aus ${year - 1}`}
      open={balance !== null}
      onClose={busy ? () => {} : onClose}
      footer={
        <>
          {balance?.carryover_manual && (
            <button className="hm-btn hm-btn--secondary" style={{ marginRight: 'auto' }} disabled={busy} onClick={() => remove.mutate()}>
              Wieder rechnen lassen
            </button>
          )}
          <button className="hm-btn hm-btn--secondary" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button className="hm-btn hm-btn--primary" disabled={!valid || busy} onClick={() => save.mutate(value)}>
            Speichern
          </button>
        </>
      }
    >
      {balance && (
        <div className="stack" style={{ gap: 14 }}>
          <p style={{ color: 'var(--text-secondary)', margin: 0 }}>
            Resturlaub von {name} aus {year - 1}, der in {year} zur Verfügung steht.
          </p>
          <Field
            label="Tage"
            required
            hint={`Verfällt wie jeder Übertrag am ${formatDate(balance.carryover_deadline)}, soweit bis dahin nicht genommen.`}
          >
            <input
              className="hm-input"
              inputMode="decimal"
              value={days}
              onChange={(e) => setDays(e.target.value)}
              placeholder="0"
              autoFocus
              disabled={busy}
            />
          </Field>
          <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)', margin: 0 }}>
            {balance.carryover_computed === null
              ? `Das Urlaubskonto beginnt ${year} (Eintritt oder erstes Jahr der Urlaubskonten): Ohne Eintrag gibt es keinen Übertrag.`
              : `Ohne Eintrag rechnet oHRganize ${fmt(balance.carryover_computed)} Tage aus den Anträgen von ${year - 1}.`}
          </p>
        </div>
      )}
    </Modal>
  );
}
