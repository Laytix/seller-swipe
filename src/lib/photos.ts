// Photos from a loaded export folder live in memory only (keyed "groupId:msgId").
// They disappear when the page closes; loading the folder again brings them back.
const files = new Map<string, File>();
const urls = new Map<string, string>();

export const photoKey = (g: string, m: number) => `${g}:${m}`;

export function addPhoto(key: string, file: File) { files.set(key, file); }

export function photoUrl(key: string): string | null {
  const cached = urls.get(key);
  if (cached) return cached;
  const f = files.get(key);
  if (!f) return null;
  const url = URL.createObjectURL(f);
  urls.set(key, url);
  return url;
}

export function clearPhotos() {
  urls.forEach(u => URL.revokeObjectURL(u));
  urls.clear();
  files.clear();
}
