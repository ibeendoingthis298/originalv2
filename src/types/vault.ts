export type QualificationCode = 'O_LEVEL' | 'IGCSE' | 'AS_LEVEL' | 'A_LEVEL';
export type QualificationPreference = QualificationCode | 'UNSET';
export type SubjectCode = string;
export type SessionCode = 'm' | 's' | 'w';
export type SessionLabel = 'Feb/Mar' | 'May/June' | 'Oct/Nov';
export type DocType = 'QP' | 'MS' | 'IN' | 'ER' | 'GT';
export type VerificationStatus =
  | 'VERIFIED'
  | 'NEEDS_REVIEW'
  | 'PENDING_VERIFICATION'
  | 'AWAITING_TOPIC_VERIFICATION';
export type PublicationStatus = 'AUTHORISED' | 'REFERENCE_ONLY' | 'RESTRICTED';
export type SyllabusRelevanceStatus = 'CURRENT' | 'LEGACY_SYLLABUS';
export type ContentOrigin = 'AUTHENTIC_PAST_PAPER' | 'ORIGINAL_PRACTICE';
export type ProcessingStatus = 'INDEXED' | 'QUEUED' | 'PROCESSING' | 'FAILED' | 'NEEDS_REVIEW';
export type QuestionType = 'Structured' | 'Multiple Choice' | 'Practical / Data' | 'Proof / Derivation';
export type QuestionDifficulty = 'Easy' | 'Medium' | 'Hard';

export interface QualificationMeta {
  code: QualificationCode;
  label: string;
  shortLabel: string;
  description: string;
  ageGroup: string;
}

export interface StandardComponent {
  component: string;
  paperNum: string;
  title: string;
  level: 'O Level' | 'IGCSE' | 'AS' | 'A2';
  hasInsert: boolean;
  sessions: SessionCode[];
}

export interface SubjectMeta {
  code: SubjectCode;
  slug: string;
  name: string;
  qualifications: QualificationCode[];
  levelBreakdown: string;
  badgeClass: string;
  accentBg: string;
  accentText: string;
  gradient: string;
  description: string;
  syllabusChangeYear?: number;
  standardComponents: StandardComponent[];
  isCustom?: boolean;
}

export interface SyllabusTopic {
  topicId: string;
  subjectCode: SubjectCode;
  paperGroup: string;
  objectiveCode: string;
  topicName: string;
  subtopics?: string[];
  syllabusVersion?: string;
  deprecatedBeforeYear?: number;
}

export interface PdfAsset {
  assetId: string;
  paperId: string;
  assetType: DocType;
  sourceType: 'OFFICIAL_EXTERNAL_URL' | 'ADMIN_UPLOADED_BLOB' | 'INDEXEDDB_PERSISTED_BLOB' | 'UNAVAILABLE';
  url: string | null;
  fileName: string;
  sha256?: string | null;
  hasIndexedDbBlob?: boolean;
  verifiedAt?: string;
}

export interface YearlyPaper {
  paperId: string;
  qualification?: QualificationCode;
  subjectCode: SubjectCode;
  year: number;
  session: SessionLabel;
  sessionCode: SessionCode;
  level: 'O Level' | 'IGCSE' | 'AS' | 'A2' | 'AS & A2';
  component: string;
  paperNum: string;
  componentTitle: string;
  hasInsert: boolean;
  qpAssetId: string | null;
  msAssetId: string | null;
  erAssetId: string | null;
  insertAssetId: string | null;
  gtAssetId?: string | null;
  verificationStatus: 'VERIFIED' | 'PENDING_VERIFICATION';
  publicationStatus?: PublicationStatus;
  publicationNote?: string;
}

export interface TopicalQuestion {
  questionId: string;
  qualification?: QualificationCode;
  subjectCode: SubjectCode;
  topicId: string;
  topicIds?: string[];
  subtopic?: string;
  paperId: string;
  year: number;
  session: SessionLabel;
  sessionCode: SessionCode;
  component: string;
  questionNumber: string;
  subQuestion: string;
  qpPageNumber: number;
  qpEndPageNumber?: number;
  msPageNumber: number;
  msEndPageNumber?: number;
  msMatched?: boolean;
  marks: number | null;
  questionType: QuestionType;
  difficulty?: QuestionDifficulty;
  verificationStatus: VerificationStatus;
  processingStatus?: ProcessingStatus;
  confidenceScore?: number;
  confidenceLabel?: 'HIGH' | 'MEDIUM' | 'LOW_NEEDS_REVIEW';
  syllabusStatus?: SyllabusRelevanceStatus;
  contentOrigin?: ContentOrigin;
  publicationStatus?: PublicationStatus;
  sourceRef?: string;
  msRef?: string;
  sourceNote: string;
}

