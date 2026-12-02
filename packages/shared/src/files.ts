// Vorschau von Dateien im Fenster (Verträge, Dokumente, Nachweise).

/** Was die Vorschau zeigt: PDF im eingebauten Betrachter, Bild oder Text. */
export type FilePreviewKind = 'pdf' | 'image' | 'text';

const PREVIEW_TYPES: Readonly<Record<string, { kind: FilePreviewKind; contentType: string }>> = {
  'application/pdf': { kind: 'pdf', contentType: 'application/pdf' },
  'image/png': { kind: 'image', contentType: 'image/png' },
  'image/jpeg': { kind: 'image', contentType: 'image/jpeg' },
  'image/jpg': { kind: 'image', contentType: 'image/jpeg' },
  'image/pjpeg': { kind: 'image', contentType: 'image/jpeg' },
  'image/gif': { kind: 'image', contentType: 'image/gif' },
  'image/webp': { kind: 'image', contentType: 'image/webp' },
  // Mit Zeichensatz: Ohne ihn liest der Browser einen Tab als windows-1252,
  // und Umlaute einer UTF-8-Datei zerfallen (gemessen). Die Desktop-App liest
  // Text ebenfalls als UTF-8 (FilePreview).
  'text/plain': { kind: 'text', contentType: 'text/plain; charset=utf-8' },
};

/**
 * Lässt sich die Datei im Fenster ansehen, statt sie herunterzuladen? Nur
 * Typen, die keinen Code ausführen: PDF (eingebauter Betrachter), Rasterbilder
 * und reiner Text. Bewusst NICHT HTML, SVG oder XML: Im Fenster geöffnet liefen
 * sie auf der Adresse des Servers, im Portal also neben dessen Sitzung. Der
 * Server liefert nur diese Typen mit `inline` aus (GET /api/files/:id/download
 * mit inline=1), und zwar mit dem hier genannten Content-Type statt des beim
 * Upload gemeldeten; alles andere bleibt ein Anhang. Clients und Server fragen
 * dieselbe Liste. `null` = nur Herunterladen.
 */
export function filePreviewType(
  mimeType: string | null | undefined,
): { kind: FilePreviewKind; contentType: string } | null {
  const mime = (mimeType ?? '').split(';')[0]!.trim().toLowerCase();
  return PREVIEW_TYPES[mime] ?? null;
}
