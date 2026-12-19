import React, { useState } from 'react';
import { CheckCircle2, Flag, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { createQuestionReport } from '../services/firestoreData';
import type { QuestionReportRecord } from '../types/vault';

interface ReportIssueModalProps {
  open: boolean;
  resourceId: string;
  resourceType: QuestionReportRecord['resourceType'];
  resourceLabel: string;
  onClose: () => void;
  onRequestSignIn: () => void;
}

const CATEGORIES: Array<{ value: QuestionReportRecord['category']; label: string }> = [
  { value: 'WRONG_TOPIC', label: 'Incorrect syllabus topic or subtopic' },
  { value: 'WRONG_MARK_SCHEME', label: 'Wrong or mismatched mark scheme' },
  { value: 'MISSING_DIAGRAM', label: 'Clipped or missing diagram / table' },
  { value: 'BROKEN_FILE', label: 'PDF fails to load or wrong document' },
  { value: 'COPYRIGHT_CONCERN', label: 'Copyright or publication rights concern' },
  { value: 'OTHER', label: 'Other platform issue' },
];

export const ReportIssueModal: React.FC<ReportIssueModalProps> = ({
  open,
  resourceId,
  resourceType,
  resourceLabel,
  onClose,
  onRequestSignIn,
}) => {
  const { user, emailVerified } = useAuth();
  const [category, setCategory] = useState<QuestionReportRecord['category']>('WRONG_TOPIC');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !emailVerified) {
      onRequestSignIn();
      return;
    }
    if (description.trim().length < 5) {
      setError('Please describe the issue in at least a few words.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await createQuestionReport({
        reporterUid: user.uid,
        reporterEmail: user.email || 'student@syllabex.app',
        resourceId: resourceId || 'platform',
        resourceType,
        category,
        description,
      });
      setSubmitted(true);
      setDescription('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit issue report.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/55 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-issue-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Flag className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <h2
              id="report-issue-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Report an Issue
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              setSubmitted(false);
              onClose();
            }}
            aria-label="Close report modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5">
          {submitted ? (
            <div className="py-4 text-center space-y-3">
              <CheckCircle2 className="w-8 h-8 text-emerald-600 dark:text-emerald-400 mx-auto" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Report logged for administrator review
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Thank you for helping keep Syllabex accurate. Our review team will verify {resourceLabel}.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSubmitted(false);
                  onClose();
                }}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium cursor-pointer"
              >
                Done
              </button>
            </div>
          ) : !user || !emailVerified ? (
            <div className="space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Sign in with a verified student account to report classification, diagram, mark scheme, or rights concerns so we can track and resolve them.
              </p>
              <button
                type="button"
                onClick={onRequestSignIn}
                className="w-full py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium cursor-pointer"
              >
                Sign in to submit report
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Resource:{' '}
                <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                  {resourceLabel}
                </span>
              </div>

              {error && (
                <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Issue category
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as QuestionReportRecord['category'])}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Details
                </label>
                <textarea
                  rows={4}
                  required
                  minLength={5}
                  maxLength={1000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe the incorrect topic tag, mark scheme page mismatch, or diagram issue..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                >
                  {submitting ? 'Submitting...' : 'Submit Report'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
