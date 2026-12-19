import { INITIAL_SYLLABUS_TOPICS } from '../src/data/syllabus.ts';
import type { SubjectCode, SyllabusTopic } from '../src/types/vault.ts';
import {
  extractExtractedQuestionsFromPageLines,
  extractMarkSchemeRangesFromPageLines,
  groupPdfItemsIntoLines,
  type ExtractedQuestionSuggestion,
  type PdfLine,
  type QuestionPageSpan,
} from '../src/utils/pdfQuestionParser.ts';

let cachedPdfJs: typeof import('pdfjs-dist/legacy/build/pdf.mjs') | null = null;

async function getNodePdfJs() {
  if (!cachedPdfJs) {
    cachedPdfJs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  }
  return cachedPdfJs;
}

async function readPdfPageLinesNode(
  pdfBuffer: Buffer | Uint8Array
): Promise<{ totalPages: number; pageLinesMap: Map<number, PdfLine[]> }> {
  const pdfjs = await getNodePdfJs();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(pdfBuffer),
    disableWorker: true,
    verbosity: 0,
  } as Parameters<typeof pdfjs.getDocument>[0]);
  const pdf = await loadingTask.promise;
  const totalPages = Math.min(pdf.numPages, 64);
  const pageLinesMap = new Map<number, PdfLine[]>();

  try {
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      pageLinesMap.set(
        pageNum,
        groupPdfItemsIntoLines(
          textContent.items as Array<{ str?: string; transform?: number[] }>
        )
      );
    }
  } finally {
    try {
      await pdf.cleanup?.();
    } catch {
      // ignore
    }
    try {
      await loadingTask.destroy?.();
    } catch {
      // ignore
    }
  }

  return { totalPages, pageLinesMap };
}

export async function indexQpQuestionsServer(
  pdfBuffer: Buffer | Uint8Array,
  subjectCode: SubjectCode,
  component?: string,
  customTopics?: SyllabusTopic[]
): Promise<ExtractedQuestionSuggestion[]> {
  try {
    const { totalPages, pageLinesMap } = await readPdfPageLinesNode(pdfBuffer);
    const subjTopics =
      customTopics && customTopics.length > 0
        ? customTopics
        : INITIAL_SYLLABUS_TOPICS.filter((t) => t.subjectCode === subjectCode);
    const { extractedQuestions } = extractExtractedQuestionsFromPageLines(
      pageLinesMap,
      totalPages,
      subjectCode,
      subjTopics,
      component
    );
    return extractedQuestions;
  } catch {
    return [];
  }
}

export async function indexMsRangesServer(
  pdfBuffer: Buffer | Uint8Array
): Promise<Record<string, QuestionPageSpan>> {
  try {
    const { totalPages, pageLinesMap } = await readPdfPageLinesNode(pdfBuffer);
    return extractMarkSchemeRangesFromPageLines(pageLinesMap, totalPages);
  } catch {
    return {};
  }
}
