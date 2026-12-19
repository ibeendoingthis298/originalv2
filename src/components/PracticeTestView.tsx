import { elapsed, read, write } from '../utils/revision';
import { updateUserPracticeTest } from '../services/firestoreData';
import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Columns,
  Eye,
  EyeOff,
  History,
  Play,
  RotateCcw,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { inferQualificationForRecord, YEARS } from '../data/syllabus';
import type {
  McqOption,
  PdfAsset,
  PracticeTestAnswerEntry,
  PracticeTestRecord,
  SubjectMeta,
  SyllabusTopic,
  TopicalQuestion,
  YearlyPaper,
} from '../types/vault';
import { extractMarkSchemeQuestionPages } from '../utils/pdfStore';
import { gradePracticeTestSession, selectPracticeTestQuestions } from '../utils/practiceEngine';

interface PracticeTestViewProps {
  selected?: Set<string>;
  mistakes: Set<string>;
  unseen: Set<string>;
  weak: Set<string>;
  onLock: (locked: boolean) => void;
  onSubject: (s: string) => void;
  resume?: string;
  subjects: SubjectMeta[];
  topics: SyllabusTopic[];
  papersById: Record<string, YearlyPaper>;
  pdfAssets: Record<string, PdfAsset>;
  questions: TopicalQuestion[];
  questionsById: Record<string, TopicalQuestion>;
  savedTests: PracticeTestRecord[];
  initialSubjectCode?: string;
  onSaveNewTest: (
    test: Omit<PracticeTestRecord, 'userId' | 'createdAt' | 'updatedAt'>
  ) => Promise<PracticeTestRecord | null>;
  onUpdateTest: (
    testId: string,
    patch: Pick<
      PracticeTestRecord,
      'status' | 'elapsedSeconds' | 'scoreEarned' | 'scorePossible' | 'correctCount' | 'answers'
    >,
    gradedQuestions: TopicalQuestion[]
  ) => Promise<void>;
  onOpenQuestionInViewer: (q: TopicalQuestion, openSplitMs: boolean) => void;
  onOpenAuth: (mode: 'login' | 'register') => void;
}

