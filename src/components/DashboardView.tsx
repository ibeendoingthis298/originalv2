import React, { useMemo } from 'react';
import {
  ArrowRight,
  BookOpen,
  ClipboardCheck,
  FileText,
  Layers,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { QUALIFICATION_MAP } from '../data/syllabus';
import type {
  BookmarkRecord,
  PracticeTestRecord,
  QuestionAttemptRecord,
  SubjectMeta,
  TopicalQuestion,
  YearlyPaper,
} from '../types/vault';
import type { WorkspaceView } from './AppShell';

interface DashboardViewProps {
  subjects: SubjectMeta[];
  papers: YearlyPaper[];
  questions: TopicalQuestion[];
  bookmarks: BookmarkRecord[];
  attempts: Record<string, QuestionAttemptRecord>;
  practiceTests: PracticeTestRecord[];
  onNavigate: (view: WorkspaceView) => void;
  onOpenSubjectYearly: (subjectCode: string) => void;
  onOpenSubjectTopical: (subjectCode: string) => void;
  onOpenAuth: (mode: 'login' | 'register') => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  subjects,
  papers,
  questions,
  bookmarks,
  attempts,
  practiceTests,
  onNavigate,
  onOpenSubjectYearly,
  onOpenSubjectTopical,
  onOpenAuth,
}) => {
  const { user, profile } = useAuth();

  const mySubjects = useMemo(() => {
    if (profile?.selectedSubjects && profile.selectedSubjects.length > 0) {
      const selectedSet = new Set(profile.selectedSubjects);
      const filtered = subjects.filter((s) => selectedSet.has(s.code));
      if (filtered.length > 0) return filtered;
    }
    // Guest or unselected default: show the 4 subjects with active 2018-2026 archives first
    return subjects.filter((s) => ['9709', '9700', '9702', '9701'].includes(s.code));
  }, [profile, subjects]);

  const countsBySubject = useMemo(() => {
    const paperCounts: Record<string, number> = {};
    const questionCounts: Record<string, number> = {};
    papers.forEach((p) => {
      if (p.publicationStatus === 'RESTRICTED') return;
      paperCounts[p.subjectCode] = (paperCounts[p.subjectCode] || 0) + 1;
    });
    questions.forEach((q) => {
      if (q.publicationStatus === 'RESTRICTED') return;
      questionCounts[q.subjectCode] = (questionCounts[q.subjectCode] || 0) + 1;
    });
    return { paperCounts, questionCounts };
  }, [papers, questions]);

  const attemptValues = Object.values(attempts);
  const completedQuestionsCount = attemptValues.filter((a) => a.status === 'COMPLETED').length;
  const completedTestsCount = practiceTests.filter((t) => t.status === 'COMPLETED').length;

  const qualificationLabel =
    profile?.qualification && profile.qualification !== 'UNSET'
      ? QUALIFICATION_MAP[profile.qualification]?.label
      : 'All Cambridge Qualifications';

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
            {qualificationLabel}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {user
              ? `Welcome back, ${profile?.displayName || user.displayName || 'Student'}`
              : 'Cambridge Revision Workspace'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {user
              ? 'Your dashboard is personalised to your selected qualification and subjects.'
              : 'Browse 2018–2026 past papers and topical questions freely, or sign in to personalise subjects and track progress.'}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {!user ? (
            <button
              type="button"
              onClick={() => onOpenAuth('register')}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              Sign in to save progress
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('subjects')}
              className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
            >
              Edit subjects
            </button>
          )}
        </div>
      </div>

      {/* Real Study Metrics (Zero fabricated numbers) */}
      <section aria-label="Study summary" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Attempted questions</p>
          <p className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {attemptValues.length}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {completedQuestionsCount} marked completed
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Practice tests finished</p>
          <p className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {completedTestsCount}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {practiceTests.length} total sessions
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Saved bookmarks</p>
          <p className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {bookmarks.length}
          </p>
          <button
            type="button"
            onClick={() => onNavigate('bookmarks')}
            className="mt-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
          >
            View bookmarks
          </button>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Indexed question bank</p>
          <p className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {questions.filter((q) => q.publicationStatus !== 'RESTRICTED').length.toLocaleString()}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            Across {papers.filter((p) => p.publicationStatus !== 'RESTRICTED').length.toLocaleString()} yearly papers
          </p>
        </div>
      </section>

      {/* Personalised Subjects */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            {profile?.selectedSubjects?.length ? 'My Subjects' : 'Featured Archived Subjects'}
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('subjects')}
            className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
          >
            Manage subjects
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {mySubjects.map((subj) => {
            const pCount = countsBySubject.paperCounts[subj.code] || 0;
            const qCount = countsBySubject.questionCounts[subj.code] || 0;
            return (
              <div
                key={subj.code}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                      {subj.name}
                    </h3>
                    <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                      {subj.code}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {subj.levelBreakdown}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-3 tabular-nums">
                    {pCount > 0 ? (
                      <>
                        {pCount.toLocaleString()} yearly papers · {qCount.toLocaleString()} topical questions
                      </>
                    ) : (
                      'Syllabus configured · awaiting authorised paper uploads'
                    )}
                  </p>
                </div>

                <div className="flex items-center gap-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => onOpenSubjectYearly(subj.code)}
                    className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                  >
                    Yearly papers <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenSubjectTopical(subj.code)}
                    className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                  >
                    Topical questions <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Quick Study Actions */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('yearly')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-700 rounded-xl p-5 transition-colors cursor-pointer"
        >
          <FileText className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
          <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
            Yearly Past Papers
          </h3>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Open matched Question Papers, Mark Schemes, Inserts, Examiner Reports, and Grade Thresholds from 2018 to 2026.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('topical')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-700 rounded-xl p-5 transition-colors cursor-pointer"
        >
          <Layers className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
          <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
            Topical Past Papers
          </h3>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Query pre-indexed questions by official syllabus topic, subtopic, year, variant, and syllabus relevance.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('practice')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-700 rounded-xl p-5 transition-colors cursor-pointer"
        >
          <ClipboardCheck className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
          <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
            Build Practice Test
          </h3>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Assemble a custom timed revision test across multiple topics with automatic MCQ marking and self-marking.
          </p>
        </button>
      </section>
    </div>
  );
};
