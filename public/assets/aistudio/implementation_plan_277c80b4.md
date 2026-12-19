# Syllabex — Multi-Qualification Cambridge Revision Platform

Upgrade the existing past-paper archive into **Syllabex**, a production-ready, multi-qualification Cambridge revision platform spanning O Level, IGCSE, AS Level, and A Level. The upgrade preserves all 1,740 existing papers and 15,903 indexed topical questions (2018–2026) while introducing Firebase Authentication and Firestore persistence, a clean academic sidebar interface, a rebuilt multi-tag topical index with copyright/publication governance, a timed Practice Test Builder with real topic analytics, and a role-protected Administrator Portal.

---

## User Review & Critical Decisions

> [!IMPORTANT]
> **Confirmed Phase 1 Decisions & Remaining Defaults**
> Please review the confirmed choices and the recommended defaults below before approving execution.

- **Confirmed — Platform Brand**: Rename the platform to **Syllabex** across all qualifications (O Level, IGCSE, AS Level, and A Level), with a clear independence disclaimer stating it is not affiliated with Cambridge International.
- **Confirmed — Initial O Level & IGCSE Subjects**: Pre-configure Core STEM subjects for **Cambridge O Level** (Mathematics 4024, Physics 5054, Chemistry 5070, Biology 5090, Computer Science 2210) and **Cambridge IGCSE** (Mathematics 0580, Physics 0625, Chemistry 0620, Biology 0610, Computer Science 0478) alongside all existing **AS & A Level** subjects (9709, 9700, 9702, 9701), plus full Admin tools to add any additional qualification, subject, or syllabus topic without code changes.
- **Confirmed — Access Model**: Public landing page and read-only browsing of authorised yearly and topical papers; signing in unlocks personalised dashboards, permanent qualification/subject onboarding, synced bookmarks, attempted/completed progress tracking, question reporting, and the Practice Test Builder.
- **Recommended Default (Skipped Question) — Publication & Copyright Status**: Every paper and question receives an explicit publication status (`AUTHORISED`, `REFERENCE_ONLY`, or `RESTRICTED`). Existing 2018–2026 indexed resources default to `AUTHORISED` so current study workflows remain intact immediately, while Administrators can toggle permissions per paper, subject, or document type at any time. Resources marked `REFERENCE_ONLY` display full syllabus metadata, page references, and permitted external access notes without rendering reproduced exam pages; `RESTRICTED` items remain hidden from students.
- **Firebase Authentication Provider Note**: Provisioning Firebase enables **Google Sign-In** automatically. We will implement complete **Email/Password Registration, Email Verification, and Password Recovery** flows in the app, and provide a quick 1-minute guide after setup to toggle on the Email/Password provider (and verify the published Cloud Run domain) inside the Firebase Console.
- **Administrator Bootstrap**: Your account (`huzaifahabib831@gmail.com`) will be configured as the bootstrapped verified Administrator alongside a Firestore `admins` collection so additional administrators can be promoted or revoked directly inside the Admin Console.

---

## 1. Overview & Core Concept

- **What It Does**: Syllabex unifies four Cambridge International qualification tiers into one fast, structured revision workspace. Students select their qualification and subjects once during onboarding, receive a personalised study dashboard, browse authorised yearly papers (QP, MS, Insert, Examiner Report, Grade Thresholds), drill topic-by-topic with pre-indexed split-screen Question Paper + Mark Scheme viewing, build timed Practice Tests with automatic MCQ marking and topic-weakness tracking, and bookmark or report issues on any question.
- **Target Audience**:
  - *Students (O Level, IGCSE, AS, A Level)* preparing for exams on desktop or mobile who need distraction-free revision, accurate mark scheme alignment, and honest progress tracking.
  - *Non-technical Administrators & Content Curators* who manage qualifications, syllabus trees, batch PDF uploads, uncertain topic classifications, duplicate/missing-paper audits, publication permissions, and user roles without touching code.
- **Key Value**: Replaces fragile client-side storage and single-tag keyword guessing with a persistent Firebase-backed user/progress layer, a preprocessed multi-tag topical index with confidence scoring and review queues, and real analytics driven strictly by actual student attempts.

---

## 2. User Experience & Visual Design

