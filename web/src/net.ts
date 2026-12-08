/// <reference types="vite/client" />
/**
 * Where the twin's files and data come from. Two ways to run:
 *  - with its Node server (the Mac or a VPS): live stream, history, image relay; city tiles gzip-encoded on the wire;
 *  - static, on GitHub Pages (VITE_STATIC=1): no server, so city tiles are fetched as their .gz files and decompressed
 *    here, and live data is a snapshot that a scheduled GitHub Action refreshes.
 */
export const STATIC = import.meta.env.VITE_STATIC === '1';
const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');
/** An app path ('/city/meta.json') resolved against where the app is served from. */
export const url = (p: string) => (p.startsWith('/') ? BASE + p : p);

const gunzip = async (b: ArrayBuffer) => { const u = new Uint8Array(b); return u[0] === 0x1f && u[1] === 0x8b ? new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : b; };
/** Fetch a baked city file. Static hosting serves the stored .gz as is, so it is decompressed in the browser; files kept only uncompressed fall back to the plain path. */
export async function cityFetch(p: string, init?: RequestInit): Promise<Response> {
  if (!STATIC) return fetch(url(p), init);
  const [path, q] = p.split('?'), qs = q ? '?' + q : '', type = path.endsWith('.json') ? 'application/json' : 'application/octet-stream';
  const r = await fetch(url(path + '.gz' + qs), init);
  if (!r.ok) return fetch(url(p), init);
  return new Response(await gunzip(await r.arrayBuffer()), { status: 200, headers: { 'content-type': type } });
}
/** Server API. Static hosting has only the source registry (published beside the snapshot); everything else is unavailable and callers already fall back. */
export function api(p: string, init?: RequestInit): Promise<Response> {
  if (!STATIC) return fetch(url(p), init);
  if (p.startsWith('/api/sources')) return fetch(url('/live/sources.json'), init);
  return Promise.reject(new Error('no server on static hosting'));
}
/** An image from a feed: relayed by the server, or straight from its source on static hosting. */
export const imgUrl = (u: string, bust = false) => STATIC ? u : url('/api/img?u=' + encodeURIComponent(u) + (bust ? '&t=' + Math.floor(Date.now() / 60000) : ''));
