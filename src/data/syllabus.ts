import type {
  QualificationMeta,
  QualificationCode,
  SubjectMeta,
  SyllabusTopic,
  SessionCode,
  SessionLabel,
  TopicalQuestion,
  YearlyPaper,
  PublicationRuleRecord,
  SyllabusConfigRecord,
  QuestionOverrideRecord,
  PublicationStatus,
} from '../types/vault.ts';

export const QUALIFICATIONS: QualificationMeta[] = (
  ['O_LEVEL', 'IGCSE', 'AS_LEVEL', 'A_LEVEL'] as const
).map((code, i) => {
  const label = ['O Level', 'IGCSE', 'AS Level', 'A Level'][i];
  return {
    code,
    label,
    shortLabel: label,
    description: ['Ordinary Level', 'International GCSE', 'Advanced Subsidiary', 'Advanced Level'][i],
    ageGroup: i < 2 ? '14–16' : '16–19',
  };
});
export const QUALIFICATION_MAP = Object.fromEntries(QUALIFICATIONS.map((q) => [q.code, q]));
export const YEARS = Array.from(
  { length: new Date().getFullYear() - 2017 },
  (_, i) => new Date().getFullYear() - i
);
export const SESSIONS: { code: SessionCode; label: SessionLabel }[] = [
  { code: 'm', label: 'Feb/Mar' },
  { code: 's', label: 'May/June' },
  { code: 'w', label: 'Oct/Nov' },
];
export const getSessionCode = (s: string) => SESSIONS.find((v) => v.label === s)?.code ?? 's';
export const getSessionLabel = (s: string) => SESSIONS.find((v) => v.code === s)?.label ?? 'May/June';
export const buildPaperId = (s: string, y: number, t: string, c: string) => [s, y, t, c].join('_');
export const buildQuestionId = (id: string, n: string, sub = '') => id + '_Q' + n + sub;
export const getPaperNumberFromComponent = (c: string) => c[0];
export const getComponentVariant = (c: string) => c.slice(1);
export const getPaperTypeMeta = (s: string, c: string) => ({
  shortLabel: 'Paper ' + c[0] + (c[1] ? ' · Variant ' + c[1] : ''),
});
export function isPaperMcq(s: string, c: string) {
  return ['0625', '0620', '0610'].includes(s)
    ? /^[12]/.test(c)
    : (['9700', '9701', '9702', '5054', '5070', '5090', '9708', '0455', '2281'].includes(s) &&
        c[0] === '1') ||
        (s === '9708' && c[0] === '3');
}
export function inferQualificationForRecord(s: string, c = ''): QualificationCode {
  if (s === '9709') return ['1', '2', '4', '5'].includes(c[0]) ? 'AS_LEVEL' : 'A_LEVEL';
  if (s.startsWith('0')) return 'IGCSE';
  if (!s.startsWith('9')) return 'O_LEVEL';
  return Number(c[0]) <= (['9700', '9701', '9702'].includes(s) ? 3 : 2) ? 'AS_LEVEL' : 'A_LEVEL';
}
function subject(code: string, name: string, qualifications: QualificationCode[]): SubjectMeta {
  const levelBreakdown = qualifications.map((q) => QUALIFICATION_MAP[q].label).join(' / ');
  return {
    code,
    name,
    qualifications,
    levelBreakdown,
    slug: code,
    description: levelBreakdown,
    badgeClass: 'bg-indigo-100 text-indigo-900',
    accentBg: 'bg-indigo-50',
    accentText: 'text-indigo-600',
    gradient: 'from-indigo-600 to-blue-800',
    standardComponents: [],
  };
}
export const RELATIONAL_SUBJECTS: Record<string, SubjectMeta> = {};
for (const [name, a, o, i] of [
  ['Mathematics', '9709', '4024', '0580'],
  ['Biology', '9700', '5090', '0610'],
  ['Chemistry', '9701', '5070', '0620'],
  ['Physics', '9702', '5054', '0625'],
  ['Computer Science', '9618', '2210', '0478'],
  ['Economics', '9708', '2281', '0455'],
]) {
  RELATIONAL_SUBJECTS[a] = subject(a, name, ['AS_LEVEL', 'A_LEVEL']);
  RELATIONAL_SUBJECTS[o] = subject(o, name, ['O_LEVEL']);
  RELATIONAL_SUBJECTS[i] = subject(i, name, ['IGCSE']);
}
// Baseline paper families represented in the bundled catalogue.
for (const code of ['9700', '9701', '9702', '9709']) {
  const names =
    code === '9709'
      ? [
          'Pure Mathematics 1',
          'Pure Mathematics 2',
          'Pure Mathematics 3',
          'Mechanics',
          'Probability and Statistics 1',
          'Probability and Statistics 2',
        ]
      : [
          'Multiple Choice',
          'AS Level Structured Questions',
          'Advanced Practical Skills',
          'A Level Structured Questions',
          'Planning, Analysis and Evaluation',
        ];
  RELATIONAL_SUBJECTS[code].standardComponents = names.flatMap((title, index) =>
    [1, 2, 3].map((variant) => {
      const paperNum = String(index + 1),
        component = paperNum + variant;
      return {
        component,
        paperNum,
        title,
        level: inferQualificationForRecord(code, component) === 'AS_LEVEL' ? 'AS' : 'A2',
        hasInsert: false,
        sessions: variant === 2 ? ['m', 's', 'w'] : ['s', 'w'],
      };
    })
  );
}
const groups: Record<string, string> = {
  '9700':
    'Cell structure|Biological molecules|Enzymes|Cell division|Nucleic acids and protein synthesis|Transport in plants|Transport in mammals|Gas exchange|Infectious diseases|Immunity|Energy and respiration|Photosynthesis|Homeostasis|Control and coordination|Inheritance|Selection and evolution|Classification and biodiversity|Conservation|Genetic technology',
  '9701':
    'Atomic structure|Atoms, molecules and stoichiometry|Chemical bonding|States of matter|Chemical energetics|Electrochemistry|Equilibria|Reaction kinetics|Periodicity|Group 2|Group 17|Nitrogen and sulfur|Organic chemistry|Hydrocarbons|Halogen compounds|Hydroxy compounds|Carbonyl compounds|Carboxylic acids|Nitrogen compounds|Polymerisation|Organic synthesis|Analytical techniques|Chemical energetics|Electrochemistry|Equilibria|Reaction kinetics|Group 2|Transition elements|Organic chemistry|Hydrocarbons|Halogen compounds|Hydroxy compounds|Carboxylic acids and derivatives',
  '9702':
    'Physical quantities and units|Kinematics|Dynamics|Forces, density and pressure|Work, energy and power|Deformation of solids|Waves|Superposition|Electricity|DC circuits|Particle physics|Circular motion|Gravitational fields|Temperature|Ideal gases|Thermodynamics|Oscillations|Electric fields|Capacitance|Magnetic fields|Alternating currents|Quantum physics|Nuclear physics|Medical physics|Astronomy and cosmology',
  '1': 'Quadratics|Functions|Coordinate geometry|Circular measure|Trigonometry|Series|Differentiation|Integration',
  '2': 'Algebra|Logarithms and exponentials|Trigonometry|Differentiation|Integration|Numerical solution of equations',
  '3': 'Algebra|Logarithms and exponentials|Trigonometry|Differentiation|Integration|Numerical solution of equations|Vectors|Differential equations|Complex numbers',
  '4': 'Forces and equilibrium|Kinematics|Momentum|Newton’s laws of motion|Energy, work and power',
  '5': 'Representation of data|Permutations and combinations|Probability|Discrete random variables|Normal distribution',
  '6': 'Poisson distribution|Linear combinations of random variables|Continuous random variables|Sampling and estimation|Hypothesis tests',
};
export const INITIAL_SYLLABUS_TOPICS: SyllabusTopic[] = Object.entries(groups).flatMap(
  ([group, names]) =>
    names.split('|').map((topicName, i) => {
      const subjectCode = group.length === 1 ? '9709' : group,
        objectiveCode = (group.length === 1 ? group + '.' : '') + (i + 1);
      return {
        subjectCode,
        objectiveCode,
        topicName,
        paperGroup: group,
        topicId: subjectCode + '-' + objectiveCode,
      };
    })
);
type Configs = Record<string, SyllabusConfigRecord>;
export function mergeSubjectsWithConfigs(cfg: Configs) {
  const result = { ...RELATIONAL_SUBJECTS };
  for (const c of Object.values(cfg)) {
    if (!c.active) {
      delete result[c.subjectCode];
      continue;
    }
    result[c.subjectCode] = {
      ...subject(c.subjectCode, c.name, result[c.subjectCode]?.qualifications ?? [c.qualification]),
      description: c.description,
      levelBreakdown: c.levelBreakdown,
      isCustom: !RELATIONAL_SUBJECTS[c.subjectCode],
    };
  }
  return result;
}
export function mergeTopicsWithConfigs(cfg: Configs) {
  return [
    ...INITIAL_SYLLABUS_TOPICS.filter((t) => !cfg[t.subjectCode]),
    ...Object.values(cfg)
      .filter((c) => c.active)
      .flatMap((c) => c.topics),
  ];
}
export const getSubjectsForQualification = (q: string, subjects = Object.values(RELATIONAL_SUBJECTS)) =>
  subjects.filter((s) => s.qualifications.some((v) => v === q));
