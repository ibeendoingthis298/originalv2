import type {
  McqOption,
  PracticeTestAnswerEntry,
  PracticeTestRecord,
  QuestionAttemptRecord,
  SyllabusTopic,
  TopicalQuestion,
  YearlyPaper,
} from '../types/vault.ts';

export interface PracticeTestBuildCriteria {
  subjectCode: string;
  topicIds: string[];
  years?: number[];
  questionType?: 'ALL' | 'Multiple Choice' | 'Structured';
  onlyAuthorised?: boolean;
  excludeLegacy?: boolean;
  count: number;
  seed?: number;
  markLimit?: number;
}

export interface TopicMasteryMetric {
  topicId: string;
  topicName: string;
  subjectCode: string;
  objectiveCode: string;
  attemptedCount: number;
  completedCount: number;
  gradedCount: number;
  correctCount: number;
  marksEarned: number;
  marksPossible: number;
  accuracyPct: number | null;
  status: 'UNSTARTED' | 'NEEDS_FOCUS' | 'DEVELOPING' | 'STRONG';
}

export function selectPracticeTestQuestions(
  allQuestions: TopicalQuestion[],
  papersById: Record<string, YearlyPaper>,
  criteria: PracticeTestBuildCriteria
): TopicalQuestion[] {
  const topicSet = new Set(criteria.topicIds);
  const yearSet = criteria.years && criteria.years.length > 0 ? new Set(criteria.years) : null;

  const eligible = allQuestions.filter((q) => {
    if (q.subjectCode !== criteria.subjectCode) return false;
    if (criteria.onlyAuthorised !== false && q.publicationStatus !== 'AUTHORISED') return false;
    if (criteria.excludeLegacy && q.syllabusStatus === 'LEGACY_SYLLABUS') return false;

    const parentPaper = papersById[q.paperId];
    if (
      !parentPaper ||
      (parentPaper.publicationStatus && parentPaper.publicationStatus !== 'AUTHORISED') ||
      !parentPaper.qpAssetId
    )
      return false;

    if (topicSet.size > 0) {
      const qTopics = q.topicIds && q.topicIds.length > 0 ? q.topicIds : [q.topicId];
      if (!qTopics.some((tid) => topicSet.has(tid))) return false;
    }

    if (yearSet && !yearSet.has(q.year)) return false;

    if (criteria.questionType && criteria.questionType !== 'ALL') {
      if (q.questionType !== criteria.questionType) return false;
    }

    return true;
  });

  // Deterministic shuffle when seed is provided (unit-testable), else recency + variety mix
  const copy = [...eligible];
  let rngState = typeof criteria.seed === 'number' ? criteria.seed >>> 0 : Date.now() >>> 0;
  const nextRand = () => {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
    return rngState / 0x100000000;
  };

  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }

  const cappedCount = Math.max(0, Math.min(criteria.count, copy.length, 50));
  let left = criteria.markLimit || Infinity;
  const result: TopicalQuestion[] = [];
  for (const q of copy) {
    if (result.length === cappedCount) break;
    const cost = q.marks || (q.questionType === 'Multiple Choice' ? 1 : 0);
    if (left !== Infinity && (!cost || cost > left)) continue;
    result.push(q);
    left -= cost;
  }
  return result;
}

export function gradePracticeTestSession(
  questions: TopicalQuestion[],
  answers: Record<string, PracticeTestAnswerEntry>,
  mcqKeysByPaperId: Record<string, Record<string, McqOption>>
): {
  gradedAnswers: Record<string, PracticeTestAnswerEntry>;
  scoreEarned: number;
  scorePossible: number;
  correctCount: number;
} {
  const gradedAnswers: Record<string, PracticeTestAnswerEntry> = {};
  let scoreEarned = 0;
  let scorePossible = 0;
  let correctCount = 0;

  for (const q of questions) {
    const entry = answers[q.questionId] || {};
    const isMcq = q.questionType === 'Multiple Choice';
    const maxMarks = q.marks || (isMcq ? 1 : entry.maxMarks || 0);
    const key = mcqKeysByPaperId[q.paperId]?.[q.questionNumber];
    if (isMcq ? !key : maxMarks <= 0 || maxMarks > 100 || !Number.isFinite(entry.selfMarks)) {
      gradedAnswers[q.questionId] = entry.selectedOption ? { selectedOption: entry.selectedOption } : {};
      continue;
    }
    scorePossible += maxMarks;

    if (isMcq) {
      const correctOpt = mcqKeysByPaperId[q.paperId]?.[q.questionNumber];
      const chosen = entry.selectedOption;
      const isCorrect = Boolean(chosen && correctOpt && chosen === correctOpt);
      if (isCorrect) {
        scoreEarned += maxMarks;
        correctCount++;
      }
      gradedAnswers[q.questionId] = {
        ...entry,
        correctOption: correctOpt,
        isCorrect,
        selfMarks: isCorrect ? maxMarks : 0,
        maxMarks,
      };
    } else {
      const earned =
        typeof entry.selfMarks === 'number' && !Number.isNaN(entry.selfMarks)
          ? Math.max(0, Math.min(maxMarks, entry.selfMarks))
          : 0;
      const isCorrect = maxMarks > 0 && earned / maxMarks >= 0.7;
      scoreEarned += earned;
      if (isCorrect) correctCount++;
      gradedAnswers[q.questionId] = {
        ...entry,
        selfMarks: earned,
        maxMarks,
        isCorrect,
      };
    }
  }

  return { gradedAnswers, scoreEarned, scorePossible, correctCount };
}

