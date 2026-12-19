import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { parseCambridgeFileName } from '../../server/archiveCore';
import {
  computeSyllabusRelevance,
  enrichTopicalQuestion,
  enrichYearlyPaper,
  getSubjectsForQualification,
  INITIAL_SYLLABUS_TOPICS,
  isPaperMcq,
  resolveEffectivePublicationStatus,
} from '../data/syllabus';
import {
  detectQpQuestionsFromPages,
  extractExtractedQuestionsFromPageLines,
  extractMarksFromSnippet,
  type PdfLine,
} from './pdfQuestionParser';
import {
  computeTopicMasteryMetrics,
  gradePracticeTestSession,
  selectPracticeTestQuestions,
} from './practiceEngine';
import type {
  PracticeTestRecord,
  PublicationRuleRecord,
  QuestionAttemptRecord,
  RelationalDbState,
  SyllabusTopic,
  TopicalQuestion,
  YearlyPaper,
} from '../types/vault';

function makeLine(y: number, x: number, text: string): PdfLine {
  return {
    y,
    minX: x,
    text,
    items: [{ str: text, x, y }],
  };
}

test('parseCambridgeFileName parses O Level, IGCSE, AS/A Level and Grade Thresholds', () => {
  const igcseQp = parseCambridgeFileName('0625_s24_qp_42.pdf');
  assert.ok(igcseQp);
  assert.equal(igcseQp.subjectCode, '0625');
  assert.equal(igcseQp.year, 2024);
  assert.equal(igcseQp.sessionCode, 's');
  assert.equal(igcseQp.docType, 'QP');
  assert.equal(igcseQp.component, '42');

  const oLevelMs = parseCambridgeFileName('4024_w23_ms_21.pdf');
  assert.ok(oLevelMs);
  assert.equal(oLevelMs.subjectCode, '4024');
  assert.equal(oLevelMs.docType, 'MS');
  assert.equal(oLevelMs.component, '21');

  const gtDoc = parseCambridgeFileName('9709_s24_gt.pdf');
  assert.ok(gtDoc);
  assert.equal(gtDoc.subjectCode, '9709');
  assert.equal(gtDoc.docType, 'GT');
  assert.equal(gtDoc.component, 'GT');
});

test('getSubjectsForQualification maps all 4 Cambridge pathways accurately', () => {
  const oLevel = getSubjectsForQualification('O_LEVEL').map((s) => s.code);
  const igcse = getSubjectsForQualification('IGCSE').map((s) => s.code);
  const aLevel = getSubjectsForQualification('A_LEVEL').map((s) => s.code);

  assert.ok(oLevel.includes('4024'));
  assert.ok(oLevel.includes('5054'));
  assert.ok(igcse.includes('0580'));
  assert.ok(igcse.includes('0625'));
  assert.ok(aLevel.includes('9709'));
  assert.ok(aLevel.includes('9702'));
});

test('detectQpQuestionsFromPages preserves vertical diagram space between questions', () => {
  const pageLines = new Map<number, PdfLine[]>([
    [1, [makeLine(720, 60, 'Cambridge International AS & A Level Physics 9702/22')]],
    [
      2,
      [
        makeLine(740, 48, '1 A particle moves with uniform acceleration along a straight line.'),
        makeLine(715, 60, 'Fig. 1.1 shows the velocity-time graph of the particle.'),
        makeLine(700, 480, '[4]'),
        // Vertical gap y=700..460 holds a vector/raster diagram with zero text tokens
        makeLine(460, 48, '2 Calculate the total momentum before the collision.'),
        makeLine(435, 480, '[3]'),
      ],
    ],
  ]);

  const { ranges } = detectQpQuestionsFromPages(pageLines, 2);
  assert.ok(ranges['1'], 'Question 1 must be detected');
  assert.ok(ranges['2'], 'Question 2 must be detected');
  const q1Slice = ranges['1'].slices?.[0];
  assert.ok(q1Slice, 'Q1 slice must exist');
  assert.ok(
    q1Slice.bottomY <= 500,
    `Expected Q1 bottomY (${q1Slice.bottomY}) to extend below text to preserve diagram above Q2`
  );
  assert.ok(q1Slice.bottomY > 460, 'Q1 slice must not overlap Q2 heading');
});

