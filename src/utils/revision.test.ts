import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTopicMasteryMetrics,
  gradePracticeTestSession,
  selectPracticeTestQuestions,
} from './practiceEngine';
import { elapsed, reviewHistory, schedule, initialPlan } from './revision';
import type {
  TopicalQuestion,
  PracticeTestRecord,
  SyllabusTopic,
  YearlyPaper,
  QuestionAttemptRecord,
} from '../types/vault';
const q = {
  questionId: 'q',
  topicId: 't',
  subjectCode: '9702',
  paperId: 'p',
  questionNumber: '1',
  questionType: 'Multiple Choice',
  publicationStatus: 'AUTHORISED',
  marks: 1,
} as TopicalQuestion;
const grade = gradePracticeTestSession([q], { q: { selectedOption: 'B' } }, { p: { 1: 'A' } });
const exam = {
  testId: 'test_1800000000000_exam',
  timedSeconds: 60,
  elapsedSeconds: 2,
  updatedAt: '2026-01-01',
  status: 'COMPLETED',
  questionIds: ['q'],
  answers: grade.gradedAnswers,
} as PracticeTestRecord;
test('missing key is ungraded and retains answer', () => {
  const r = gradePracticeTestSession([q], { q: { selectedOption: 'B' } }, {});
  assert.equal(r.scorePossible, 0);
  assert.deepEqual(r.gradedAnswers.q, { selectedOption: 'B' });
  assert.equal(grade.scorePossible, 1);
  assert.equal(grade.gradedAnswers.q.correctOption, 'A');
});
test('unknown maximum is never fabricated and zero is a valid mark', () => {
  const written = { ...q, marks: null, questionType: 'Structured' } as TopicalQuestion;
  assert.equal(gradePracticeTestSession([written], { q: { selfMarks: 2 } }, {}).scorePossible, 0);
  assert.equal(
    gradePracticeTestSession([written], { q: { selfMarks: 0, maxMarks: 7 } }, {}).scorePossible,
    7
  );
});
test('a test and mirrored attempt only count once', () => {
  const m = computeTopicMasteryMetrics(
    [{ topicId: 't' } as SyllabusTopic],
    {
      q: {
        questionId: 'q',
        status: 'COMPLETED',
        marksPossible: 1,
        marksEarned: 0,
        isCorrect: false,
        updatedAt: exam.updatedAt,
      } as QuestionAttemptRecord,
    },
    [exam],
    { q }
  );
  assert.equal(m[0].marksPossible, 1);
  assert.equal(m[0].gradedCount, 1);
});
test('exam clock follows wall time through suspension and caps at deadline', () => {
  assert.equal(elapsed(exam, 1800000012000), 12);
  assert.equal(elapsed(exam, 1800000200000), 60);
});
test('review intervals advance on correct retries and reset on error', () => {
  const retry = { ...exam, updatedAt: '2026-01-02', answers: { q: { isCorrect: true } } };
  const entry = reviewHistory([retry, exam], {}, {}, initialPlan.intervals).get('q')!;
  assert.equal(entry.streak, 1);
  assert.equal(entry.due, Date.parse('2026-01-05'));
  assert.equal(
    reviewHistory(
      [retry, exam, { ...exam, updatedAt: '2026-01-04' }],
      {},
      {},
      initialPlan.intervals
    ).get('q')?.streak,
    0
  );
});
test('planner respects daily budget, weekdays, deadlines and completed tasks', () => {
  const plan = {
    ...initialPlan,
    minutes: 35,
    days: [1],
    exams: { s: { date: '2026-01-07', grade: 'A' } },
    tasks: { c: 'done' },
  };
  const items = schedule(
    plan,
    ['a', 'b', 'c', 'd'].map((id, i) => ({ id, subject: 's', priority: i })),
    new Date(2026, 0, 5)
  );
  assert.deepEqual(
    items.map((t) => [t.id, t.minutes]),
    [
      ['d', 30],
      ['b', 5],
    ]
  );
});
test('mark cap excludes unknown totals and inaccessible papers', () => {
  const paper = { qpAssetId: 'asset' } as YearlyPaper;
  const params = { subjectCode: '9702', topicIds: [], count: 10, markLimit: 1 };
  assert.equal(
    selectPracticeTestQuestions([q, { ...q, questionId: 'q2' }], { p: paper }, params).length,
    1
  );
  assert.equal(
    selectPracticeTestQuestions([q], { p: { ...paper, publicationStatus: 'RESTRICTED' } }, params)
      .length,
    0
  );
});
