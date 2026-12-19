import {
  buildPaperId,
  getSessionCode,
  getSessionLabel,
  RELATIONAL_SUBJECTS,
  SESSIONS,
  YEARS,
} from '../data/syllabus';
import {
  DocType,
  McqOption,
  RelationalDbState,
  SessionCode,
  SessionLabel,
  SubjectCode,
  SyllabusTopic,
  TopicalQuestion,
  YearlyPaper,
} from '../types/vault';
import { extractRawPdfTokens, type RawPdfToken } from './mcqDetector';
import {
  detectQpQuestionsFromPages,
  detectSubPartBoundsInQuestion,
  extractExtractedQuestionsFromPageLines,
  extractMarkSchemeRangesFromPageLines,
  extractMcqAnswerKeyFromPageLines,
  extractMsQuestionDetailsFromPageLines,
  groupPdfItemsIntoLines,
  type MsExtractedRow,
  type PdfLine,
  type QuestionPageSlice,
  type QuestionPageSpan,
  type SubPartPageRegion,
} from './pdfQuestionParser';

export { detectSubPartBoundsInQuestion, extractMsQuestionDetailsFromPageLines };
export type { MsExtractedRow, QuestionPageSlice, QuestionPageSpan, SubPartPageRegion };

const IDB_NAME = 'ALevelVault_PDF_BlobStore';
const IDB_STORE = 'pdf_blobs';

import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export { pdfjsLib };

function openPdfBlobDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = window.indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'assetId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

export async function savePdfBlobToIndexedDB(
  assetId: string,
  blob: Blob,
  sha256: string,
  fileName: string
): Promise<boolean> {
  try {
    const db = await openPdfBlobDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({
        assetId,
        blob,
        sha256,
        fileName,
        storedAt: new Date().toISOString(),
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return false;
  }
}

export async function loadPdfBlobUrlFromIndexedDB(assetId: string): Promise<string | null> {
  try {
    const db = await openPdfBlobDb();
    const record = await new Promise<{ blob?: Blob } | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(assetId);
      req.onsuccess = () => resolve((req.result as { blob?: Blob }) || null);
      req.onerror = () => reject(req.error);
    });
    if (record && record.blob) {
      return URL.createObjectURL(record.blob);
    }
    return null;
  } catch {
    return null;
  }
}

export async function listIndexedDbPdfAssets(): Promise<
  Array<{ assetId: string; fileName: string; sha256: string }>
> {
  try {
    const db = await openPdfBlobDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const results: Array<{ assetId: string; fileName: string; sha256: string }> = [];
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(results);
          return;
        }
        const val = cursor.value as {
          assetId?: string;
          fileName?: string;
          sha256?: string;
          blob?: Blob;
        };
        if (val?.assetId && val?.blob) {
          results.push({
            assetId: val.assetId,
            fileName: val.fileName || `${val.assetId}.pdf`,
            sha256: val.sha256 || '',
          });
        }
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function computeSha256Hex(arrayBuffer: ArrayBuffer): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const hashBuffer = await crypto.subtle.digest('SHA-256', arrayBuffer);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // Fallback deterministic hash if SubtleCrypto is unavailable
  }
  const bytes = new Uint8Array(arrayBuffer);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < bytes.length; i++) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[bytes.length - 1 - i];
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

export interface ParsedDocumentDescriptor {
  valid: boolean;
  syllabusCode?: SubjectCode;
  subjectName?: string;
  year?: number;
  session?: SessionLabel;
  sessionCode?: SessionCode;
  paperNumber?: string;
  component?: string;
  variant?: string;
  level?: 'AS' | 'A2' | 'AS & A2';
  documentType?: DocType;
  rawDocCode?: string;
  fileName: string;
  parseMethod?: string;
  reason?: string;
}