### Key User Flows
1. **Public Landing & Authentication**: Visitors land on a crisp academic overview explaining Syllabex's four qualification tracks, topical index, and practice test engine, with direct entry to **Browse Papers** (public read-only mode) or **Sign In / Create Account** (Google Sign-In popup or Email/Password with verification banner & password recovery modal).
2. **One-Time Student Onboarding**: On first sign-in, students select their **Qualification** (O Level, IGCSE, AS Level, A Level) and choose multiple **Subjects** filtered to that qualification. Selections persist permanently to their Firestore user profile (`onboardingCompleted: true`) and never repeat on future logins, while remaining editable at any time in **My Subjects** or **Settings**.
3. **Personalised Academic Workspace**: Authenticated students enter a structured sidebar shell with breadcrumbs and a live global search bar (searching subjects, paper codes like `9701/12/m/26`, and syllabus topics).
4. **Distraction-Free Split-Screen Question Viewer**: Clicking any yearly paper or topical question opens an uncluttered viewer—authorised Question Paper on the left, matched Mark Scheme on the right (with Hide/Reveal answer toggle, zoom controls, full-screen toggle, previous/next navigation, bookmark toggle, attempted/completed toggles, year/session/variant/paper filters, and a "Report Issue" dialog). On mobile viewports, the split view transitions into clean Question / Mark Scheme tabs within the 15% mobile sticky-height cap.
5. **Practice Test Builder & Honest Analytics**: Students select multiple topics, question types, years, and desired question count (bounded strictly by available verified questions), optionally enable a countdown timer, complete MCQs with automatic grading or self-mark structured items against the revealed mark scheme, and save their attempt to Firestore. **My Progress** aggregates real topic-level accuracy, completion rates, and weaker-topic recommendations—showing clear zero-states when no attempts exist yet.
6. **Private Admin Console**: Accessible exclusively to verified administrators (hidden from student navigation and guarded by Firestore security rules + server-side Firebase ID token verification). Provides tabbed workflows for Multi-File Upload, Qualifications & Subjects, Syllabus Topics/Subtopics, Processing & Retry Queue, Uncertain Classification Review, Duplicate/Missing Audits, Publication Permissions, User Management, and Genuine Usage Analytics.
7. **Trust, Privacy & Compliance Pages**: Dedicated footer-linked pages for **Privacy Policy** (minor-safe data minimisation + one-click account & data deletion in Settings), **Terms of Use**, **Copyright Policy**, **Contact**, and **Report an Issue**, plus a persistent non-affiliation statement.

### Visual Identity & Theme
- **Aesthetic Direction**: Calm, institutional academic precision inspired by modern university archives and high-craft study workspaces—zero visual clutter, zero pill-badge clutter, and zero decorative animations.
- **Color Palette & Mood** *(60-30-10 discipline, Light default + Optional Dark Mode via Tailwind v4 `@custom-variant dark`)*:
  - *60% Dominant Canvas*: Crisp white (`#FFFFFF`) and off-white (`#F8FAFC`) in light mode; deep slate navy (`#0B1220`) in dark mode.
  - *30% Structural Surfaces & Ink*: Dark navy primary typography (`#0F172A` light / `#F1F5F9` dark), muted slate metadata (`#475569` / `#94A3B8`), flat single-elevation hairline borders (`#E2E8F0` / `#1E293B`), subtle surface elevation (`#FFFFFF` / `#111B2E`).
  - *10% Focused Accents*: Refined academic indigo (`#4F46E5` light / `#6366F1` dark) reserved strictly for primary CTAs, active sidebar indicators, and focus rings; semantic green (`#15803D`), amber (`#B45309`), and crimson (`#B91C1C`) paired with explicit text labels (never color alone).
- **Typography & Hierarchy**:
  - *Display & UI*: `Plus Jakarta Sans` (Regular 400 and SemiBold/Bold 600–700, `text-wrap: balance` on headlines).
  - *Paper Codes, Metrics & Timestamps*: `IBM Plex Mono` with strict `tabular-nums` alignment across tables, scores, and countdown timers.
  - *Zero-Pill Metadata*: Year, session, variant, difficulty, marks, and verification statuses render as clean inline text separated by `·` or subtle typographic indicators rather than stacked capsule chips.
