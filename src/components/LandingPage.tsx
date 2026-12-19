import React from 'react';
import { ArrowRight, BookOpen, Moon, Sun } from 'lucide-react';
import { QUALIFICATIONS } from '../data/syllabus';
import type { LegalPageId } from './LegalPages';

interface LandingPageProps {
  go: (v: 'yearly' | 'topical' | 'practice', q?: import('../types/vault').QualificationCode) => void;
  search: (v: string) => void;
  results: { label: string; action: () => void }[];
  loading: boolean;
  preview: () => void;
  counts: Record<string, number>;
  totalPapers?: number;
  totalQuestions?: number;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onOpenAuth: (mode: 'login' | 'register') => void;

  onOpenLegal: (page: LegalPageId) => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({
  totalPapers,
  go,
  search,
  results,
  loading,
  preview,
  counts,
  totalQuestions,
  darkMode,
  onToggleDarkMode,
  onOpenAuth,

  onOpenLegal,
}) => {
  const [term, setTerm] = React.useState('');
  return (
    <div className="min-h-screen bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-30 bg-white/90 dark:bg-slate-950/90 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center font-bold text-sm tracking-tight">
              S
            </div>
            <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
              Syllabex
            </span>
            <span className="hidden sm:inline text-xs text-slate-400 dark:text-slate-500">
              · Cambridge Revision Platform
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={onToggleDarkMode}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white transition-colors cursor-pointer"
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('register')}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium transition-colors cursor-pointer"
            >
              Get started
            </button>
          </div>
        </div>
      </header>

      {/* Hero */}
      <main className="flex-1">
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-14 pb-14 sm:pt-20 sm:pb-18">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-7">
              <p className="text-xs font-semibold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
                Cambridge O Level · IGCSE · AS Level · A Level
              </p>
              <h1 className="mt-4 text-4xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.1]">
                What will you practise today?
              </h1>
              <p className="mt-4 text-slate-600 dark:text-slate-300">
                Choose a topic, try a paper or revisit questions you missed.
              </p>
              <div className="relative mt-6">
                <input
                  aria-label="Search archive"
                  type="search"
                  className="w-full py-4 px-5 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 focus:outline-indigo-500"
                  placeholder="Search Physics, 9702, Kinematics or a paper…"
                  value={term}
                  onChange={(e) => {
                    setTerm(e.target.value);
                    search(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') results[0]?.action();
                    if (e.key === 'Escape') {
                      setTerm('');
                      search('');
                    }
                  }}
                />
                {term.trim() && (
                  <div className="absolute z-20 w-full bg-white dark:bg-slate-900 p-2 shadow-xl rounded-xl">
                    {results.map((r) => (
                      <button
                        key={r.label}
                        onClick={r.action}
                        className="block w-full p-2 text-left hover:text-indigo-500"
                      >
                        {r.label}
                      </button>
                    ))}
                    {!results.length && (loading ? 'Searching…' : 'No matches. Try a syllabus code.')}
                  </div>
                )}
              </div>
              <div className="mt-5 flex gap-2 flex-wrap">
                {(['topical', 'yearly', 'practice'] as const).map((v, i) => (
                  <button
                    key={v}
                    className={
                      'rounded-lg px-4 py-3 font-semibold text-sm cursor-pointer ' +
                      (i ? 'border border-slate-300' : 'bg-indigo-600 text-white')
                    }
                    onClick={() => go(v)}
                  >
                    {['Topical Questions', 'Yearly Papers', 'Create a Test'][i]}
                  </button>
                ))}
              </div>
            </div>

            <aside className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 p-6 space-y-5">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Archive Overview
                </span>
                <span className="font-mono text-xs text-indigo-600 dark:text-indigo-400">2018–2026</span>
              </div>
              <dl className="divide-y divide-slate-200/80 dark:divide-slate-800 text-sm">
                <div className="py-3 flex items-baseline justify-between gap-4">
                  <dt className="text-slate-600 dark:text-slate-400">Indexed yearly papers</dt>
                  <dd className="font-mono text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                    {totalPapers?.toLocaleString() ?? '…'}
                  </dd>
                </div>
                <div className="py-3 flex items-baseline justify-between gap-4">
                  <dt className="text-slate-600 dark:text-slate-400">Topical questions mapped</dt>
                  <dd className="font-mono text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                    {totalQuestions?.toLocaleString() ?? '…'}
                  </dd>
                </div>
                <div className="py-3 flex items-baseline justify-between gap-4">
                  <dt className="text-slate-600 dark:text-slate-400">Qualification pathways</dt>
                  <dd className="font-mono text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                    4
                  </dd>
                </div>
              </dl>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed pt-1">
                <button
                  className="font-bold text-sm text-indigo-600 dark:text-indigo-300"
                  onClick={preview}
                >
                  Try the split-screen viewer →
                </button>
              </p>
            </aside>
          </div>
        </section>

        {/* Qualification Pathways */}
        <section className="bg-slate-50 dark:bg-slate-900/50 border-y border-slate-200/80 dark:border-slate-800 py-14">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <h2 className="text-xl font-semibold text-slate-900 dark:text-white tracking-tight">
              Built for every stage of Cambridge study
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Choose your qualification to see available papers.
            </p>

            <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {QUALIFICATIONS.map((q) => (
                <div
                  key={q.code}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between"
                >
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{q.label}</h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
                      {q.description}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => go('yearly', q.code)}
                    className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                  >
                    {counts[q.code] === undefined
                      ? 'Explore papers'
                      : counts[q.code]
                        ? counts[q.code] + ' papers'
                        : 'No papers yet'}{' '}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* Footer with legal links & independence disclaimer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 py-8">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <BookOpen className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <span>Syllabex</span>
            </div>
            <nav className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600 dark:text-slate-400">
              <button
                type="button"
                onClick={() => onOpenLegal('privacy')}
                className="hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
              >
                Privacy Policy
              </button>
              <button
                type="button"
                onClick={() => onOpenLegal('terms')}
                className="hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
              >
                Terms of Use
              </button>
              <button
                type="button"
                onClick={() => onOpenLegal('copyright')}
                className="hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
              >
                Copyright Policy
              </button>
              <button
                type="button"
                onClick={() => onOpenLegal('contact')}
                className="hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
              >
                Contact
              </button>
              <button
                type="button"
                onClick={() => onOpenLegal('report')}
                className="hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
              >
                Report an Issue
              </button>
            </nav>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            Syllabex is an independent educational revision platform and is not affiliated with, endorsed
            by, or officially connected to Cambridge University Press &amp; Assessment or Cambridge
            Assessment International Education.
          </p>
        </div>
      </footer>
    </div>
  );
};