export function parseCambridgeDocumentDescriptor(
  fileName: string,
  extractedText = ''
): ParsedDocumentDescriptor {
  const cleanName = String(fileName || '').split('/').pop()?.trim() || '';
  const regex = /^(\d{4})[_-]([msw])(\d{2})[_-](qp|ms|er|gt|ci|ir|in|tn)(?:[_-]?(\d{1,3}))?\.pdf$/i;
  const match = cleanName.match(regex);

  if (match) {
    const [, rawCode, sessChar, yy, rawType, compRaw] = match;
    const syllabusCode = rawCode as SubjectCode;
    const year = 2000 + Number(yy);
    const sessionCode = sessChar.toLowerCase() as SessionCode;
    const session = getSessionLabel(sessionCode);
    const docUpper = rawType.toUpperCase();
    const documentType: DocType =
      docUpper === 'QP'
        ? 'QP'
        : docUpper === 'MS'
        ? 'MS'
        : docUpper === 'GT'
        ? 'GT'
        : docUpper === 'ER'
        ? 'ER'
        : 'IN';
    const component = compRaw
      ? compRaw.padStart(2, '0')
      : documentType === 'GT'
      ? 'GT'
      : documentType === 'ER'
      ? 'ER'
      : '00';
    const paperNumber =
      component !== 'ER' && component !== 'GT' && component !== '00' ? component.charAt(0) : 'All';
    const variant =
      component !== 'ER' && component !== 'GT' && component !== '00' ? component.charAt(1) || '0' : '0';
    const level: 'AS' | 'A2' | 'AS & A2' =
      component === 'ER' || component === 'GT' || component === '00'
        ? 'AS & A2'
        : Number(paperNumber) >= 3 && !(syllabusCode === '9709' && (paperNumber === '4' || paperNumber === '5'))
        ? 'A2'
        : 'AS';

    return {
      valid: year >= 2015 && year <= 2030,
      syllabusCode,
      subjectName: RELATIONAL_SUBJECTS[syllabusCode]?.name || `Syllabus ${syllabusCode}`,
      year,
      session,
      sessionCode,
      paperNumber,
      component,
      variant,
      level,
      documentType,
      rawDocCode: docUpper,
      fileName: cleanName,
      parseMethod: 'CAMBRIDGE_FILENAME_REGEX',
    };
  }

  if (extractedText) {
    const codeCompMatch = extractedText.match(/\b(\d{4})\/(\d{2})\b/);
    const yearMatch = extractedText.match(/\b(201[5-9]|202[0-9])\b/);
    const sessMatch = extractedText.match(/\b(February\/March|May\/June|October\/November)\b/i);
    if (codeCompMatch && yearMatch) {
      const syllabusCode = codeCompMatch[1] as SubjectCode;
      const component = codeCompMatch[2];
      const year = Number(yearMatch[1]);
      const session = sessMatch ? getSessionLabel(sessMatch[1]) : 'May/June';
      const sessionCode = getSessionCode(session);
      const upperTxt = extractedText.toUpperCase();
      const documentType: DocType = upperTxt.includes('MARK SCHEME')
        ? 'MS'
        : upperTxt.includes('GRADE THRESHOLD')
        ? 'GT'
        : upperTxt.includes('EXAMINER REPORT')
        ? 'ER'
        : upperTxt.includes('CONFIDENTIAL INSTRUCTIONS') || upperTxt.includes('INSERT')
        ? 'IN'
        : 'QP';
      const paperNumber = component.charAt(0);
      const variant = component.charAt(1);
      const level: 'AS' | 'A2' = Number(paperNumber) >= 3 ? 'A2' : 'AS';

      return {
        valid: year >= 2015 && year <= 2030,
        syllabusCode,
        subjectName: RELATIONAL_SUBJECTS[syllabusCode]?.name || `Syllabus ${syllabusCode}`,
        year,
        session,
        sessionCode,
        paperNumber,
        component,
        variant,
        level,
        documentType,
        rawDocCode: documentType,
        fileName: cleanName,
        parseMethod: 'PDF_HEADER_TEXT_OCR',
      };
    }
  }

  return {
    valid: false,
    fileName: cleanName,
    reason: 'Filename does not match Cambridge nomenclature (e.g. 9709_s24_qp_12.pdf) and PDF header metadata was unreadable.',
  };
}

export async function ensurePdfJsLoaded(): Promise<typeof pdfjsLib | null> {
  if (typeof window === 'undefined') return null;
  return pdfjsLib;
}



