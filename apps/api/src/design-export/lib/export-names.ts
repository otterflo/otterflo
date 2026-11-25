// File names for exports (contracts/design.md, "Screenshots and export"): `<artboard name>.<ext>`,
// with `@2x` or `@3x` before the extension at those scales, and " 2" (then " 3"…) when a name is
// taken. Framework-free.

export type ExportFormat = 'png' | 'jpg' | 'svg' | 'pdf' | 'slides';

export const EXTENSIONS: Record<ExportFormat, string> = { png: 'png', jpg: 'jpg', svg: 'svg', pdf: 'pdf', slides: 'pptx' };

export const MEDIA_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip',
};

/** A name safe as a file name: no slashes or control characters, trimmed, at most 120 characters. */
export function safeName(name: string, fallback: string): string {
  const cleaned = name
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 120)
    .trim();
  return cleaned || fallback;
}

/** `<name>@2x.png`. Scale 1 has no suffix. Vector formats have none either. */
export function exportFileName(name: string, extension: string, scale: number): string {
  const suffix = scale > 1 && (extension === 'png' || extension === 'jpg') ? `@${scale}x` : '';
  return `${name}${suffix}.${extension}`;
}

/** "Hero@2x.png" taken → "Hero 2@2x.png", then "Hero 3@2x.png". Case doesn't matter, as in Files. */
export function freeName(fileName: string, taken: Set<string>): string {
  const at = fileName.search(/(@[23]x)?\.[^.]+$/);
  const stem = at > 0 ? fileName.slice(0, at) : fileName;
  const tail = at > 0 ? fileName.slice(at) : '';
  let candidate = fileName;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${stem} ${n}${tail}`;
  taken.add(candidate.toLowerCase());
  return candidate;
}

/** A Content-Disposition for a download: an ASCII fallback and the UTF-8 name. */
export function attachment(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}
