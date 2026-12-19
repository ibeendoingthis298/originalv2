import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { GoogleGenAI, GenerateContentResponse } from '@google/genai';
import { YEARS } from './src/data/syllabus.ts';
import type {
  DocType,
  PublicationStatus,
  QualificationCode,
  SessionCode,
  SubjectCode,
} from './src/types/vault.ts';
import {
  assertSafeExternalUrl,
  deriveArchivePdfUrl,
  deriveCambridgePdfFileName,
  extractCandidatePdfLinksFromHtml,
  normalizePapaCambridgeHref,
  parseCambridgeFileName,
  PDF_DIR,
  prunePdfCacheIfNeeded,
  readCatalogSync,
  resolveHtmlBaseUrl,
  resolvePdfPathSafe,
  safeFetchExternal,
  writeCatalogFileAtomic,
} from './server/archiveCore.ts';
import {
  cleanAllStoredPdfsOnDisk,
  discoverPapaCambridgePapers,
  ensureAutoCollectionStartedOnBoot,
  getPapaCambridgeJobStatus,
  getPublicCollectorSummary,
  ingestUploadedPdfToCatalog,
  pausePapaCambridgeJob,
  reprocessPaperInCatalog,
  startPapaCambridgeCollectionJob,
} from './server/papacambridgeCollector.ts';
import { stripPdfWatermarks } from './server/pdfWatermark.ts';
import {
  verifyFirebaseAdminRequest,
  type VerifiedFirebaseUser,
} from './server/firebaseTokenVerifier.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

let cachedGeminiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  if (!cachedGeminiClient) {
    cachedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedGeminiClient;
}

interface DiscoveredLink {
  url: string;
  fileName: string;
  subjectCode: SubjectCode | null;
  year: number | null;
  sessionCode: SessionCode | null;
  component: string | null;
  docType: DocType | null;
  selected: boolean;
}

// Sliding-window rate limiter per client IP + bucket
const rateBuckets = new Map<string, number[]>();
function createRateLimiter(bucketName: string, maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || 'unknown';
    const key = `${bucketName}:${ip}`;
    const now = Date.now();
    const prev = (rateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
    if (prev.length >= maxRequests) {
      res.status(429).json({
        error: 'Too many requests. Please wait a moment before trying again.',
      });
      return;
    }
    prev.push(now);
    rateBuckets.set(key, prev);
    if (rateBuckets.size > 2000) {
      for (const [k, v] of rateBuckets.entries()) {
        if (v.length === 0 || now - v[v.length - 1] > windowMs * 2) {
          rateBuckets.delete(k);
        }
      }
    }
    next();
  };
}

interface AuthedAdminRequest extends Request {
  adminUser?: VerifiedFirebaseUser;
}

async function requireAdmin(req: AuthedAdminRequest, res: Response, next: NextFunction): Promise<void> {
  const result = await verifyFirebaseAdminRequest(req.headers.authorization);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  req.adminUser = result.user;
  next();
}