test('extractMarksFromSnippet and multi-topic classification with calibrated confidence', () => {
  assert.equal(extractMarksFromSnippet('Find the gradient [3] and hence solve [4]. [Total: 7]'), 7);
  assert.equal(extractMarksFromSnippet('Part (a) [2] and part (b) [3]'), 5);

  const pageLines = new Map<number, PdfLine[]>([
    [1, [makeLine(720, 60, 'Cambridge International AS & A Level Physics 9702/22')]],
    [
      2,
      [
        makeLine(760, 48, '1 The velocity-time graph shows uniform acceleration and projectile motion.'),
        makeLine(740, 60, 'Apply Newton second law to calculate resultant force and momentum. [Total: 6]'),
        makeLine(420, 48, '2 State one observation from the apparatus shown.'),
      ],
    ],
  ]);

  const physicsTopics = INITIAL_SYLLABUS_TOPICS.filter((t) => t.subjectCode === '9702');
  const { extractedQuestions } = extractExtractedQuestionsFromPageLines(
    pageLines,
    2,
    '9702',
    physicsTopics,
    '22'
  );

  assert.equal(extractedQuestions.length, 2);
  const q1 = extractedQuestions.find((q) => q.questionNumber === '1');
  const q2 = extractedQuestions.find((q) => q.questionNumber === '2');
  assert.ok(q1 && q2);
  assert.equal(q1.marks, 6);
  assert.ok((q1.topicIds?.length ?? 0) >= 2, 'Expected multi-topic tagging for kinematics + dynamics');
  assert.ok((q1.confidenceScore ?? 0) >= 0.65);
  assert.equal(q2.needsReview, true, 'Ambiguous question without matches must be flagged for review');
});

test('publication rights hierarchy and legacy syllabus detection work accurately', () => {
  const rules: Record<string, PublicationRuleRecord> = {
    '9709': {
      resourceId: '9709',
      scope: 'SUBJECT',
      status: 'REFERENCE_ONLY',
      notes: 'Pending licence',
      updatedAt: '2026-01-01',
      updatedBy: 'admin@test',
    },
    '9709_2024_s_12': {
      resourceId: '9709_2024_s_12',
      scope: 'PAPER',
      status: 'AUTHORISED',
      notes: 'Explicitly cleared',
      updatedAt: '2026-01-01',
      updatedBy: 'admin@test',
    },
  };

  const subjLevel = resolveEffectivePublicationStatus(
    { subjectCode: '9709', paperId: '9709_2023_s_12' },
    rules
  );
  assert.equal(subjLevel.status, 'REFERENCE_ONLY');

  const paperOverride = resolveEffectivePublicationStatus(
    { subjectCode: '9709', paperId: '9709_2024_s_12' },
    rules
  );
  assert.equal(paperOverride.status, 'AUTHORISED');

  assert.equal(computeSyllabusRelevance('9709', 2019), 'LEGACY_SYLLABUS');
  assert.equal(computeSyllabusRelevance('9709', 2024), 'CURRENT');

  const samplePaper: YearlyPaper = {
    paperId: '9709_2019_s_12',
    subjectCode: '9709',
    year: 2019,
    session: 'May/June',
    sessionCode: 's',
    level: 'AS',
    component: '12',
    paperNum: '1',
    componentTitle: 'Pure 1',
    hasInsert: false,
    qpAssetId: '9709_2019_s_12_QP',
    msAssetId: '9709_2019_s_12_MS',
    erAssetId: null,
    insertAssetId: null,
    verificationStatus: 'VERIFIED',
  };
  const enrichedPaper = enrichYearlyPaper(samplePaper, rules);
  assert.equal(enrichedPaper.publicationStatus, 'REFERENCE_ONLY');
  assert.equal(enrichedPaper.paperNum, 'Paper 1');

  const sampleQ: TopicalQuestion = {
    questionId: '9709_2019_s_12_Q1',
    subjectCode: '9709',
    topicId: '9709-1.1',
    paperId: '9709_2019_s_12',
    year: 2019,
    session: 'May/June',
    sessionCode: 's',
    component: '12',
    questionNumber: '1',
    subQuestion: '',
    qpPageNumber: 2,
    msPageNumber: 3,
    msMatched: true,
    marks: 5,
    questionType: 'Structured',
    verificationStatus: 'VERIFIED',
    sourceNote: 'Quadratics',
  };
  const enrichedQ = enrichTopicalQuestion(sampleQ, {}, rules);
  assert.equal(enrichedQ.syllabusStatus, 'LEGACY_SYLLABUS');
  assert.equal(enrichedQ.publicationStatus, 'REFERENCE_ONLY');
  assert.equal(enrichedQ.contentOrigin, 'AUTHENTIC_PAST_PAPER');
});

