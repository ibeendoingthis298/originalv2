import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';
import type { DocType, SessionCode, SubjectCode } from '../src/types/vault.ts';

function resolveWritableDataDir(): string {
  const preferred = process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : path.resolve(process.cwd(), 'data');
  try {
    fs.mkdirSync(path.resolve(preferred, 'pdfs'), { recursive: true });
    return preferred;
  } catch {
    const fallback = path.resolve('/tmp', 'alevelvault-data');
    fs.mkdirSync(path.resolve(fallback, 'pdfs'), { recursive: true });
    return fallback;
  }
}

export const DATA_DIR = resolveWritableDataDir();
export const PDF_DIR = path.resolve(DATA_DIR, 'pdfs');
export const CATALOG_FILE = path.resolve(DATA_DIR, 'vault-catalog.json');
export const ADMIN_AUTH_FILE = path.resolve(DATA_DIR, 'admin-auth.json');
export const SEED_CATALOG_FILE = path.resolve(process.cwd(), 'server', 'catalog-seed.json.gz');

export const ALLOWED_PAPER_BASE_HOSTS = new Set<string>([
  'papacambridge.com',
  'gceguide.com',
  'gceguide.cc',
  'bestexamhelp.com',
  'dynamicpapers.com',
  'caiefinder.com',
  'cambridgeinternational.org',
  'cie.org.uk',
  ...(process.env.ALLOWED_PAPER_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
]);

export const ASSET_ID_REGEX =
  /^\d{4}_\d{4}_[msw]_[0-9A-Za-z]{1,4}_(QP|MS|ER|IN|GT)$/;

export function isHostAllowlisted(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  for (const baseHost of ALLOWED_PAPER_BASE_HOSTS) {
    if (lower === baseHost || lower.endsWith(`.${baseHost}`)) {
      return true;
    }
  }
  return false;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const octets = ip.split('.').map(Number);
  if (octets.length !== 4 || octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = octets;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.toLowerCase();
  const ipVersion = net.isIP(normalized);
  if (ipVersion === 4) {
    return isPrivateOrReservedIpv4(normalized);
  }
  if (ipVersion === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    if (
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    ) {
      return true;
    }
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice('::ffff:'.length);
      if (net.isIP(mapped) === 4) {
        return isPrivateOrReservedIpv4(mapped);
      }
    }
    return false;
  }
  return true;
}

export async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > 2048) {
    throw new Error('Invalid URL length.');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Malformed URL.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http and https URLs are supported.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not permitted.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Local or internal hostnames are not permitted.');
  }

  if (net.isIP(hostname) !== 0) {
    throw new Error('Direct IP hosts are not permitted; use an allowlisted domain.');
  }

  if (!isHostAllowlisted(hostname)) {
    throw new Error(
      `Host "${hostname}" is not in the supported past-paper archive allowlist (${Array.from(
        ALLOWED_PAPER_BASE_HOSTS
      ).join(', ')}).`
    );
  }

  const resolved = await dns.lookup(hostname, { all: true });
  if (!resolved.length) {
    throw new Error(`Could not resolve DNS for ${hostname}.`);
  }
  for (const addr of resolved) {
    if (isPrivateOrReservedIp(addr.address)) {
      throw new Error('Target host resolved to a restricted network address.');
    }
  }

  return parsed;
}

async function readResponseWithLimit(
  response: globalThis.Response,
  maxBytes: number
): Promise<Buffer> {
  if (!response.body) {
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.length > maxBytes) {
      throw new Error(
        `Response exceeded maximum size limit (${Math.round(maxBytes / (1024 * 1024))} MB).`
      );
    }
    return buf;
  }

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(
          `Response exceeded maximum size limit (${Math.round(maxBytes / (1024 * 1024))} MB).`
        );
      }
      chunks.push(Buffer.from(value));
    }
  }

  return Buffer.concat(chunks);
}

