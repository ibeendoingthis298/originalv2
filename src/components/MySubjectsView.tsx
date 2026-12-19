import React, { useEffect, useMemo, useState } from 'react';
import { Check, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { getSubjectsForQualification, QUALIFICATIONS } from '../data/syllabus';
import type { QualificationCode, SubjectMeta } from '../types/vault';

interface MySubjectsViewProps {
  allSubjects: SubjectMeta[];
  paperCountsBySubject: Record<string, number>;
  questionCountsBySubject: Record<string, number>;
  onOpenAuth: (mode: 'login' | 'register') => void;
}

export const MySubjectsView: React.FC<MySubjectsViewProps> = ({
  allSubjects,
  paperCountsBySubject,
  questionCountsBySubject,
  onOpenAuth,
}) => {
  const { user, profile, emailVerified, savePreferences } = useAuth();
  const [qualification, setQualification] = useState<QualificationCode>(
    profile?.qualification && profile.qualification !== 'UNSET'
      ? profile.qualification
      : 'A_LEVEL'
  );
  const [selected, setSelected] = useState<string[]>(profile?.selectedSubjects || []);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (profile?.qualification && profile.qualification !== 'UNSET') {
      setQualification(profile.qualification);
    }
    if (profile?.selectedSubjects) {
      setSelected(profile.selectedSubjects);
    }
  }, [profile]);

  const availableSubjects = useMemo(
    () => getSubjectsForQualification(qualification, allSubjects),
    [qualification, allSubjects]
  );

  const handleQualificationSelect = (nextQ: QualificationCode) => {
    setQualification(nextQ);
    setSavedNotice(null);
    const valid = new Set(getSubjectsForQualification(nextQ, allSubjects).map((s) => s.code));
    setSelected((prev) => prev.filter((c) => valid.has(c)));
  };

  const toggleSubject = (code: string) => {
    setSavedNotice(null);
    setSelected((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const handleSave = async () => {
    if (!user || !emailVerified) {
      onOpenAuth('login');
      return;
    }
    if (selected.length === 0) {
      setError('Select at least one subject to save your study profile.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await savePreferences({
        qualification,
        selectedSubjects: selected,
        onboardingCompleted: true,
      });
      setSavedNotice('Qualification and subjects saved permanently to your account.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save preferences.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          My Subjects
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Choose your Cambridge qualification and the subjects you are revising. Changes update your dashboard and default filters immediately.
        </p>
      </div>

      {!user && (
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Sign in with a verified student account to save your qualification and subjects across sessions.
          </p>
          <button
            type="button"
            onClick={() => onOpenAuth('login')}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shrink-0 cursor-pointer"
          >
            Sign in
          </button>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {savedNotice && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{savedNotice}</span>
        </div>
      )}

      {/* Qualification Selector */}
      <section className="space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          1. Qualification Pathway
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {QUALIFICATIONS.map((q) => {
            const active = qualification === q.code;
            return (
              <button
                key={q.code}
                type="button"
                onClick={() => handleQualificationSelect(q.code)}
                className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                  active
                    ? 'border-indigo-600 bg-indigo-50/60 dark:bg-indigo-950/40 dark:border-indigo-400'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-900 dark:text-white">
                    {q.label}
                  </span>
                  {active && <Check className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  {q.description}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Subject Multi-Select */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            2. Subjects ({selected.length} selected)
          </h2>
          <button
            type="button"
            onClick={() =>
              setSelected(
                selected.length === availableSubjects.length
                  ? []
                  : availableSubjects.map((s) => s.code)
              )
            }
            className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
          >
            {selected.length === availableSubjects.length ? 'Clear all' : 'Select all'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {availableSubjects.map((subj) => {
            const checked = selected.includes(subj.code);
            const pCount = paperCountsBySubject[subj.code] || 0;
            const qCount = questionCountsBySubject[subj.code] || 0;
            return (
              <button
                key={subj.code}
                type="button"
                onClick={() => toggleSubject(subj.code)}
                className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                  checked
                    ? 'border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/35 dark:border-indigo-400'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900 dark:text-white">
                    {subj.name}
                  </span>
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                    {subj.code}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {subj.levelBreakdown}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-2 tabular-nums">
                  {pCount > 0
                    ? `${pCount.toLocaleString()} papers · ${qCount.toLocaleString()} indexed questions`
                    : 'No papers uploaded yet for this syllabus'}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      <div className="flex justify-end pt-2">
        <button
          type="button"
          disabled={saving || selected.length === 0}
          onClick={handleSave}
          className="px-5 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors cursor-pointer"
        >
          {saving ? 'Saving...' : 'Save study preferences'}
        </button>
      </div>
    </div>
  );
};