export const PracticeTestView: React.FC<PracticeTestViewProps> = ({
  selected,
  mistakes,
  weak,
  unseen,
  onLock,
  resume,
  onSubject,
  subjects,
  topics,
  papersById,
  pdfAssets,
  questions,
  questionsById,
  savedTests,
  initialSubjectCode = '9709',
  onSaveNewTest,
  onUpdateTest,
  onOpenQuestionInViewer,
  onOpenAuth,
}) => {
  const { user, emailVerified } = useAuth();
  const [tab, setTab] = useState<'builder' | 'runner' | 'history'>('builder');

  // Builder state
  const [subjectCode, setSubjectCode] = useState<string>(initialSubjectCode || '9709');
  const [selectedTopicIds, setSelectedTopicIds] = useState<string[]>([]);
  const [selectedYears, setSelectedYears] = useState<number[]>([]);
  const [questionType, setQuestionType] = useState<'ALL' | 'Multiple Choice' | 'Structured'>('ALL');
  const [excludeLegacy, setExcludeLegacy] = useState(false);
  const [questionCount, setQuestionCount] = useState(10);
  const [timerMinutes, setTimerMinutes] = useState(30);
  const [testTitle, setTestTitle] = useState('');
  const [builderError, setBuilderError] = useState<string | null>(null);

  // Active runner state
  const [activeTest, setActiveTest] = useState<PracticeTestRecord | null>(null);
  const [activeQuestions, setActiveQuestions] = useState<TopicalQuestion[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, PracticeTestAnswerEntry>>({});
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [mcqKeysByPaperId, setMcqKeysByPaperId] = useState<Record<string, Record<string, McqOption>>>(
    {}
  );
  const [submitting, setSubmitting] = useState(false);

  const [mode, setMode] = useState('Practice');
  const [difficulty, setDifficulty] = useState('');
  const [source, setSource] = useState(selected ? 'Selection' : 'All');
  const [budget, setBudget] = useState(0);
  const [byTime, timeBased] = useState(false);
  const [warning, setWarning] = useState('');
  const [marking, setMarking] = useState(false);
  const inExam = !marking && activeTest?.status === 'IN_PROGRESS' && activeTest.testId.endsWith('_exam');
  const storage = 'syllabex:session:' + (user?.uid || 'guest');
  const candidates = useMemo(
    () =>
      questions.filter(
        (q) =>
          (!difficulty || q.difficulty === difficulty) &&
          (source === 'All' ||
            (source === 'Selection'
              ? selected
              : source === 'Unseen'
                ? unseen
                : source === 'Weak topics'
                  ? weak
                  : mistakes
            )?.has(q.questionId))
      ),
    [questions, difficulty, source, selected, unseen, weak, mistakes]
  );
  const subjectTopics = useMemo(
    () => topics.filter((t) => t.subjectCode === subjectCode),
    [topics, subjectCode]
  );

  const topicMap = useMemo(() => {
    const map: Record<string, SyllabusTopic> = {};
    topics.forEach((t) => {
      map[t.topicId] = t;
    });
    return map;
  }, [topics]);

  const availablePool = useMemo(
    () =>
      selectPracticeTestQuestions(candidates, papersById, {
        markLimit: budget,
        subjectCode,
        topicIds: selectedTopicIds,
        years: selectedYears,
        questionType,
        onlyAuthorised: true,
        excludeLegacy,
        count: 50,
        seed: 42,
      }),
    [
      candidates,
      budget,
      papersById,
      subjectCode,
      selectedTopicIds,
      selectedYears,
      questionType,
      excludeLegacy,
    ]
  );

  const topicQuestionCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    questions.forEach((q) => {
      if (q.subjectCode !== subjectCode || q.publicationStatus !== 'AUTHORISED') return;
      if (!papersById[q.paperId]?.qpAssetId) return;
      const qTopics = q.topicIds && q.topicIds.length > 0 ? q.topicIds : [q.topicId];
      qTopics.forEach((tid) => {
        counts[tid] = (counts[tid] || 0) + 1;
      });
    });
    return counts;
  }, [questions, papersById, subjectCode]);

  useEffect(() => {
    onLock(Boolean(inExam));
    return () => onLock(false);
  }, [inExam, onLock]);
  useEffect(() => {
    if (marking || !activeTest || activeTest.status !== 'IN_PROGRESS') return;
    const tick = () => setElapsedSeconds(elapsed(activeTest));
    tick();
    const id = setInterval(tick, 500);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [activeTest, marking]);

  useEffect(() => {
    if (!activeTest || activeTest.status !== 'IN_PROGRESS') return;
    restored.current = true;
    const snapshot = {
      ...activeTest,
      answers,
      elapsedSeconds: marking ? elapsedSeconds : elapsed(activeTest),
      updatedAt: new Date().toISOString(),
    };
    if (!write(storage, { test: snapshot, index: currentIdx, marking }))
      setWarning('Device storage unavailable. Keep this tab open.');
    if (!user || !emailVerified) return;
    const timeout = setTimeout(
      () =>
        void updateUserPracticeTest(
          user.uid,
          snapshot.testId,
          JSON.parse(JSON.stringify(snapshot))
        ).catch(() => setWarning('Cloud autosave failed. Keep this device open.')),
      450
    );
    return () => clearTimeout(timeout);
  }, [activeTest, answers, currentIdx, storage, emailVerified, user, marking]);

  useEffect(() => {
    if (initialSubjectCode) setSubjectCode(initialSubjectCode);
  }, [initialSubjectCode]);
  // Preload MCQ answer keys for papers in the active test
  useEffect(() => {
    if (activeQuestions.length === 0) return;
    const mcqPaperIds = Array.from(
      new Set(activeQuestions.filter((q) => q.questionType === 'Multiple Choice').map((q) => q.paperId))
    );
    let cancelled = false;
    const controller = new AbortController();
    (async () => {
      for (const pid of mcqPaperIds) {
        if (mcqKeysByPaperId[pid]) continue;
        const paper = papersById[pid];
        const msAsset = paper?.msAssetId ? pdfAssets[paper.msAssetId] : null;
        if (!msAsset?.url) continue;
        try {
          const res = await fetch(msAsset.url, { signal: controller.signal });
          if (!res.ok) continue;
          const buf = await res.arrayBuffer();
          const parsed = await extractMarkSchemeQuestionPages(buf);
          if (!cancelled && parsed.mcqAnswers && Object.keys(parsed.mcqAnswers).length > 0) {
            setMcqKeysByPaperId((prev) => ({ ...prev, [pid]: parsed.mcqAnswers }));
          }
        } catch {
          // Graceful fallback if MS PDF cannot be parsed client-side
        }
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeQuestions, papersById, pdfAssets]);

  const handleToggleTopic = (tid: string) => {
    setSelectedTopicIds((prev) =>
      prev.includes(tid) ? prev.filter((id) => id !== tid) : [...prev, tid]
    );
  };

  const handleToggleYear = (year: number) => {
    setSelectedYears((prev) => (prev.includes(year) ? prev.filter((y) => y !== year) : [...prev, year]));
  };

  const handleStartTest = async () => {
    setBuilderError(null);
    if ((byTime || mode === 'Exam') && !timerMinutes) return setBuilderError('Choose a time limit.');
    if (activeTest?.status === 'IN_PROGRESS')
      return setBuilderError('Finish your current session first.');
    const chosen = selectPracticeTestQuestions(candidates, papersById, {
      markLimit: budget,
      subjectCode,
      topicIds: selectedTopicIds,
      years: selectedYears,
      questionType,
      onlyAuthorised: true,
      excludeLegacy,
      count:
        byTime && timerMinutes
          ? Math.min(
              50,
              Math.max(1, Math.floor(timerMinutes / (questionType === 'Multiple Choice' ? 1.5 : 5)))
            )
          : questionCount,
    });

    if (chosen.length === 0) {
      setBuilderError(
        'No authorised indexed questions match those filters. Broaden your topics, years, or question type.'
      );
      return;
    }

    const subjName = subjects.find((s) => s.code === subjectCode)?.name || subjectCode;
    const qualification = inferQualificationForRecord(subjectCode, chosen[0]?.component);
    const title = testTitle.trim() || `${subjName} (${subjectCode}) · ${chosen.length}Q Practice Test`;

    const draft: Omit<PracticeTestRecord, 'userId' | 'createdAt' | 'updatedAt'> = {
      testId: `test_${Date.now()}_${mode.toLowerCase()}`,
      title,
      qualification,
      subjectCode,
      topicIds:
        selectedTopicIds.length > 0
          ? selectedTopicIds
          : Array.from(new Set(chosen.map((q) => q.topicId))),
      questionIds: chosen.map((q) => q.questionId),
      status: 'IN_PROGRESS',
      timedSeconds: timerMinutes * 60,
      elapsedSeconds: 0,
      scoreEarned: 0,
      scorePossible: chosen.reduce(
        (acc, q) => acc + (q.marks || (q.questionType === 'Multiple Choice' ? 1 : 0)),
        0
      ),
      correctCount: 0,
      totalQuestions: chosen.length,
      answers: {},
    };

    let createdRecord: PracticeTestRecord = {
      ...draft,
      userId: user?.uid || 'guest',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    {
      const saved = await onSaveNewTest(draft).catch(() => null);
      if (!saved)
        return setBuilderError('Could not start a saved test. Check your connection and retry.');
      if (saved) createdRecord = saved;
    }

    setMarking(false);
    setActiveTest(createdRecord);
    setActiveQuestions(chosen);
    setAnswers({});
    setRevealedIds({});
    setCurrentIdx(0);
    setElapsedSeconds(0);
    setTab('runner');
  };

  const handleSubmitTest = async () => {
    if (inExam && activeQuestions.some((q) => q.questionType !== 'Multiple Choice')) {
      setMarking(true);
      setCurrentIdx(activeQuestions.findIndex((q) => q.questionType !== 'Multiple Choice'));
      setTab('runner');
      return;
    }
    if (!activeTest || submitting || activeTest.status === 'COMPLETED') return;
    setSubmitting(true);
    try {
      const graded = gradePracticeTestSession(activeQuestions, answers, mcqKeysByPaperId);
      const updatedTest: PracticeTestRecord = {
        ...activeTest,
        status: 'COMPLETED',
        elapsedSeconds: marking ? elapsedSeconds : elapsed(activeTest),
        scoreEarned: graded.scoreEarned,
        scorePossible: graded.scorePossible,
        correctCount: graded.correctCount,
        answers: graded.gradedAnswers,
      };
      updatedTest.updatedAt = new Date().toISOString();
      setActiveTest(updatedTest);
      setTab('runner');
      setAnswers(graded.gradedAnswers);

      {
        await onUpdateTest(
          activeTest.testId,
          {
            status: 'COMPLETED',
            elapsedSeconds: marking ? elapsedSeconds : elapsed(activeTest),
            scoreEarned: graded.scoreEarned,
            scorePossible: graded.scorePossible,
            correctCount: graded.correctCount,
            answers: graded.gradedAnswers,
          },
          activeQuestions
        );
      }
      write(storage, null);
    } catch {
      write(storage, null);
      setWarning('Cloud sync failed. Keep this result open on this device.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenSavedTest = (test: PracticeTestRecord) => {
    const resolvedQs = test.questionIds
      .map((id) => questionsById[id])
      .filter((q): q is TopicalQuestion => Boolean(q));
    if (
      !resolvedQs.length ||
      resolvedQs.length !== test.questionIds.length ||
      resolvedQs.some((q) => q.publicationStatus !== 'AUTHORISED')
    ) {
      setWarning('Some questions are unavailable. The saved test has been preserved.');
      return;
    }
    setMarking(false);
    setActiveTest(test);
    setActiveQuestions(resolvedQs);
    setAnswers(test.answers || {});
    setElapsedSeconds(test.elapsedSeconds || 0);
    setCurrentIdx(0);
    setRevealedIds({});
    setTab('runner');
  };

  const formatClock = (secs: number) => {
    const clamped = Math.max(0, secs);
    const m = Math.floor(clamped / 60);
    const s = clamped % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const restored = React.useRef(false);
  useEffect(() => {
    if (restored.current || !questions.length) return;
    const local = read<{ test: PracticeTestRecord; index: number; marking?: boolean } | null>(
      storage,
      null
    );
    const saved = savedTests.find((t) => t.testId === local?.test.testId);
    const draft =
      local && local.test.userId === (user?.uid || 'guest') && saved?.status !== 'COMPLETED'
        ? local
        : null;
    const test = draft?.test ?? savedTests.find((t) => t.testId === resume);
    if (!test) return;
    restored.current = true;
    handleOpenSavedTest(test);
    if (draft) {
      setCurrentIdx(draft.index);
      setMarking(!!draft.marking);
    }
  }, [questions, savedTests, resume, storage]);
  useEffect(() => {
    if (
      !marking &&
      activeTest?.status === 'IN_PROGRESS' &&
      activeTest.timedSeconds > 0 &&
      elapsedSeconds >= activeTest.timedSeconds &&
      !submitting
    )
      void handleSubmitTest();
  }, [elapsedSeconds, activeTest, submitting]);
  const currentQuestion = activeQuestions[currentIdx] || null;
  const total = currentQuestion?.marks || answers[currentQuestion?.questionId]?.maxMarks || 0;

  return (
    <div className="space-y-6">
      {/* Header & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Practice Tests
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Generate custom timed revision tests strictly from authorised past-paper questions with MCQ
            grading where keys are available and guided self-marking.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shrink-0">
          <button
            type="button"
            disabled={inExam}
            onClick={() => setTab('builder')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              tab === 'builder'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Test Builder
          </button>
          {activeTest && (
            <button
              type="button"
              onClick={() => setTab('runner')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                tab === 'runner'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Active Session
            </button>
          )}
          <button
            type="button"
            disabled={activeTest?.status === 'IN_PROGRESS'}
            onClick={() => setTab('history')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              tab === 'history'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            History ({savedTests.length})
          </button>
        </div>
      </div>

      {warning && <p role="alert">{warning}</p>}
      {/* BUILDER TAB */}
      {tab === 'builder' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-6">
          {!user && (
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
              <span>
                You can build and take practice tests as a guest. Sign in to save results to My Progress
                and test history.
              </span>
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline shrink-0 cursor-pointer"
              >
                Sign in
              </button>
            </div>
          )}

          <div className="study grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label>
              Mode
              <select
                aria-label="Mode"
                value={mode}
                onChange={(e) => {
                  setMode(e.target.value);
                  if (e.target.value === 'Revision') setSource('Mistakes');
                }}
              >
                {['Practice', 'Exam', 'Revision'].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              Question pool
              <select value={source} onChange={(e) => setSource(e.target.value)}>
                {['All', 'Mistakes', 'Unseen', 'Weak topics', ...(selected ? ['Selection'] : [])].map(
                  (x) => (
                    <option key={x}>{x}</option>
                  )
                )}
              </select>
            </label>
            <label>
              Difficulty
              <select value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
                <option value="">Any difficulty</option>
                {['Easy', 'Medium', 'Hard'].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              Mark cap (0 = off)
              <input
                type="number"
                min="0"
                max="500"
                value={budget}
                onChange={(e) => setBudget(Math.min(500, Math.max(0, +e.target.value)))}
              />
            </label>
          </div>
          <label className="text-sm">
            <input type="checkbox" checked={byTime} onChange={(e) => timeBased(e.target.checked)} />{' '}
            Estimate test length from timer (90 seconds per MCQ in MCQ-only tests, 5 minutes per question
            otherwise)
          </label>
          <p className="text-xs">
            Timed sessions finish automatically, including time away. Exam mode hides solutions.
            Structured answers require self-marking. Unknown marks are excluded from capped tests and
            scores.
          </p>
          {builderError && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
              {builderError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label
                htmlFor="pt-subject"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Subject
              </label>
              <select
                id="pt-subject"
                value={subjectCode}
                onChange={(e) => {
                  setSubjectCode(e.target.value);
                  onSubject(e.target.value);
                  setSelectedTopicIds([]);
                }}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                {subjects.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.code} · {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="pt-qtype"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Question Type
              </label>
              <select
                id="pt-qtype"
                value={questionType}
                onChange={(e) =>
                  setQuestionType(e.target.value as 'ALL' | 'Multiple Choice' | 'Structured')
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                <option value="ALL">Mixed (MCQ &amp; Structured)</option>
                <option value="Multiple Choice">Multiple Choice Only (Auto-marked)</option>
                <option value="Structured">Structured Only (Self-marked)</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="pt-title"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Session Title (optional)
              </label>
              <input
                id="pt-title"
                type="text"
                value={testTitle}
                onChange={(e) => setTestTitle(e.target.value)}
                placeholder="e.g. Kinematics & Forces Timed Drill"
                maxLength={120}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {/* Multi-Topic Selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Syllabus Topics (
                {selectedTopicIds.length === 0 ? 'All topics' : `${selectedTopicIds.length} selected`})
              </span>
              {selectedTopicIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedTopicIds([])}
                  className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  Reset to all topics
                </button>
              )}
            </div>
            <div className="max-h-52 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50">
              {subjectTopics.map((t) => {
                const count = topicQuestionCounts[t.topicId] || 0;
                const checked = selectedTopicIds.includes(t.topicId);
                return (
                  <button
                    key={t.topicId}
                    type="button"
                    disabled={count === 0}
                    onClick={() => handleToggleTopic(t.topicId)}
                    className={`text-left px-3 py-2 rounded-lg border text-xs transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      checked
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-900 dark:bg-indigo-950/50 dark:border-indigo-400 dark:text-indigo-200'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{t.topicName}</span>
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                        {count}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Years + Count + Timer */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div>
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Years ({selectedYears.length === 0 ? '2018–2026' : selectedYears.join(', ')})
              </span>
              <div className="flex flex-wrap gap-1.5">
                {YEARS.map((y) => {
                  const active = selectedYears.includes(y);
                  return (
                    <button
                      key={y}
                      type="button"
                      onClick={() => handleToggleYear(y)}
                      className={`px-2 py-1 rounded-md text-xs font-mono border transition-colors cursor-pointer ${
                        active
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {y}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label
                htmlFor="pt-count"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2"
              >
                Number of Questions (max {availablePool.length} available)
              </label>
              <input
                id="pt-count"
                type="number"
                min={1}
                max={Math.max(1, Math.min(50, availablePool.length))}
                value={Math.min(questionCount, Math.max(1, availablePool.length))}
                onChange={(e) =>
                  setQuestionCount(Math.max(1, Math.min(50, Number(e.target.value) || 1)))
                }
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 tabular-nums"
              />
              <label className="mt-2 inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={excludeLegacy}
                  onChange={(e) => setExcludeLegacy(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Exclude legacy syllabus questions
              </label>
            </div>

            <div>
              <label
                htmlFor="pt-timer"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2"
              >
                Optional Timer
              </label>
              <select
                id="pt-timer"
                value={timerMinutes}
                onChange={(e) => setTimerMinutes(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                <option value={0}>Untimed</option>
                <option value={15}>15 minutes</option>
                <option value={30}>30 minutes</option>
                <option value={45}>45 minutes</option>
                <option value={60}>60 minutes</option>
                <option value={90}>90 minutes</option>
              </select>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {availablePool.length > 0
                ? `${availablePool.length} questions in preview (up to 50).`
                : 'No authorised questions match the current selection.'}
            </p>
            <button
              type="button"
              disabled={availablePool.length === 0}
              onClick={handleStartTest}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              <Play className="w-4 h-4" />
              Start Practice Test
            </button>
          </div>
        </div>
      )}

      {/* ACTIVE RUNNER TAB */}
      {tab === 'runner' && activeTest && (
        <div className="space-y-5">
          {marking && activeTest.status === 'IN_PROGRESS' && (
            <p role="status">
              Exam over. MCQ answers are locked. Check your written work against the mark schemes and
              enter scores before saving results.
            </p>
          )}
          {/* Runner Header */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                {activeTest.title}
              </h2>
              {activeTest.status === 'COMPLETED' && (
                <p role="status" className="text-sm">
                  Ungraded:{' '}
                  {
                    activeTest.questionIds.filter(
                      (id) => activeTest.answers[id]?.isCorrect === undefined
                    ).length
                  }{' '}
                  · Excluded from score
                </p>
              )}
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {activeTest.status === 'COMPLETED'
                  ? !activeTest.scorePossible
                    ? 'No graded answers'
                    : `Completed · Score: ${activeTest.scoreEarned} / ${activeTest.scorePossible} marks (${
                        activeTest.scorePossible > 0
                          ? Math.round((activeTest.scoreEarned / activeTest.scorePossible) * 100)
                          : 0
                      }%)`
                  : `Question ${currentIdx + 1} of ${activeQuestions.length}`}
              </p>
            </div>

            <div className="flex items-center gap-3">
              <div className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-700 dark:text-slate-200 tabular-nums">
                <Clock className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                {activeTest.timedSeconds > 0
                  ? `${formatClock(Math.max(0, activeTest.timedSeconds - elapsedSeconds))} left`
                  : formatClock(elapsedSeconds)}
              </div>

              {activeTest.status !== 'COMPLETED' ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleSubmitTest}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                >
                  {submitting ? 'Grading...' : 'Finish & Grade Test'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={inExam}
                  onClick={() => setTab('builder')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Build another test
                </button>
              )}
            </div>
          </div>

          {/* Question Navigator Strip */}
          <div className="flex flex-wrap gap-1.5">
            {activeQuestions.map((q, idx) => {
              const ans = answers[q.questionId];
              const answered = Boolean(ans && (ans.selectedOption || typeof ans.selfMarks === 'number'));
              const isCurrent = idx === currentIdx;
              return (
                <button
                  key={q.questionId}
                  type="button"
                  onClick={() => setCurrentIdx(idx)}
                  className={`w-9 h-9 rounded-lg text-xs font-mono font-semibold border transition-colors cursor-pointer tabular-nums ${
                    isCurrent
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : activeTest.status === 'COMPLETED' && ans?.isCorrect === true
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : answered
                          ? 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>

          {/* Active Question Card */}
          {currentQuestion && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <p className="font-mono text-xs text-indigo-600 dark:text-indigo-400">
                    {currentQuestion.subjectCode}/{currentQuestion.component} · {currentQuestion.session}{' '}
                    {currentQuestion.year} · Question {currentQuestion.questionNumber}
                  </p>
                  <h3 className="mt-1 text-base font-semibold text-slate-900 dark:text-white">
                    {topicMap[currentQuestion.topicId]?.topicName || currentQuestion.topicId}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    {currentQuestion.questionType} · QP page {currentQuestion.qpPageNumber} ·{' '}
                    {currentQuestion.marks ||
                      (currentQuestion.questionType === 'Multiple Choice' ? 1 : 'Unknown')}{' '}
                    marks
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onOpenQuestionInViewer(
                        currentQuestion,
                        Boolean(
                          revealedIds[currentQuestion.questionId] || activeTest.status === 'COMPLETED'
                        )
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Columns className="w-3.5 h-3.5" />
                    Open Question PDF
                  </button>
                  <button
                    type="button"
                    disabled={inExam}
                    onClick={() =>
                      setRevealedIds((prev) => ({
                        ...prev,
                        [currentQuestion.questionId]: !prev[currentQuestion.questionId],
                      }))
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    {revealedIds[currentQuestion.questionId] ? (
                      <>
                        <EyeOff className="w-3.5 h-3.5" /> Hide MS
                      </>
                    ) : (
                      <>
                        <Eye className="w-3.5 h-3.5" /> Reveal MS
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Response Controls */}
              {currentQuestion.questionType === 'Multiple Choice' ? (
                <div className="space-y-3">
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Select your multiple-choice answer:
                  </p>
                  <div className="grid grid-cols-4 gap-2.5 max-w-sm">
                    {(['A', 'B', 'C', 'D'] as McqOption[]).map((opt) => {
                      const chosen = answers[currentQuestion.questionId]?.selectedOption === opt;
                      const keyOpt =
                        mcqKeysByPaperId[currentQuestion.paperId]?.[currentQuestion.questionNumber];
                      const showResult =
                        activeTest.status === 'COMPLETED' ||
                        (!inExam &&
                          (revealedIds[currentQuestion.questionId] ||
                            !!answers[currentQuestion.questionId]?.selectedOption));
                      return (
                        <button
                          key={opt}
                          type="button"
                          disabled={
                            activeTest.status === 'COMPLETED' ||
                            submitting ||
                            marking ||
                            (!!activeTest.timedSeconds && elapsed(activeTest) >= activeTest.timedSeconds)
                          }
                          onClick={() =>
                            setAnswers((prev) => ({
                              ...prev,
                              [currentQuestion.questionId]: {
                                ...prev[currentQuestion.questionId],
                                selectedOption: opt,
                                topicId: currentQuestion.topicId,
                              },
                            }))
                          }
                          className={`py-3 rounded-lg border text-sm font-mono font-bold transition-colors cursor-pointer ${
                            showResult && keyOpt === opt
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : chosen
                                ? 'border-indigo-600 bg-indigo-600 text-white'
                                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                  {(activeTest.status === 'COMPLETED' ||
                    (!inExam &&
                      (revealedIds[currentQuestion.questionId] ||
                        !!answers[currentQuestion.questionId]?.selectedOption))) && (
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {mcqKeysByPaperId[currentQuestion.paperId]?.[currentQuestion.questionNumber]
                        ? `Official Mark Scheme key: ${
                            mcqKeysByPaperId[currentQuestion.paperId][currentQuestion.questionNumber]
                          }`
                        : 'Open the split Question & Mark Scheme viewer to verify this question’s official key.'}
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {inExam
                      ? 'Record your answer on paper. You can self-mark once the exam ends.'
                      : 'Check the mark scheme and enter your score. Leave the score blank if uncertain.'}
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    {!currentQuestion.marks && !inExam && (
                      <label className="text-xs">
                        Total from mark scheme{' '}
                        <input
                          type="number"
                          min={1}
                          max={100}
                          className="border rounded p-2 w-20"
                          disabled={activeTest.status === 'COMPLETED'}
                          value={total || ''}
                          onChange={(e) => {
                            const maxMarks = Math.min(100, Math.max(0, Math.floor(+e.target.value)));
                            setAnswers((old) => ({
                              ...old,
                              [currentQuestion.questionId]: { maxMarks },
                            }));
                          }}
                        />
                      </label>
                    )}
                    <label
                      htmlFor="self-mark-input"
                      className="text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Self-marked score:
                    </label>
                    <input
                      id="self-mark-input"
                      type="number"
                      min={0}
                      max={total}
                      readOnly={inExam || !total}
                      disabled={
                        activeTest.status === 'COMPLETED' ||
                        submitting ||
                        inExam ||
                        (!marking &&
                          !!activeTest.timedSeconds &&
                          elapsed(activeTest) >= activeTest.timedSeconds)
                      }
                      value={answers[currentQuestion.questionId]?.selfMarks ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const max = total;
                        const num = raw === '' ? undefined : Math.max(0, Math.min(max, Number(raw)));
                        setAnswers((prev) => ({
                          ...prev,
                          [currentQuestion.questionId]: {
                            ...prev[currentQuestion.questionId],
                            selfMarks: num,
                            maxMarks: max,
                            topicId: currentQuestion.topicId,
                          },
                        }));
                      }}
                      className="w-24 px-3 py-1.5 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 tabular-nums"
                    />
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      / {total || 'unknown'} marks
                    </span>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={currentIdx === 0}
                  onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
                >
                  Previous Question
                </button>
                <button
                  type="button"
                  disabled={currentIdx >= activeQuestions.length - 1}
                  onClick={() => setCurrentIdx((i) => Math.min(activeQuestions.length - 1, i + 1))}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
                >
                  Next Question
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* HISTORY TAB */}
      {tab === 'history' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {savedTests.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <History className="w-7 h-7 text-slate-400 mx-auto" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                No completed practice tests yet
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Build a custom practice test to start recording genuine timed scores and topic mastery
                analytics.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {savedTests.map((t) => {
                const pct =
                  t.scorePossible > 0 ? Math.round((t.scoreEarned / t.scorePossible) * 100) : 0;
                return (
                  <div
                    key={t.testId}
                    className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs text-indigo-600 dark:text-indigo-400">
                          {t.subjectCode}
                        </span>
                        <span className="text-sm font-semibold text-slate-900 dark:text-white">
                          {t.title}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        {t.status === 'COMPLETED' ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                            <CheckCircle2 className="w-3 h-3" />{' '}
                            {t.scorePossible
                              ? t.scoreEarned + '/' + t.scorePossible + ' marks (' + pct + '%)'
                              : 'Ungraded'}
                          </span>
                        ) : (
                          'In progress'
                        )}{' '}
                        · {t.totalQuestions} questions · {new Date(t.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleOpenSavedTest(t)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                    >
                      <ClipboardCheck className="w-3.5 h-3.5" />
                      {t.status === 'COMPLETED' ? 'Review Results' : 'Resume'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