export async function safeFetchExternal(
  rawUrl: string,
  options: { timeoutMs: number; maxBytes: number; accept: string }
): Promise<{ finalUrl: string; status: number; contentType: string; buffer: Buffer }> {
  let currentUrl = (await assertSafeExternalUrl(rawUrl)).toString();

  for (let hop = 0; hop <= 3; hop++) {
    const response = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(options.timeoutMs),
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; A-LevelVault-Collector/1.0)',
        Accept: options.accept,
      },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error(`Redirect response (${response.status}) missing location header.`);
      }
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = (await assertSafeExternalUrl(nextUrl)).toString();
      continue;
    }

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} from ${new URL(currentUrl).hostname}`);
    }

    const buffer = await readResponseWithLimit(response, options.maxBytes);
    return {
      finalUrl: currentUrl,
      status: response.status,
      contentType: response.headers.get('content-type') || '',
      buffer,
    };
  }

  throw new Error('Too many redirects while fetching remote resource.');
}

export function parseCambridgeFileName(fileName: string): {
  subjectCode: SubjectCode | null;
  year: number | null;
  sessionCode: SessionCode | null;
  component: string | null;
  docType: DocType | null;
  rawDocCode?: string;
} {
  const clean = decodeURIComponent(fileName.split('/').pop()?.split('?')[0] || fileName).trim();
  const match = clean.match(
    /\b(\d{4})[_-]([msw])(\d{2})[_-](qp|ms|er|gt|ci|ir|in|tn)(?:[_-](\d{1,3}))?/i
  );
  if (!match) {
    return { subjectCode: null, year: null, sessionCode: null, component: null, docType: null };
  }

  const subjectCode = match[1] as SubjectCode;
  const sessionCode = match[2].toLowerCase() as SessionCode;
  const year = 2000 + Number(match[3]);
  const rawDocCode = match[4].toUpperCase();
  const docType: DocType =
    rawDocCode === 'QP'
      ? 'QP'
      : rawDocCode === 'MS'
      ? 'MS'
      : rawDocCode === 'GT'
      ? 'GT'
      : rawDocCode === 'ER'
      ? 'ER'
      : 'IN';
  const component = match[5]
    ? match[5].padStart(2, '0')
    : rawDocCode === 'GT'
    ? 'GT'
    : docType === 'ER'
    ? 'ER'
    : '00';

  return {
    subjectCode,
    year: year >= 2015 && year <= 2030 ? year : null,
    sessionCode,
    component,
    docType,
    rawDocCode,
  };
}

export function resolvePdfPathSafe(assetId: string): string | null {
  if (!ASSET_ID_REGEX.test(assetId)) {
    return null;
  }
  const resolved = path.resolve(PDF_DIR, `${assetId}.pdf`);
  if (!resolved.startsWith(PDF_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

export function resolveHtmlBaseUrl(html: string, pageUrl: string): string {
  const baseMatch = html.match(/<base\s+[^>]*href\s*=\s*["']([^"']+)["']/i);
  if (!baseMatch) return pageUrl;
  try {
    return new URL(baseMatch[1], pageUrl).toString();
  } catch {
    return pageUrl;
  }
}

export function normalizePapaCambridgeHref(rawHref: string): string {
  return rawHref.replace(/papers\/caie\/papers\/caie\//gi, 'papers/caie/');
}

export function extractCandidatePdfLinksFromHtml(html: string, pageUrl: string): string[] {
  const effectiveBase = resolveHtmlBaseUrl(html, pageUrl);
  const found = new Set<string>();
  const hrefRegex = /href\s*=\s*["']([^"'#\s]+)["']/gi;
  let match: RegExpExecArray | null;

  while ((match = hrefRegex.exec(html)) !== null) {
    const rawHref = normalizePapaCambridgeHref(match[1].trim());
    if (
      !rawHref ||
      rawHref.startsWith('javascript:') ||
      rawHref.startsWith('data:') ||
      rawHref.startsWith('mailto:')
    ) {
      continue;
    }

    try {
      const resolved = new URL(rawHref, effectiveBase);
      const wrappedFile = resolved.searchParams.get('files');
      if (wrappedFile && /\.pdf(?:$|\?)/i.test(wrappedFile)) {
        const unwrapped = new URL(normalizePapaCambridgeHref(wrappedFile), effectiveBase);
        found.add(unwrapped.toString());
        continue;
      }

      if (/\.pdf(?:$|\?)/i.test(resolved.pathname) || /\.pdf$/i.test(resolved.toString())) {
        found.add(resolved.toString());
      }
    } catch {
      // Ignore malformed relative hrefs in external HTML
    }
  }

  return Array.from(found);
}

let catalogWriteQueue: Promise<void> = Promise.resolve();
let cachedCatalog: { mtimeMs: number; source: string; data: Record<string, unknown> } | null = null;

export function invalidateCatalogCache(): void {
  cachedCatalog = null;
}

export function readCatalogSync(): Record<string, unknown> | null {
  try {
    if (fs.existsSync(CATALOG_FILE)) {
      const stat = fs.statSync(CATALOG_FILE);
      if (
        cachedCatalog &&
        cachedCatalog.source === CATALOG_FILE &&
        cachedCatalog.mtimeMs === stat.mtimeMs
      ) {
        return cachedCatalog.data;
      }
      const parsed = JSON.parse(fs.readFileSync(CATALOG_FILE, 'utf8')) as Record<string, unknown>;
      cachedCatalog = { mtimeMs: stat.mtimeMs, source: CATALOG_FILE, data: parsed };
      return parsed;
    }
  } catch {
    // Fall back to bundled seed catalog
  }

  try {
    if (fs.existsSync(SEED_CATALOG_FILE)) {
      const stat = fs.statSync(SEED_CATALOG_FILE);
      if (
        cachedCatalog &&
        cachedCatalog.source === SEED_CATALOG_FILE &&
        cachedCatalog.mtimeMs === stat.mtimeMs
      ) {
        return cachedCatalog.data;
      }
      const raw = zlib.gunzipSync(fs.readFileSync(SEED_CATALOG_FILE)).toString('utf8');
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      cachedCatalog = { mtimeMs: stat.mtimeMs, source: SEED_CATALOG_FILE, data: parsed };
      return parsed;
    }
  } catch {
    return null;
  }

  return null;
}

export function deriveCambridgePdfFileName(
  assetId: string,
  catalog?: Record<string, unknown> | null
): string | null {
  const assets = catalog?.pdfAssets as Record<string, { fileName?: unknown }> | undefined;
  const knownFileName = assets?.[assetId]?.fileName;
  if (typeof knownFileName === 'string' && /\.pdf$/i.test(knownFileName)) {
    return knownFileName.trim();
  }

  const m = assetId.match(/^(\d{4})_(\d{4})_([msw])_([0-9A-Za-z]{1,4})_(QP|MS|ER|IN|GT)$/);
  if (!m) return null;
  const [, subj, yearStr, sess, comp, docType] = m;
  const yy = yearStr.slice(-2);
  if (docType === 'GT') {
    return `${subj}_${sess}${yy}_gt.pdf`;
  }
  if (docType === 'ER') {
    if (comp.toUpperCase() === 'GT') return `${subj}_${sess}${yy}_gt.pdf`;
    return `${subj}_${sess}${yy}_er.pdf`;
  }
  if (docType === 'IN') {
    return `${subj}_${sess}${yy}_ci_${comp.toLowerCase()}.pdf`;
  }
  return `${subj}_${sess}${yy}_${docType.toLowerCase()}_${comp.toLowerCase()}.pdf`;
}

export function deriveArchivePdfUrl(fileName: string): string {
  return `https://pastpapers.papacambridge.com/directories/CAIE/CAIE-pastpapers/upload/${encodeURIComponent(fileName)}`;
}