export async function extractQuestionPageRangesFromQpBuffer(
  arrayBuffer: ArrayBuffer
): Promise<{
  totalPages: number;
  ranges: Record<string, QuestionPageSpan>;
  pageTokensByPage: Record<number, RawPdfToken[]>;
  pageLinesByPage: Record<number, PdfLine[]>;
}> {
  try {
    const pdfjs = await ensurePdfJsLoaded();
    if (!pdfjs) return { totalPages: 0, ranges: {}, pageTokensByPage: {}, pageLinesByPage: {} };

    const loadingTask = pdfjs.getDocument({ data: arrayBuffer.slice(0) });
    const pdf = await loadingTask.promise;
    const totalPages = Math.min(pdf.numPages, 64);

    const pageLinesMap = new Map<number, PdfLine[]>();
    const pageTokensByPage: Record<number, RawPdfToken[]> = {};
    const pageLinesByPage: Record<number, PdfLine[]> = {};
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      const rawItems = textContent.items as Array<{
        str?: string;
        transform?: number[];
        width?: number;
        height?: number;
      }>;
      pageTokensByPage[pageNum] = extractRawPdfTokens(rawItems);
      const lines = groupPdfItemsIntoLines(rawItems);
      pageLinesMap.set(pageNum, lines);
      pageLinesByPage[pageNum] = lines;
    }

    await pdf.cleanup().catch(() => {});

    const { ranges } = detectQpQuestionsFromPages(pageLinesMap, totalPages);
    return { totalPages, ranges, pageTokensByPage, pageLinesByPage };
  } catch {
    return { totalPages: 0, ranges: {}, pageTokensByPage: {}, pageLinesByPage: {} };
  }
}

export async function extractMarkSchemeQuestionPages(
  arrayBuffer: ArrayBuffer
): Promise<{
  totalPages: number;
  ranges: Record<string, QuestionPageSpan>;
  mcqAnswers: Record<string, McqOption>;
  detailsByQuestion: Record<string, MsExtractedRow[]>;
}> {
  try {
    const pdfjs = await ensurePdfJsLoaded();
    if (!pdfjs) return { totalPages: 0, ranges: {}, mcqAnswers: {}, detailsByQuestion: {} };

    const loadingTask = pdfjs.getDocument({ data: arrayBuffer.slice(0) });
    const pdf = await loadingTask.promise;
    const totalPages = Math.min(pdf.numPages, 64);
    const pageLinesMap = new Map<number, PdfLine[]>();

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      pageLinesMap.set(
        pageNum,
        groupPdfItemsIntoLines(textContent.items as Array<{ str?: string; transform?: number[] }>)
      );
    }

    await pdf.cleanup().catch(() => {});
    const ranges = extractMarkSchemeRangesFromPageLines(pageLinesMap, totalPages);
    const mcqAnswers = extractMcqAnswerKeyFromPageLines(pageLinesMap, Math.min(totalPages, 12));
    const detailsByQuestion = extractMsQuestionDetailsFromPageLines(pageLinesMap, ranges, mcqAnswers);
    return { totalPages, ranges, mcqAnswers, detailsByQuestion };
  } catch {
    return { totalPages: 0, ranges: {}, mcqAnswers: {}, detailsByQuestion: {} };
  }
}

export async function extractMcqAnswerKeyFromMsBuffer(
  arrayBuffer: ArrayBuffer
): Promise<Record<string, McqOption>> {
  try {
    const pdfjs = await ensurePdfJsLoaded();
    if (!pdfjs) return {};

    const loadingTask = pdfjs.getDocument({ data: arrayBuffer.slice(0) });
    const pdf = await loadingTask.promise;
    const maxPages = Math.min(pdf.numPages, 12);
    const pageLinesMap = new Map<number, PdfLine[]>();

    for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      pageLinesMap.set(
        pageNum,
        groupPdfItemsIntoLines(textContent.items as Array<{ str?: string; transform?: number[] }>)
      );
    }

    await pdf.cleanup().catch(() => {});
    return extractMcqAnswerKeyFromPageLines(pageLinesMap, maxPages);
  } catch {
    return {};
  }
}

export async function extractMcqAnswerKeyFromUrl(
  url: string
): Promise<Record<string, McqOption>> {
  try {
    const res = await fetch(url);
    if (!res.ok) return {};
    const buf = await res.arrayBuffer();
    return await extractMcqAnswerKeyFromMsBuffer(buf);
  } catch {
    return {};
  }
}

