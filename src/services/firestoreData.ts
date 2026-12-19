import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  AdminRoleRecord,
  BookmarkRecord,
  PracticeTestRecord,
  ProcessingJobRecord,
  PublicationRuleRecord,
  QualificationCode,
  QuestionAttemptRecord,
  QuestionOverrideRecord,
  QuestionReportRecord,
  SyllabusConfigRecord,
  UsageEventRecord,
  UserProfileRecord,
} from '../types/vault';

export function toFirestoreDocId(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 128);
  return cleaned || `doc_${Date.now()}`;
}

function toIsoString(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (
    typeof val === 'object' &&
    val !== null &&
    'toDate' in val &&
    typeof (val as { toDate: () => Date }).toDate === 'function'
  ) {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

// ---------------------------------------------------------------------------
// User Profiles
// ---------------------------------------------------------------------------
export async function fetchUserProfile(uid: string): Promise<UserProfileRecord | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      uid: String(d.uid || uid),
      email: String(d.email || ''),
      displayName: String(d.displayName || ''),
      qualification: (d.qualification || 'UNSET') as QualificationCode | 'UNSET',
      selectedSubjects: Array.isArray(d.selectedSubjects) ? d.selectedSubjects.map(String) : [],
      onboardingCompleted: Boolean(d.onboardingCompleted),
      theme: d.theme === 'dark' ? 'dark' : 'light',
      createdAt: toIsoString(d.createdAt),
      updatedAt: toIsoString(d.updatedAt),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function createUserProfile(input: {
  uid: string;
  email: string;
  displayName: string;
  theme?: 'light' | 'dark';
}): Promise<void> {
  const path = `users/${input.uid}`;
  try {
    await setDoc(doc(db, 'users', input.uid), {
      uid: input.uid,
      email: input.email.slice(0, 254),
      displayName: (input.displayName || '').slice(0, 100),
      qualification: 'UNSET',
      selectedSubjects: [],
      onboardingCompleted: false,
      theme: input.theme === 'dark' ? 'dark' : 'light',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateUserProfile(
  uid: string,
  patch: Partial<
    Pick<
      UserProfileRecord,
      'displayName' | 'qualification' | 'selectedSubjects' | 'onboardingCompleted' | 'theme'
    >
  >
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const sanitized: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (typeof patch.displayName === 'string') {
      sanitized.displayName = patch.displayName.trim().slice(0, 100);
    }
    if (patch.qualification) {
      sanitized.qualification = patch.qualification;
    }
    if (Array.isArray(patch.selectedSubjects)) {
      sanitized.selectedSubjects = patch.selectedSubjects
        .slice(0, 20)
        .map((s) => String(s).slice(0, 16));
    }
    if (typeof patch.onboardingCompleted === 'boolean') {
      sanitized.onboardingCompleted = patch.onboardingCompleted;
    }
    if (patch.theme === 'light' || patch.theme === 'dark') {
      sanitized.theme = patch.theme;
    }
    await updateDoc(doc(db, 'users', uid), sanitized);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function checkAdminDocExists(uid: string): Promise<boolean> {
  const path = `admins/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Student Bookmarks
// ---------------------------------------------------------------------------
export async function listUserBookmarks(uid: string): Promise<BookmarkRecord[]> {
  const path = `users/${uid}/bookmarks`;
  try {
    const q = query(collection(db, 'users', uid, 'bookmarks'), where('userId', '==', uid), limit(200));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          userId: String(data.userId || uid),
          itemId: String(data.itemId || d.id),
          itemType: (data.itemType === 'PAPER' ? 'PAPER' : 'QUESTION') as 'QUESTION' | 'PAPER',
          subjectCode: String(data.subjectCode || ''),
          title: String(data.title || ''),
          meta: String(data.meta || ''),
          createdAt: toIsoString(data.createdAt),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function addUserBookmark(
  uid: string,
  bookmark: Omit<BookmarkRecord, 'userId' | 'createdAt'>
): Promise<BookmarkRecord> {
  const docId = toFirestoreDocId(bookmark.itemId);
  const path = `users/${uid}/bookmarks/${docId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'bookmarks', docId), {
      userId: uid,
      itemId: docId,
      itemType: bookmark.itemType,
      subjectCode: bookmark.subjectCode.slice(0, 16),
      title: bookmark.title.slice(0, 200),
      meta: bookmark.meta.slice(0, 240),
      createdAt: serverTimestamp(),
    });
    return {
      userId: uid,
      itemId: docId,
      itemType: bookmark.itemType,
      subjectCode: bookmark.subjectCode,
      title: bookmark.title,
      meta: bookmark.meta,
      createdAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function removeUserBookmark(uid: string, itemId: string): Promise<void> {
  const docId = toFirestoreDocId(itemId);
  const path = `users/${uid}/bookmarks/${docId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'bookmarks', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Student Question Attempts & Completions
// ---------------------------------------------------------------------------
export async function listUserAttempts(uid: string): Promise<Record<string, QuestionAttemptRecord>> {
  const path = `users/${uid}/attempts`;
  try {
    const q = query(collection(db, 'users', uid, 'attempts'), where('userId', '==', uid), limit(500));
    const snap = await getDocs(q);
    const map: Record<string, QuestionAttemptRecord> = {};
    snap.docs.forEach((d) => {
      const data = d.data();
      const qId = String(data.questionId || d.id);
      map[qId] = {
        userId: String(data.userId || uid),
        questionId: qId,
        subjectCode: String(data.subjectCode || ''),
        topicId: String(data.topicId || ''),
        status: data.status === 'COMPLETED' ? 'COMPLETED' : 'ATTEMPTED',
        selectedOption: typeof data.selectedOption === 'string' ? data.selectedOption : undefined,
        isCorrect: typeof data.isCorrect === 'boolean' ? data.isCorrect : undefined,
        marksEarned: typeof data.marksEarned === 'number' ? data.marksEarned : undefined,
        marksPossible: typeof data.marksPossible === 'number' ? data.marksPossible : undefined,
        updatedAt: toIsoString(data.updatedAt),
      };
    });
    return map;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function upsertUserAttempt(
  uid: string,
  attempt: Omit<QuestionAttemptRecord, 'userId' | 'updatedAt'>
): Promise<QuestionAttemptRecord> {
  const docId = toFirestoreDocId(attempt.questionId);
  const path = `users/${uid}/attempts/${docId}`;
  try {
    const ref = doc(db, 'users', uid, 'attempts', docId);
    const existing = await getDoc(ref);
    const payload: Record<string, unknown> = {
      userId: uid,
      questionId: docId,
      subjectCode: attempt.subjectCode.slice(0, 16),
      topicId: attempt.topicId.slice(0, 64),
      status: attempt.status,
      updatedAt: serverTimestamp(),
    };
    if (typeof attempt.selectedOption === 'string') {
      payload.selectedOption = attempt.selectedOption.slice(0, 4);
    }
    if (typeof attempt.isCorrect === 'boolean') {
      payload.isCorrect = attempt.isCorrect;
    }
    if (typeof attempt.marksEarned === 'number' && !Number.isNaN(attempt.marksEarned)) {
      payload.marksEarned = Math.max(0, Math.min(100, attempt.marksEarned));
    }
    if (typeof attempt.marksPossible === 'number' && !Number.isNaN(attempt.marksPossible)) {
      payload.marksPossible = Math.max(0, Math.min(100, attempt.marksPossible));
    }

    if (existing.exists()) {
      const updatePatch: Record<string, unknown> = {
        status: payload.status,
        updatedAt: serverTimestamp(),
      };
      if ('selectedOption' in payload) updatePatch.selectedOption = payload.selectedOption;
      if ('isCorrect' in payload) updatePatch.isCorrect = payload.isCorrect;
      if ('marksEarned' in payload) updatePatch.marksEarned = payload.marksEarned;
      if ('marksPossible' in payload) updatePatch.marksPossible = payload.marksPossible;
      await updateDoc(ref, updatePatch);
    } else {
      await setDoc(ref, payload);
    }

    return {
      userId: uid,
      questionId: docId,
      subjectCode: attempt.subjectCode,
      topicId: attempt.topicId,
      status: attempt.status,
      selectedOption: attempt.selectedOption,
      isCorrect: attempt.isCorrect,
      marksEarned: attempt.marksEarned,
      marksPossible: attempt.marksPossible,
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// ---------------------------------------------------------------------------
// Student Practice Tests
// ---------------------------------------------------------------------------
export async function listUserPracticeTests(uid: string): Promise<PracticeTestRecord[]> {
  const path = `users/${uid}/practiceTests`;
  try {
    const q = query(
      collection(db, 'users', uid, 'practiceTests'),
      where('userId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          testId: d.id,
          userId: String(data.userId || uid),
          title: String(data.title || 'Practice Test'),
          qualification: (data.qualification || 'AS_LEVEL') as QualificationCode,
          subjectCode: String(data.subjectCode || ''),
          topicIds: Array.isArray(data.topicIds) ? data.topicIds.map(String) : [],
          questionIds: Array.isArray(data.questionIds) ? data.questionIds.map(String) : [],
          status: data.status === 'COMPLETED' ? 'COMPLETED' : 'IN_PROGRESS',
          timedSeconds: Number(data.timedSeconds || 0),
          elapsedSeconds: Number(data.elapsedSeconds || 0),
          scoreEarned: Number(data.scoreEarned || 0),
          scorePossible: Number(data.scorePossible || 0),
          correctCount: Number(data.correctCount || 0),
          totalQuestions: Number(data.totalQuestions || 1),
          answers: (data.answers && typeof data.answers === 'object'
            ? data.answers
            : {}) as PracticeTestRecord['answers'],
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        } as PracticeTestRecord;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createUserPracticeTest(
  uid: string,
  test: Omit<PracticeTestRecord, 'userId' | 'createdAt' | 'updatedAt'>
): Promise<PracticeTestRecord> {
  const docId = toFirestoreDocId(test.testId || `test_${Date.now()}`);
  const path = `users/${uid}/practiceTests/${docId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'practiceTests', docId), {
      userId: uid,
      title: test.title.slice(0, 160),
      qualification: test.qualification.slice(0, 32),
      subjectCode: test.subjectCode.slice(0, 16),
      topicIds: test.topicIds.slice(0, 40),
      questionIds: test.questionIds.slice(0, 100),
      status: test.status,
      timedSeconds: Math.max(0, Math.min(18000, Math.round(test.timedSeconds))),
      elapsedSeconds: Math.max(0, Math.min(18000, Math.round(test.elapsedSeconds))),
      scoreEarned: Math.max(0, Math.min(500, test.scoreEarned)),
      scorePossible: Math.max(0, Math.min(500, test.scorePossible)),
      correctCount: Math.max(0, Math.min(100, test.correctCount)),
      totalQuestions: Math.max(1, Math.min(100, test.totalQuestions)),
      answers: test.answers,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = new Date().toISOString();
    return {
      ...test,
      testId: docId,
      userId: uid,
      createdAt: now,
      updatedAt: now,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateUserPracticeTest(
  uid: string,
  testId: string,
  patch: Pick<
    PracticeTestRecord,
    'status' | 'elapsedSeconds' | 'scoreEarned' | 'scorePossible' | 'correctCount' | 'answers'
  >
): Promise<void> {
  const docId = toFirestoreDocId(testId);
  const path = `users/${uid}/practiceTests/${docId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'practiceTests', docId), {
      status: patch.status,
      elapsedSeconds: Math.max(0, Math.min(18000, Math.round(patch.elapsedSeconds))),
      scoreEarned: Math.max(0, Math.min(500, patch.scoreEarned)),
      scorePossible: Math.max(0, Math.min(500, patch.scorePossible)),
      correctCount: Math.max(0, Math.min(100, patch.correctCount)),
      answers: patch.answers,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---------------------------------------------------------------------------
// Public Catalog Overlays (Syllabus Config, Publication Rules, Question Overrides)
// ---------------------------------------------------------------------------
export async function listSyllabusConfigs(): Promise<SyllabusConfigRecord[]> {
  const path = 'syllabusConfig';
  try {
    const q = query(collection(db, 'syllabusConfig'), where('active', 'in', [true, false]), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        subjectCode: String(data.subjectCode || d.id),
        qualification: (data.qualification || 'A_LEVEL') as QualificationCode,
        name: String(data.name || ''),
        levelBreakdown: String(data.levelBreakdown || ''),
        description: String(data.description || ''),
        active: Boolean(data.active),
        topics: Array.isArray(data.topics) ? data.topics : [],
        updatedAt: toIsoString(data.updatedAt),
        updatedBy: String(data.updatedBy || ''),
      };
    });
  } catch {
    return [];
  }
}

export async function saveSyllabusConfig(
  record: Omit<SyllabusConfigRecord, 'updatedAt'>
): Promise<void> {
  const docId = toFirestoreDocId(record.subjectCode);
  const path = `syllabusConfig/${docId}`;
  try {
    await setDoc(doc(db, 'syllabusConfig', docId), {
      subjectCode: docId,
      qualification: record.qualification,
      name: record.name.trim().slice(0, 120),
      levelBreakdown: record.levelBreakdown.trim().slice(0, 160),
      description: record.description.trim().slice(0, 400),
      active: Boolean(record.active),
      topics: record.topics.slice(0, 80),
      updatedAt: serverTimestamp(),
      updatedBy: record.updatedBy.slice(0, 254),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function listPublicationRules(): Promise<Record<string, PublicationRuleRecord>> {
  const path = 'publicationRules';
  try {
    const q = query(
      collection(db, 'publicationRules'),
      where('scope', 'in', ['SUBJECT', 'PAPER', 'QUESTION']),
      limit(300)
    );
    const snap = await getDocs(q);
    const map: Record<string, PublicationRuleRecord> = {};
    snap.docs.forEach((d) => {
      const data = d.data();
      const id = String(data.resourceId || d.id);
      map[id] = {
        resourceId: id,
        scope: data.scope as PublicationRuleRecord['scope'],
        status: data.status as PublicationRuleRecord['status'],
        notes: String(data.notes || ''),
        updatedAt: toIsoString(data.updatedAt),
        updatedBy: String(data.updatedBy || ''),
      };
    });
    return map;
  } catch {
    return {};
  }
}

export async function savePublicationRule(
  rule: Omit<PublicationRuleRecord, 'updatedAt'>
): Promise<void> {
  const docId = toFirestoreDocId(rule.resourceId);
  const path = `publicationRules/${docId}`;
  try {
    await setDoc(doc(db, 'publicationRules', docId), {
      resourceId: docId,
      scope: rule.scope,
      status: rule.status,
      notes: rule.notes.trim().slice(0, 400),
      updatedAt: serverTimestamp(),
      updatedBy: rule.updatedBy.slice(0, 254),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deletePublicationRule(resourceId: string): Promise<void> {
  const docId = toFirestoreDocId(resourceId);
  const path = `publicationRules/${docId}`;
  try {
    await deleteDoc(doc(db, 'publicationRules', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function listQuestionOverrides(
  isAdminUser = false
): Promise<Record<string, QuestionOverrideRecord>> {
  const path = 'questionOverrides';
  try {
    const q = isAdminUser
      ? query(collection(db, 'questionOverrides'), limit(500))
      : query(
          collection(db, 'questionOverrides'),
          where('publicationStatus', 'in', ['AUTHORISED', 'REFERENCE_ONLY']),
          limit(500)
        );
    const snap = await getDocs(q);
    const map: Record<string, QuestionOverrideRecord> = {};
    snap.docs.forEach((d) => {
      const data = d.data();
      const qId = String(data.questionId || d.id);
      map[qId] = {
        questionId: qId,
        topicId: String(data.topicId || ''),
        topicIds: Array.isArray(data.topicIds) ? data.topicIds.map(String) : [],
        subtopic: String(data.subtopic || ''),
        marks: typeof data.marks === 'number' ? data.marks : undefined,
        msPageNumber: Number(data.msPageNumber || 1),
        msEndPageNumber: typeof data.msEndPageNumber === 'number' ? data.msEndPageNumber : undefined,
        msMatched: Boolean(data.msMatched),
        syllabusStatus: data.syllabusStatus === 'LEGACY_SYLLABUS' ? 'LEGACY_SYLLABUS' : 'CURRENT',
        contentOrigin:
          data.contentOrigin === 'ORIGINAL_PRACTICE' ? 'ORIGINAL_PRACTICE' : 'AUTHENTIC_PAST_PAPER',
        verificationStatus: data.verificationStatus as QuestionOverrideRecord['verificationStatus'],
        publicationStatus: data.publicationStatus as QuestionOverrideRecord['publicationStatus'],
        updatedAt: toIsoString(data.updatedAt),
        updatedBy: String(data.updatedBy || ''),
      };
    });
    return map;
  } catch {
    return {};
  }
}

export async function saveQuestionOverride(
  record: Omit<QuestionOverrideRecord, 'updatedAt'>
): Promise<void> {
  const docId = toFirestoreDocId(record.questionId);
  const path = `questionOverrides/${docId}`;
  try {
    const payload: Record<string, unknown> = {
      questionId: docId,
      topicId: record.topicId.slice(0, 64),
      topicIds: (record.topicIds.length > 0 ? record.topicIds : [record.topicId]).slice(0, 8),
      subtopic: (record.subtopic || '').slice(0, 160),
      msPageNumber: Math.max(1, Math.min(200, Math.round(record.msPageNumber || 1))),
      msMatched: Boolean(record.msMatched),
      syllabusStatus: record.syllabusStatus,
      contentOrigin: record.contentOrigin,
      verificationStatus: record.verificationStatus,
      publicationStatus: record.publicationStatus,
      updatedAt: serverTimestamp(),
      updatedBy: record.updatedBy.slice(0, 254),
    };
    if (typeof record.marks === 'number' && !Number.isNaN(record.marks)) {
      payload.marks = Math.max(0, Math.min(100, Math.round(record.marks)));
    }
    if (typeof record.msEndPageNumber === 'number' && !Number.isNaN(record.msEndPageNumber)) {
      payload.msEndPageNumber = Math.max(1, Math.min(200, Math.round(record.msEndPageNumber)));
    }
    await setDoc(doc(db, 'questionOverrides', docId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// ---------------------------------------------------------------------------
// Question & Platform Issue Reports
// ---------------------------------------------------------------------------
export async function createQuestionReport(input: {
  reporterUid: string;
  reporterEmail: string;
  resourceId: string;
  resourceType: QuestionReportRecord['resourceType'];
  category: QuestionReportRecord['category'];
  description: string;
}): Promise<string> {
  const reportId = toFirestoreDocId(`rep_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const path = `questionReports/${reportId}`;
  try {
    await setDoc(doc(db, 'questionReports', reportId), {
      reporterUid: input.reporterUid,
      reporterEmail: input.reporterEmail.slice(0, 254),
      resourceId: input.resourceId.slice(0, 128),
      resourceType: input.resourceType,
      category: input.category,
      description: input.description.trim().slice(0, 1000),
      status: 'OPEN',
      resolutionNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return reportId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function listQuestionReports(
  isAdminUser: boolean,
  uid?: string
): Promise<QuestionReportRecord[]> {
  const path = 'questionReports';
  try {
    const q = isAdminUser
      ? query(collection(db, 'questionReports'), limit(200))
      : query(
          collection(db, 'questionReports'),
          where('reporterUid', '==', uid || '__none__'),
          limit(100)
        );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          reportId: d.id,
          reporterUid: String(data.reporterUid || ''),
          reporterEmail: String(data.reporterEmail || ''),
          resourceId: String(data.resourceId || ''),
          resourceType: data.resourceType as QuestionReportRecord['resourceType'],
          category: data.category as QuestionReportRecord['category'],
          description: String(data.description || ''),
          status: data.status as QuestionReportRecord['status'],
          resolutionNote: String(data.resolutionNote || ''),
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function resolveQuestionReport(
  reportId: string,
  status: 'RESOLVED' | 'DISMISSED' | 'OPEN',
  resolutionNote: string
): Promise<void> {
  const docId = toFirestoreDocId(reportId);
  const path = `questionReports/${docId}`;
  try {
    await updateDoc(doc(db, 'questionReports', docId), {
      status,
      resolutionNote: resolutionNote.trim().slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---------------------------------------------------------------------------
// Admin Processing Jobs, Users Directory, Admins Registry & Genuine Usage Analytics
// ---------------------------------------------------------------------------
export async function listProcessingJobs(): Promise<ProcessingJobRecord[]> {
  const path = 'processingJobs';
  try {
    const q = query(collection(db, 'processingJobs'), limit(150));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          jobId: String(data.jobId || d.id),
          fileName: String(data.fileName || ''),
          subjectCode: String(data.subjectCode || ''),
          status: data.status as ProcessingJobRecord['status'],
          attempts: Number(data.attempts || 0),
          questionsExtracted: Number(data.questionsExtracted || 0),
          uncertainCount: Number(data.uncertainCount || 0),
          errorMessage: String(data.errorMessage || ''),
          createdBy: String(data.createdBy || ''),
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        };
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createProcessingJob(
  input: Omit<ProcessingJobRecord, 'createdAt' | 'updatedAt'>
): Promise<void> {
  const docId = toFirestoreDocId(input.jobId);
  const path = `processingJobs/${docId}`;
  try {
    await setDoc(doc(db, 'processingJobs', docId), {
      jobId: docId,
      fileName: input.fileName.slice(0, 200),
      subjectCode: input.subjectCode.slice(0, 16),
      status: input.status,
      attempts: Math.max(0, Math.min(10, input.attempts)),
      questionsExtracted: Math.max(0, Math.min(500, input.questionsExtracted)),
      uncertainCount: Math.max(0, Math.min(500, input.uncertainCount)),
      errorMessage: input.errorMessage.slice(0, 400),
      createdBy: input.createdBy.slice(0, 254),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateProcessingJob(
  jobId: string,
  patch: Pick<
    ProcessingJobRecord,
    'status' | 'attempts' | 'questionsExtracted' | 'uncertainCount' | 'errorMessage'
  >
): Promise<void> {
  const docId = toFirestoreDocId(jobId);
  const path = `processingJobs/${docId}`;
  try {
    await updateDoc(doc(db, 'processingJobs', docId), {
      status: patch.status,
      attempts: Math.max(0, Math.min(10, patch.attempts)),
      questionsExtracted: Math.max(0, Math.min(500, patch.questionsExtracted)),
      uncertainCount: Math.max(0, Math.min(500, patch.uncertainCount)),
      errorMessage: patch.errorMessage.slice(0, 400),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function listAllUsersAdmin(): Promise<UserProfileRecord[]> {
  const path = 'users';
  try {
    const snap = await getDocs(query(collection(db, 'users'), limit(200)));
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        uid: String(data.uid || d.id),
        email: String(data.email || ''),
        displayName: String(data.displayName || ''),
        qualification: (data.qualification || 'UNSET') as QualificationCode | 'UNSET',
        selectedSubjects: Array.isArray(data.selectedSubjects) ? data.selectedSubjects.map(String) : [],
        onboardingCompleted: Boolean(data.onboardingCompleted),
        theme: data.theme === 'dark' ? 'dark' : 'light',
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listAdminsAdmin(): Promise<AdminRoleRecord[]> {
  const path = 'admins';
  try {
    const snap = await getDocs(query(collection(db, 'admins'), limit(100)));
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        uid: String(data.uid || d.id),
        email: String(data.email || ''),
        grantedBy: String(data.grantedBy || ''),
        createdAt: toIsoString(data.createdAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function grantAdminRole(uid: string, email: string, grantedBy: string): Promise<void> {
  const docId = toFirestoreDocId(uid);
  const path = `admins/${docId}`;
  try {
    await setDoc(doc(db, 'admins', docId), {
      uid: docId,
      email: email.slice(0, 254),
      grantedBy: grantedBy.slice(0, 254),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function revokeAdminRole(uid: string): Promise<void> {
  const docId = toFirestoreDocId(uid);
  const path = `admins/${docId}`;
  try {
    await deleteDoc(doc(db, 'admins', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function recordUsageEvent(
  uid: string,
  eventType: UsageEventRecord['eventType'],
  subjectCode: string
): Promise<void> {
  const eventId = toFirestoreDocId(`evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  try {
    await setDoc(doc(db, 'usageEvents', eventId), {
      userId: uid,
      eventType,
      subjectCode: (subjectCode || 'ALL').slice(0, 16),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking analytics logging: never disrupt student study flow
  }
}

export async function listUsageEventsAdmin(): Promise<UsageEventRecord[]> {
  const path = 'usageEvents';
  try {
    const snap = await getDocs(
      query(collection(db, 'usageEvents'), orderBy('createdAt', 'desc'), limit(300))
    );
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        eventId: d.id,
        userId: String(data.userId || ''),
        eventType: data.eventType as UsageEventRecord['eventType'],
        subjectCode: String(data.subjectCode || ''),
        createdAt: toIsoString(data.createdAt),
      };
    });
  } catch {
    // Fallback without orderBy in case index isn't warm yet
    try {
      const snap = await getDocs(query(collection(db, 'usageEvents'), limit(300)));
      return snap.docs.map((d) => {
        const data = d.data();
        return {
          eventId: d.id,
          userId: String(data.userId || ''),
          eventType: data.eventType as UsageEventRecord['eventType'],
          subjectCode: String(data.subjectCode || ''),
          createdAt: toIsoString(data.createdAt),
        };
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  }
}

// ---------------------------------------------------------------------------
// Complete Account Data Erasure (Minor-Safe Privacy Compliance)
// ---------------------------------------------------------------------------
export async function deleteAllUserFirestoreData(uid: string): Promise<void> {
  const subcollections = ['bookmarks', 'attempts', 'practiceTests', 'revision'] as const;
  for (const sub of subcollections) {
    const q = query(collection(db, 'users', uid, sub), where('userId', '==', uid), limit(400));
    const snap = await getDocs(q);
    if (!snap.empty) {
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  }
  await deleteDoc(doc(db, 'users', uid));
}