async function startServer() {
  const app = express();

  app.use(express.json({ limit: '50mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get('/api/collection-progress', (_req: Request, res: Response) => {
    res.json(getPublicCollectorSummary());
  });

  app.use('/api/admin', createRateLimiter('admin', 120, 60_000));
  app.use('/api/pdfs', createRateLimiter('pdfs', 180, 60_000));
  app.use('/api/chat', createRateLimiter('chat', 30, 60_000));

  // --------------------------------------------------------------------------
  // ADMIN ROLE-BASED VERIFICATION (Firebase RS256 ID Token + Verified Admin)
  // --------------------------------------------------------------------------
  app.get('/api/admin/me', requireAdmin, (req: AuthedAdminRequest, res: Response) => {
    res.json({
      ok: true,
      uid: req.adminUser?.uid,
      email: req.adminUser?.email,
      role: 'admin',
    });
  });

  // --------------------------------------------------------------------------
  // SHARED SERVER CATALOG & PUBLIC PDF DELIVERY (With On-Demand Watermark Clean)
  // --------------------------------------------------------------------------
  const inFlightPdfDownloads = new Map<string, Promise<Buffer>>();

  // Keep the original endpoint for admin and older clients. Paginate student reads.
  let snapshot: Record<string, unknown> | null = null;
  let version = '',
    pages: unknown[][] = [],
    summary = {};
  function indexCatalog(data: Record<string, unknown>) {
    if (snapshot === data) return;
    const entries = Object.entries(data.topicalQuestions || {});
    pages = [];
    for (let i = 0; i < entries.length; i += 2500) pages.push(entries.slice(i, i + 2500));
    const papers = (
      Object.values(data.yearlyPapers || {}) as import('./src/types/vault').YearlyPaper[]
    ).filter((p) => p.publicationStatus !== 'RESTRICTED');
    summary = {
      papers: papers.length,
      questions: entries.filter(
        ([, q]) => (q as { publicationStatus?: string }).publicationStatus !== 'RESTRICTED'
      ).length,
      counts: {
        O_LEVEL: papers.filter((p) => p.level === 'O Level').length,
        IGCSE: papers.filter((p) => p.level === 'IGCSE').length,
        AS_LEVEL: papers.filter((p) => p.level.startsWith('AS')).length,
        A_LEVEL: papers.filter((p) => p.level.startsWith('AS') || p.level === 'A2').length,
      },
    };
    version = crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
    snapshot = data;
  }
  app.get('/api/catalog/summary', (_, res) => {
    const data = readCatalogSync();
    if (!data) {
      res.json({ papers: 0, questions: 0, counts: {} });
      return;
    }
    indexCatalog(data);
    res.json(summary);
  });
  app.get('/api/catalog', (_req: Request, res: Response) => {
    try {
      const parsed = readCatalogSync();
      if (!parsed) {
        res.json({ empty: true });
        return;
      }
      if (typeof _req.query.part === 'string') {
        indexCatalog(parsed);
        if (_req.query.part === 'index')
          res.json({ version, pages: pages.length, catalog: { ...parsed, topicalQuestions: {} } });
        else {
          const page = pages[Number(_req.query.part)] as [string, unknown][] | undefined;
          if (!page) res.sendStatus(404);
          else res.json({ version, questions: Object.fromEntries(page) });
        }
        return;
      }
      res.json({ empty: false, catalog: parsed });
    } catch {
      res.json({ empty: true });
    }
  });

  app.put('/api/admin/catalog', requireAdmin, async (req: Request, res: Response) => {
    const body = req.body;
    if (
      !body ||
      typeof body !== 'object' ||
      typeof body.yearlyPapers !== 'object' ||
      typeof body.pdfAssets !== 'object' ||
      typeof body.topicalQuestions !== 'object'
    ) {
      res.status(400).json({ error: 'Invalid catalog payload.' });
      return;
    }

    const sanitizedCatalog = {
      schemaVersion: typeof body.schemaVersion === 'string' ? body.schemaVersion : '3.0.0',
      yearlyPapers: body.yearlyPapers,
      pdfAssets: body.pdfAssets,
      topicalQuestions: body.topicalQuestions,
      updatedAt: new Date().toISOString(),
    };

    await writeCatalogFileAtomic(sanitizedCatalog);
    res.json({ ok: true, updatedAt: sanitizedCatalog.updatedAt });
  });

  app.get('/api/pdfs/manifest', (_req: Request, res: Response) => {
    try {
      const idSet = new Set<string>();
      const files = fs.existsSync(PDF_DIR) ? fs.readdirSync(PDF_DIR) : [];
      for (const f of files) {
        if (f.toLowerCase().endsWith('.pdf')) {
          idSet.add(f.slice(0, -4));
        }
      }
      const catalog = readCatalogSync();
      if (catalog?.pdfAssets && typeof catalog.pdfAssets === 'object') {
        for (const id of Object.keys(catalog.pdfAssets as Record<string, unknown>)) {
          idSet.add(id);
        }
      }
      res.json({ assetIds: Array.from(idSet) });
    } catch {
      res.json({ assetIds: [] });
    }
  });

  app.get('/api/pdfs/:assetId', async (req: Request, res: Response) => {
    const assetId = String(req.params.assetId || '');
    const filePath = resolvePdfPathSafe(assetId);
    if (!filePath) {
      res.status(400).json({ error: 'Invalid Cambridge assetId format.' });
      return;
    }

    if (fs.existsSync(filePath)) {
      try {
        const now = new Date();
        fs.utimesSync(filePath, now, now);
      } catch {
        // ignore mtime touch error
      }
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${assetId}.pdf"`);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.sendFile(filePath);
      return;
    }

    const catalog = readCatalogSync();
    const fileName = deriveCambridgePdfFileName(assetId, catalog);
    if (!fileName) {
      res.status(404).json({ error: 'PDF asset not found.' });
      return;
    }

    try {
      let pending = inFlightPdfDownloads.get(assetId);
      if (!pending) {
        pending = (async () => {
          const remoteUrl = deriveArchivePdfUrl(fileName);
          const fetched = await safeFetchExternal(remoteUrl, {
            timeoutMs: 25000,
            maxBytes: 35 * 1024 * 1024,
            accept: 'application/pdf,*/*',
          });
          if (fetched.buffer.length < 5 || fetched.buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
            throw new Error('Remote archive did not return a valid PDF document.');
          }
          const cleaned = await stripPdfWatermarks(fetched.buffer);
          const finalBuffer = cleaned.buffer;

          try {
            fs.mkdirSync(PDF_DIR, { recursive: true });
            const tmpPath = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
            fs.writeFileSync(tmpPath, finalBuffer);
            fs.renameSync(tmpPath, filePath);
            prunePdfCacheIfNeeded();
          } catch {
            // Serve buffer even if ephemeral cache write fails
          }

          return finalBuffer;
        })().finally(() => {
          inFlightPdfDownloads.delete(assetId);
        });
        inFlightPdfDownloads.set(assetId, pending);
      }

      const pdfBuffer = await pending;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(pdfBuffer);
    } catch {
      res.status(404).json({ error: 'PDF asset not found.' });
    }
  });

  app.post(
    '/api/admin/upload-pdf/:assetId',
    requireAdmin,
    express.raw({ type: 'application/pdf', limit: '35mb' }),
    async (req: Request, res: Response) => {
      const assetId = String(req.params.assetId || '');
      const filePath = resolvePdfPathSafe(assetId);
      if (!filePath) {
        res.status(400).json({ error: 'Invalid Cambridge assetId format.' });
        return;
      }

      const bodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (bodyBuffer.length < 5 || bodyBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
        res.status(400).json({ error: 'Uploaded file is not a valid PDF document.' });
        return;
      }

      const stripFlag = req.headers['x-strip-watermarks'] !== 'false';
      const cleaned = stripFlag ? await stripPdfWatermarks(bodyBuffer) : null;
      const finalBuffer = cleaned ? cleaned.buffer : bodyBuffer;

      const sha256 = crypto.createHash('sha256').update(finalBuffer).digest('hex');
      const tmpPath = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(tmpPath, finalBuffer);
      fs.renameSync(tmpPath, filePath);

      res.json({
        ok: true,
        assetId,
        sha256,
        watermarksRemoved: cleaned?.watermarksRemoved ?? 0,
        url: `/api/pdfs/${assetId}`,
      });
    }
  );

  // Admin multi-file upload + SHA-256 duplicate guard + incremental topical indexing
  app.post(
    '/api/admin/upload-and-index',
    requireAdmin,
    express.raw({ type: 'application/pdf', limit: '35mb' }),
    async (req: Request, res: Response) => {
      const bodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (bodyBuffer.length < 5 || bodyBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
        res.status(400).json({ error: 'Uploaded file is not a valid PDF document.' });
        return;
      }

      const rawFileName = decodeURIComponent(
        String(req.headers['x-file-name'] || 'document.pdf')
      ).trim();
      const parsed = parseCambridgeFileName(rawFileName);
      const subjectCode = String(req.headers['x-subject-code'] || parsed.subjectCode || '').trim();
      const year = Number(req.headers['x-year'] || parsed.year || 0);
      const sessionCode = String(
        req.headers['x-session-code'] || parsed.sessionCode || ''
      ).toLowerCase() as SessionCode;
      const component = String(req.headers['x-component'] || parsed.component || '').trim();
      const docType = String(req.headers['x-doc-type'] || parsed.docType || '').toUpperCase() as DocType;
      const qualification = String(req.headers['x-qualification'] || '').trim() as
        QualificationCode | '';
      const publicationStatus = String(
        req.headers['x-publication-status'] || 'AUTHORISED'
      ).toUpperCase() as PublicationStatus;

      if (
        !/^\d{4}$/.test(subjectCode) ||
        !year ||
        year < 2015 ||
        year > 2030 ||
        !['m', 's', 'w'].includes(sessionCode) ||
        !component ||
        !['QP', 'MS', 'ER', 'IN', 'GT'].includes(docType)
      ) {
        res.status(400).json({
          error:
            'Could not determine Cambridge paper metadata from filename or headers. Use standard naming like 9709_s24_qp_12.pdf or specify metadata.',
        });
        return;
      }

      try {
        const result = await ingestUploadedPdfToCatalog({
          pdfBuffer: bodyBuffer,
          fileName: rawFileName,
          subjectCode,
          year,
          sessionCode,
          component,
          docType,
          qualification: qualification || undefined,
          publicationStatus: ['AUTHORISED', 'REFERENCE_ONLY', 'RESTRICTED'].includes(publicationStatus)
            ? publicationStatus
            : 'AUTHORISED',
          stripWatermarks: req.headers['x-strip-watermarks'] !== 'false',
          overwriteDuplicate: req.headers['x-overwrite-duplicate'] === 'true',
        });
        res.json({ ok: true, ...result });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to upload and index PDF.',
        });
      }
    }
  );

  // Admin paper reprocessing with upgraded diagram-safe multi-topic & marks parser
  app.post('/api/admin/reprocess-paper/:paperId', requireAdmin, async (req: Request, res: Response) => {
    const paperId = String(req.params.paperId || '').trim();
    if (!/^\d{4}_\d{4}_[msw]_[0-9A-Za-z]{1,4}$/.test(paperId)) {
      res.status(400).json({ error: 'Invalid paperId format.' });
      return;
    }
    try {
      const result = await reprocessPaperInCatalog(paperId);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to reprocess paper.',
      });
    }
  });

  // Admin-only single-question AI topic suggestion helper (never called on student browse)
  app.post('/api/admin/ai-classify-question', requireAdmin, async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
      return;
    }

    const questionSnippet =
      typeof req.body?.snippet === 'string' ? req.body.snippet.trim().slice(0, 2000) : '';
    const subjectCode = typeof req.body?.subjectCode === 'string' ? req.body.subjectCode.trim() : '';
    const topics = Array.isArray(req.body?.topics)
      ? (req.body.topics as Array<{ topicId?: string; topicName?: string; objectiveCode?: string }>)
          .filter((t) => t && typeof t.topicId === 'string' && typeof t.topicName === 'string')
          .slice(0, 45)
      : [];

    if (!questionSnippet || topics.length === 0) {
      res
        .status(400)
        .json({ error: 'Question text snippet and candidate syllabus topics are required.' });
      return;
    }

    try {
      const topicListText = topics
        .map((t) => `- ${t.topicId}: ${t.objectiveCode || ''} ${t.topicName}`)
        .join('\n');
      const prompt = [
        `You are a Cambridge syllabus classification specialist for syllabus ${subjectCode}.`,
        'Given the authentic exam question excerpt below, choose the primary topicId and up to 2 secondary topicIds strictly from the provided syllabus list, suggest a concise subtopic name, estimate confidence (0.0 to 1.0), and explain in one sentence.',
        `Syllabus Topics:\n${topicListText}`,
        `Question Excerpt:\n${questionSnippet}`,
        'Respond ONLY with valid JSON: {"primaryTopicId":"...","topicIds":["..."],"subtopic":"...","confidenceScore":0.85,"rationale":"..."}',
      ].join('\n\n');

      const response = await ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: { responseMimeType: 'application/json' },
      });

      const parsed = JSON.parse(response.text || '{}') as Record<string, unknown>;
      res.json({ ok: true, suggestion: parsed });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to classify question.',
      });
    }
  });

  // --------------------------------------------------------------------------
  // SERVER-SIDE LINK SCANNER, WATERMARK STRIPPER & PAPACAMBRIDGE AUTO-COLLECTOR
  // --------------------------------------------------------------------------
  app.post('/api/admin/scan-links', requireAdmin, async (req: Request, res: Response) => {
    const rawUrls = Array.isArray(req.body?.urls) ? req.body.urls : [];
    const urls = rawUrls
      .filter((u: unknown): u is string => typeof u === 'string' && u.trim().length > 0)
      .slice(0, 25);

    if (urls.length === 0) {
      res.status(400).json({ error: 'Provide at least one past-paper page or PDF URL.' });
      return;
    }

    const discoveredMap = new Map<string, DiscoveredLink>();
    const errors: Array<{ url: string; reason: string }> = [];

    for (const inputUrl of urls) {
      try {
        const validated = await assertSafeExternalUrl(inputUrl);
        const urlStr = validated.toString();

        const wrapped = validated.searchParams.get('files');
        if (wrapped && /\.pdf(?:$|\?)/i.test(wrapped)) {
          const unwrapped = await assertSafeExternalUrl(wrapped);
          const meta = parseCambridgeFileName(unwrapped.pathname);
          const fileName = decodeURIComponent(unwrapped.pathname.split('/').pop() || 'document.pdf');
          discoveredMap.set(unwrapped.toString(), {
            url: unwrapped.toString(),
            fileName,
            subjectCode: meta.subjectCode,
            year: meta.year,
            sessionCode: meta.sessionCode,
            component: meta.component,
            docType: meta.docType,
            selected: Boolean(
              meta.subjectCode && meta.year && meta.sessionCode && meta.component && meta.docType
            ),
          });
          continue;
        }

        if (/\.pdf(?:$|\?)/i.test(validated.pathname)) {
          const meta = parseCambridgeFileName(validated.pathname);
          const fileName = decodeURIComponent(validated.pathname.split('/').pop() || 'document.pdf');
          discoveredMap.set(urlStr, {
            url: urlStr,
            fileName,
            subjectCode: meta.subjectCode,
            year: meta.year,
            sessionCode: meta.sessionCode,
            component: meta.component,
            docType: meta.docType,
            selected: Boolean(
              meta.subjectCode && meta.year && meta.sessionCode && meta.component && meta.docType
            ),
          });
          continue;
        }

        const pageRes = await safeFetchExternal(urlStr, {
          timeoutMs: 15000,
          maxBytes: 5 * 1024 * 1024,
          accept: 'text/html,application/xhtml+xml,*/*',
        });

        const html = pageRes.buffer.toString('utf8');
        let candidateUrls = extractCandidatePdfLinksFromHtml(html, pageRes.finalUrl);

        if (candidateUrls.length === 0 && pageRes.finalUrl.includes('papacambridge.com/papers/caie/')) {
          const effectiveBase = resolveHtmlBaseUrl(html, pageRes.finalUrl);
          const sessionUrlSet = new Set<string>();
          const hrefRegex = /href\s*=\s*["']([^"'#\s]+)["']/gi;
          let hrefMatch: RegExpExecArray | null;
          while ((hrefMatch = hrefRegex.exec(html)) !== null) {
            const rawHref = normalizePapaCambridgeHref(hrefMatch[1].trim());
            if (!rawHref || rawHref.startsWith('javascript:') || rawHref.startsWith('mailto:')) continue;
            try {
              const resolved = new URL(rawHref, effectiveBase).toString();
              if (
                resolved.includes('papacambridge.com/papers/caie/') &&
                /(201[89]|202[0-6])/.test(resolved) &&
                /(9709|9700|9702|9701)/.test(resolved)
              ) {
                sessionUrlSet.add(resolved);
              }
            } catch {
              // ignore malformed href
            }
          }

          const subUrls = Array.from(sessionUrlSet).slice(0, 30);
          const nestedPdfSet = new Set<string>();
          for (const subUrl of subUrls) {
            try {
              const subRes = await safeFetchExternal(subUrl, {
                timeoutMs: 15000,
                maxBytes: 5 * 1024 * 1024,
                accept: 'text/html,application/xhtml+xml,*/*',
              });
              const subHtml = subRes.buffer.toString('utf8');
              for (const pdfUrl of extractCandidatePdfLinksFromHtml(subHtml, subRes.finalUrl)) {
                nestedPdfSet.add(pdfUrl);
              }
            } catch {
              // skip individual session fetch error
            }
          }
          candidateUrls = Array.from(nestedPdfSet);
        }

        if (candidateUrls.length === 0) {
          errors.push({ url: urlStr, reason: 'No PDF links found on that page.' });
          continue;
        }

        for (const pdfUrl of candidateUrls) {
          try {
            const safePdfUrl = await assertSafeExternalUrl(pdfUrl);
            const normalizedPdfUrl = safePdfUrl.toString();
            const fileName = decodeURIComponent(safePdfUrl.pathname.split('/').pop() || 'document.pdf');
            const meta = parseCambridgeFileName(fileName);
            if (
              !meta.subjectCode ||
              !meta.year ||
              !meta.sessionCode ||
              !meta.docType ||
              !meta.component
            ) {
              continue;
            }
            if (!discoveredMap.has(normalizedPdfUrl)) {
              discoveredMap.set(normalizedPdfUrl, {
                url: normalizedPdfUrl,
                fileName,
                subjectCode: meta.subjectCode,
                year: meta.year,
                sessionCode: meta.sessionCode,
                component: meta.component,
                docType: meta.docType,
                selected: true,
              });
            }
          } catch {
            // Skip external non-allowlisted candidate URLs
          }
        }
      } catch (err) {
        errors.push({
          url: inputUrl,
          reason: err instanceof Error ? err.message : 'Failed to inspect URL',
        });
      }
    }

    res.json({
      discovered: Array.from(discoveredMap.values()),
      errors,
    });
  });

  app.post('/api/admin/fetch-pdf', requireAdmin, async (req: Request, res: Response) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const requestedAssetId = typeof req.body?.assetId === 'string' ? req.body.assetId.trim() : '';
    const stripWatermarks = req.body?.stripWatermarks !== false;

    if (!rawUrl) {
      res.status(400).json({ error: 'PDF URL is required.' });
      return;
    }

    try {
      const result = await safeFetchExternal(rawUrl, {
        timeoutMs: 25000,
        maxBytes: 35 * 1024 * 1024,
        accept: 'application/pdf,*/*',
      });

      if (result.buffer.length < 5 || result.buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
        res.status(422).json({ error: 'Remote URL did not return a valid PDF binary.' });
        return;
      }

      const cleaned = stripWatermarks ? await stripPdfWatermarks(result.buffer) : null;
      const finalBuffer = cleaned ? cleaned.buffer : result.buffer;
      const sha256 = crypto.createHash('sha256').update(finalBuffer).digest('hex');
      let storedUrl = '';

      if (requestedAssetId) {
        const targetPath = resolvePdfPathSafe(requestedAssetId);
        if (targetPath) {
          const tmpPath = `${targetPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
          fs.writeFileSync(tmpPath, finalBuffer);
          fs.renameSync(tmpPath, targetPath);
          storedUrl = `/api/pdfs/${requestedAssetId}`;
        }
      }

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('X-Asset-Sha256', sha256);
      res.setHeader('X-Watermarks-Removed', String(cleaned?.watermarksRemoved ?? 0));
      if (storedUrl) {
        res.setHeader('X-Stored-Url', storedUrl);
      }
      res.send(finalBuffer);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch PDF from remote archive.',
      });
    }
  });

  app.post('/api/admin/papacambridge/discover', requireAdmin, async (req: Request, res: Response) => {
    const allowedSubjects = new Set<SubjectCode>(['9709', '9700', '9702', '9701']);
    const allowedSessions = new Set<SessionCode>(['m', 's', 'w']);

    const subjects = Array.isArray(req.body?.subjects)
      ? (req.body.subjects as unknown[]).filter(
          (s): s is SubjectCode => typeof s === 'string' && allowedSubjects.has(s as SubjectCode)
        )
      : undefined;
    const years = Array.isArray(req.body?.years)
      ? (req.body.years as unknown[]).map((y) => Number(y)).filter((y) => YEARS.includes(y))
      : undefined;
    const sessions = Array.isArray(req.body?.sessions)
      ? (req.body.sessions as unknown[]).filter(
          (s): s is SessionCode => typeof s === 'string' && allowedSessions.has(s as SessionCode)
        )
      : undefined;

    try {
      const result = await discoverPapaCambridgePapers({ subjects, years, sessions });
      res.json({
        sessionsScanned: result.sessionsScanned,
        sessionUrls: result.sessionUrls,
        discovered: result.discovered.map((d) => ({
          ...d,
          selected: true,
        })),
        errors: result.errors,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to discover PapaCambridge papers.',
      });
    }
  });

  app.post('/api/admin/papacambridge/start', requireAdmin, async (req: Request, res: Response) => {
    const allowedSubjects = new Set<SubjectCode>(['9709', '9700', '9702', '9701']);
    const allowedSessions = new Set<SessionCode>(['m', 's', 'w']);

    const subjects = Array.isArray(req.body?.subjects)
      ? (req.body.subjects as unknown[]).filter(
          (s): s is SubjectCode => typeof s === 'string' && allowedSubjects.has(s as SubjectCode)
        )
      : undefined;
    const years = Array.isArray(req.body?.years)
      ? (req.body.years as unknown[]).map((y) => Number(y)).filter((y) => YEARS.includes(y))
      : undefined;
    const sessions = Array.isArray(req.body?.sessions)
      ? (req.body.sessions as unknown[]).filter(
          (s): s is SessionCode => typeof s === 'string' && allowedSessions.has(s as SessionCode)
        )
      : undefined;

    const status = await startPapaCambridgeCollectionJob({
      subjects,
      years,
      sessions,
      stripWatermarks: req.body?.stripWatermarks !== false,
      extractQuestions: req.body?.extractQuestions !== false,
      overwriteExisting: req.body?.overwriteExisting === true,
    });
    res.json(status);
  });

  app.get('/api/admin/papacambridge/status', requireAdmin, (_req: Request, res: Response) => {
    res.json(getPapaCambridgeJobStatus());
  });

  app.post('/api/admin/papacambridge/pause', requireAdmin, (_req: Request, res: Response) => {
    res.json(pausePapaCambridgeJob());
  });

  app.post(
    '/api/admin/papacambridge/clean-existing',
    requireAdmin,
    async (_req: Request, res: Response) => {
      try {
        const result = await cleanAllStoredPdfsOnDisk();
        res.json(result);
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to clean stored PDFs.',
        });
      }
    }
  );

  // --------------------------------------------------------------------------
  // GEMINI TOPIC TUTOR MULTI-TURN CHAT ENDPOINT (SSE Streaming)
  // --------------------------------------------------------------------------
  app.post('/api/chat', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured. Please check GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!rawMessage || rawMessage.length > 4000) {
      res.status(400).json({
        error: 'Please enter a valid question (between 1 and 4,000 characters).',
      });
      return;
    }

    const mode = req.body?.mode === 'fast' ? 'fast' : 'tutor';
    const model = mode === 'fast' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen';

    const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
    const formattedHistory: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
    for (const item of rawHistory.slice(-24)) {
      if (
        item &&
        typeof item === 'object' &&
        (item.role === 'user' || item.role === 'model') &&
        typeof item.text === 'string' &&
        item.text.trim().length > 0
      ) {
        formattedHistory.push({
          role: item.role,
          parts: [{ text: item.text.trim().slice(0, 6000) }],
        });
      }
    }

    const ctx =
      req.body?.topicContext && typeof req.body.topicContext === 'object'
        ? (req.body.topicContext as Record<string, unknown>)
        : {};
    const subjectCode = typeof ctx.subjectCode === 'string' ? ctx.subjectCode.trim() : '';
    const subjectName = typeof ctx.subjectName === 'string' ? ctx.subjectName.trim() : '';
    const topicName = typeof ctx.topicName === 'string' ? ctx.topicName.trim() : '';
    const paperGroup = typeof ctx.paperGroup === 'string' ? ctx.paperGroup.trim() : '';
    const paperId = typeof ctx.paperId === 'string' ? ctx.paperId.trim() : '';
    const questionNumber = typeof ctx.questionNumber === 'string' ? ctx.questionNumber.trim() : '';
    const year = typeof ctx.year === 'number' ? ctx.year : null;
    const session = typeof ctx.session === 'string' ? ctx.session.trim() : '';
    const availableTopics = Array.isArray(ctx.availableTopics)
      ? (ctx.availableTopics as unknown[])
          .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          .slice(0, 30)
      : [];

    const contextLines: string[] = [];
    if (subjectCode || subjectName) {
      contextLines.push(`- Subject: Cambridge International ${subjectName} (${subjectCode})`.trim());
    }
    if (paperGroup) {
      contextLines.push(`- Paper / Section: ${paperGroup}`);
    }
    if (topicName && topicName !== 'ALL') {
      contextLines.push(`- Active Topic Focus: ${topicName}`);
    }
    if (paperId) {
      contextLines.push(
        `- Currently Viewed Paper/Question: ${paperId}${year ? ` (${session} ${year})` : ''}${
          questionNumber ? ` · Q${questionNumber}` : ''
        }`
      );
    }
    if (availableTopics.length > 0) {
      contextLines.push(`- Syllabus Topics in Selected Subject: ${availableTopics.join('; ')}`);
    }

    const systemInstruction = [
      'You are an expert Cambridge International academic tutor inside Syllabex.',
      'Your role is to help students master official syllabus topics across Cambridge O Level, Cambridge IGCSE, Cambridge AS Level, and Cambridge A Level.',
      contextLines.length > 0
        ? `Current Study Context:\n${contextLines.join('\n')}`
        : 'The student is browsing across Cambridge O Level, IGCSE, AS Level, and A Level subjects.',
      'Tutoring Guidelines:',
      'Start with one hint and wait for the next attempt unless a full solution was explicitly requested. Label original exercises and AI explanations clearly. Never present inferred grading as a verified key.',
      '1. Give clear, accurate, syllabus-aligned explanations tailored to official Cambridge mark scheme expectations (highlight key marking points, exact terminology, equations, and units).',
      '2. Break down calculations, derivations, mechanisms, and MCQ reasoning step-by-step so the student understands both why the right answer works and why common distractors are wrong.',
      '3. When asked about a specific syllabus topic, teach from the active topic context first, and give concise exam-ready bullet points.',
      '4. Never invent or guess official Cambridge mark scheme answer keys or fabricate authentic past-paper questions; if the student asks about an unseen question, ask them to share the question text or view the authorised paper directly.',
    ].join('\n\n');

    let streamStarted = false;
    let activeModel = model;
    const candidateModels =
      model === 'gemini-4-hydrogen'
        ? ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']
        : ['gemini-3.5-flash-lite'];

    try {
      let streamResponse: AsyncGenerator<GenerateContentResponse> | null = null;
      let lastErr: unknown = null;

      for (const candidate of candidateModels) {
        try {
          activeModel = candidate;
          const chat = ai.chats.create({
            model: candidate,
            config: {
              systemInstruction,
            },
            history: formattedHistory,
          });
          streamResponse = await chat.sendMessageStream({
            message: rawMessage,
          });
          break;
        } catch (candidateErr) {
          lastErr = candidateErr;
          const msg = candidateErr instanceof Error ? candidateErr.message.toUpperCase() : '';
          const isTransientModelIssue =
            msg.includes('503') ||
            msg.includes('UNAVAILABLE') ||
            msg.includes('HIGH DEMAND') ||
            msg.includes('NOT_FOUND') ||
            msg.includes('404');
          if (!isTransientModelIssue || candidate === candidateModels[candidateModels.length - 1]) {
            throw candidateErr;
          }
        }
      }

      if (!streamResponse) {
        throw lastErr ?? new Error('Unable to initialize Gemini chat stream.');
      }

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
      streamStarted = true;

      for await (const chunk of streamResponse) {
        const delta = chunk.text;
        if (delta) {
          res.write(`data: ${JSON.stringify({ chunk: delta })}\n\n`);
        }
      }

      res.write(`data: ${JSON.stringify({ done: true, model: activeModel })}\n\n`);
      res.end();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Unable to generate response from Gemini.';
      const upper = errMsg.toUpperCase();
      let friendlyMsg = errMsg;
      let status = 500;

      if (
        upper.includes('API_KEY_INVALID') ||
        upper.includes('PERMISSION_DENIED') ||
        upper.includes('403') ||
        upper.includes('401')
      ) {
        status = 403;
        friendlyMsg = 'Gemini API key was rejected. Please verify your API key in Settings > Secrets.';
      } else if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('429')) {
        status = 429;
        friendlyMsg = 'Gemini API rate limit or quota reached. Please wait a moment and try again.';
      } else if (
        upper.includes('503') ||
        upper.includes('UNAVAILABLE') ||
        upper.includes('HIGH DEMAND')
      ) {
        status = 503;
        friendlyMsg =
          'The Gemini model is temporarily busy due to high demand. Please retry in a few seconds.';
      } else if (upper.includes('NOT_FOUND') || upper.includes('404')) {
        status = 404;
        friendlyMsg = `Requested Gemini model (${activeModel}) is unavailable.`;
      }

      if (!streamStarted) {
        res.status(status).json({ error: friendlyMsg });
      } else {
        res.write(`data: ${JSON.stringify({ error: friendlyMsg })}\n\n`);
        res.end();
      }
    }
  });

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Syllabex server running on http://0.0.0.0:${PORT}`);
    setTimeout(() => {
      ensureAutoCollectionStartedOnBoot();
    }, 800);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Syllabex server:', err);
  process.exit(1);
});