export function prunePdfCacheIfNeeded(
  maxFiles = 80,
  maxBytes = 120 * 1024 * 1024
): void {
  try {
    if (!fs.existsSync(PDF_DIR)) return;
    const entries = fs
      .readdirSync(PDF_DIR)
      .filter((f) => f.toLowerCase().endsWith('.pdf'))
      .map((name) => {
        const fullPath = path.join(PDF_DIR, name);
        const stat = fs.statSync(fullPath);
        return { fullPath, size: stat.size, mtimeMs: stat.mtimeMs };
      });

    let totalBytes = entries.reduce((sum, e) => sum + e.size, 0);
    if (entries.length <= maxFiles && totalBytes <= maxBytes) return;

    entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
    let remainingCount = entries.length;
    for (const entry of entries) {
      if (remainingCount <= maxFiles && totalBytes <= maxBytes) break;
      try {
        fs.unlinkSync(entry.fullPath);
        totalBytes -= entry.size;
        remainingCount--;
      } catch {
        // ignore concurrent unlink
      }
    }
  } catch {
    // ignore cache cleanup error
  }
}

export function writeCatalogFileAtomic(catalogObj: Record<string, unknown>): Promise<void> {
  catalogWriteQueue = catalogWriteQueue.then(() => {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tempPath = `${CATALOG_FILE}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(catalogObj), 'utf8');
    fs.renameSync(tempPath, CATALOG_FILE);
    invalidateCatalogCache();
  });
  return catalogWriteQueue;
}
