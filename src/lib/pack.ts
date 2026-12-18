// Compression and encoding for Telegram sync. Values must be text, so data is gzipped and then
// base64-encoded (plain ASCII, which counts the same however Telegram measures length).
export const canCompress = typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const body = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(body).arrayBuffer());
}

export function toB64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function fromB64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function gzipB64(text: string): Promise<string> {
  return toB64(await pipe(new TextEncoder().encode(text), new CompressionStream('gzip')));
}

export async function gunzipB64(b64: string): Promise<string> {
  return new TextDecoder().decode(await pipe(fromB64(b64), new DecompressionStream('gzip')));
}

/** FNV-1a, 32 bit. Used to spread sellers over sync slots and to check a received list is complete. */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