export function computeTopicMasteryMetrics(
  topics: SyllabusTopic[],
  attempts: Record<string, QuestionAttemptRecord>,
  completedTests: PracticeTestRecord[],
  questionsById: Record<string, TopicalQuestion>
): TopicMasteryMetric[] {
  const stats = new Map<
    string,
    {
      attempted: Set<string>;
      completed: Set<string>;
      graded: number;
      correct: number;
      marksEarned: number;
      marksPossible: number;
    }
  >();

  const ensure = (topicId: string) => {
    let bucket = stats.get(topicId);
    if (!bucket) {
      bucket = {
        attempted: new Set<string>(),
        completed: new Set<string>(),
        graded: 0,
        correct: 0,
        marksEarned: 0,
        marksPossible: 0,
      };
      stats.set(topicId, bucket);
    }
    return bucket;
  };

  // One observation per question. Tests and the mirrored attempt document
  // often represent the same event. Prefer the latest graded observation.
  const latest = new Map<
    string,
    {
      date: string;
      completed: boolean;
      correct?: boolean;
      earned?: number;
      max?: number;
      topic?: string;
    }
  >();
  function record(
    id: string,
    date: string,
    completed: boolean,
    correct?: boolean,
    earned?: number,
    max?: number,
    topic?: string
  ) {
    const previous = latest.get(id);
    if (
      previous &&
      ((previous.correct !== undefined && correct === undefined) ||
        ((previous.correct === undefined) === (correct === undefined) && previous.date >= date))
    )
      return;
    latest.set(id, { date, completed, correct, earned, max, topic });
  }
  for (const t of completedTests) {
    if (t.status !== 'COMPLETED') continue;
    for (const id of t.questionIds) {
      const a = t.answers[id];
      if (!a?.selectedOption && a?.selfMarks === undefined) continue;
      record(id, t.updatedAt, true, a?.isCorrect, a?.selfMarks, a?.maxMarks, a?.topicId);
    }
  }
  for (const a of Object.values(attempts))
    record(
      a.questionId,
      a.updatedAt,
      a.status === 'COMPLETED',
      a.isCorrect,
      a.marksEarned,
      a.marksPossible,
      a.topicId
    );
  for (const [id, a] of latest) {
    const q = questionsById[id];
    for (const tid of new Set(q?.topicIds?.length ? q.topicIds : [q?.topicId ?? a.topic])) {
      if (!tid) continue;
      const b = ensure(tid);
      b.attempted.add(id);
      if (a.completed) b.completed.add(id);
      if (a.correct === undefined) continue;
      b.graded++;
      if (a.correct) b.correct++;
      if (a.max && a.earned !== undefined) {
        b.marksPossible += a.max;
        b.marksEarned += a.earned;
      }
    }
  }
  return topics.map((t) => {
    const b = stats.get(t.topicId);
    const attemptedCount = b ? b.attempted.size : 0;
    const completedCount = b ? b.completed.size : 0;
    const gradedCount = b ? b.graded : 0;
    const correctCount = b ? b.correct : 0;
    const marksEarned = b ? b.marksEarned : 0;
    const marksPossible = b ? b.marksPossible : 0;

    let accuracyPct: number | null = null;
    if (marksPossible > 0) {
      accuracyPct = Math.round((marksEarned / marksPossible) * 100);
    } else if (gradedCount > 0) {
      accuracyPct = Math.round((correctCount / gradedCount) * 100);
    }

    let status: TopicMasteryMetric['status'] = 'UNSTARTED';
    if (accuracyPct !== null) {
      status = accuracyPct < 55 ? 'NEEDS_FOCUS' : accuracyPct < 80 ? 'DEVELOPING' : 'STRONG';
    } else if (attemptedCount > 0) {
      status = 'DEVELOPING';
    }

    return {
      topicId: t.topicId,
      topicName: t.topicName,
      subjectCode: t.subjectCode,
      objectiveCode: t.objectiveCode,
      attemptedCount,
      completedCount,
      gradedCount,
      correctCount,
      marksEarned,
      marksPossible,
      accuracyPct,
      status,
    };
  });
}