export interface RelationalDbState {
  schemaVersion: string;
  yearlyPapers: Record<string, YearlyPaper>;
  pdfAssets: Record<string, PdfAsset>;
  topicalQuestions: Record<string, TopicalQuestion>;
}

export type McqOption = 'A' | 'B' | 'C' | 'D';

export interface MsSummaryRow {
  part: string;
  answer: string;
  marks: string;
  guidance?: string;
}

export interface TopicalPacketQuestionItem {
  packetIndex: number;
  questionId: string;
  paperId: string;
  subjectCode: SubjectCode;
  year: number;
  session: SessionLabel;
  component: string;
  questionNumber: string;
  subQuestion?: string;
  questionType?: QuestionType;
  qpStartPage: number;
  qpEndPage?: number;
  msStartPage?: number;
  msEndPage?: number;
  qpPageRegions?: Array<{
    pageNum: number;
    bottomY: number;
    topY: number;
    options?: Array<{
      option: McqOption;
      x: number;
      y: number;
      width: number;
      height: number;
      layout: 'vertical' | 'horizontal' | 'grid';
    }>;
    subPartRegions?: Array<{
      label: string;
      bottomY: number;
      topY: number;
    }>;
  }>;
  msPageRegions?: Array<{
    pageNum: number;
    bottomY: number;
    topY: number;
  }>;
  msSummaryRows?: MsSummaryRow[];
  correctAnswer?: McqOption | null;
}

export interface ViewerContext {
  record: TopicalQuestion | YearlyPaper;
  paper: YearlyPaper | null;
  topicObj: SyllabusTopic | null;
  qpAsset: PdfAsset | null;
  msAsset: PdfAsset | null;
  erAsset: PdfAsset | null;
  insertAsset: PdfAsset | null;
  gtAsset?: PdfAsset | null;
  qpPage: number;
  msPage: number;
  initialDocType: DocType;
  openSplitMs?: boolean;
  publicationStatus?: PublicationStatus;
  publicationNote?: string;
  mcqPacketItems?: TopicalPacketQuestionItem[];
  questionQueue?: TopicalQuestion[];
  questionQueueIndex?: number;
}

export interface RecentViewItem {
  id: string;
  type: 'topical' | 'yearly';
  subjectCode: SubjectCode;
  title: string;
  meta: string;
  viewedAt: string;
}

export interface ImportReport {
  timestamp: string;
  entityType: 'TOPICAL_QUESTIONS' | 'YEARLY_PAPERS';
  totalRows: number;
  insertedCount: number;
  skippedDuplicatesCount: number;
  rejectedCount: number;
  missingPdfFlagsCount: number;
  rejectedDetails: string[];
  insertedIds: string[];
}

export interface DuplicateDocItem {
  id: string;
  fileName: string;
  sha256: string;
  reason: string;
  timestamp: string;
}

export interface BadMetaItem {
  id: string;
  fileName: string;
  reason: string;
  suggestedSyllabus: SubjectCode;
  suggestedYear: number;
  suggestedSession: SessionLabel;
  suggestedComponent: string;
  suggestedDocType: DocType;
  blob?: Blob;
  sha256?: string;
}

export interface BrokenLinkItem {
  id: string;
  paperId?: string;
  docType?: DocType;
  url: string;
  reason: string;
  timestamp: string;
}

export interface DiscoveredRemoteLink {
  url: string;
  fileName: string;
  subjectCode: SubjectCode | null;
  year: number | null;
  sessionCode: SessionCode | null;
  component: string | null;
  docType: DocType | null;
  selected: boolean;
}

export interface PipelineWorkItem {
  kind: 'LOCAL_FILE' | 'REMOTE_MANIFEST_ITEM' | 'REMOTE_PDF_URL' | 'SYLLABUS_SLOT_AUDIT';
  label: string;
  file?: File;
  row?: Record<string, string>;
  remoteLink?: DiscoveredRemoteLink;
  subjectCode?: SubjectCode;
  year?: number;
  sessionCode?: SessionCode;
  component?: string;
  paperId?: string;
}

export interface PipelineJobState {
  jobId: string | null;
  status: 'IDLE' | 'RUNNING' | 'PAUSED' | 'INTERRUPTED' | 'COMPLETED';
  cursorIndex: number;
  totalQueueItems: number;
  currentSubject: string;
  currentYear: string;
  currentSession: string;
  papersDiscovered: number;
  papersDownloaded: number;
  papersImported: number;
  failedImports: number;
  completionPct: number;
  processedHashes: string[];
  duplicateDocuments: DuplicateDocItem[];
  incorrectMetadata: BadMetaItem[];
  brokenLinks: BrokenLinkItem[];
  retryQueue: Array<{ item: PipelineWorkItem; error: string; attempts: number }>;
  logs: string[];
  lastUpdated: string | null;
}