export async function extractPagesAndQuestionsFromPdf(
  arrayBuffer: ArrayBuffer,
  syllabusCode: SubjectCode,
  topicsForSubject: SyllabusTopic[],
  component?: string
) {
  try {
    const pdfjs = await ensurePdfJsLoaded();
    if (!pdfjs) {
      return { fullText: '', extractedQuestions: [] };
    }
    const loadingTask = pdfjs.getDocument({ data: arrayBuffer.slice(0) });
    const pdf = await loadingTask.promise;
    const totalPages = Math.min(pdf.numPages, 64);
    const pageLinesMap = new Map<number, PdfLine[]>();

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      const lines = groupPdfItemsIntoLines(
        textContent.items as Array<{ str?: string; transform?: number[] }>
      );
      pageLinesMap.set(pageNum, lines);
    }
    await pdf.cleanup().catch(() => {});

    return extractExtractedQuestionsFromPageLines(
      pageLinesMap,
      totalPages,
      syllabusCode,
      topicsForSubject,
      component
    );
  } catch {
    return { fullText: '', extractedQuestions: [] };
  }
}

export function createDiagnosticSamplePdfBlob(
  titleText: string,
  subtitleText: string,
  totalPages = 8
): string | null {
  try {
    const pages: string[] = [];
    for (let p = 1; p <= totalPages; p++) {
      const line1 = `A-LEVELVAULT DIAGNOSTIC TEST PDF - PAGE ${p} OF ${totalPages}`;
      const line2 = titleText.replace(/[()]/g, '');
      const line3 = `${subtitleText.replace(/[()]/g, '')} | Deep-Link Target: #page=${p}`;
      const stream = `BT /F1 16 Tf 50 760 Td (${line1}) Tj 0 -28 Tf /F1 13 Tf (${line2}) Tj 0 -22 Tf /F1 11 Tf (${line3}) Tj 0 -40 Tf (NOTE: Diagnostic multi-page test file verifying #page=${p} viewer routing.) Tj ET`;
      pages.push(stream);
    }

    let pdf = '%PDF-1.4\n';
    const offsets: number[] = [0];
    const addObj = (str: string) => {
      offsets.push(pdf.length);
      pdf += str + '\n';
    };

    addObj('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj');
    const kidRefs = pages.map((_, idx) => `${4 + idx * 2} 0 R`).join(' ');
    addObj(`2 0 obj << /Type /Pages /Kids [${kidRefs}] /Count ${pages.length} >> endobj`);
    addObj('3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj');

    pages.forEach((stream, idx) => {
      const pageObjNum = 4 + idx * 2;
      const contentObjNum = 5 + idx * 2;
      addObj(
        `${pageObjNum} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjNum} 0 R >> endobj`
      );
      addObj(
        `${contentObjNum} 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`
      );
    });

    const xrefPos = pdf.length;
    pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
    for (let i = 1; i < offsets.length; i++) {
      pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer << /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;

    const blob = new Blob([pdf], { type: 'application/pdf' });
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

export function createInitialRelationalDatabase(): RelationalDbState {
  const yearlyPapers: Record<string, YearlyPaper> = {};
  const pdfAssets: Record<string, never> = {};
  const topicalQuestions: Record<string, TopicalQuestion> = {};

  Object.values(RELATIONAL_SUBJECTS).forEach((subj) => {
    YEARS.forEach((year) => {
      SESSIONS.forEach((sess) => {
        subj.standardComponents.forEach((comp) => {
          if (!comp.sessions.includes(sess.code)) return;
          const paperId = buildPaperId(subj.code, year, sess.code, comp.component);
          yearlyPapers[paperId] = {
            paperId,
            subjectCode: subj.code,
            year,
            session: sess.label,
            sessionCode: sess.code,
            level: comp.level,
            component: comp.component,
            paperNum: comp.paperNum,
            componentTitle: comp.title,
            hasInsert: comp.hasInsert,
            qpAssetId: null,
            msAssetId: null,
            erAssetId: null,
            insertAssetId: null,
            verificationStatus: 'PENDING_VERIFICATION',
          };
        });
      });
    });
  });

  // Never pre-populate or fabricate topical questions: topicalQuestions only contains real imported/indexed records.
  return {
    schemaVersion: '2.0.0-relational',
    yearlyPapers,
    pdfAssets,
    topicalQuestions,
  };
}
