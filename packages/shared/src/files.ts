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
  // und Umlaute einer UTF-8-Datei zerfallen (gemessen). Eine Kennung (BOM)
  // für UTF-16 geht im Browser vor. Die Desktop-App liest Text über
  // decodeTextPreview, die auch ältere Windows-Dateien erkennt.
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
  // Nur eigene Schlüssel: Der Typ kommt vom Upload, und 'constructor' oder
  // '__proto__' träfen sonst geerbte Werte des Objekts (ohne kind und
  // contentType), die Datei ginge dann ohne Content-Type inline hinaus.
  return Object.prototype.hasOwnProperty.call(PREVIEW_TYPES, mime) ? PREVIEW_TYPES[mime]! : null;
}

/**
 * Text einer Vorschau aus den Bytes der Datei: Eine Kennung (BOM) für UTF-16
 * entscheidet, sonst UTF-8, wenn die Bytes gültiges UTF-8 sind (eine
 * UTF-8-Kennung fällt dabei weg), und sonst Windows-1252, der Zeichensatz
 * älterer „ANSI“-Dateien unter Windows. Ohne diese Rückfälle zeigte die
 * Vorschau Umlaute solcher Dateien als Ersatzzeichen.
 */
export function decodeTextPreview(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}
