import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Flag,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  Upload,
  Users,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { QUALIFICATIONS } from '../data/syllabus';
import {
  createProcessingJob,
  deletePublicationRule,
  grantAdminRole,
  listAdminsAdmin,
  listAllUsersAdmin,
  listProcessingJobs,
  listQuestionReports,
  listUsageEventsAdmin,
  resolveQuestionReport,
  revokeAdminRole,
  savePublicationRule,
  saveQuestionOverride,
  saveSyllabusConfig,
  updateProcessingJob,
} from '../services/firestoreData';
import type {
  AdminRoleRecord,
  ContentOrigin,
  ProcessingJobRecord,
  PublicationRuleRecord,
  PublicationStatus,
  QualificationCode,
  QuestionOverrideRecord,
  QuestionReportRecord,
  SubjectMeta,
  SyllabusConfigRecord,
  SyllabusRelevanceStatus,
  SyllabusTopic,
  TopicalQuestion,
  UsageEventRecord,
  UserProfileRecord,
  VerificationStatus,
  YearlyPaper,
} from '../types/vault';

type AdminTab =
  | 'upload'
  | 'review'
  | 'syllabus'
  | 'rights'
  | 'audit'
  | 'reports'
  | 'users'
  | 'analytics';

interface AdminConsoleProps {
  subjects: SubjectMeta[];
  topics: SyllabusTopic[];
  papers: YearlyPaper[];
  questions: TopicalQuestion[];
  publicationRules: Record<string, PublicationRuleRecord>;
  customSyllabusConfigs: Record<string, SyllabusConfigRecord>;
  onRefreshCatalog: () => Promise<void>;
  onRefreshOverlays: () => Promise<void>;
}