export interface TestSuiteResult {
  ranAt: string;
  allPassed: boolean;
  tests: Array<{
    name: string;
    passed: boolean;
    detail: string;
  }>;
}

// -----------------------------------------------------------------------------
// Firestore Domain Entities (Synced verbatim with firebase-blueprint.json)
// -----------------------------------------------------------------------------

export interface UserProfileRecord {
  uid: string;
  email: string;
  displayName: string;
  qualification: QualificationPreference;
  selectedSubjects: SubjectCode[];
  onboardingCompleted: boolean;
  theme: 'light' | 'dark';
  createdAt: string;
  updatedAt: string;
}
export type UserProfile = UserProfileRecord;

export interface BookmarkRecord {
  userId: string;
  itemId: string;
  itemType: 'QUESTION' | 'PAPER';
  subjectCode: SubjectCode;
  title: string;
  meta: string;
  createdAt: string;
}
export type UserBookmark = BookmarkRecord;

export interface QuestionAttemptRecord {
  userId: string;
  questionId: string;
  subjectCode: SubjectCode;
  topicId: string;
  status: 'ATTEMPTED' | 'COMPLETED';
  selectedOption?: string;
  isCorrect?: boolean;
  marksEarned?: number;
  marksPossible?: number;
  updatedAt: string;
}
export type QuestionAttempt = QuestionAttemptRecord;

export interface PracticeTestAnswerEntry {
  selectedOption?: McqOption;
  correctOption?: McqOption | null;
  isCorrect?: boolean;
  selfMarks?: number;
  maxMarks?: number;
  topicId?: string;
}

export interface PracticeTestRecord {
  testId: string;
  userId: string;
  title: string;
  qualification: QualificationCode;
  subjectCode: SubjectCode;
  topicIds: string[];
  questionIds: string[];
  status: 'IN_PROGRESS' | 'COMPLETED';
  timedSeconds: number;
  elapsedSeconds: number;
  scoreEarned: number;
  scorePossible: number;
  correctCount: number;
  totalQuestions: number;
  answers: Record<string, PracticeTestAnswerEntry>;
  createdAt: string;
  updatedAt: string;
}
export type PracticeTestSession = PracticeTestRecord;

export interface AdminRoleRecord {
  uid: string;
  email: string;
  grantedBy: string;
  createdAt: string;
}

export interface SyllabusConfigRecord {
  subjectCode: SubjectCode;
  qualification: QualificationCode;
  name: string;
  levelBreakdown: string;
  description: string;
  active: boolean;
  topics: SyllabusTopic[];
  updatedAt: string;
  updatedBy: string;
}
export type SyllabusConfigDoc = SyllabusConfigRecord;

export interface PublicationRuleRecord {
  resourceId: string;
  scope: 'SUBJECT' | 'PAPER' | 'QUESTION';
  status: PublicationStatus;
  notes: string;
  updatedAt: string;
  updatedBy: string;
}
export type PublicationRuleDoc = PublicationRuleRecord;

export interface QuestionOverrideRecord {
  questionId: string;
  topicId: string;
  topicIds: string[];
  subtopic: string;
  marks?: number;
  msPageNumber: number;
  msEndPageNumber?: number;
  msMatched: boolean;
  syllabusStatus: SyllabusRelevanceStatus;
  contentOrigin: ContentOrigin;
  verificationStatus: VerificationStatus;
  publicationStatus: PublicationStatus;
  updatedAt: string;
  updatedBy: string;
}
export type QuestionOverrideDoc = QuestionOverrideRecord;

export type ReportCategory =
  | 'WRONG_TOPIC'
  | 'WRONG_MARK_SCHEME'
  | 'MISSING_DIAGRAM'
  | 'COPYRIGHT_CONCERN'
  | 'BROKEN_FILE'
  | 'OTHER';

export interface QuestionReportRecord {
  reportId: string;
  reporterUid: string;
  reporterEmail: string;
  resourceId: string;
  resourceType: 'QUESTION' | 'PAPER' | 'PLATFORM';
  category: ReportCategory;
  description: string;
  status: 'OPEN' | 'RESOLVED' | 'DISMISSED';
  resolutionNote: string;
  createdAt: string;
  updatedAt: string;
}
export type QuestionReportDoc = QuestionReportRecord;

export interface ProcessingJobRecord {
  jobId: string;
  fileName: string;
  subjectCode: string;
  status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'DUPLICATE';
  attempts: number;
  questionsExtracted: number;
  uncertainCount: number;
  errorMessage: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}
export type ProcessingJobDoc = ProcessingJobRecord;

export interface UsageEventRecord {
  eventId: string;
  userId: string;
  eventType: 'VIEW_PAPER' | 'VIEW_QUESTION' | 'COMPLETE_TEST' | 'SEARCH';
  subjectCode: string;
  createdAt: string;
}
export type UsageEventDoc = UsageEventRecord;

