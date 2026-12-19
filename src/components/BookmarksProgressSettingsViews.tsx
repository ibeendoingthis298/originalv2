import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookMarked,
  CheckCircle2,
  Columns,
  Mail,
  Moon,
  RefreshCw,
  Sun,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { QUALIFICATION_MAP } from '../data/syllabus';
import type {
  BookmarkRecord,
  PracticeTestRecord,
  QuestionAttemptRecord,
  SubjectMeta,
  SyllabusTopic,
  TopicalQuestion,
  YearlyPaper,
} from '../types/vault';
import { computeTopicMasteryMetrics } from '../utils/practiceEngine';
import type { WorkspaceView } from './AppShell';

// ============================================================================
// BookmarksView
// ============================================================================

interface BookmarksViewProps {
  bookmarks: BookmarkRecord[];
  papersById: Record<string, YearlyPaper>;
  questionsById: Record<string, TopicalQuestion>;
  onOpenPaper: (paper: YearlyPaper) => void;
  onOpenQuestion: (q: TopicalQuestion) => void;
  onRemoveBookmark: (itemId: string) => void;
  onOpenAuth: (mode: 'login' | 'register') => void;
}

export const BookmarksView: React.FC<BookmarksViewProps> = ({
  bookmarks,
  papersById,
  questionsById,
  onOpenPaper,
  onOpenQuestion,
  onRemoveBookmark,
  onOpenAuth,
}) => {
  const { user } = useAuth();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Bookmarks
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Saved yearly papers and topical questions synced to your student account.
        </p>
      </div>

      {!user && (
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Sign in to save bookmarks permanently across devices.
          </p>
          <button
            type="button"
            onClick={() => onOpenAuth('login')}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
          >
            Sign in
          </button>
        </div>
      )}

      {bookmarks.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
          <BookMarked className="w-7 h-7 text-slate-400 mx-auto" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            No bookmarks saved yet
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Click the bookmark icon on any yearly past paper, topical question, or inside the split-screen viewer to save it here for quick revision.
          </p>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          {bookmarks.map((bm) => {
            const paper = bm.itemType === 'PAPER' ? papersById[bm.itemId] : null;
            const question = bm.itemType === 'QUESTION' ? questionsById[bm.itemId] : null;
            return (
              <div
                key={bm.itemId}
                className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-indigo-600 dark:text-indigo-400">
                      {bm.subjectCode}
                    </span>
                    <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {bm.title}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {bm.itemType === 'PAPER' ? 'Yearly Paper' : 'Topical Question'} · {bm.meta}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {(paper || question) && (
                    <button
                      type="button"
                      onClick={() => {
                        if (paper) onOpenPaper(paper);
                        else if (question) onOpenQuestion(question);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium cursor-pointer"
                    >
                      <Columns className="w-3.5 h-3.5" />
                      Open
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onRemoveBookmark(bm.itemId)}
                    aria-label={`Remove bookmark ${bm.title}`}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

// ============================================================================
// ProgressView
// ============================================================================

interface ProgressViewProps {
  subjects: SubjectMeta[];
  topics: SyllabusTopic[];
  attempts: Record<string, QuestionAttemptRecord>;
  practiceTests: PracticeTestRecord[];
  questionsById: Record<string, TopicalQuestion>;
  onPracticeTopic: (subjectCode: string, topicId: string) => void;
  onNavigate: (view: WorkspaceView) => void;
}

export const ProgressView: React.FC<ProgressViewProps> = ({
  subjects,
  topics,
  attempts,
  practiceTests,
  questionsById,
  onPracticeTopic,
  onNavigate,
}) => {
  const { profile } = useAuth();
  const [selectedSubject, setSelectedSubject] = useState<string>(
    profile?.selectedSubjects?.[0] || 'ALL'
  );

  const metrics = useMemo(() => {
    const filteredTopics =
      selectedSubject === 'ALL'
        ? topics
        : topics.filter((t) => t.subjectCode === selectedSubject);
    return computeTopicMasteryMetrics(filteredTopics, attempts, practiceTests, questionsById);
  }, [topics, selectedSubject, attempts, practiceTests, questionsById]);

  const activeMetrics = useMemo(
    () => metrics.filter((m) => m.attemptedCount > 0),
    [metrics]
  );

  const weakTopics = useMemo(
    () =>
      activeMetrics
        .filter((m) => m.status === 'NEEDS_FOCUS')
        .sort((a, b) => (a.accuracyPct ?? 0) - (b.accuracyPct ?? 0)),
    [activeMetrics]
  );

  const attemptCount = Object.keys(attempts).length;
  const completedCount = Object.values(attempts).filter((a) => a.status === 'COMPLETED').length;
  const completedTests = practiceTests.filter((t) => t.status === 'COMPLETED');

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            My Progress
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Topic-level completion and accuracy calculated strictly from your real completed questions and practice tests.
          </p>
        </div>

        <select
          aria-label="Filter progress by subject"
          value={selectedSubject}
          onChange={(e) => setSelectedSubject(e.target.value)}
          className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shrink-0"
        >
          <option value="ALL">All Subjects</option>
          {subjects.map((s) => (
            <option key={s.code} value={s.code}>
              {s.code} · {s.name}
            </option>
          ))}
        </select>
      </div>

      {/* Honest Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Questions attempted</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {attemptCount}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {completedCount} completed
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Practice tests graded</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {completedTests.length}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {activeMetrics.length} topics practised
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Topics needing focus (&lt;55%)</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {weakTopics.length}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Updated automatically after each graded attempt
          </p>
        </div>
      </div>

      {activeMetrics.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
          <BarChart3 className="w-7 h-7 text-slate-400 mx-auto" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            No study activity recorded yet
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Syllabex never displays simulated analytics. Mark topical questions as attempted/completed or finish a Practice Test to see your real topic mastery and weak-area recommendations here.
          </p>
          <div className="flex justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => onNavigate('topical')}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
            >
              Browse Topical Questions
            </button>
            <button
              type="button"
              onClick={() => onNavigate('practice')}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Start Practice Test
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {weakTopics.length > 0 && (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Priority Topics to Review
              </h2>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {weakTopics.map((m) => (
                  <div
                    key={m.topicId}
                    className="py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <span className="font-mono text-indigo-600 dark:text-indigo-400 mr-2">
                        {m.subjectCode}
                      </span>
                      <span className="font-medium text-slate-900 dark:text-white">
                        {m.topicName}
                      </span>
                      <span className="ml-2 text-rose-600 dark:text-rose-400 font-semibold tabular-nums">
                        {m.accuracyPct}% accuracy ({m.marksEarned}/{m.marksPossible} marks)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onPracticeTopic(m.subjectCode, m.topicId)}
                      className="text-indigo-600 dark:text-indigo-400 font-semibold hover:underline shrink-0 cursor-pointer"
                    >
                      Practise topic
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Topic-Level Breakdown
              </h2>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {activeMetrics.map((m) => (
                <div
                  key={m.topicId}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                      <span className="font-mono text-xs text-slate-400 mr-2">
                        {m.subjectCode}
                      </span>
                      {m.topicName}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                      {m.attemptedCount} attempted · {m.completedCount} completed
                      {m.accuracyPct !== null ? ` · ${m.accuracyPct}% accuracy` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <div className="w-28 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          m.status === 'STRONG'
                            ? 'bg-emerald-500'
                            : m.status === 'NEEDS_FOCUS'
                            ? 'bg-rose-500'
                            : 'bg-indigo-500'
                        }`}
                        style={{
                          width: `${m.accuracyPct !== null ? m.accuracyPct : Math.min(100, m.completedCount * 20)}%`,
                        }}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => onPracticeTopic(m.subjectCode, m.topicId)}
                      className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                    >
                      Revise
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// SettingsView
// ============================================================================

interface SettingsViewProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onNavigate: (view: WorkspaceView) => void;
  onOpenAuth: (mode: 'login' | 'register') => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  darkMode,
  onToggleDarkMode,
  onNavigate,
  onOpenAuth,
}) => {
  const {
    user,
    profile,
    emailVerified,
    savePreferences,
    sendVerificationEmail,
    refreshUserState,
    deleteAccountAndData,
    logout,
  } = useAuth();

  const [displayName, setDisplayName] = useState(profile?.displayName || user?.displayName || '');
  const [savingName, setSavingName] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmDeleteText, setConfirmDeleteText] = useState('');
  const [deleting, setDeleting] = useState(false);

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !emailVerified) return;
    setSavingName(true);
    setError(null);
    setNotice(null);
    try {
      await savePreferences({ displayName: displayName.trim() });
      setNotice('Display name updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save display name.');
    } finally {
      setSavingName(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (confirmDeleteText.trim().toUpperCase() !== 'DELETE') return;
    setDeleting(true);
    setError(null);
    try {
      await deleteAccountAndData();
      setConfirmDeleteOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete account.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Settings
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Manage your appearance, student profile, email verification, and account data privacy.
        </p>
      </div>

      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Appearance */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Appearance</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Switch between the academic light canvas and dark study mode.
          </p>
        </div>
        <button
          type="button"
          onClick={onToggleDarkMode}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
        >
          {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          {darkMode ? 'Light mode' : 'Dark mode'}
        </button>
      </section>

      {/* Account & Profile */}
      {!user ? (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Student Account</h2>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            You are currently browsing as a guest. Sign in to sync preferences, bookmarks, and practice test scores.
          </p>
          <button
            type="button"
            onClick={() => onOpenAuth('login')}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
          >
            Sign in / Create account
          </button>
        </section>
      ) : (
        <>
          {!emailVerified && (
            <section className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
                <Mail className="w-4 h-4" />
                <span>Verify your email address</span>
              </div>
              <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                Verify {user.email} to unlock permanent cloud sync for your qualification, subjects, bookmarks, and practice tests.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    await refreshUserState();
                    setNotice('Checked verification status.');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh status
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await sendVerificationEmail();
                    setNotice('Verification email sent.');
                  }}
                  className="px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-xs font-medium text-amber-900 dark:text-amber-200 cursor-pointer"
                >
                  Resend verification email
                </button>
              </div>
            </section>
          )}

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Profile</h2>
            <form onSubmit={handleSaveName} className="space-y-3">
              <div>
                <label
                  htmlFor="settings-name"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Display name
                </label>
                <input
                  id="settings-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  maxLength={100}
                  className="w-full max-w-sm px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Email: <span className="font-mono text-slate-700 dark:text-slate-200">{user.email}</span>
                {profile?.qualification && profile.qualification !== 'UNSET' && (
                  <>
                    {' · '}Qualification:{' '}
                    <span className="text-slate-700 dark:text-slate-200">
                      {QUALIFICATION_MAP[profile.qualification]?.label}
                    </span>
                  </>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="submit"
                  disabled={savingName || !emailVerified}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  {savingName ? 'Saving...' : 'Save profile'}
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('subjects')}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Change qualification &amp; subjects
                </button>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Sign out
                </button>
              </div>
            </form>
          </section>

          {/* Privacy & Account Deletion (Minor-Safe Data Minimisation) */}
          <section className="bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900/70 rounded-xl p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-rose-700 dark:text-rose-400">
              <AlertTriangle className="w-4 h-4" />
              <span>Delete Account &amp; Personal Data</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Permanently deletes your Syllabex account, profile preferences, saved bookmarks, question attempts, and practice test history. This action cannot be undone.
            </p>

            {!confirmDeleteOpen ? (
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(true)}
                className="px-4 py-2 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold cursor-pointer"
              >
                Delete my account and data
              </button>
            ) : (
              <div className="space-y-3 pt-2 border-t border-rose-100 dark:border-rose-900/50">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Type <span className="font-mono font-bold">DELETE</span> to permanently erase your account:
                </p>
                <input
                  type="text"
                  value={confirmDeleteText}
                  onChange={(e) => setConfirmDeleteText(e.target.value)}
                  placeholder="Type DELETE"
                  className="w-full max-w-xs px-3 py-1.5 text-sm font-mono rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={deleting || confirmDeleteText.trim().toUpperCase() !== 'DELETE'}
                    onClick={handleDeleteAccount}
                    className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                  >
                    {deleting ? 'Deleting...' : 'Confirm permanent deletion'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDeleteOpen(false);
                      setConfirmDeleteText('');
                    }}
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};