test('practice test selection, MCQ & structured grading, and topic mastery metrics', () => {
  const papersById: Record<string, YearlyPaper> = {
    '9702_2024_s_12': {
      paperId: '9702_2024_s_12',
      subjectCode: '9702',
      year: 2024,
      session: 'May/June',
      sessionCode: 's',
      level: 'AS',
      component: '12',
      paperNum: 'Paper 1',
      componentTitle: 'MCQ',
      hasInsert: false,
      qpAssetId: '9702_2024_s_12_QP',
      msAssetId: '9702_2024_s_12_MS',
      erAssetId: null,
      insertAssetId: null,
      verificationStatus: 'VERIFIED',
      publicationStatus: 'AUTHORISED',
    },
  };

  const questions: TopicalQuestion[] = [
    {
      questionId: 'q_mcq_1',
      subjectCode: '9702',
      topicId: '9702-2',
      topicIds: ['9702-2'],
      paperId: '9702_2024_s_12',
      year: 2024,
      session: 'May/June',
      sessionCode: 's',
      component: '12',
      questionNumber: '1',
      subQuestion: '',
      qpPageNumber: 2,
      msPageNumber: 2,
      msMatched: true,
      marks: 1,
      questionType: 'Multiple Choice',
      verificationStatus: 'VERIFIED',
      publicationStatus: 'AUTHORISED',
      syllabusStatus: 'CURRENT',
      sourceNote: 'Kinematics MCQ',
    },
    {
      questionId: 'q_struct_2',
      subjectCode: '9702',
      topicId: '9702-3',
      topicIds: ['9702-3'],
      paperId: '9702_2024_s_12',
      year: 2024,
      session: 'May/June',
      sessionCode: 's',
      component: '12',
      questionNumber: '2',
      subQuestion: '',
      qpPageNumber: 3,
      msPageNumber: 3,
      msMatched: true,
      marks: 6,
      questionType: 'Structured',
      verificationStatus: 'VERIFIED',
      publicationStatus: 'AUTHORISED',
      syllabusStatus: 'CURRENT',
      sourceNote: 'Dynamics structured',
    },
    {
      questionId: 'q_restricted_3',
      subjectCode: '9702',
      topicId: '9702-2',
      paperId: '9702_2024_s_12',
      year: 2024,
      session: 'May/June',
      sessionCode: 's',
      component: '12',
      questionNumber: '3',
      subQuestion: '',
      qpPageNumber: 4,
      msPageNumber: 4,
      msMatched: true,
      marks: 1,
      questionType: 'Multiple Choice',
      verificationStatus: 'VERIFIED',
      publicationStatus: 'REFERENCE_ONLY',
      syllabusStatus: 'CURRENT',
      sourceNote: 'Should be excluded from practice tests',
    },
  ];

  const selected = selectPracticeTestQuestions(questions, papersById, {
    subjectCode: '9702',
    topicIds: ['9702-2', '9702-3'],
    count: 10,
    seed: 123,
  });
  assert.equal(selected.length, 2, 'REFERENCE_ONLY questions must be excluded from Practice Tests');

  const graded = gradePracticeTestSession(
    selected,
    {
      q_mcq_1: { selectedOption: 'B', topicId: '9702-2' },
      q_struct_2: { selfMarks: 2, maxMarks: 6, topicId: '9702-3' },
    },
    { '9702_2024_s_12': { '1': 'B' } }
  );

  assert.equal(graded.scoreEarned, 3);
  assert.equal(graded.scorePossible, 7);
  assert.equal(graded.correctCount, 1);

  const topics: SyllabusTopic[] = [
    { topicId: '9702-2', subjectCode: '9702', paperGroup: 'AS', objectiveCode: '2', topicName: '2. Kinematics' },
    { topicId: '9702-3', subjectCode: '9702', paperGroup: 'AS', objectiveCode: '3', topicName: '3. Dynamics' },
  ];
  const completedTest: PracticeTestRecord = {
    testId: 't1',
    userId: 'u1',
    title: 'Test',
    qualification: 'AS_LEVEL',
    subjectCode: '9702',
    topicIds: ['9702-2', '9702-3'],
    questionIds: ['q_mcq_1', 'q_struct_2'],
    status: 'COMPLETED',
    timedSeconds: 600,
    elapsedSeconds: 300,
    scoreEarned: graded.scoreEarned,
    scorePossible: graded.scorePossible,
    correctCount: graded.correctCount,
    totalQuestions: 2,
    answers: graded.gradedAnswers,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  };
  const qById = Object.fromEntries(questions.map((q) => [q.questionId, q]));
  const attempts: Record<string, QuestionAttemptRecord> = {};
  const mastery = computeTopicMasteryMetrics(topics, attempts, [completedTest], qById);

  const kin = mastery.find((m) => m.topicId === '9702-2');
  const dyn = mastery.find((m) => m.topicId === '9702-3');
  assert.equal(kin?.accuracyPct, 100);
  assert.equal(kin?.status, 'STRONG');
  assert.equal(dyn?.accuracyPct, 33);
  assert.equal(dyn?.status, 'NEEDS_FOCUS');
});

