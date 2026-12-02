import { useEffect, useState } from 'react';
import { Download, FileQuestion } from 'lucide-react';
import { decodeTextPreview, filePreviewType, type FilePreviewKind } from '@ohrganize/shared';
import { API_BASE, ApiRequestError, api, downloadSignedFile } from '../api/client';
import { Modal } from './Modal';
import { EmptyState, Spinner } from './ui';
import { useToast } from './Toast';

/** Was die Vorschau öffnet: eine Signier-Route (POST) und optional ein Titel. */
export interface FilePreviewTarget {
  /** z. B. `/api/files/12/sign` (fileSignPath). */
  signPath: string;
  /** Titel im Kopf; ohne ihn der Dateiname. */
  title?: string;
}

/** Signier-Route einer Datei im Bereich der Akte (wie downloadFile). */
export function fileSignPath(fileId: number): string {
  return `/api/files/${fileId}/sign`;
}

const LOAD_FAILED = 'Die Datei konnte nicht geladen werden.';

type PreviewState =
  | { status: 'loading' }
  | { status: 'ready'; kind: Exclude<FilePreviewKind, 'text'>; src: string; name: string }
  | { status: 'text'; text: string; name: string }
  | { status: 'none'; name: string }
  | { status: 'error'; message: string };

/**
 * Vorschau einer Datei im Fenster (Verträge, Dokumente, Nachweise), wie ein
 * Anhang in Outlook: PDF im eingebauten Betrachter, Bilder und Text direkt.
 *
 * Die Datei kommt per fetch über die signierte URL und wird als Blob gezeigt,
 * nicht als Rahmen auf den Server: Der Reverse-Proxy setzt auf jede Antwort
 * `X-Frame-Options: DENY` und `frame-ancestors 'none'` (deploy/Caddyfile), ein
 * Rahmen auf die Download-Route bliebe deshalb im Serverbetrieb leer
 * (gemessen mit Electron 42). Der Blob bekommt den Typ aus filePreviewType,
 * nie den beim Upload gemeldeten: Er läuft auf der Herkunft der App, ein HTML-
 * oder SVG-Blob dürfte dort Skripte ausführen. Text steht als React-Text in
 * einem <pre>, damit er dem Theme folgt. Andere Typen: Hinweis und Download.
 */
export function FilePreviewModal({ target, onClose }: { target: FilePreviewTarget | null; onClose: () => void }) {
  const [state, setState] = useState<PreviewState>({ status: 'loading' });
  const toast = useToast();

  useEffect(() => {
    // Geschlossen: zurück auf „lädt“, sonst zeigte das nächste Öffnen einen
    // Augenblick lang die vorige Datei (deren Blob schon freigegeben ist).
    if (!target) {
      setState({ status: 'loading' });
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    setState({ status: 'loading' });
    (async () => {
      // Ältere Server liefern nur `url` (Name und Typ kamen mit der Vorschau).
      const signed = await api.post<{ url: string; original_name?: string; mime_type?: string }>(target.signPath);
      if (signed.mime_type === undefined) {
        if (!cancelled) {
          setState({ status: 'error', message: 'Der Server bietet noch keine Vorschau an. Bitte herunterladen.' });
        }
        return;
      }
      const name = signed.original_name ?? target.title ?? '';
      const type = filePreviewType(signed.mime_type);
      if (!type) {
        if (!cancelled) setState({ status: 'none', name });
        return;
      }
      const res = await fetch(`${API_BASE}${signed.url}`);
      if (!res.ok) {
        if (!cancelled) setState({ status: 'error', message: LOAD_FAILED });
        return;
      }
      const bytes = await res.blob();
      if (cancelled) return;
      if (type.kind === 'text') {
        const text = decodeTextPreview(new Uint8Array(await bytes.arrayBuffer()));
        if (!cancelled) setState({ status: 'text', text, name });
        return;
      }
      objectUrl = URL.createObjectURL(new Blob([bytes], { type: type.contentType }));
      setState({ status: 'ready', kind: type.kind, src: objectUrl, name });
    })().catch((e: unknown) => {
      // Fehler der API sind deutsch; ein abgebrochener Abruf meldete sonst
      // den englischen Text des Browsers („Failed to fetch“).
      if (!cancelled) setState({ status: 'error', message: e instanceof ApiRequestError ? e.message : LOAD_FAILED });
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [target]);

  const name = state.status === 'ready' || state.status === 'text' || state.status === 'none' ? state.name : '';
  const download = () => {
    if (!target) return;
    downloadSignedFile(target.signPath).catch((e: Error) => toast.error(e.message));
  };

  return (
    <Modal
      open={target !== null}
      onClose={onClose}
      large={state.status !== 'none' && state.status !== 'error'}
      title={target?.title ?? (name || 'Vorschau')}
      footer={
        <>
          <button className="hm-btn hm-btn--secondary" onClick={onClose}>
            Schließen
          </button>
          <button className="hm-btn hm-btn--primary" onClick={download} disabled={!target}>
            <Download size={15} /> Herunterladen
          </button>
        </>
      }
    >
      {state.status === 'loading' && <Spinner center />}
      {state.status === 'ready' && state.kind === 'pdf' && (
        <iframe className="hm-file-preview__frame" src={state.src} aria-label={state.name || 'Vorschau'} />
      )}
      {state.status === 'ready' && state.kind === 'image' && (
        <div className="hm-file-preview__image">
          <img src={state.src} alt={state.name} />
        </div>
      )}
      {state.status === 'text' && <pre className="hm-file-preview__text">{state.text}</pre>}
      {state.status === 'none' && (
        <EmptyState
          icon={<FileQuestion size={40} />}
          title="Keine Vorschau für diesen Dateityp"
          hint={`${state.name ? `„${state.name}“` : 'Die Datei'} lässt sich nur herunterladen. Eine Vorschau gibt es für PDF, Bilder und Text.`}
        />
      )}
      {state.status === 'error' && (
        <EmptyState icon={<FileQuestion size={40} />} title="Vorschau nicht möglich" hint={state.message} />
      )}
    </Modal>
  );
}
