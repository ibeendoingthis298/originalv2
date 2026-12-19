import React from 'react';
import { ArrowLeft, Flag, Mail, Scale, ShieldCheck } from 'lucide-react';

export type LegalPageId = 'privacy' | 'terms' | 'copyright' | 'contact' | 'report';

interface LegalPagesProps {
  page: LegalPageId;
  onSelectPage: (page: LegalPageId) => void;
  onBack: () => void;
  onOpenReportModal: () => void;
}

const TABS: Array<{ id: LegalPageId; label: string }> = [
  { id: 'privacy', label: 'Privacy Policy' },
  { id: 'terms', label: 'Terms of Use' },
  { id: 'copyright', label: 'Copyright Policy' },
  { id: 'contact', label: 'Contact' },
  { id: 'report', label: 'Report an Issue' },
];

export const LegalPages: React.FC<LegalPagesProps> = ({
  page,
  onSelectPage,
  onBack,
  onOpenReportModal,
}) => {
  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back
        </button>

        <nav aria-label="Legal sections" className="flex flex-wrap items-center gap-1.5">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onSelectPage(t.id)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                page === t.id
                  ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </div>

      <article className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 space-y-5 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
        {page === 'privacy' && (
          <>
            <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400">
              <ShieldCheck className="w-5 h-5" />
              <span className="text-xs font-semibold uppercase tracking-wider">Privacy &amp; Student Safety</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
              Privacy Policy
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Effective Date: December 2026 · Designed for secondary and sixth-form students
            </p>

            <section className="space-y-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                1. Data Minimisation for Young Learners
              </h2>
              <p>
                Syllabex collects only the minimum information required to provide personalised Cambridge revision: your email address (via Firebase Authentication), an optional display name, your chosen qualification pathway, selected subjects, saved bookmarks, question completion records, and practice test scores. We never sell student data, display behavioural advertising, or collect unnecessary personal details such as home addresses or phone numbers.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                2. Authentication &amp; Security
              </h2>
              <p>
                Accounts are protected by Firebase Authentication with verified email enforcement. Your study records are stored in Firestore under strict per-user access controls so no other student can read or alter your profile, bookmarks, or scores.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                3. Account &amp; Data Deletion
              </h2>
              <p>
                Students (or parents/guardians acting on their behalf) can permanently erase their account and all associated bookmarks, question attempts, and practice test records at any time from <strong>Settings &rarr; Delete Account &amp; Personal Data</strong>.
              </p>
            </section>
          </>
        )}

        {page === 'terms' && (
          <>
            <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400">
              <Scale className="w-5 h-5" />
              <span className="text-xs font-semibold uppercase tracking-wider">Platform Agreement</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
              Terms of Use
            </h1>
            <p>
              By accessing Syllabex, you agree to use the platform strictly for personal, non-commercial educational revision.
            </p>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>Independent Platform:</strong> Syllabex is an independent educational study tool and is not affiliated with, endorsed by, or officially connected to Cambridge University Press &amp; Assessment or Cambridge Assessment International Education.
              </li>
              <li>
                <strong>Academic Integrity:</strong> Past-paper indexes, mark scheme alignments, and practice test grading are provided as revision aids. Always consult official syllabus specifications and your school teachers for formal examination entry and assessment rules.
              </li>
              <li>
                <strong>Acceptable Use:</strong> Automated bulk scraping, attempts to bypass authentication or publication-rights restrictions, and abusive issue reports are prohibited.
              </li>
            </ul>
          </>
        )}

        {page === 'copyright' && (
          <>
            <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400">
              <Scale className="w-5 h-5" />
              <span className="text-xs font-semibold uppercase tracking-wider">Intellectual Property &amp; Rights</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
              Copyright &amp; Publication Rights Policy
            </h1>
            <p>
              Syllabex respects the intellectual property rights of examination boards, educators, and publishers.
            </p>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>Rights-Gated Reproduction:</strong> Every syllabus, yearly paper, and indexed question carries an explicit publication status (<code>AUTHORISED</code>, <code>REFERENCE_ONLY</code>, or <code>RESTRICTED</code>). Full embedded PDF examination materials are displayed only where appropriate publication permissions have been established.
              </li>
              <li>
                <strong>Reference-Only Mode:</strong> Where reproduction rights are pending or limited, Syllabex displays only permitted bibliographic reference metadata (syllabus code, year, session, paper number, question reference, and syllabus topic) without embedding protected PDF content.
              </li>
              <li>
                <strong>Authenticity Guarantee:</strong> Syllabex never fabricates fictional past papers or paraphrases official examination questions and passes them off as authentic exam materials. Any original practice material is explicitly labelled <code>Original Practice Question</code>.
              </li>
              <li>
                <strong>Takedown &amp; Rights Notice:</strong> Rights holders may submit an immediate notice via the Contact or Report an Issue workflow; verified requests are honoured promptly by updating publication status to <code>REFERENCE_ONLY</code> or <code>RESTRICTED</code>.
              </li>
            </ul>
          </>
        )}

        {page === 'contact' && (
          <>
            <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400">
              <Mail className="w-5 h-5" />
              <span className="text-xs font-semibold uppercase tracking-wider">Support &amp; Rights Inquiries</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
              Contact Syllabex
            </h1>
            <p>
              For student support, school inquiries, data-privacy requests, or copyright and publication-rights notices, please reach out or log a tracked report directly in the platform.
            </p>
            <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1 text-xs">
              <p className="font-semibold text-slate-900 dark:text-white">Platform Administration</p>
              <p className="text-slate-600 dark:text-slate-400">
                Email: <span className="font-mono text-slate-900 dark:text-slate-100">support@syllabex.app</span>
              </p>
              <p className="text-slate-600 dark:text-slate-400">
                Copyright &amp; Takedowns: <span className="font-mono text-slate-900 dark:text-slate-100">rights@syllabex.app</span>
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenReportModal}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
            >
              <Flag className="w-3.5 h-3.5" />
              Submit an issue or rights notice
            </button>
          </>
        )}

        {page === 'report' && (
          <>
            <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400">
              <Flag className="w-5 h-5" />
              <span className="text-xs font-semibold uppercase tracking-wider">Quality Assurance</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
              Report a Question or Platform Issue
            </h1>
            <p>
              Spotted an incorrect syllabus topic tag, a mismatched mark scheme page, a clipped diagram, or a copyright concern? Every report is routed straight into the Administrator Review Queue with the exact question or paper identifier attached.
            </p>
            <button
              type="button"
              onClick={onOpenReportModal}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
            >
              <Flag className="w-3.5 h-3.5" />
              Open Issue Report Form
            </button>
          </>
        )}

        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
          Non-Affiliation Statement: Syllabex is an independent revision platform and is not affiliated with, endorsed by, or officially connected to Cambridge University Press &amp; Assessment or Cambridge Assessment International Education.
        </div>
      </article>
    </div>
  );
};
