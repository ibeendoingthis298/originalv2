import React, { useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  BookMarked,
  BookOpen,
  ChevronRight,
  ClipboardCheck,
  FileText,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Search,
  Settings,
  Shield,
  Sun,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { QUALIFICATION_MAP } from '../data/syllabus';
import type { SubjectMeta, SyllabusTopic, TopicalQuestion, YearlyPaper } from '../types/vault';
import type { LegalPageId } from './LegalPages';

export type WorkspaceView =
  | 'dashboard'
  | 'subjects'
  | 'yearly'
  | 'topical'
  | 'practice'
  | 'bookmarks'
  | 'mistakes'
  | 'planner'
  | 'progress'
  | 'settings'
  | 'admin'
  | 'legal';

interface AppShellProps {
  activeView: WorkspaceView;
  breadcrumbs: Array<{ label: string; onClick?: () => void }>;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onNavigate: (view: WorkspaceView) => void;
  onOpenAuth: (mode: 'login' | 'register') => void;
  onOpenLegal: (page: LegalPageId) => void;
  onGoLanding: () => void;
  subjects: SubjectMeta[];
  topics: SyllabusTopic[];
  papers: YearlyPaper[];
  questions: TopicalQuestion[];
  onSelectSearchSubject: (subjectCode: string) => void;
  onSelectSearchTopic: (subjectCode: string, topicId: string) => void;
  onSelectSearchPaper: (paper: YearlyPaper) => void;
  onSelectSearchQuestion: (question: TopicalQuestion) => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeView,
  breadcrumbs,
  darkMode,
  onToggleDarkMode,
  onNavigate,
  onOpenAuth,
  onOpenLegal,
  onGoLanding,
  subjects,
  topics,
  papers,
  questions,
  onSelectSearchSubject,
  onSelectSearchTopic,
  onSelectSearchPaper,
  onSelectSearchQuestion,
  children,
}) => {
  const { user, profile, isAdmin, emailVerified, logout } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const navItems: Array<{
    id: WorkspaceView;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
    { id: 'subjects', label: 'Subjects', icon: BookOpen },
    { id: 'yearly', label: 'Past Papers', icon: FileText },
    { id: 'topical', label: 'Topical Questions', icon: Layers },
    { id: 'practice', label: 'Practice', icon: ClipboardCheck },
    { id: 'mistakes', label: 'Mistake Bank', icon: BookMarked },
    { id: 'planner', label: 'Revision Planner', icon: ClipboardCheck },
    { id: 'progress', label: 'My Progress', icon: BarChart3 },
  ];

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q.length < 2) return null;

    const matchedSubjects = subjects
      .filter(
        (s) =>
          s.code.toLowerCase().includes(q) ||
          s.name.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q)
      )
      .slice(0, 4);

    const matchedTopics = topics
      .filter(
        (t) =>
          t.topicName.toLowerCase().includes(q) ||
          t.subjectCode.toLowerCase().includes(q) ||
          t.objectiveCode.toLowerCase().includes(q) ||
          (t.subtopics || []).some((sub) => sub.toLowerCase().includes(q))
      )
      .slice(0, 5);

    const matchedPapers = papers
      .filter((p) => {
        if (p.publicationStatus === 'RESTRICTED') return false;
        const text =
          `${p.subjectCode} ${p.year} ${p.session} ${p.component} ${p.componentTitle} ${p.paperId}`.toLowerCase();
        return text.includes(q);
      })
      .slice(0, 5);

    const matchedQuestions = questions
      .filter((item) => {
        if (item.publicationStatus === 'RESTRICTED') return false;
        const text =
          `${item.subjectCode} ${item.year} ${item.session} ${item.component} Q${item.questionNumber} ${item.subtopic || ''} ${item.sourceNote || ''}`.toLowerCase();
        return text.includes(q);
      })
      .slice(0, 5);

    return { matchedSubjects, matchedTopics, matchedPapers, matchedQuestions };
  }, [searchQuery, subjects, topics, papers, questions]);

  const hasAnySearchMatch =
    searchResults &&
    (searchResults.matchedSubjects.length > 0 ||
      searchResults.matchedTopics.length > 0 ||
      searchResults.matchedPapers.length > 0 ||
      searchResults.matchedQuestions.length > 0);

  const qualificationLabel =
    profile?.qualification && profile.qualification !== 'UNSET'
      ? QUALIFICATION_MAP[profile.qualification]?.shortLabel
      : null;

  const handleNavClick = (id: WorkspaceView) => {
    onNavigate(id);
    setMobileMenuOpen(false);
  };

  const renderNavLinks = () => (
    <div className="flex flex-col flex-1 justify-between">
      <nav aria-label="Primary navigation" className="px-3 py-4 space-y-0.5">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavClick(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                  : 'text-slate-600 hover:text-slate-950 hover:bg-slate-100/80 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800/60'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}

        {isAdmin && (
          <div className="pt-3 mt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => handleNavClick('admin')}
              aria-current={activeView === 'admin' ? 'page' : undefined}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                activeView === 'admin'
                  ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                  : 'text-slate-600 hover:text-slate-950 hover:bg-slate-100/80 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800/60'
              }`}
            >
              <Shield className="w-4 h-4 shrink-0" />
              <span className="truncate">Admin Console</span>
            </button>
          </div>
        )}
      </nav>

      <div className="p-3 border-t border-slate-200 dark:border-slate-800">
        {user ? (
          <div className="space-y-2">
            <div className="px-2 py-1">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {profile?.displayName || user.displayName || 'Student'}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {qualificationLabel ? `${qualificationLabel} · ` : ''}
                {user.email}
              </p>
              {!emailVerified && (
                <button
                  type="button"
                  onClick={() => onOpenAuth('login')}
                  className="mt-1 text-[11px] font-medium text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                >
                  Verify email to enable sync
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => void logout()}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-950 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign out
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="px-2 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Sign in to save subjects, bookmarks, practice tests, and topic progress.
            </p>
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="w-full py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              Sign in / Register
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:fixed lg:inset-y-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 z-30">
        <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <button
            type="button"
            onClick={onGoLanding}
            className="flex items-center gap-2.5 text-left cursor-pointer group"
          >
            <div className="w-7 h-7 rounded-lg bg-indigo-600 text-white flex items-center justify-center font-bold text-xs tracking-tight">
              S
            </div>
            <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
              Syllabex
            </span>
          </button>
        </div>
        {renderNavLinks()}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col z-10">
            <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onGoLanding();
                }}
                className="flex items-center gap-2 cursor-pointer"
              >
                <div className="w-7 h-7 rounded-lg bg-indigo-600 text-white flex items-center justify-center font-bold text-xs">
                  S
                </div>
                <span className="text-sm font-bold text-slate-900 dark:text-white">Syllabex</span>
              </button>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderNavLinks()}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-60">
        {/* Top Header: Breadcrumbs + Global Search + Theme + Auth */}
        <header className="sticky top-0 z-20 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-3 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>

            <nav
              aria-label="Breadcrumb"
              className="hidden sm:flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 truncate"
            >
              {breadcrumbs.map((crumb, idx) => (
                <React.Fragment key={`${crumb.label}-${idx}`}>
                  {idx > 0 && (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 shrink-0" />
                  )}
                  {crumb.onClick && idx < breadcrumbs.length - 1 ? (
                    <button
                      type="button"
                      onClick={crumb.onClick}
                      className="hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors truncate cursor-pointer"
                    >
                      {crumb.label}
                    </button>
                  ) : (
                    <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {crumb.label}
                    </span>
                  )}
                </React.Fragment>
              ))}
            </nav>
          </div>

          {/* Global Search Bar */}
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onFocus={() => setSearchOpen(true)}
              onBlur={() => setTimeout(() => setSearchOpen(false), 180)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchOpen(true);
              }}
              aria-label="Global search across subjects, topics, and past papers"
              placeholder="Search papers or topics..."
              className="w-full pl-9 pr-3 py-1.5 text-xs sm:text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
            />

            {searchOpen && searchQuery.trim().length >= 2 && (
              <div className="absolute right-0 left-0 mt-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden z-40 max-h-[70vh] overflow-y-auto">
                {!hasAnySearchMatch ? (
                  <div className="p-4 text-xs text-slate-500 dark:text-slate-400">
                    No matching subjects, topics, or indexed papers for &ldquo;{searchQuery.trim()}
                    &rdquo;.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {searchResults.matchedSubjects.length > 0 && (
                      <div className="p-2">
                        <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          Subjects
                        </p>
                        {searchResults.matchedSubjects.map((s) => (
                          <button
                            key={s.code}
                            type="button"
                            onMouseDown={() => {
                              setSearchQuery('');
                              setSearchOpen(false);
                              onSelectSearchSubject(s.code);
                            }}
                            className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 text-xs flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="font-medium text-slate-900 dark:text-slate-100">
                              {s.name}
                            </span>
                            <span className="font-mono text-slate-500 dark:text-slate-400">
                              {s.code}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    {searchResults.matchedTopics.length > 0 && (
                      <div className="p-2">
                        <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          Syllabus Topics
                        </p>
                        {searchResults.matchedTopics.map((t) => (
                          <button
                            key={t.topicId}
                            type="button"
                            onMouseDown={() => {
                              setSearchQuery('');
                              setSearchOpen(false);
                              onSelectSearchTopic(t.subjectCode, t.topicId);
                            }}
                            className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 text-xs flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="text-slate-800 dark:text-slate-200 truncate">
                              {t.topicName}
                            </span>
                            <span className="font-mono text-[11px] text-slate-400 shrink-0">
                              {t.subjectCode}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    {searchResults.matchedPapers.length > 0 && (
                      <div className="p-2">
                        <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          Yearly Past Papers
                        </p>
                        {searchResults.matchedPapers.map((p) => (
                          <button
                            key={p.paperId}
                            type="button"
                            onMouseDown={() => {
                              setSearchQuery('');
                              setSearchOpen(false);
                              onSelectSearchPaper(p);
                            }}
                            className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 text-xs flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="text-slate-800 dark:text-slate-200 truncate">
                              {p.subjectCode}/{p.component} · {p.session} {p.year}
                            </span>
                            <span className="text-[11px] text-slate-400 truncate max-w-[140px]">
                              {p.paperNum}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    {searchResults.matchedQuestions.length > 0 && (
                      <div className="p-2">
                        <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          Topical Questions
                        </p>
                        {searchResults.matchedQuestions.map((qItem) => (
                          <button
                            key={qItem.questionId}
                            type="button"
                            onMouseDown={() => {
                              setSearchQuery('');
                              setSearchOpen(false);
                              onSelectSearchQuestion(qItem);
                            }}
                            className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 text-xs flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="text-slate-800 dark:text-slate-200 truncate">
                              {qItem.subjectCode}/{qItem.component} {qItem.session} {qItem.year} · Q
                              {qItem.questionNumber}
                            </span>
                            <span className="text-[11px] text-slate-400 shrink-0">
                              p.{qItem.qpPageNumber}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onToggleDarkMode}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <details className="relative">
              <summary aria-label="Profile menu" className="cursor-pointer list-none p-2">
                <User size={18} />
              </summary>
              <div className="study absolute right-0 z-50 bg-white dark:bg-slate-900 shadow-lg p-3 rounded-xl w-44">
                {(['bookmarks', 'settings'] as const).map((v) => (
                  <button
                    key={v}
                    onClick={(e) => {
                      e.currentTarget.closest('details')?.removeAttribute('open');
                      handleNavClick(v);
                    }}
                  >
                    {v === 'settings' ? 'Settings' : 'Bookmarks & notes'}
                  </button>
                ))}
              </div>
            </details>
            {user ? (
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                aria-label="Open account settings"
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <User className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                <span className="hidden sm:inline max-w-[110px] truncate">
                  {profile?.displayName || user.displayName || 'Account'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium transition-colors cursor-pointer"
              >
                Sign in
              </button>
            )}
          </div>
        </header>

        {/* Main View */}
        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
          {children}
          <nav
            aria-label="Quick links"
            className="lg:hidden sticky bottom-0 z-20 bg-white dark:bg-slate-900 flex justify-around py-2 mt-6 border-t border-slate-300"
          >
            {navItems
              .filter((x) => ['dashboard', 'topical', 'practice', 'mistakes'].includes(x.id))
              .map(({ id, icon: Icon }) => (
                <button
                  key={id}
                  aria-current={id === activeView ? 'page' : undefined}
                  className="text-xs px-1 py-2 aria-[current=page]:text-indigo-500"
                  onClick={() => handleNavClick(id)}
                >
                  <Icon className="mx-auto size-4" />
                  {id === 'dashboard'
                    ? 'Home'
                    : id === 'topical'
                      ? 'Topics'
                      : id === 'mistakes'
                        ? 'Mistakes'
                        : 'Practice'}
                </button>
              ))}
          </nav>
        </main>

        {/* Subtle Legal & Non-Affiliation Footer */}
        <footer className="border-t border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-950/70 px-4 sm:px-6 py-5 mt-auto">
          <div className="max-w-6xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[11px] text-slate-500 dark:text-slate-400">
            <p className="leading-relaxed max-w-2xl">
              Syllabex is an independent revision platform and is not affiliated with or endorsed by
              Cambridge University Press &amp; Assessment or Cambridge Assessment International
              Education.
            </p>
            <nav
              aria-label="Legal and support links"
              className="flex flex-wrap items-center gap-x-4 gap-y-1 shrink-0"
            >
              <button
                type="button"
                onClick={() => onOpenLegal('privacy')}
                className="hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
              >
                Privacy
              </button>
              <button
                type="button"
                onClick={() => onOpenLegal('terms')}
                className="hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
              >
                Terms
              </button>
              <button
                type="button"
                onClick={() => onOpenLegal('copyright')}
                className="hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
              >
                Copyright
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
                Report Issue
              </button>
            </nav>
          </div>
        </footer>
      </div>
    </div>
  );
};