- **Layout & Navigation Structure**:
  - *Left Sidebar (`256px` collapsible drawer on mobile)*: **Dashboard**, **My Subjects**, **Yearly Past Papers**, **Topical Past Papers**, **Practice Tests**, **Bookmarks**, **My Progress**, **Settings** (+ **Admin Console** strictly for verified admins).
  - *Top Header Bar*: Contextual **Breadcrumbs** on the left, **Global Search Bar** in the center, and **Theme Toggle + Account Menu** on the right (single-line controls, never wrapping).
- **Interactive Feedback & Motion**: Routine transitions settle in 150–180ms using compositor-only `transform`/`opacity` curves, respecting `prefers-reduced-motion`, with skeleton loading rows, actionable empty states, and clear error banners.

---

## 3. Key Product Decisions & Trade-Offs

### Decision 1: Root-Cause Rebuild of the Topical Question System
- **Audit Findings in Current Codebase**:
  1. The previous syllabus catalog was deleted and hardcoded only 4 AS/A-Level subjects; all 15,903 existing indexed questions currently have `marks: null`, 1,743 lack mark scheme matches, and each holds only one `topicId` with no confidence score, no subtopic, no multi-topic tagging, and no syllabus-version relevance flag.
  2. Client-side packet generation re-fetches full source PDFs and applies fixed coordinate crops that can clip diagrams or tables located slightly outside text-line bounds.
  3. No persistent job queue, duplicate SHA-256 rejection log, or admin review workflow exists for uncertain classifications.
- **Chosen Approach**:
  - Restore and expand the multi-qualification syllabus registry (preserving 100% of existing `9700-*`, `9701-*`, `9702-*`, `9709-*` topic IDs so zero existing questions orphan) and sync custom qualifications/subjects/topics via Firestore.
  - Upgrade the preprocessed server-side indexer to extract **multi-topic tags** (`topicIds[]`), **subtopic**, **marks** (parsed from `[n]` bracket patterns & MS tables), **classification confidence** (`0–1`), **uncertainty flags** (`NEEDS_REVIEW` when confidence is low or ambiguous), **syllabus relevance** (`CURRENT` vs `LEGACY_SYLLABUS` based on syllabus change years), **content origin** (`AUTHENTIC_PAST_PAPER` vs `ORIGINAL_PRACTICE`), and **expanded diagram-safe page bounds** (preserving surrounding figure/table regions and contextual header stems).
  - Never send yearly PDF collections to Gemini on student topic selection—students query the pre-indexed database instantaneously. Optional AI assistance is restricted to targeted single-question study help or admin-initiated reclassification jobs.
- **Why**: Guarantees instant topic loading, eliminates diagram clipping and misclassified single-tag dead ends, and creates an auditable human-in-the-loop review pipeline.

### Decision 2: Hybrid Persistence Architecture (Firestore + Seeded Archive Index + Persistent File Storage)
- **Chosen Approach**:
  - **Firestore** is the authoritative persistent database for all dynamic & user-owned data: user profiles & qualification/subject preferences, bookmarks, question attempt/completion logs, saved Practice Tests & topic performance analytics, question issue reports, custom qualifications/subjects/syllabus topics, publication permission overrides, admin-curated question reclassifications & verifications, processing job logs, and admin role assignments.
  - **Pre-Indexed Archive Seed + Persistent File Store**: The existing 1,740 papers and 15,903 indexed question records remain preserved intact in the server's compressed catalog index merged seamlessly with Firestore overlays (reclassifications, marks, multi-topic tags, publication permissions, and newly uploaded papers). Uploaded PDFs persist on server storage with SHA-256 deduplication and automatic on-demand watermark cleaning for authorised archive assets.
- **Why**: Writing 15,903 individual question documents on boot would burn through Firestore Enterprise free-tier daily write quotas (40k write units/day) immediately and slow cold starts. Merging the immutable base archive index with live Firestore curation/permission/user collections delivers sub-second reads, preserves every single 2018–2026 paper, stays well within free-tier quotas, and guarantees zero reliance on `localStorage` as a database.

