import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
/** A news page the Shock Gauge owner gives by URL (owner, Dec 1: on the phone, a URL or a screenshot must be enough; typing the title,
 * date and body is not acceptable). The server reads that one public page once, at the owner's request (as the owner's browser would),
 * and the AI drafts the story from its title, description and paragraphs only. Nothing is stored. Paywalled pages give only their
 * public title and description; a page that gives nothing usable asks for a screenshot instead. */
export const ARTICLE_MAX_BYTES = 2_000_000, ARTICLE_MAX_TEXT = 8000, ARTICLE_TIMEOUT_MS = 9000, ARTICLE_MAX_REDIRECTS = 3;

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
const decode = (t: string) => t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
  return entities[e.toLowerCase()] ?? m;
});
const clean = (t: string) => decode(t.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const meta = (html: string, key: string) => {
  for (const re of [new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*content=["']([^"']*)["']`, 'i'), new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${key}["']`, 'i')]) {
    const m = re.exec(html); if (m) return clean(m[1]);
  }
  return '';
};
/** The readable text of a news page (pure): title, publisher, date, description and the article's paragraphs, at most ARTICLE_MAX_TEXT. */
export function articleText(html: string): { title: string; text: string } {
  const page = html.replace(/<(script|style|noscript|svg|nav|footer|header|aside|form)\b[\s\S]*?<\/\1>/gi, ' ');
  const title = meta(page, 'og:title') || clean(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(page)?.[1] ?? '') || clean(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(page)?.[1] ?? '');
  const description = meta(page, 'og:description') || meta(page, 'description');
  const publisher = meta(page, 'og:site_name'), published = meta(page, 'article:published_time');
  const scope = /<article\b[\s\S]*?<\/article>/i.exec(page)?.[0] ?? page;
  const paragraphs = [...scope.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(m => clean(m[1])).filter(p => p.length >= 40);
  const lines = [title && `Title: ${title}`, publisher && `Publisher: ${publisher}`, published && `Published: ${published}`, description && `Description: ${description}`, ...paragraphs];
  const seen = new Set<string>(), out: string[] = [];
  for (const l of lines) if (l && !seen.has(l)) { seen.add(l); out.push(l); }
  return { title, text: out.join('\n').slice(0, ARTICLE_MAX_TEXT) };
}
/** True for an address the server must never fetch (loopback, private, link-local, metadata, unique-local). */
export function privateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) { const [a, b] = ip.split('.').map(Number); return a === 0 || a === 10 || a === 127 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 100 && b >= 64 && b <= 127 || a >= 224; }
  if (v === 6) { const x = ip.toLowerCase(); return x === '::' || x === '::1' || x.startsWith('fc') || x.startsWith('fd') || x.startsWith('fe80') || x.startsWith('::ffff:') && privateAddress(x.slice(7)); }
  return true;
}
/** A URL the server may fetch: https, a public host name (no IP literal, no port, no credentials). */
export async function publicUrl(raw: string, resolve: (host: string) => Promise<{ address: string }[]> = h => lookup(h, { all: true })): Promise<URL | null> {
  let u: URL; try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || !u.hostname.includes('.') || isIP(u.hostname.replace(/^\[|\]$/g, '')) || /(?:^|\.)(?:localhost|local|internal)$/i.test(u.hostname)) return null;
  try { const all = await resolve(u.hostname); if (!all.length || all.some(a => privateAddress(a.address))) return null; } catch { return null; }
  return u;
}
/** Reads the page at `url` (redirects followed by hand, each hop checked again). Null when it cannot be read. */
export async function readArticle(url: string, { fetcher = fetch, resolve }: { fetcher?: typeof fetch; resolve?: (host: string) => Promise<{ address: string }[]> } = {}): Promise<{ title: string; text: string; url: string } | null> {
  let next = url;
  for (let hop = 0; hop <= ARTICLE_MAX_REDIRECTS; hop++) {
    const u = await publicUrl(next, resolve); if (!u) return null;
    let r: Response;
    try { r = await fetcher(u, { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(ARTICLE_TIMEOUT_MS), headers: { Accept: 'text/html,application/xhtml+xml', 'User-Agent': 'Mozilla/5.0 (compatible; ResoluteNewsDraft/1.0)' } }); }
    catch { return null; }
    if (r.status >= 300 && r.status < 400) { const to = r.headers.get('location'); if (!to) return null; next = new URL(to, u).href; continue; }
    if (!r.ok || !/text\/html|application\/xhtml/i.test(r.headers.get('content-type') ?? '')) return null;
    const reader = r.body?.getReader(); if (!reader) return null;
    const chunks: Uint8Array[] = []; let size = 0;
    for (;;) { const c = await reader.read(); if (c.done) break; size += c.value.length; if (size > ARTICLE_MAX_BYTES) { await reader.cancel(); break; } chunks.push(c.value); }
    const html = new TextDecoder().decode(Buffer.concat(chunks));
    const a = articleText(html);
    return a.title || a.text ? { ...a, url: u.href } : null;
  }
  return null;
}