test('preserved 2018-2026 catalog seed integrity audit (1,740 papers & 15,903 questions intact)', () => {
  const seedPath = path.resolve(process.cwd(), 'server', 'catalog-seed.json.gz');
  assert.ok(fs.existsSync(seedPath), 'catalog-seed.json.gz must exist');
  const raw = zlib.gunzipSync(fs.readFileSync(seedPath)).toString('utf8');
  const parsed = JSON.parse(raw) as RelationalDbState;

  const paperCount = Object.keys(parsed.yearlyPapers || {}).length;
  const assetCount = Object.keys(parsed.pdfAssets || {}).length;
  const questionCount = Object.keys(parsed.topicalQuestions || {}).length;

  assert.ok(paperCount >= 1740, `Expected >= 1740 preserved papers, got ${paperCount}`);
  assert.ok(assetCount >= 3347, `Expected >= 3347 preserved PDF assets, got ${assetCount}`);
  assert.ok(questionCount >= 15903, `Expected >= 15903 preserved topical questions, got ${questionCount}`);
});

test('isPaperMcq and enrichTopicalQuestion normalize non-MCQ Paper 1 records (9709, 4024, 0580, 2210, 0478)', () => {
  assert.equal(isPaperMcq('9709', '11'), false);
  assert.equal(isPaperMcq('4024', '12'), false);
  assert.equal(isPaperMcq('0580', '12'), false);
  assert.equal(isPaperMcq('2210', '11'), false);
  assert.equal(isPaperMcq('0478', '12'), false);
  assert.equal(isPaperMcq('9700', '11'), true);
  assert.equal(isPaperMcq('9701', '12'), true);
  assert.equal(isPaperMcq('9702', '13'), true);
  assert.equal(isPaperMcq('0625', '22'), true);
  assert.equal(isPaperMcq('0625', '42'), false);

  const legacyMisclassifiedMathQ: TopicalQuestion = {
    questionId: '9709_2026_s_11_Q1',
    subjectCode: '9709',
    topicId: '9709-1.1',
    paperId: '9709_2026_s_11',
    year: 2026,
    session: 'May/June',
    sessionCode: 's',
    component: '11',
    questionNumber: '1',
    subQuestion: '',
    qpPageNumber: 2,
    msPageNumber: 8,
    msMatched: true,
    marks: null,
    questionType: 'Multiple Choice',
    verificationStatus: 'AWAITING_TOPIC_VERIFICATION',
    sourceNote: 'Legacy catalog seed entry',
  };
  const fixedMath = enrichTopicalQuestion(legacyMisclassifiedMathQ, {}, {});
  assert.equal(fixedMath.questionType, 'Structured');
  assert.equal(fixedMath.marks, null, 'Must not fabricate [1 mark] for 9709 Paper 1');

  const bioMcqQ: TopicalQuestion = {
    ...legacyMisclassifiedMathQ,
    questionId: '9700_2026_s_11_Q1',
    subjectCode: '9700',
    topicId: '9700-1',
    paperId: '9700_2026_s_11',
  };
  const fixedBio = enrichTopicalQuestion(bioMcqQ, {}, {});
  assert.equal(fixedBio.questionType, 'Multiple Choice');
  assert.equal(fixedBio.marks, 1);
});