### Decision 3: Firebase Auth + Firestore Security Rules + Server-Side Token Verification
- **Chosen Approach**:
  - Use the **client-side Firebase SDK** (`firebase/auth`, `firebase/firestore`) with strict **Firestore Security Rules** (Eight Pillars: default-deny catch-all, strict field allowlists & size limits, PII isolation under owner/admin-only profiles, `email_verified == true` checks for verified writes, and `admins/{uid}` + bootstrapped verified admin email for RBAC).
  - Protect all Express `/api/admin/*` routes (file upload, reprocessing, catalog mutation, watermark cleaning, link scanning) with **server-side Firebase ID token verification** (`verifyIdToken`) + per-IP/user rate limiting, strict input validation, SSRF allowlisting, and path confinement.
- **Why**: Works reliably across both Google-hosted (Starter Tier) Firebase projects and standard Google Cloud projects without requiring ungrantable IAM service-account roles, while enforcing genuine server-side authorization on every privileged backend route.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### System Architecture & Component Hierarchy

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                             SYLLABEX WEB CLIENT                            │
│  ┌──────────────────────┐   ┌──────────────────────────────────────────┐   │
│  │  Firebase Auth Gate  │   │  App Shell (Sidebar + Breadcrumbs +      │   │
│  │  Google + Email/Pass │   │  Global Search + Light/Dark Theme)       │   │
│  │  Verify + Reset Flow │   └────────────────────┬─────────────────────┘   │
│  └──────────┬───────────┘                        │                         │
│             │               ┌────────────────────┼────────────────────┐    │
│             ▼               ▼                    ▼                    ▼    │
│  ┌────────────────┐ ┌───────────────┐  ┌──────────────────┐ ┌───────────┐  │
│  │ Public Landing │ │ Student Views │  │ Split-Screen     │ │ Private   │  │
│  │ + Onboarding   │ │ • Dashboard   │  │ Question Viewer  │ │ Admin     │  │
│  │ + Legal Pages  │ │ • My Subjects │  │ • QP / MS Panes  │ │ Console   │  │
│  │                │ │ • Yearly      │  │ • Mobile Tabs    │ │ • Uploads │  │
│  │                │ │ • Topical     │  │ • Hide/Reveal MS │ │ • Topics  │  │
│  │                │ │ • Practice    │  │ • Zoom/Fullscrn  │ │ • Review  │  │
│  │                │ │ • Bookmarks   │  │ • Report Issue   │ │ • Rights  │  │
│  │                │ │ • Progress    │  │ • Bookmark/Done  │ │ • Users   │  │
│  │                │ │ • Settings    │  │                  │ │ • Stats   │  │
│  └───────┬────────┘ └───────┬───────┘  └────────┬─────────┘ └─────┬─────┘  │
└──────────┼──────────────────┼───────────────────┼─────────────────┼────────┘
           │                  │                   │                 │
           ▼                  ▼                   ▼                 ▼
