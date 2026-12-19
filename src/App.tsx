import { Revision, NoteEditor, useJournal } from './components/Revision';
import { computeTopicMasteryMetrics } from './utils/practiceEngine';
import { read, write, reviewHistory } from './utils/revision';
import { QUALIFICATIONS } from './data/syllabus';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import {
  enrichTopicalQuestion,
  enrichYearlyPaper,
  mergeSubjectsWithConfigs,
  mergeTopicsWithConfigs,
  RELATIONAL_SUBJECTS,
} from './data/syllabus';
import { configured, testFirestoreConnection } from './firebase';
import {
  addUserBookmark,
  createUserPracticeTest,
  listPublicationRules,
  listQuestionOverrides,
  listSyllabusConfigs,
  listUserAttempts,
  listUserBookmarks,
  listUserPracticeTests,
  recordUsageEvent,
  removeUserBookmark,
  updateUserPracticeTest,
  upsertUserAttempt,
} from './services/firestoreData';
import type {
  BookmarkRecord,
  DocType,
  PracticeTestRecord,
  PublicationRuleRecord,
  QualificationCode,
  QuestionAttemptRecord,
  QuestionOverrideRecord,
  RelationalDbState,
  SyllabusConfigRecord,
  SyllabusTopic,
  TopicalQuestion,
  ViewerContext,
  YearlyPaper,
} from './types/vault';
import { StudyTools } from './components/StudyTools';
const AdminConsole = React.lazy(() =>
  import('./components/AdminConsole').then((m) => ({ default: m.AdminConsole }))
);
import { AppShell, type WorkspaceView } from './components/AppShell';
import { AuthModal, type AuthModalMode } from './components/AuthModal';
import { BookmarksView, ProgressView, SettingsView } from './components/BookmarksProgressSettingsViews';
import { DashboardView } from './components/DashboardView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './components/LandingPage';
import { LegalPages, type LegalPageId } from './components/LegalPages';
import { MySubjectsView } from './components/MySubjectsView';
import { OnboardingModal } from './components/OnboardingModal';
const PdfViewerModal = React.lazy(() =>
  import('./components/PdfViewerModal').then((m) => ({ default: m.PdfViewerModal }))
);
const PracticeTestView = React.lazy(() =>
  import('./components/PracticeTestView').then((m) => ({ default: m.PracticeTestView }))
);
import { ReportIssueModal } from './components/ReportIssueModal';
const TopicChatbot = React.lazy(() =>
  import('./components/TopicChatbot').then((m) => ({ default: m.TopicChatbot }))
);
import { TopicalPapersView } from './components/TopicalPapersView';
import { YearlyPapersView } from './components/YearlyPapersView';

const THEME_STORAGE_KEY = 'syllabex_theme_v1';

const EMPTY_CATALOG: RelationalDbState = {
  schemaVersion: '3.0',
  yearlyPapers: {},
  pdfAssets: {},
  topicalQuestions: {},
};

