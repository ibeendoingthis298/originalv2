import React, { useMemo, useState } from 'react';
import { ArrowRight, Check, GraduationCap } from 'lucide-react';
import { getSubjectsForQualification, QUALIFICATIONS } from '../data/syllabus';
import type { QualificationCode, SubjectMeta } from '../types/vault';

interface OnboardingModalProps {
  open: boolean;
  allSubjects: SubjectMeta[];
  initialQualification?: QualificationCode | 'UNSET';
  initialSubjects?: string[];
  onComplete: (qualification: QualificationCode, selectedSubjects: string[]) => Promise<void>;
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  open,
  allSubjects,
  initialQualification,
  initialSubjects = [],
  onComplete,
}) => {
  const [qualification, setQualification] = useState<QualificationCode>(
    initialQualification && initialQualification !== 'UNSET' ? initialQualification : 'A_LEVEL'
  );
  const [selected, setSelected] = useState<string[]>(initialSubjects);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const availableSubjects = useMemo(
    () => getSubjectsForQualification(qualification, allSubjects),
    [qualification, allSubjects]
  );

  if (!open) return null;

  const toggleSubject = (code: string) => {
    setSelected((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const handleQualificationChange = (q: QualificationCode) => {
    setQualification(q);
    const validCodes = new Set(getSubjectsForQualification(q, allSubjects).map((s) => s.code));
    setSelected((prev) => prev.filter((c) => validCodes.has(c)));
  };

  const handleSave = async () => {
    if (selected.length === 0) {
      setError('Select at least one subject to personalise your dashboard.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onComplete(qualification, selected);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save your study preferences.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-6 py-5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <GraduationCap className="w-5 h-5" />
          </div>
          <div>
            <h2
              id="onboarding-title"
              className="text-lg font-semibold text-slate-900 dark:text-slate-100"
            >
              Personalise your Cambridge study workspace
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Saved permanently to your account. You can update your qualification or subjects anytime in My Subjects.
            </p>
          </div>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3">
              1. Select your qualification
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {QUALIFICATIONS.map((q) => {
                const active = qualification === q.code;
                return (
                  <button
                    key={q.code}
                    type="button"
                    onClick={() => handleQualificationChange(q.code)}
                    className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
                      active
                        ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40 dark:border-indigo-400'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {q.label}
                      </span>
                      {active && <Check className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {q.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                2. Select your subjects ({selected.length} chosen)
              </p>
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
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {availableSubjects.map((subj) => {
                const checked = selected.includes(subj.code);
                return (
                  <button
                    key={subj.code}
                    type="button"
                    onClick={() => toggleSubject(subj.code)}
                    className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
                      checked
                        ? 'border-indigo-600 bg-indigo-50/60 dark:bg-indigo-950/40 dark:border-indigo-400'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {subj.name}
                      </span>
                      <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        {subj.code}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-1">
                      {subj.levelBreakdown}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-900/80">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Your dashboard and filters will open directly to these subjects.
          </span>
          <button
            type="button"
            disabled={saving || selected.length === 0}
            onClick={handleSave}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-medium transition-colors cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save & open dashboard'}
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