┌───────────────────────────────┐      ┌─────────────────────────────────────┐
│   FIREBASE AUTH & FIRESTORE   │      │    EXPRESS API SERVER (Cloud Run)   │
│ • users/{uid} (PII-isolated)  │      │ • /api/catalog (Merged Index +      │
│ • users/{uid}/bookmarks       │      │   Publication Status Filter)        │
│ • users/{uid}/attempts        │      │ • /api/pdfs/:assetId (Auth-checked  │
│ • users/{uid}/practiceTests   │      │   clean PDF delivery + LRU cache)   │
│ • questionOverrides/{qId}     │      │ • /api/admin/* (Firebase ID Token   │
│ • publicationRules/{id}       │      │   + Admin Role + Rate Limiter):     │
│ • syllabusConfig/{subjectId}  │      │   - Multi-PDF Upload & SHA-256      │
│ • questionReports/{reportId}  │      │     Duplicate Guard                 │
│ • processingJobs/{jobId}      │      │   - Preprocessed Question & MS      │
│ • admins/{uid}                │      │     Indexer (Multi-tag + Marks +    │
│                               │      │     Confidence + Retry Queue)       │
│  [Hardened firestore.rules]   │      │ • /api/chat (Optional Study Tutor)  │
└───────────────────────────────┘      └─────────────────────────────────────┘
```

### Data Model & Security Safeguards
- **User & Minor-Safe Privacy Records** (`users/{uid}` and subcollections `bookmarks`, `attempts`, `practiceTests`): Strictly owner-readable/writable (`request.auth.uid == userId`) plus admin read for user management. Collects only minimal study fields (display name, email, qualification, selected subject codes, theme preference, onboarding status). **Settings** includes a full **Delete My Account & Data** workflow that purges all user subcollections, profile document, and Firebase Auth account.
- **Preprocessed Topical Index & Overrides** (`questionOverrides/{questionId}`, `publicationRules/{resourceId}`, `syllabusConfig/{subjectCode}`): Public/student readable for active catalog rendering; strictly **Admin-only write**. Stores `qualification`, `syllabusCode`, `subject`, `year`, `session`, `paperNumber`, `variant`, `questionNumber`, `subQuestion`, `topicIds[]`, `subtopic`, `marks`, `sourceRef`, `msRef`, `confidenceScore`, `syllabusStatus`, `contentOrigin`, `publicationStatus`, `processingStatus`, and `verificationStatus`.
- **Issue Reports & Processing Jobs** (`questionReports/{reportId}`, `processingJobs/{jobId}`): Authenticated verified students can submit reports (bounded lengths, strict field allowlist) and read only their own reports; admins can list, triage, and resolve all reports and manage persistent indexing jobs with automatic retry tracking.
- **Security Controls**:
  - Server-side rate limiting on auth-sensitive, upload, PDF, and chat endpoints.
  - Strict payload validation matching `firebase-blueprint.json` schemas verbatim, preventing shadow fields, oversized payloads, or role self-escalation.
  - Every admin backend mutation verifies the caller's Firebase ID token and admin authorization before touching files or catalog state.

### Interactive Component & State Mapping
- **Auth & Onboarding Context**: Subscribes to `onAuthStateChanged`, exposes `user`, `profile`, `isAdmin`, `emailVerified`, `signInWithGoogle`, `registerWithEmail`, `signInWithEmail`, `resendVerification`, `sendPasswordReset`, `logout`, and `deleteAccount`. Automatically opens the Onboarding wizard only when `user && !profile.onboardingCompleted`.
- **Unified Catalog & Index Store**: Hydrates from `/api/catalog` + Firestore overlays (`syllabusConfig`, `publicationRules`, `questionOverrides`) with live filtering by qualification, subject, year (2018–2026), session, variant, paper number, document type, topic/subtopic, difficulty, syllabus relevance, and global search query.
- **Practice Test Engine**: Filters only verified, authorised questions matching selected topics, question types, and years; creates a persistent test session document in Firestore; tracks timer state, MCQ selections, auto-scoring, structured self-marking, and updates per-topic mastery aggregates on completion.
- **Split-Screen Viewer**: Synchronises left QP canvas/region and right MS canvas/region, toggles blurred/hidden answer state, switches smoothly to mobile tabs below `lg` breakpoint, and writes bookmark/attempt/report actions directly to Firestore (prompting sign-in gracefully if browsing as a guest).
- **Admin Console**: Full CRUD for Qualifications/Subjects/Topics, multi-file drag-and-drop PDF uploader with SHA-256 duplicate detection and live indexing progress, Uncertain Classification Review queue (approve, assign multiple topics, edit marks/MS page, flag legacy syllabus), Publication Rights manager, User Directory & role manager, and real Firestore-aggregated Usage Analytics.

### Verification & Quality Assurance Plan
Before marking implementation complete, we will execute automated and live end-to-end verification covering:
1. Firebase provisioning, `firebase-blueprint.json`, ESLint security rules audit (`@firebase/eslint-plugin-security-rules`), Red Team rules checks, and `DeployRules`.
2. Compilation (`npm run build`), TypeScript strict check (`tsc --noEmit`), and Node 22 production server verification.
3. End-to-end checks for account registration/login/onboarding persistence, yearly 2018–2026 resource retrieval, topical multi-tag filtering & marks/MS matching, diagram-safe viewer rendering, empty search states, failed PDF handling & retry queue, SHA-256 duplicate rejection, practice test scoring & progress persistence, admin route protection (401/403 for non-admins), responsive desktop/mobile layouts, and an audit of a representative sample of indexed questions against their source PDFs.