const SyllabexWorkspace: React.FC = () => {
  const { user, profile, loading: authLoading, isAdmin, emailVerified, savePreferences } = useAuth();

  const owner = user?.uid || 'guest';
  const journal = useJournal(user?.uid, emailVerified);
  const [locked, lock] = useState(false);
  const [studentReady, setStudentReady] = useState(!emailVerified);
  const [selection, select] = useState<Set<string>>();
  const [resume, setResume] = useState<string>();
  const [qualification, qualify] = useState<QualificationCode | 'ALL'>('ALL');
  const [problem, fail] = useState('');
  const [summary, setSummary] = useState<{
    papers: number;
    questions: number;
    counts: Record<string, number>;
  }>();
  const [lookup, search] = useState('');
  const [resource, showResource] = useState('');
  const [notesOpen, toggleNotes] = useState(false);
  const [routeReady, ready] = useState(false);
  // Route & view state
  const [inWorkspace, setInWorkspace] = useState<boolean>(() => {
    try {
      return new URLSearchParams(window.location.search).get('autostart') === '1';
    } catch {
      return false;
    }
  });
  const [activeView, setActiveView] = useState<WorkspaceView>('dashboard');
  const [legalPage, setLegalPage] = useState<LegalPageId>('privacy');
  const [previousViewBeforeLegal, setPreviousViewBeforeLegal] = useState<'landing' | WorkspaceView>(
    'landing'
  );

  // Filter deep-link seeds
  const [seedSubjectCode, setSeedSubjectCode] = useState<string>('9709');
  const [seedTopicId, setSeedTopicId] = useState<string>('ALL');
  const [seedYearlySubject, setSeedYearlySubject] = useState<string>('ALL');

  // Theme state
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === 'dark';
    } catch {
      return false;
    }
  });

  // Catalog + Firestore overlays
  const [catalog, setCatalog] = useState<RelationalDbState>(EMPTY_CATALOG);
  const [catalogLoading, setCatalogLoading] = useState<boolean>(true);
  const [syllabusConfigs, setSyllabusConfigs] = useState<Record<string, SyllabusConfigRecord>>({});
  const [publicationRules, setPublicationRules] = useState<Record<string, PublicationRuleRecord>>({});
  const [questionOverrides, setQuestionOverrides] = useState<Record<string, QuestionOverrideRecord>>({});

  // Student synced state
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [attempts, setAttempts] = useState<Record<string, QuestionAttemptRecord>>({});
  const [practiceTests, setPracticeTests] = useState<PracticeTestRecord[]>([]);

  // Modals & Viewer
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode>('login');
  const [viewerContext, setViewerContext] = useState<ViewerContext | null>(null);
  const [packetBusy, setPacketBusy] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<{
    open: boolean;
    resourceId: string;
    resourceType: 'QUESTION' | 'PAPER' | 'PLATFORM';
    label: string;
  }>({ open: false, resourceId: 'platform', resourceType: 'PLATFORM', label: 'Syllabex Platform' });

  // Sync dark mode class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  // Apply user profile theme once loaded
  useEffect(() => {
    if (profile?.theme) {
      setDarkMode(profile.theme === 'dark');
    }
  }, [profile?.theme]);

  // Enter workspace automatically once user signs in
  useEffect(() => {
    if (user && !inWorkspace && activeView !== 'legal') {
      setInWorkspace(true);
    }
  }, [user, inWorkspace, activeView]);

  // Seed default subject from user profile
  useEffect(() => {
    if (
      !location.hash.includes('subject=') &&
      profile?.selectedSubjects &&
      profile.selectedSubjects.length > 0
    ) {
      setSeedSubjectCode(profile.selectedSubjects[0]);
    }
  }, [profile?.selectedSubjects]);

  useEffect(() => {
    const change = () => {
      if (locked) {
        history.replaceState(null, '', '#practice');
        return;
      }
      const [page, query] = location.hash.slice(1).split('?');
      if (!page) {
        setInWorkspace(!!user || location.search.includes('autostart=1'));
        setActiveView('dashboard');
      }
      if (
        [
          'dashboard',
          'subjects',
          'yearly',
          'topical',
          'practice',
          'mistakes',
          'planner',
          'bookmarks',
          'progress',
          'settings',
          'admin',
          'legal',
        ].includes(page)
      ) {
        const params = new URLSearchParams(query);
        const subject = params.get('subject');
        setInWorkspace(true);
        setActiveView(page as WorkspaceView);
        if (subject && /^[a-zA-Z0-9_-]{1,16}$/.test(subject)) setSeedSubjectCode(subject);
        setSeedYearlySubject(subject || 'ALL');
        setSeedTopicId(params.get('topic') || 'ALL');
        qualify(QUALIFICATIONS.find((q) => q.code === params.get('level'))?.code || 'ALL');
        if (page === 'legal') setLegalPage((params.get('page') || 'privacy') as LegalPageId);
        showResource(params.get('open') || '');
      }
      setViewerContext(null);
      ready(true);
    };
    if (!routeReady) change();
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, [locked, routeReady, user]);
  useEffect(() => {
    if (!routeReady) return;
    const params = new URLSearchParams();
    if (activeView === 'topical' || activeView === 'practice') params.set('subject', seedSubjectCode);
    if (activeView === 'topical' && seedTopicId !== 'ALL') params.set('topic', seedTopicId);
    if (activeView === 'yearly') {
      if (seedYearlySubject !== 'ALL') params.set('subject', seedYearlySubject);
      if (qualification !== 'ALL') params.set('level', qualification);
    }
    if (activeView === 'legal') params.set('page', legalPage);
    if (resource) params.set('open', resource);
    const hash = inWorkspace ? '#' + activeView + (params.size ? '?' + params : '') : '';
    if (hash !== location.hash) history.pushState(null, '', location.pathname + location.search + hash);
    window.scrollTo(0, 0);
  }, [
    inWorkspace,
    activeView,
    seedSubjectCode,
    seedTopicId,
    seedYearlySubject,
    qualification,
    legalPage,
    resource,
    routeReady,
  ]);
  useEffect(() => {
    const saved = read<{ test: PracticeTestRecord } | null>('syllabex:session:' + owner, null);
    if (saved?.test.testId.endsWith('_exam')) {
      setInWorkspace(true);
      setActiveView('practice');
    }
  }, [owner]);
  const [requested, request] = useState(false);
  const [needQuestions, includeQuestions] = useState(false);
  const catalogRun = React.useRef(0);
  useEffect(() => {
    if (inWorkspace && (activeView !== 'yearly' || resource.includes('_Q'))) includeQuestions(true);
  }, [activeView, resource, inWorkspace]);
  useEffect(() => {
    if (inWorkspace || lookup.trim()) request(true);
  }, [inWorkspace, lookup]);
  useEffect(() => {
    if (!requested)
      void fetch('/api/catalog/summary')
        .then((r) => r.json())
        .then(setSummary)
        .catch(() => request(true));
  }, [requested]);
  // Fetch preserved 2018-2026 server catalog
  const refreshCatalog = useCallback(async () => {
    const token = ++catalogRun.current;
    try {
      fail('');
      setCatalogLoading(true);
      const res = await fetch('/api/catalog?part=index');
      if (!res.ok) throw new Error('Could not load papers');
      if (res.ok) {
        const raw = (await res.json()) as
          RelationalDbState | { empty?: boolean; catalog?: RelationalDbState };
        const payload =
          raw && 'catalog' in raw && raw.catalog ? raw.catalog : (raw as RelationalDbState);
        if (payload && payload.yearlyPapers && payload.topicalQuestions) {
          if (needQuestions && 'pages' in raw && typeof raw.pages === 'number') {
            for (let i = 0; i < raw.pages; i++) {
              const page = await fetch('/api/catalog?part=' + i);
              if (!page.ok) throw new Error('Question page unavailable');
              const chunk = await page.json();
              if (chunk.version !== ('version' in raw ? raw.version : null))
                throw new Error('Catalog changed');
              Object.assign(payload.topicalQuestions, chunk.questions);
            }
          }
          if (token === catalogRun.current) setCatalog(payload);
        }
      }
    } catch (err) {
      if (token === catalogRun.current) fail('Could not load the archive. Check your connection.');
    } finally {
      if (token === catalogRun.current) setCatalogLoading(false);
    }
  }, [needQuestions]);

  const refreshOverlays = useCallback(async () => {
    if (!configured) return;
    try {
      const [cfgs, rules, overrides] = await Promise.all([
        listSyllabusConfigs(),
        listPublicationRules(),
        listQuestionOverrides(isAdmin),
      ]);
      const cfgMap: Record<string, SyllabusConfigRecord> = {};
      cfgs.forEach((c) => {
        cfgMap[c.subjectCode] = c;
      });
      setSyllabusConfigs(cfgMap);
      setPublicationRules(rules);
      setQuestionOverrides(overrides);
    } catch {
      // Non-blocking overlay load
    }
  }, [isAdmin]);

  useEffect(() => {
    if (requested) void refreshCatalog();
    void testFirestoreConnection();
  }, [refreshCatalog, requested]);

  useEffect(() => {
    void refreshOverlays();
  }, [refreshOverlays]);

  // Fetch student Firestore state when signed in & verified
  const refreshStudentData = useCallback(async () => {
    if (!user || !emailVerified) {
      setBookmarks([]);
      setAttempts(read('syllabex:attempts:' + owner, {}));
      setPracticeTests(read('syllabex:tests:' + owner, []));
      return;
    }
    try {
      const [bms, atts, tests] = await Promise.all([
        listUserBookmarks(user.uid),
        listUserAttempts(user.uid),
        listUserPracticeTests(user.uid),
      ]);
      setBookmarks(bms);
      setAttempts(atts);
      setPracticeTests(tests);
      setStudentReady(true);
    } catch (err) {
      setStudentReady(true);
      fail('Could not sync results. Reload to try again.');
    }
  }, [user, emailVerified]);

  useEffect(() => {
    void refreshStudentData();
  }, [refreshStudentData]);

  // Merged subjects, topics, enriched papers & enriched questions
  const subjectsMap = useMemo(() => mergeSubjectsWithConfigs(syllabusConfigs), [syllabusConfigs]);
  const allSubjects = useMemo(() => Object.values(subjectsMap), [subjectsMap]);
  const allTopics = useMemo(() => mergeTopicsWithConfigs(syllabusConfigs), [syllabusConfigs]);

  const topicMap = useMemo(() => {
    const map: Record<string, SyllabusTopic> = {};
    allTopics.forEach((t) => {
      map[t.topicId] = t;
    });
    return map;
  }, [allTopics]);

  const enrichedPapersById = useMemo(() => {
    const out: Record<string, YearlyPaper> = {};
    Object.values(catalog.yearlyPapers).forEach((p) => {
      out[p.paperId] = enrichYearlyPaper(p, publicationRules, subjectsMap);
    });
    return out;
  }, [catalog.yearlyPapers, publicationRules, subjectsMap]);

  const enrichedPapers = useMemo(() => Object.values(enrichedPapersById), [enrichedPapersById]);

  const enrichedQuestionsById = useMemo(() => {
    const out: Record<string, TopicalQuestion> = {};
    Object.values(catalog.topicalQuestions).forEach((q) => {
      out[q.questionId] = enrichTopicalQuestion(q, questionOverrides, publicationRules, subjectsMap);
    });
    return out;
  }, [catalog.topicalQuestions, questionOverrides, publicationRules, subjectsMap]);

  const enrichedQuestions = useMemo(() => Object.values(enrichedQuestionsById), [enrichedQuestionsById]);

  const paperCountsBySubject = useMemo(() => {
    const counts: Record<string, number> = {};
    enrichedPapers.forEach((p) => {
      if (p.publicationStatus === 'RESTRICTED') return;
      counts[p.subjectCode] = (counts[p.subjectCode] || 0) + 1;
    });
    return counts;
  }, [enrichedPapers]);

  const questionCountsBySubject = useMemo(() => {
    const counts: Record<string, number> = {};
    enrichedQuestions.forEach((q) => {
      if (q.publicationStatus === 'RESTRICTED') return;
      counts[q.subjectCode] = (counts[q.subjectCode] || 0) + 1;
    });
    return counts;
  }, [enrichedQuestions]);

  const bookmarkedIds = useMemo(() => new Set(bookmarks.map((b) => b.itemId)), [bookmarks]);

  const toggleDarkMode = () => {
    setDarkMode((prev) => {
      const next = !prev;
      if (user && emailVerified) {
        void savePreferences({ theme: next ? 'dark' : 'light' }).catch(() => {});
      }
      return next;
    });
  };

  const openAuth = (mode: AuthModalMode) => {
    if (!configured)
      return window.alert(
        'Accounts are unavailable until the site owner connects Firebase. You can still practise on this device.'
      );
    setAuthModalMode(mode);
    setAuthModalOpen(true);
  };

  const openLegal = (page: LegalPageId) => {
    setPreviousViewBeforeLegal(inWorkspace ? activeView : 'landing');
    setLegalPage(page);
    setInWorkspace(true);
    setActiveView('legal');
  };

  // Viewer openers
  const openYearlyPaperViewer = (paper: YearlyPaper, docType: DocType = 'QP', openSplitMs = false) => {
    const qpAsset = paper.qpAssetId ? catalog.pdfAssets[paper.qpAssetId] || null : null;
    const msAsset = paper.msAssetId ? catalog.pdfAssets[paper.msAssetId] || null : null;
    const erAsset = paper.erAssetId ? catalog.pdfAssets[paper.erAssetId] || null : null;
    const insertAsset = paper.insertAssetId ? catalog.pdfAssets[paper.insertAssetId] || null : null;
    const gtAsset = paper.gtAssetId ? catalog.pdfAssets[paper.gtAssetId] || null : null;

    setViewerContext({
      record: paper,
      paper,
      topicObj: null,
      qpAsset,
      msAsset,
      erAsset,
      insertAsset,
      gtAsset,
      qpPage: 1,
      msPage: 1,
      initialDocType: docType,
      openSplitMs: openSplitMs && Boolean(qpAsset && msAsset),
      publicationStatus: paper.publicationStatus || 'AUTHORISED',
      publicationNote: paper.publicationNote,
    });

    if (user && emailVerified) {
      void recordUsageEvent(user.uid, 'VIEW_PAPER', paper.subjectCode);
    }
  };

  const openTopicalQuestionViewer = (
    q: TopicalQuestion,
    queue?: TopicalQuestion[],
    index?: number,
    openSplitMs = true
  ) => {
    const paper = enrichedPapersById[q.paperId] || null;
    const qpAsset =
      (paper?.qpAssetId ? catalog.pdfAssets[paper.qpAssetId] : null) ||
      catalog.pdfAssets[`${q.paperId}_QP`] ||
      null;
    const msAsset =
      (paper?.msAssetId ? catalog.pdfAssets[paper.msAssetId] : null) ||
      catalog.pdfAssets[`${q.paperId}_MS`] ||
      null;
    const erAsset = paper?.erAssetId ? catalog.pdfAssets[paper.erAssetId] || null : null;
    const insertAsset = paper?.insertAssetId ? catalog.pdfAssets[paper.insertAssetId] || null : null;
    const gtAsset = paper?.gtAssetId ? catalog.pdfAssets[paper.gtAssetId] || null : null;

    setViewerContext({
      record: q,
      paper,
      topicObj: topicMap[q.topicId] || null,
      qpAsset,
      msAsset,
      erAsset,
      insertAsset,
      gtAsset,
      qpPage: q.qpPageNumber || 1,
      msPage: q.msPageNumber || 1,
      initialDocType: 'QP',
      openSplitMs: openSplitMs && Boolean(qpAsset && msAsset),
      publicationStatus: q.publicationStatus || paper?.publicationStatus || 'AUTHORISED',
      publicationNote: paper?.publicationNote,
      questionQueue: queue,
      questionQueueIndex: index,
    });

    if (user && emailVerified) {
      void recordUsageEvent(user.uid, 'VIEW_QUESTION', q.subjectCode);
    }
  };

  const handleBuildTopicalPacket = async (
    packetQuestions: TopicalQuestion[],
    topicTitle: string,
    slug: string
  ) => {
    if (packetQuestions.length === 0) return;
    setPacketBusy(true);
    try {
      const { buildCombinedTopicalPacket } = await import('./utils/topicalPacket');
      const res = await buildCombinedTopicalPacket({
        questions: packetQuestions,
        dbState: catalog,
        packetTitle: topicTitle,
        fileSlug: slug,
      });
      if (!res.qpUrl && !res.msUrl) {
        return;
      }
      const firstQ = packetQuestions[0];
      setViewerContext({
        record: {
          ...firstQ,
          questionId: `packet_${slug}`,
          questionNumber: `1–${res.includedQuestionCount}`,
          sourceNote: `${topicTitle} (${res.includedQuestionCount} questions combined)`,
        },
        paper: null,
        topicObj: topicMap[firstQ.topicId] || null,
        qpAsset: res.qpUrl
          ? {
              assetId: `packet_${slug}_QP`,
              paperId: firstQ.paperId,
              assetType: 'QP',
              sourceType: 'INDEXEDDB_PERSISTED_BLOB',
              url: res.qpUrl,
              fileName: res.qpFileName,
            }
          : null,
        msAsset: res.msUrl
          ? {
              assetId: `packet_${slug}_MS`,
              paperId: firstQ.paperId,
              assetType: 'MS',
              sourceType: 'INDEXEDDB_PERSISTED_BLOB',
              url: res.msUrl,
              fileName: res.msFileName,
            }
          : null,
        erAsset: null,
        insertAsset: null,
        qpPage: 1,
        msPage: 1,
        initialDocType: 'QP',
        openSplitMs: Boolean(res.qpUrl && res.msUrl),
        publicationStatus: 'AUTHORISED',
        mcqPacketItems: res.packetItems,
      });
    } finally {
      setPacketBusy(false);
    }
  };

  // Bookmark & Attempt handlers
  const handleToggleBookmarkById = async (itemId: string) => {
    if (!user || !emailVerified) {
      openAuth('login');
      return;
    }
    if (bookmarkedIds.has(itemId)) {
      await removeUserBookmark(user.uid, itemId);
      setBookmarks((prev) => prev.filter((b) => b.itemId !== itemId));
      return;
    }
    const q = enrichedQuestionsById[itemId];
    const p = enrichedPapersById[itemId];
    if (q) {
      const created = await addUserBookmark(user.uid, {
        itemId: q.questionId,
        itemType: 'QUESTION',
        subjectCode: q.subjectCode,
        title: `${q.subjectCode}/${q.component} ${q.session} ${q.year} · Q${q.questionNumber}`,
        meta: topicMap[q.topicId]?.topicName || q.topicId,
      });
      setBookmarks((prev) => [created, ...prev]);
    } else if (p) {
      const created = await addUserBookmark(user.uid, {
        itemId: p.paperId,
        itemType: 'PAPER',
        subjectCode: p.subjectCode,
        title: `${p.subjectCode}/${p.component} · ${p.session} ${p.year}`,
        meta: `${p.paperNum} · ${p.componentTitle}`,
      });
      setBookmarks((prev) => [created, ...prev]);
    }
  };

  const handleMarkQuestionAttempt = async (questionId: string, status: 'ATTEMPTED' | 'COMPLETED') => {
    if (!user || !emailVerified) {
      openAuth('login');
      return;
    }
    const q = enrichedQuestionsById[questionId];
    if (!q) return;
    const saved = await upsertUserAttempt(user.uid, {
      questionId: q.questionId,
      subjectCode: q.subjectCode,
      topicId: q.topicId,
      status,
    });
    setAttempts((prev) => ({ ...prev, [saved.questionId]: saved }));
  };

  const handleToggleQuestionCompleted = async (questionId: string) => {
    const current = attempts[questionId];
    const nextStatus = current?.status === 'COMPLETED' ? 'ATTEMPTED' : 'COMPLETED';
    await handleMarkQuestionAttempt(questionId, nextStatus);
  };

  const handleViewerQueueNavigate = (direction: 'prev' | 'next') => {
    if (!viewerContext?.questionQueue || typeof viewerContext.questionQueueIndex !== 'number') return;
    const nextIndex =
      direction === 'prev' ? viewerContext.questionQueueIndex - 1 : viewerContext.questionQueueIndex + 1;
    if (nextIndex < 0 || nextIndex >= viewerContext.questionQueue.length) return;
    const nextQ = viewerContext.questionQueue[nextIndex];
    openTopicalQuestionViewer(
      nextQ,
      viewerContext.questionQueue,
      nextIndex,
      Boolean(viewerContext.openSplitMs)
    );
  };

  const metrics = useMemo(
    () => computeTopicMasteryMetrics(allTopics, attempts, practiceTests, enrichedQuestionsById),
    [allTopics, attempts, practiceTests, enrichedQuestionsById]
  );
  const reviews = useMemo(
    () => reviewHistory(practiceTests, attempts, journal.notes, journal.plan.intervals),
    [practiceTests, attempts, journal.notes, journal.plan.intervals]
  );
  const weakTopics = new Set(metrics.filter((m) => m.status === 'NEEDS_FOCUS').map((m) => m.topicId));
  function run(ids: string[]) {
    const first = enrichedQuestionsById[ids[0]];
    if (!first) return;
    setResume(undefined);
    select(new Set(ids));
    setSeedSubjectCode(first.subjectCode);
    setActiveView('practice');
  }
  function open(id: string) {
    if (id === 'preview') {
      const paper = enrichedPapers.find(
        (p) => p.qpAssetId && p.msAssetId && p.publicationStatus === 'AUTHORISED'
      );
      if (paper) return openYearlyPaperViewer(paper, 'QP', true);
    }
    const q = enrichedQuestionsById[id],
      p = enrichedPapersById[id];
    if (q && q.publicationStatus !== 'RESTRICTED') openTopicalQuestionViewer(q, [q], 0, true);
    else if (p && p.publicationStatus !== 'RESTRICTED') openYearlyPaperViewer(p, 'QP', true);
    else fail('This resource is unavailable.');
  }
  useEffect(() => {
    if (
      resource &&
      !catalogLoading &&
      !viewerContext &&
      (!resource.includes('_Q') || catalog.topicalQuestions[resource])
    )
      open(resource);
  }, [resource, catalogLoading, catalog]);
  useEffect(() => {
    if (!viewerContext) return;
    const r = viewerContext.record;
    const id = 'questionId' in r ? r.questionId : r.paperId;
    if (!locked && (catalog.topicalQuestions[id] || catalog.yearlyPapers[id])) {
      journal.visit(id);
      if (activeView !== 'practice') showResource(id);
    }
  }, [viewerContext]);
  const topic = (s: string, t: string) => {
    setSeedSubjectCode(s);
    setSeedTopicId(t);
    setActiveView('topical');
    setInWorkspace(true);
  };
  const term = inWorkspace ? '' : lookup.trim().toLowerCase();
  const results: { label: string; action: () => void }[] = [];
  if (term) {
    for (const s of allSubjects)
      if ((s.name + ' ' + s.code).toLowerCase().includes(term))
        results.push({ label: s.name + ' · ' + s.code, action: () => topic(s.code, 'ALL') });
    for (const t of allTopics)
      if (t.topicName.toLowerCase().includes(term) && results.length < 6)
        results.push({
          label: t.subjectCode + ' · ' + t.topicName,
          action: () => topic(t.subjectCode, t.topicId),
        });
    for (const p of enrichedPapers)
      if (
        p.publicationStatus !== 'RESTRICTED' &&
        [
          p.paperId,
          p.subjectCode + '/' + p.component + ' ' + p.session + ' ' + p.year,
          catalog.pdfAssets[p.qpAssetId || '']?.fileName,
        ]
          .join(' ')
          .toLowerCase()
          .includes(term) &&
        results.length < 9
      )
        results.push({
          label: p.paperId,
          action: () => {
            setInWorkspace(true);
            setActiveView('yearly');
            open(p.paperId);
          },
        });
  }
  const draft = read<{ test: PracticeTestRecord } | null>('syllabex:session:' + owner, null)?.test;
  const retry = problem && (
    <div role="alert" className="study panel">
      {problem}
      <button
        onClick={() => {
          request(true);
          void refreshCatalog();
        }}
      >
        Retry
      </button>
    </div>
  );
  // Breadcrumbs
  const breadcrumbs = useMemo(() => {
    const base = [{ label: 'Syllabex', onClick: () => setActiveView('dashboard') }];
    const map: Record<WorkspaceView, string> = {
      dashboard: 'Home',
      mistakes: 'Mistake bank',
      planner: 'Revision planner',
      subjects: 'My Subjects',
      yearly: 'Yearly Past Papers',
      topical: 'Topical Past Papers',
      practice: 'Practice Tests',
      bookmarks: 'Bookmarks',
      progress: 'My Progress',
      settings: 'Settings',
      admin: 'Admin Console',
      legal: 'Legal & Support',
    };
    return [...base, { label: map[activeView] }];
  }, [activeView]);

  const showOnboarding = Boolean(
    !authLoading && user && emailVerified && profile && !profile.onboardingCompleted
  );

  // Public Landing Page
  if (!inWorkspace) {
    return (
      <>
        {retry}
        <LandingPage
          totalPapers={
            catalogLoading
              ? summary?.papers
              : enrichedPapers.filter((p) => p.publicationStatus !== 'RESTRICTED').length
          }
          totalQuestions={
            !needQuestions || catalogLoading
              ? summary?.questions
              : enrichedQuestions.filter((q) => q.publicationStatus !== 'RESTRICTED').length
          }
          counts={summary?.counts || {}}
          search={search}
          results={results}
          loading={catalogLoading}
          go={(v, q) => {
            qualify(q || 'ALL');
            setActiveView(v);
            setInWorkspace(true);
            setSeedYearlySubject('ALL');
          }}
          preview={() => {
            setInWorkspace(true);
            setActiveView('yearly');
            showResource('preview');
          }}
          darkMode={darkMode}
          onToggleDarkMode={toggleDarkMode}
          onOpenAuth={(mode) => openAuth(mode)}

          onOpenLegal={openLegal}
        />

        <AuthModal
          open={authModalOpen}
          initialMode={authModalMode}
          onClose={() => setAuthModalOpen(false)}
        />
      </>
    );
  }

  const viewerRecordId = viewerContext
    ? 'questionId' in viewerContext.record
      ? viewerContext.record.questionId
      : viewerContext.record.paperId
    : '';

  return (
    <>
      <AppShell
        activeView={activeView}
        breadcrumbs={breadcrumbs}
        darkMode={darkMode}
        onToggleDarkMode={toggleDarkMode}
        onNavigate={(view) => {
          if (!locked) {
            select(undefined);
            setResume(undefined);
            setActiveView(view);
          }
        }}
        onOpenAuth={(mode) => openAuth(mode)}
        onOpenLegal={(v) => {
          if (!locked) openLegal(v);
        }}
        onGoLanding={() => {
          if (!locked) setInWorkspace(false);
        }}
        subjects={allSubjects}
        topics={allTopics}
        papers={enrichedPapers}
        questions={enrichedQuestions}
        onSelectSearchSubject={(code) => {
          if (locked) return;
          setSeedYearlySubject(code);
          setSeedSubjectCode(code);
          setActiveView('yearly');
        }}
        onSelectSearchTopic={(code, tid) => {
          if (locked) return;
          setSeedSubjectCode(code);
          setSeedTopicId(tid);
          setActiveView('topical');
        }}
        onSelectSearchPaper={(paper) => !locked && openYearlyPaperViewer(paper, 'QP', true)}
        onSelectSearchQuestion={(q) => !locked && openTopicalQuestionViewer(q, [q], 0, true)}
      >
        {retry}
        {!configured && (
          <p className="mb-3 text-xs">
            Guest workspace · Study data stays in this browser. Account sync is unavailable.
          </p>
        )}
        {journal.error && <p role="status">{journal.error}</p>}
        {catalogLoading && (
          <p role="status" className="mb-4">
            Loading archive…
          </p>
        )}
        {['dashboard', 'bookmarks', 'mistakes', 'planner', 'progress'].includes(activeView) && (
          <Revision
            book={journal}
            view={activeView}
            subjects={allSubjects}
            questions={enrichedQuestionsById}
            tests={
              draft ? [draft, ...practiceTests.filter((t) => t.testId !== draft.testId)] : practiceTests
            }
            reviews={reviews}
            metrics={metrics}
            open={open}
            run={run}
            topic={topic}
            bookmarks={bookmarkedIds}
            resume={(id) => {
              setResume(id);
              setActiveView('practice');
            }}
          />
        )}
        {activeView === 'dashboard' && (
          <DashboardView
            subjects={allSubjects}
            papers={enrichedPapers}
            questions={enrichedQuestions}
            bookmarks={bookmarks}
            attempts={attempts}
            practiceTests={practiceTests}
            onNavigate={(view) => {
              if (!locked) {
                select(undefined);
                setResume(undefined);
                setActiveView(view);
              }
            }}
            onOpenSubjectYearly={(code) => {
              setSeedYearlySubject(code);
              setActiveView('yearly');
            }}
            onOpenSubjectTopical={(code) => {
              setSeedSubjectCode(code);
              setSeedTopicId('ALL');
              setActiveView('topical');
            }}
            onOpenAuth={(mode) => openAuth(mode)}
          />
        )}

        {activeView === 'subjects' && (
          <MySubjectsView
            allSubjects={allSubjects}
            paperCountsBySubject={paperCountsBySubject}
            questionCountsBySubject={questionCountsBySubject}
            onOpenAuth={(mode) => openAuth(mode)}
          />
        )}

        {activeView === 'yearly' && (
          <YearlyPapersView
            onFilter={(s, q) => {
              setSeedYearlySubject(s);
              qualify(q);
            }}
            subjects={allSubjects}
            papers={enrichedPapers}
            pdfAssets={catalog.pdfAssets}
            initialQualification={
              qualification !== 'ALL'
                ? qualification
                : profile?.qualification && profile.qualification !== 'UNSET'
                  ? profile.qualification
                  : 'ALL'
            }
            initialSubjectCode={seedYearlySubject}
            bookmarkedIds={bookmarkedIds}
            onToggleBookmark={(p) => void handleToggleBookmarkById(p.paperId)}
            onOpenPaper={(paper, docType, split) => openYearlyPaperViewer(paper, docType, split)}
          />
        )}

        {activeView === 'topical' && (
          <TopicalPapersView
            onTest={run}
            onFilter={(s, t) => {
              setSeedSubjectCode(s);
              setSeedTopicId(t);
            }}

            subjects={allSubjects}
            topics={allTopics}
            papersById={enrichedPapersById}
            questions={enrichedQuestions}
            initialQualification="ALL"
            initialSubjectCode={seedSubjectCode}
            initialTopicId={seedTopicId}
            bookmarkedIds={bookmarkedIds}
            attempts={attempts}
            packetBusy={packetBusy}
            onToggleBookmark={(q) => void handleToggleBookmarkById(q.questionId)}
            onToggleCompleted={(q) => void handleToggleQuestionCompleted(q.questionId)}
            onOpenQuestion={(q, queue, idx) => openTopicalQuestionViewer(q, queue, idx, true)}
            onBuildTopicPacket={(qs, title, slug) => void handleBuildTopicalPacket(qs, title, slug)}
            onReportQuestion={(q) =>
              setReportTarget({
                open: true,
                resourceId: q.questionId,
                resourceType: 'QUESTION',
                label: `${q.subjectCode}/${q.component} ${q.session} ${q.year} · Q${q.questionNumber}`,
              })
            }
          />
        )}

        {activeView === 'practice' && studentReady && needQuestions && !catalogLoading && (
          <PracticeTestView
            selected={selection}
            resume={resume}
            onLock={lock}
            onSubject={setSeedSubjectCode}
            mistakes={
              new Set(
                [...reviews]
                  .filter(
                    ([id, e]) => e.streak < journal.plan.intervals.length || journal.notes[id]?.flag
                  )
                  .map(([id]) => id)
              )
            }
            unseen={
              new Set(enrichedQuestions.filter((q) => !attempts[q.questionId]).map((q) => q.questionId))
            }
            weak={
              new Set(
                enrichedQuestions.filter((q) => weakTopics.has(q.topicId)).map((q) => q.questionId)
              )
            }
            subjects={allSubjects}
            topics={allTopics}
            papersById={enrichedPapersById}
            pdfAssets={catalog.pdfAssets}
            questions={enrichedQuestions}
            questionsById={enrichedQuestionsById}
            savedTests={practiceTests}
            initialSubjectCode={seedSubjectCode}
            onSaveNewTest={async (draft) => {
              const created =
                user && emailVerified
                  ? await createUserPracticeTest(user.uid, draft)
                  : {
                      ...draft,
                      userId: owner,
                      createdAt: new Date().toISOString(),
                      updatedAt: new Date().toISOString(),
                    };
              setPracticeTests((prev) => [created, ...prev]);
              return created;
            }}
            onUpdateTest={async (testId, patch, gradedQuestions) => {
              setViewerContext(null);
              const now = new Date().toISOString();
              const original =
                practiceTests.find((t) => t.testId === testId) ||
                read<{ test: PracticeTestRecord } | null>('syllabex:session:' + owner, null)?.test;
              const next = original
                ? [
                    { ...original, ...patch, updatedAt: now },
                    ...practiceTests.filter((t) => t.testId !== testId),
                  ]
                : practiceTests;
              setPracticeTests(next);
              const updates = gradedQuestions
                .filter((q) => {
                  const a = patch.answers[q.questionId];
                  return !!a?.selectedOption || a?.selfMarks !== undefined;
                })
                .map((q) => {
                  const ans = patch.answers[q.questionId];
                  return {
                    userId: owner,
                    updatedAt: now,
                    questionId: q.questionId,
                    subjectCode: q.subjectCode,
                    topicId: q.topicId,
                    status: 'COMPLETED' as const,
                    selectedOption: ans?.selectedOption,
                    isCorrect: ans?.isCorrect,
                    marksEarned: ans?.selfMarks,
                    marksPossible: ans?.maxMarks,
                  };
                });
              const nextAttempts = {
                ...attempts,
                ...Object.fromEntries(updates.map((a) => [a.questionId, a])),
              };
              setAttempts(nextAttempts);
              if (
                !write('syllabex:tests:' + owner, next) ||
                !write('syllabex:attempts:' + owner, nextAttempts)
              )
                fail('Local storage full. Results may not persist after refresh.');
              if (!user || !emailVerified) return;
              await updateUserPracticeTest(user.uid, testId, patch);
              await Promise.all(updates.map((a) => upsertUserAttempt(user.uid, a)));
              void recordUsageEvent(user.uid, 'COMPLETE_TEST', gradedQuestions[0]?.subjectCode || 'ALL');
            }}
            onOpenQuestionInViewer={(q, openSplitMs) =>
              openTopicalQuestionViewer(q, [q], 0, openSplitMs)
            }
            onOpenAuth={(mode) => openAuth(mode)}
          />
        )}

        {activeView === 'bookmarks' && (
          <BookmarksView
            bookmarks={bookmarks}
            papersById={enrichedPapersById}
            questionsById={enrichedQuestionsById}
            onOpenPaper={(paper) => openYearlyPaperViewer(paper, 'QP', true)}
            onOpenQuestion={(q) => openTopicalQuestionViewer(q, [q], 0, true)}
            onRemoveBookmark={(id) => void handleToggleBookmarkById(id)}
            onOpenAuth={(mode) => openAuth(mode)}
          />
        )}

        {activeView === 'progress' && (
          <ProgressView
            subjects={allSubjects}
            topics={allTopics}
            attempts={attempts}
            practiceTests={practiceTests}
            questionsById={enrichedQuestionsById}
            onPracticeTopic={(code, tid) => {
              setSeedSubjectCode(code);
              setSeedTopicId(tid);
              setActiveView('topical');
            }}
            onNavigate={(view) => {
              if (!locked) {
                select(undefined);
                setResume(undefined);
                setActiveView(view);
              }
            }}
          />
        )}

        {activeView === 'settings' && (
          <SettingsView
            darkMode={darkMode}
            onToggleDarkMode={toggleDarkMode}
            onNavigate={(view) => {
              if (!locked) {
                select(undefined);
                setResume(undefined);
                setActiveView(view);
              }
            }}
            onOpenAuth={(mode) => openAuth(mode)}
          />
        )}

        {activeView === 'admin' && (
          <AdminConsole
            subjects={allSubjects}
            topics={allTopics}
            papers={enrichedPapers}
            questions={enrichedQuestions}
            publicationRules={publicationRules}
            customSyllabusConfigs={syllabusConfigs}
            onRefreshCatalog={refreshCatalog}
            onRefreshOverlays={refreshOverlays}
          />
        )}

        {activeView === 'legal' && (
          <LegalPages
            page={legalPage}
            onSelectPage={setLegalPage}
            onBack={() => {
              if (previousViewBeforeLegal === 'landing' && !user) {
                if (!locked) setInWorkspace(false);
              } else {
                setActiveView(
                  previousViewBeforeLegal === 'landing' ? 'dashboard' : previousViewBeforeLegal
                );
              }
            }}
            onOpenReportModal={() =>
              setReportTarget({
                open: true,
                resourceId: 'platform',
                resourceType: 'PLATFORM',
                label: 'Syllabex Platform',
              })
            }
          />
        )}
      </AppShell>

      {/* Split-Screen Question & Mark Scheme Viewer */}
      {viewerContext && !locked && (
        <aside className="study fixed z-[65] bottom-4 left-4 max-w-[85vw]">
          <button onClick={() => toggleNotes(!notesOpen)}>Notes &amp; flags</button>
          {notesOpen && (
            <div className="panel study mt-1 max-h-[65vh] overflow-auto w-80 max-w-full">
              <NoteEditor
                key={viewerRecordId}
                id={viewerRecordId}
                book={journal}
                question={!!enrichedQuestionsById[viewerRecordId]}
              />
            </div>
          )}
        </aside>
      )}
      {viewerContext && !locked && <StudyTools />}
      {viewerContext && (
        <PdfViewerModal
          owner={owner}
          exam={locked}
          viewerContext={
            locked
              ? { ...viewerContext, msAsset: null, erAsset: null, gtAsset: null, openSplitMs: false }
              : viewerContext
          }
          onClose={() => {
            showResource('');
            setViewerContext(null);
            toggleNotes(false);
          }}
          onToggleBookmark={(id) => void handleToggleBookmarkById(id)}
          isBookmarked={Boolean(viewerRecordId && bookmarkedIds.has(viewerRecordId))}
          onToggleCompleted={(id) => void handleToggleQuestionCompleted(id)}
          isCompleted={Boolean(viewerRecordId && attempts[viewerRecordId]?.status === 'COMPLETED')}
          isAttempted={Boolean(viewerRecordId && attempts[viewerRecordId])}
          onMarkAttempted={(id) => {
            if (user && emailVerified && !attempts[id] && !locked)
              void handleMarkQuestionAttempt(id, 'ATTEMPTED');
          }}
          onReportIssue={(resourceId, resourceType, label) =>
            setReportTarget({ open: true, resourceId, resourceType, label })
          }
          onNavigateQueue={handleViewerQueueNavigate}
          hasPrevQueue={Boolean(
            viewerContext?.questionQueue &&
            typeof viewerContext.questionQueueIndex === 'number' &&
            viewerContext.questionQueueIndex > 0
          )}
          hasNextQueue={Boolean(
            viewerContext?.questionQueue &&
            typeof viewerContext.questionQueueIndex === 'number' &&
            viewerContext.questionQueueIndex < viewerContext.questionQueue.length - 1
          )}
          queuePositionLabel={
            viewerContext?.questionQueue && typeof viewerContext.questionQueueIndex === 'number'
              ? `${viewerContext.questionQueueIndex + 1} / ${viewerContext.questionQueue.length}`
              : undefined
          }
        />
      )}

      {/* Study Tutor Assistant (preserved & rebranded to Syllabex) */}
      {!locked && (
        <TopicChatbot
          syllabusTopics={allTopics}
          allSubjects={allSubjects}
          activeSubjectCode={seedSubjectCode || Object.keys(RELATIONAL_SUBJECTS)[0]}
          activeTopicId={seedTopicId}
          viewerContext={viewerContext}
          isOpen={chatOpen}
          onToggleOpen={(next) => setChatOpen((prev) => (typeof next === 'boolean' ? next : !prev))}
        />
      )}

      {/* Modals */}
      <AuthModal
        open={authModalOpen}
        initialMode={authModalMode}
        onClose={() => setAuthModalOpen(false)}
      />

      <OnboardingModal
        open={showOnboarding}
        allSubjects={allSubjects}
        initialQualification={profile?.qualification}
        initialSubjects={profile?.selectedSubjects}
        onComplete={async (qualification: QualificationCode, selectedSubjects: string[]) => {
          await savePreferences({
            qualification,
            selectedSubjects,
            onboardingCompleted: true,
          });
        }}
      />

      <ReportIssueModal
        open={reportTarget.open}
        resourceId={reportTarget.resourceId}
        resourceType={reportTarget.resourceType}
        resourceLabel={reportTarget.label}
        onClose={() => setReportTarget((prev) => ({ ...prev, open: false }))}
        onRequestSignIn={() => {
          setReportTarget((prev) => ({ ...prev, open: false }));
          openAuth('login');
        }}
      />
    </>
  );
};

function Session() {
  const { user, loading, emailVerified } = useAuth();
  return loading ? (
    <p>Loading Syllabex…</p>
  ) : (
    <SyllabexWorkspace key={(user?.uid || 'guest') + emailVerified} />
  );
}
export function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <React.Suspense fallback={<p>Loading Syllabex…</p>}>
          <Session />
        </React.Suspense>
      </AuthProvider>
    </ErrorBoundary>
  );
}

export default App;