export function computeSyllabusRelevance(code: string, y: number, subjects = RELATIONAL_SUBJECTS) {
  return y < (subjects[code]?.syllabusChangeYear ?? (code === '9709' ? 2020 : 0))
    ? 'LEGACY_SYLLABUS'
    : 'CURRENT';
}
type Rules = Record<string, PublicationRuleRecord>;
export function resolveEffectivePublicationStatus(
  r: {
    subjectCode: string;
    paperId: string;
    questionId?: string;
    publicationStatus?: PublicationStatus;
  },
  rules: Rules
) {
  const rule =
    (r.questionId ? rules[r.questionId] : undefined) ?? rules[r.paperId] ?? rules[r.subjectCode];
  return { status: rule?.status ?? r.publicationStatus ?? 'AUTHORISED', notes: rule?.notes };
}
export function enrichYearlyPaper(
  p: YearlyPaper,
  rules: Rules,
  subjects = RELATIONAL_SUBJECTS
): YearlyPaper {
  const rule = resolveEffectivePublicationStatus(p, rules);
  return {
    ...p,
    paperNum: 'Paper ' + p.component[0],
    qualification: p.qualification ?? inferQualificationForRecord(p.subjectCode, p.component),
    publicationStatus: rule.status,
    publicationNote: rule.notes ?? p.publicationNote,
  };
}
export function enrichTopicalQuestion(
  raw: TopicalQuestion,
  overrides: Record<string, QuestionOverrideRecord>,
  rules: Rules,
  subjects = RELATIONAL_SUBJECTS
): TopicalQuestion {
  const override = overrides[raw.questionId];
  const q = override ? { ...raw, ...override } : raw,
    rule = resolveEffectivePublicationStatus(q, rules);
  const mcq = isPaperMcq(q.subjectCode, q.component);
  return {
    ...q,
    qualification: q.qualification ?? inferQualificationForRecord(q.subjectCode, q.component),
    publicationStatus: rule.status,
    questionType: mcq
      ? 'Multiple Choice'
      : q.questionType === 'Multiple Choice' &&
          ['9709', '4024', '0580', '2210', '0478'].includes(q.subjectCode)
        ? 'Structured'
        : q.questionType,
    marks: q.marks ?? (mcq ? 1 : null),
    contentOrigin: q.contentOrigin ?? 'AUTHENTIC_PAST_PAPER',
    syllabusStatus: q.syllabusStatus ?? computeSyllabusRelevance(q.subjectCode, q.year, subjects),
  };
}