export const AdminConsole: React.FC<AdminConsoleProps> = ({
  subjects,
  topics,
  papers,
  questions,
  publicationRules,
  customSyllabusConfigs,
  onRefreshCatalog,
  onRefreshOverlays,
}) => {
  const { user, isAdmin, getIdToken } = useAuth();
  const [tab, setTab] = useState<AdminTab>('upload');
  const [serverVerified, setServerVerified] = useState<boolean | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Admin datasets loaded from Firestore
  const [jobs, setJobs] = useState<ProcessingJobRecord[]>([]);
  const [reports, setReports] = useState<QuestionReportRecord[]>([]);
  const [allUsers, setAllUsers] = useState<UserProfileRecord[]>([]);
  const [adminRoles, setAdminRoles] = useState<AdminRoleRecord[]>([]);
  const [usageEvents, setUsageEvents] = useState<UsageEventRecord[]>([]);
  const [loadingAdminData, setLoadingAdminData] = useState(false);

  // Upload state
  const [uploading, setUploading] = useState(false);

  // Review Queue state
  const [reviewFilter, setReviewFilter] = useState<'NEEDS_REVIEW' | 'UNMATCHED_MS' | 'ALL'>('NEEDS_REVIEW');
  const [editingQuestion, setEditingQuestion] = useState<TopicalQuestion | null>(null);
  const [editTopicIds, setEditTopicIds] = useState<string[]>([]);
  const [editSubtopic, setEditSubtopic] = useState('');
  const [editMarks, setEditMarks] = useState<string>('');
  const [editMsPage, setEditMsPage] = useState<number>(1);
  const [editMsMatched, setEditMsMatched] = useState<boolean>(true);
  const [editSyllabusStatus, setEditSyllabusStatus] = useState<SyllabusRelevanceStatus>('CURRENT');
  const [editContentOrigin, setEditContentOrigin] = useState<ContentOrigin>('AUTHENTIC_PAST_PAPER');
  const [editVerification, setEditVerification] = useState<VerificationStatus>('VERIFIED');
  const [editPubStatus, setEditPubStatus] = useState<PublicationStatus>('AUTHORISED');
  const [aiSuggesting, setAiSuggesting] = useState(false);

  // Syllabus manager state
  const [newSubjectCode, setNewSubjectCode] = useState('');
  const [newSubjectName, setNewSubjectName] = useState('');
  const [newSubjectQual, setNewSubjectQual] = useState<QualificationCode>('IGCSE');
  const [newSubjectBreakdown, setNewSubjectBreakdown] = useState('');
  const [newSubjectDesc, setNewSubjectDesc] = useState('');
  const [manageSubjectCode, setManageSubjectCode] = useState('9709');
  const [newTopicObjective, setNewTopicObjective] = useState('');
  const [newTopicName, setNewTopicName] = useState('');
  const [newTopicGroup, setNewTopicGroup] = useState('');
  const [newTopicSubtopics, setNewTopicSubtopics] = useState('');

  // Publication rights form
  const [rightsResourceId, setRightsResourceId] = useState('');
  const [rightsScope, setRightsScope] = useState<'SUBJECT' | 'PAPER' | 'QUESTION'>('SUBJECT');
  const [rightsStatus, setRightsStatus] = useState<PublicationStatus>('AUTHORISED');
  const [rightsNotes, setRightsNotes] = useState('');

  // Reprocessing state
  const [reprocessingId, setReprocessingId] = useState<string | null>(null);

  // Verify admin authorization against server RS256 verifier
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!isAdmin) {
        setServerVerified(false);
        return;
      }
      const token = await getIdToken();
      if (!token) {
        setServerVerified(false);
        return;
      }
      try {
        const res = await fetch('/api/admin/me', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!cancelled) setServerVerified(res.ok);
      } catch {
        if (!cancelled) setServerVerified(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAdmin, getIdToken]);

  const loadAdminCollections = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingAdminData(true);
    try {
      const [j, r, u, a, ev] = await Promise.all([
        listProcessingJobs(),
        listQuestionReports(true),
        listAllUsersAdmin(),
        listAdminsAdmin(),
        listUsageEventsAdmin(),
      ]);
      setJobs(j);
      setReports(r);
      setAllUsers(u);
      setAdminRoles(a);
      setUsageEvents(ev);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load admin records.');
    } finally {
      setLoadingAdminData(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadAdminCollections();
  }, [loadAdminCollections]);

  const reviewQueue = useMemo(() => {
    return questions
      .filter((q) => {
        if (reviewFilter === 'NEEDS_REVIEW') {
          return (
            q.verificationStatus === 'NEEDS_REVIEW' ||
            q.verificationStatus === 'AWAITING_TOPIC_VERIFICATION' ||
            (typeof q.confidenceScore === 'number' && q.confidenceScore < 0.65)
          );
        }
        if (reviewFilter === 'UNMATCHED_MS') {
          return !q.msMatched;
        }
        return true;
      })
      .slice(0, 80);
  }, [questions, reviewFilter]);

  const auditMissingPapers = useMemo(
    () => papers.filter((p) => !p.qpAssetId || !p.msAssetId).slice(0, 60),
    [papers]
  );

  if (!isAdmin) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
        <Lock className="w-7 h-7 text-slate-400 mx-auto" />
        <h1 className="text-base font-semibold text-slate-900 dark:text-white">
          Administrator access required
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          This area is restricted to verified Syllabex administrators.
        </p>
      </div>
    );
  }

  const handleMultiPdfUpload = async (files: FileList | null) => {
    if (!files || files.length === 0 || !user) return;
    setUploading(true);
    setErrorMessage(null);
    setStatusMessage(null);

    const token = await getIdToken();
    if (!token) {
      setErrorMessage('Unable to obtain verified Firebase ID token.');
      setUploading(false);
      return;
    }

    let okCount = 0;
    let dupCount = 0;
    let failCount = 0;

    for (const file of Array.from(files)) {
      const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const guessedSubject = file.name.match(/^(\d{4})/)?.[1] || '0000';
      await createProcessingJob({
        jobId,
        fileName: file.name,
        subjectCode: guessedSubject,
        status: 'PROCESSING',
        attempts: 1,
        questionsExtracted: 0,
        uncertainCount: 0,
        errorMessage: '',
        createdBy: user.email || user.uid,
      });

      try {
        const res = await fetch('/api/admin/upload-and-index', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/pdf',
            'x-file-name': encodeURIComponent(file.name),
          },
          body: await file.arrayBuffer(),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || `Upload failed (${res.status})`);
        }
        if (data.duplicate) {
          dupCount++;
          await updateProcessingJob(jobId, {
            status: 'DUPLICATE',
            attempts: 1,
            questionsExtracted: 0,
            uncertainCount: 0,
            errorMessage: 'Identical SHA-256 PDF already exists in catalog.',
          });
        } else {
          okCount++;
          await updateProcessingJob(jobId, {
            status: 'COMPLETED',
            attempts: 1,
            questionsExtracted: Number(data.questionsExtracted || 0),
            uncertainCount: Number(data.uncertainCount || 0),
            errorMessage: '',
          });
        }
      } catch (err) {
        failCount++;
        await updateProcessingJob(jobId, {
          status: 'FAILED',
          attempts: 1,
          questionsExtracted: 0,
          uncertainCount: 0,
          errorMessage: err instanceof Error ? err.message : 'Upload processing failed',
        });
      }
    }

    setStatusMessage(
      `Upload batch finished: ${okCount} indexed, ${dupCount} duplicates skipped, ${failCount} failed.`
    );
    await Promise.all([onRefreshCatalog(), loadAdminCollections()]);
    setUploading(false);
  };

  const openEditQuestion = (q: TopicalQuestion) => {
    setEditingQuestion(q);
    setEditTopicIds(q.topicIds && q.topicIds.length > 0 ? q.topicIds : [q.topicId]);
    setEditSubtopic(q.subtopic || '');
    setEditMarks(q.marks !== null && q.marks !== undefined ? String(q.marks) : '');
    setEditMsPage(q.msPageNumber || 1);
    setEditMsMatched(Boolean(q.msMatched));
    setEditSyllabusStatus(q.syllabusStatus || 'CURRENT');
    setEditContentOrigin(q.contentOrigin || 'AUTHENTIC_PAST_PAPER');
    setEditVerification('VERIFIED');
    setEditPubStatus(q.publicationStatus || 'AUTHORISED');
  };

  const handleSaveQuestionOverride = async () => {
    if (!editingQuestion || !user) return;
    setErrorMessage(null);
    const primary = editTopicIds[0] || editingQuestion.topicId;
    const record: Omit<QuestionOverrideRecord, 'updatedAt'> = {
      questionId: editingQuestion.questionId,
      topicId: primary,
      topicIds: editTopicIds.length > 0 ? editTopicIds : [primary],
      subtopic: editSubtopic.trim(),
      marks: editMarks.trim() !== '' ? Number(editMarks) : undefined,
      msPageNumber: Math.max(1, editMsPage),
      msMatched: editMsMatched,
      syllabusStatus: editSyllabusStatus,
      contentOrigin: editContentOrigin,
      verificationStatus: editVerification,
      publicationStatus: editPubStatus,
      updatedBy: user.email || user.uid,
    };
    try {
      await saveQuestionOverride(record);
      setStatusMessage(`Saved verified classification for ${editingQuestion.questionId}.`);
      setEditingQuestion(null);
      await onRefreshOverlays();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save override.');
    }
  };

  const handleAiSuggestTopic = async () => {
    if (!editingQuestion) return;
    setAiSuggesting(true);
    setErrorMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Missing admin ID token.');
      const candidateTopics = topics.filter((t) => t.subjectCode === editingQuestion.subjectCode);
      const res = await fetch('/api/admin/ai-classify-question', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          subjectCode: editingQuestion.subjectCode,
          questionSnippet: editingQuestion.sourceNote || editingQuestion.questionId,
          topics: candidateTopics.map((t) => ({
            topicId: t.topicId,
            topicName: t.topicName,
            subtopics: t.subtopics || [],
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'AI classification unavailable.');
      if (Array.isArray(data.topicIds) && data.topicIds.length > 0) {
        setEditTopicIds(data.topicIds);
      }
      if (data.subtopic) setEditSubtopic(String(data.subtopic));
      setStatusMessage(`AI suggested topic(s): ${(data.topicIds || []).join(', ')} (${data.rationale || 'verified'}).`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'AI topic suggestion failed.');
    } finally {
      setAiSuggesting(false);
    }
  };

  const handleAddSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !/^\d{4}$/.test(newSubjectCode.trim()) || !newSubjectName.trim()) {
      setErrorMessage('Enter a valid 4-digit Cambridge syllabus code and subject name.');
      return;
    }
    try {
      await saveSyllabusConfig({
        subjectCode: newSubjectCode.trim(),
        qualification: newSubjectQual,
        name: newSubjectName.trim(),
        levelBreakdown: newSubjectBreakdown.trim() || 'Admin-managed syllabus',
        description: newSubjectDesc.trim() || 'Configured in Syllabex Admin Console.',
        active: true,
        topics: [],
        updatedBy: user.email || user.uid,
      });
      setStatusMessage(`Saved syllabus ${newSubjectCode.trim()} · ${newSubjectName.trim()}.`);
      setNewSubjectCode('');
      setNewSubjectName('');
      setNewSubjectBreakdown('');
      setNewSubjectDesc('');
      await onRefreshOverlays();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save subject.');
    }
  };

  const handleAddTopicToSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !newTopicObjective.trim() || !newTopicName.trim()) return;
    const subj = subjects.find((s) => s.code === manageSubjectCode);
    if (!subj) return;
    const existingCfg = customSyllabusConfigs[manageSubjectCode];
    const currentTopics = existingCfg?.topics || topics.filter((t) => t.subjectCode === manageSubjectCode);
    const topicId = `${manageSubjectCode}-${newTopicObjective.trim().replace(/\s+/g, '')}`;
    const newTopic: SyllabusTopic = {
      topicId,
      subjectCode: manageSubjectCode,
      paperGroup: newTopicGroup.trim() || subj.levelBreakdown,
      objectiveCode: newTopicObjective.trim(),
      topicName: newTopicName.trim(),
      subtopics: newTopicSubtopics
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    };
    const mergedTopics = [
      ...currentTopics.filter((t) => t.topicId !== topicId),
      newTopic,
    ];
    try {
      await saveSyllabusConfig({
        subjectCode: manageSubjectCode,
        qualification: subj.qualifications[0] || 'A_LEVEL',
        name: subj.name,
        levelBreakdown: subj.levelBreakdown,
        description: subj.description,
        active: true,
        topics: mergedTopics,
        updatedBy: user.email || user.uid,
      });
      setStatusMessage(`Added syllabus topic ${newTopic.topicName} to ${manageSubjectCode}.`);
      setNewTopicObjective('');
      setNewTopicName('');
      setNewTopicSubtopics('');
      await onRefreshOverlays();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save syllabus topic.');
    }
  };

  const handleSaveRightsRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !rightsResourceId.trim()) return;
    try {
      await savePublicationRule({
        resourceId: rightsResourceId.trim(),
        scope: rightsScope,
        status: rightsStatus,
        notes: rightsNotes.trim(),
        updatedBy: user.email || user.uid,
      });
      setStatusMessage(`Publication rule saved for ${rightsResourceId.trim()} (${rightsStatus}).`);
      setRightsResourceId('');
      setRightsNotes('');
      await onRefreshOverlays();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save publication rule.');
    }
  };

  const handleReprocessPaper = async (paperId: string) => {
    setReprocessingId(paperId);
    setErrorMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Missing verified ID token.');
      const res = await fetch(`/api/admin/reprocess-paper/${encodeURIComponent(paperId)}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Reprocessing failed.');
      setStatusMessage(
        `Reprocessed ${paperId}: ${data.questionsExtracted} questions indexed (${data.uncertainCount} flagged for review).`
      );
      await onRefreshCatalog();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Reprocessing failed.');
    } finally {
      setReprocessingId(null);
    }
  };

  const TABS: Array<{ id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'upload', label: 'Upload & Jobs', icon: Upload },
    { id: 'review', label: 'Review Queue', icon: CheckCircle2 },
    { id: 'syllabus', label: 'Syllabuses', icon: BookOpen },
    { id: 'rights', label: 'Rights', icon: Lock },
    { id: 'audit', label: 'Audit & Reprocess', icon: RefreshCw },
    { id: 'reports', label: `Reports (${reports.filter((r) => r.status === 'OPEN').length})`, icon: Flag },
    { id: 'users', label: 'Users & Roles', icon: Users },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  ];

  const adminUidSet = new Set(adminRoles.map((a) => a.uid));

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
            <Shield className="w-4 h-4" />
            <span>Private Administrator Portal</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Admin Console
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Authenticated as <span className="font-mono">{user?.email}</span> · Backend RS256 token verification:{' '}
            <span className="font-medium text-slate-800 dark:text-slate-200">
              {serverVerified === null ? 'Checking...' : serverVerified ? 'Verified' : 'Unavailable'}
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => void Promise.all([onRefreshCatalog(), onRefreshOverlays(), loadAdminCollections()])}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingAdminData ? 'animate-spin' : ''}`} />
          Refresh data
        </button>
      </div>

      {statusMessage && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span>{statusMessage}</span>
          <button type="button" onClick={() => setStatusMessage(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
          <span>{errorMessage}</span>
          <button type="button" onClick={() => setErrorMessage(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800 pb-2">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* 1. UPLOAD & PROCESSING QUEUE */}
      {tab === 'upload' && (
        <div className="space-y-6">
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Multi-File PDF Upload &amp; Incremental Indexing
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Upload Cambridge QP, MS, IN, ER, or GT PDFs (e.g. <span className="font-mono">0625_s24_qp_42.pdf</span>). SHA-256 hashing prevents duplicates, QP↔MS pairing happens automatically, and new questions are indexed incrementally without modifying existing 2018–2026 archives.
              </p>
            </div>

            <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-8 text-center hover:border-indigo-500 transition-colors cursor-pointer">
              {uploading ? (
                <Loader2 className="w-6 h-6 text-indigo-600 animate-spin" />
              ) : (
                <Upload className="w-6 h-6 text-slate-400" />
              )}
              <span className="mt-2 text-sm font-medium text-slate-800 dark:text-slate-200">
                {uploading ? 'Uploading and indexing PDFs...' : 'Select one or more Cambridge PDF files'}
              </span>
              <span className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Supports O Level, IGCSE, AS Level, and A Level codes · Max 25 MB per file
              </span>
              <input
                type="file"
                accept="application/pdf"
                multiple
                disabled={uploading}
                onChange={(e) => void handleMultiPdfUpload(e.target.files)}
                className="sr-only"
              />
            </label>
          </section>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Persistent Processing Jobs ({jobs.length})
              </h2>
            </div>
            {jobs.length === 0 ? (
              <p className="p-6 text-xs text-slate-500 dark:text-slate-400">
                No upload processing jobs logged yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {jobs.slice(0, 30).map((job) => (
                  <div
                    key={job.jobId}
                    className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <span className="font-mono font-medium text-slate-900 dark:text-white">
                        {job.fileName}
                      </span>
                      <p className="text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                        {job.status} · {job.questionsExtracted} extracted · {job.uncertainCount} flagged ·{' '}
                        {new Date(job.updatedAt).toLocaleString()}
                      </p>
                      {job.errorMessage && (
                        <p className="text-rose-600 dark:text-rose-400 mt-0.5">{job.errorMessage}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* 2. CLASSIFICATION REVIEW QUEUE */}
      {tab === 'review' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {(['NEEDS_REVIEW', 'UNMATCHED_MS', 'ALL'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setReviewFilter(f)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                    reviewFilter === f
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {f === 'NEEDS_REVIEW'
                    ? 'Uncertain / Needs Review'
                    : f === 'UNMATCHED_MS'
                    ? 'Unmatched Mark Scheme'
                    : 'All Indexed Questions'}
                </button>
              ))}
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Showing {reviewQueue.length} items
            </span>
          </div>

          {editingQuestion && (
            <div className="bg-white dark:bg-slate-900 border border-indigo-300 dark:border-indigo-700 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Verify Classification · {editingQuestion.questionId}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {editingQuestion.sourceNote}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={aiSuggesting}
                  onClick={() => void handleAiSuggestTopic()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-xs font-medium hover:bg-indigo-50 dark:hover:bg-indigo-950/50 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {aiSuggesting ? 'Suggesting...' : 'Suggest topic with AI'}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Topic Tags (Ctrl/Cmd-click for multiple)
                  </label>
                  <select
                    multiple
                    size={5}
                    value={editTopicIds}
                    onChange={(e) =>
                      setEditTopicIds(Array.from(e.target.selectedOptions).map((o) => o.value))
                    }
                    className="w-full p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    {topics
                      .filter((t) => t.subjectCode === editingQuestion.subjectCode)
                      .map((t) => (
                        <option key={t.topicId} value={t.topicId}>
                          {t.topicName}
                        </option>
                      ))}
                  </select>
                </div>

                <div className="space-y-2.5">
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Subtopic
                    </label>
                    <input
                      type="text"
                      value={editSubtopic}
                      onChange={(e) => setEditSubtopic(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Marks
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={editMarks}
                        onChange={(e) => setEditMarks(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        MS Page
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={200}
                        value={editMsPage}
                        onChange={(e) => setEditMsPage(Number(e.target.value) || 1)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={editSyllabusStatus}
                      onChange={(e) => setEditSyllabusStatus(e.target.value as SyllabusRelevanceStatus)}
                      className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="CURRENT">Current Syllabus</option>
                      <option value="LEGACY_SYLLABUS">Legacy Syllabus</option>
                    </select>
                    <select
                      value={editPubStatus}
                      onChange={(e) => setEditPubStatus(e.target.value as PublicationStatus)}
                      className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="AUTHORISED">AUTHORISED</option>
                      <option value="REFERENCE_ONLY">REFERENCE_ONLY</option>
                      <option value="RESTRICTED">RESTRICTED</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={editContentOrigin}
                      onChange={(e) => setEditContentOrigin(e.target.value as ContentOrigin)}
                      className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="AUTHENTIC_PAST_PAPER">Authentic Past Paper</option>
                      <option value="ORIGINAL_PRACTICE">Original Practice</option>
                    </select>
                    <select
                      value={editVerification}
                      onChange={(e) => setEditVerification(e.target.value as VerificationStatus)}
                      className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="VERIFIED">VERIFIED</option>
                      <option value="NEEDS_REVIEW">NEEDS_REVIEW</option>
                    </select>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editMsMatched}
                      onChange={(e) => setEditMsMatched(e.target.checked)}
                    />
                    <span>Mark Scheme matched and verified</span>
                  </label>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingQuestion(null)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveQuestionOverride()}
                  className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Save Verified Classification
                </button>
              </div>
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
            {reviewQueue.map((q) => (
              <div
                key={q.questionId}
                className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-mono font-semibold text-slate-900 dark:text-white">
                    {q.questionId} · {q.topicId}
                  </p>
                  <p className="text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    Status: {q.verificationStatus} · MS: {q.msMatched ? `p.${q.msPageNumber}` : 'Unmatched'} ·
                    Confidence: {typeof q.confidenceScore === 'number' ? Math.round(q.confidenceScore * 100) + '%' : 'N/A'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openEditQuestion(q)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium text-slate-700 dark:text-slate-200 shrink-0 cursor-pointer"
                >
                  Review &amp; Edit
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. SYLLABUS MANAGER */}
      {tab === 'syllabus' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form
            onSubmit={handleAddSubject}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs"
          >
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Add / Update Subject Without Code Changes
            </h2>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="text"
                required
                placeholder="4-digit code (e.g. 0455)"
                value={newSubjectCode}
                onChange={(e) => setNewSubjectCode(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
              />
              <select
                value={newSubjectQual}
                onChange={(e) => setNewSubjectQual(e.target.value as QualificationCode)}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                {QUALIFICATIONS.map((q) => (
                  <option key={q.code} value={q.code}>
                    {q.label}
                  </option>
                ))}
              </select>
            </div>
            <input
              type="text"
              required
              placeholder="Subject name (e.g. Economics)"
              value={newSubjectName}
              onChange={(e) => setNewSubjectName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
            <input
              type="text"
              placeholder="Paper structure (e.g. P1 MCQ & P2 Structured)"
              value={newSubjectBreakdown}
              onChange={(e) => setNewSubjectBreakdown(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
            <textarea
              rows={2}
              placeholder="Short syllabus overview..."
              value={newSubjectDesc}
              onChange={(e) => setNewSubjectDesc(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Save Subject
            </button>
          </form>

          <form
            onSubmit={handleAddTopicToSubject}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs"
          >
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Add Syllabus Topic &amp; Subtopics
            </h2>
            <select
              value={manageSubjectCode}
              onChange={(e) => setManageSubjectCode(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            >
              {subjects.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.code} · {s.name}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="text"
                required
                placeholder="Objective code (e.g. 4.5)"
                value={newTopicObjective}
                onChange={(e) => setNewTopicObjective(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
              />
              <input
                type="text"
                placeholder="Paper group (e.g. Paper 2)"
                value={newTopicGroup}
                onChange={(e) => setNewTopicGroup(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>
            <input
              type="text"
              required
              placeholder="Official topic title"
              value={newTopicName}
              onChange={(e) => setNewTopicName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
            <input
              type="text"
              placeholder="Subtopics (comma-separated)"
              value={newTopicSubtopics}
              onChange={(e) => setNewTopicSubtopics(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Save Topic
            </button>
          </form>
        </div>
      )}

      {/* 4. PUBLICATION & COPYRIGHT RIGHTS */}
      {tab === 'rights' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveRightsRule}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs"
          >
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Set Publication &amp; Copyright Governance Rule
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                required
                placeholder="Resource ID (e.g. 9709 or 9709_2024_s_12)"
                value={rightsResourceId}
                onChange={(e) => setRightsResourceId(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
              />
              <select
                value={rightsScope}
                onChange={(e) => setRightsScope(e.target.value as PublicationRuleRecord['scope'])}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                <option value="SUBJECT">Subject Scope</option>
                <option value="PAPER">Paper Scope</option>
                <option value="QUESTION">Question Scope</option>
              </select>
              <select
                value={rightsStatus}
                onChange={(e) => setRightsStatus(e.target.value as PublicationStatus)}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                <option value="AUTHORISED">AUTHORISED (Full PDF viewer)</option>
                <option value="REFERENCE_ONLY">REFERENCE_ONLY (Metadata only)</option>
                <option value="RESTRICTED">RESTRICTED (Hidden from students)</option>
              </select>
            </div>
            <input
              type="text"
              placeholder="Compliance note or rights holder reference"
              value={rightsNotes}
              onChange={(e) => setRightsNotes(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold cursor-pointer"
            >
              Save Rights Rule
            </button>
          </form>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
            {Object.values(publicationRules).length === 0 ? (
              <p className="p-6 text-xs text-slate-500 dark:text-slate-400">
                No custom publication overrides configured. All uploaded verified archives default to AUTHORISED.
              </p>
            ) : (
              Object.values(publicationRules).map((rule) => (
                <div
                  key={rule.resourceId}
                  className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">
                      {rule.resourceId}
                    </span>{' '}
                    · {rule.scope} · <span className="font-semibold text-indigo-600 dark:text-indigo-400">{rule.status}</span>
                    {rule.notes && <p className="text-slate-500 dark:text-slate-400 mt-0.5">{rule.notes}</p>}
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await deletePublicationRule(rule.resourceId);
                      await onRefreshOverlays();
                    }}
                    className="text-rose-600 hover:underline cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* 5. AUDIT & REPROCESS */}
      {tab === 'audit' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Missing Asset Audit &amp; Incremental Re-Indexing ({auditMissingPapers.length} papers missing QP or MS)
            </h2>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {(auditMissingPapers.length > 0 ? auditMissingPapers : papers.slice(0, 25)).map((p) => (
              <div
                key={p.paperId}
                className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
              >
                <div>
                  <span className="font-mono font-semibold text-slate-900 dark:text-white">
                    {p.paperId}
                  </span>
                  <span className="ml-2 text-slate-500 dark:text-slate-400">
                    QP: {p.qpAssetId ? 'Available' : 'Missing'} · MS: {p.msAssetId ? 'Available' : 'Missing'}
                  </span>
                </div>
                {p.qpAssetId && (
                  <button
                    type="button"
                    disabled={reprocessingId === p.paperId}
                    onClick={() => void handleReprocessPaper(p.paperId)}
                    className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium cursor-pointer"
                  >
                    {reprocessingId === p.paperId ? 'Re-indexing...' : 'Re-index paper'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 6. ISSUE REPORTS TRIAGE */}
      {tab === 'reports' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          {reports.length === 0 ? (
            <p className="p-6 text-xs text-slate-500 dark:text-slate-400">
              No student issue reports submitted yet.
            </p>
          ) : (
            reports.map((rep) => (
              <div key={rep.reportId} className="p-4 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                      {rep.resourceId}
                    </span>{' '}
                    · {rep.category} · <span className="font-semibold">{rep.status}</span>
                  </div>
                  <span className="text-slate-400">
                    {rep.reporterEmail} · {new Date(rep.createdAt).toLocaleDateString()}
                  </span>
                </div>
                <p className="text-slate-700 dark:text-slate-300">{rep.description}</p>
                {rep.status === 'OPEN' && (
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={async () => {
                        await resolveQuestionReport(rep.reportId, 'RESOLVED', 'Verified and updated by admin.');
                        await loadAdminCollections();
                      }}
                      className="px-3 py-1 rounded-lg bg-emerald-600 text-white font-medium cursor-pointer"
                    >
                      Mark Resolved
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await resolveQuestionReport(rep.reportId, 'DISMISSED', 'Reviewed; no change needed.');
                        await loadAdminCollections();
                      }}
                      className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-medium cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* 7. USERS & ADMIN ROLES */}
      {tab === 'users' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          {allUsers.length === 0 ? (
            <p className="p-6 text-xs text-slate-500 dark:text-slate-400">
              No registered user profiles loaded.
            </p>
          ) : (
            allUsers.map((u) => {
              const hasRole = adminUidSet.has(u.uid);
              return (
                <div
                  key={u.uid}
                  className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">
                      {u.displayName || 'Student'} · <span className="font-mono font-normal">{u.email}</span>
                    </p>
                    <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                      Qualification: {u.qualification} · Subjects: {u.selectedSubjects.join(', ') || 'None'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {hasRole ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await revokeAdminRole(u.uid);
                          await loadAdminCollections();
                        }}
                        className="px-3 py-1 rounded-lg border border-rose-200 text-rose-700 dark:border-rose-800 dark:text-rose-400 font-medium cursor-pointer"
                      >
                        Revoke Admin
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={async () => {
                          await grantAdminRole(u.uid, u.email, user?.email || '');
                          await loadAdminCollections();
                        }}
                        className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-medium cursor-pointer"
                      >
                        Grant Admin
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* 8. GENUINE USAGE ANALYTICS */}
      {tab === 'analytics' && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Registered Accounts</p>
            <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {allUsers.length}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Logged Study Events</p>
            <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {usageEvents.length}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Open Issue Reports</p>
            <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {reports.filter((r) => r.status === 'OPEN').length}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Indexed Questions</p>
            <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {questions.length.toLocaleString()}
            </p>
          </div>
        </div>
      )}

      {serverVerified === false && (
        <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>Server-side admin endpoints require a freshly verified Firebase ID token.</span>
        </div>
      )}
    </div>
  );
};
