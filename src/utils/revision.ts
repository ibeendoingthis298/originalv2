import type { PracticeTestRecord, QuestionAttemptRecord } from '../types/vault.ts';
export type Note = { text?: string; folder?: string; flag?: boolean; ink?: string; at?: number };
export type Plan = {
  exams: Record<string, { date: string; grade: string }>;
  minutes: number;
  days: number[];
  tasks: Record<string, string>;
  intervals: number[];
};
export const initialPlan: Plan = {
  exams: {},
  minutes: 60,
  days: [1, 2, 3, 4, 5],
  tasks: {},
  intervals: [1, 3, 7, 14, 30],
};
export function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}
export function write(key: string, data: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}
export function elapsed(t: PracticeTestRecord, now = Date.now()) {
  const start = Number(t.testId.split('_')[1]);
  const seconds =
    Number.isFinite(start) && start > 1e12
      ? Math.floor((now - start) / 1000)
      : Math.floor((now - Date.parse(t.createdAt)) / 1000);
  return Math.min(t.timedSeconds || 18000, Math.max(t.elapsedSeconds, seconds || 0));
}
export function reviewHistory(
  tests: PracticeTestRecord[],
  attempts: Record<string, QuestionAttemptRecord>,
  notes: Record<string, Note>,
  intervals: number[]
) {
  type Entry = {
    errors: number;
    streak: number;
    due: number;
    when: string;
    correctOption?: string;
    answer?: string;
    history: string[];
  };
  const map = new Map<string, Entry>();
  function entry(id: string) {
    if (!map.has(id)) map.set(id, { errors: 0, streak: 0, due: 0, when: '', history: [] });
    return map.get(id)!;
  }
  for (const t of [...tests].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))) {
    if (t.status !== 'COMPLETED') continue;
    for (const [id, a] of Object.entries(t.answers)) {
      if (typeof a.isCorrect !== 'boolean') continue;
      const e = entry(id);
      if (a.isCorrect) e.streak++;
      else {
        e.errors++;
        e.streak = 0;
      }
      e.when = t.updatedAt;
      e.answer = a.selectedOption ?? (a.maxMarks ? a.selfMarks + '/' + a.maxMarks : undefined);
      e.correctOption = a.correctOption ?? undefined;
      e.due = Date.parse(e.when) + 86400000 * intervals[Math.min(e.streak, intervals.length - 1)];
      e.history.push(
        e.when.slice(0, 10) +
          ' · ' +
          (e.answer ?? 'Blank') +
          ' · ' +
          (a.isCorrect ? 'Correct' : 'Review')
      );
    }
  }
  for (const [id, a] of Object.entries(attempts))
    if (a.isCorrect === false && !map.has(id))
      Object.assign(entry(id), { errors: 1, when: a.updatedAt, answer: a.selectedOption });
  for (const [id, n] of Object.entries(notes)) if (n.flag) entry(id);
  return new Map(
    [...map].filter(([id, e]) => e.errors || notes[id]?.flag).sort((a, b) => a[1].due - b[1].due)
  );
}
export const dayKey = (d: Date) =>
  new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
export function schedule(
  plan: Plan,
  ranked: { id: string; subject: string; priority: number }[],
  now = new Date()
) {
  const tasks: { id: string; subject: string; date: string; minutes: number; key: string }[] = [];
  const used = new Set<string>();
  for (let offset = 0; offset < 14; offset++) {
    const d = new Date(now);
    d.setDate(d.getDate() + offset);
    if (!plan.days.includes(d.getDay())) continue;
    const date = dayKey(d);
    const weight = (t: (typeof ranked)[number]) =>
      t.priority +
      30 / Math.max(1, (Date.parse(plan.exams[t.subject]?.date) - Date.parse(date)) / 86400000);
    const pool = ranked
      .filter(
        (t) =>
          !used.has(t.id) &&
          plan.exams[t.subject]?.date > date &&
          (!plan.tasks[t.id] || plan.tasks[t.id] <= date)
      )
      .sort((a, b) => weight(b) - weight(a));
    let left = plan.minutes;
    for (const item of pool) {
      if (left <= 0) break;
      const minutes = Math.min(30, left);
      tasks.push({ ...item, key: item.id, date, minutes });
      used.add(item.id);
      left -= minutes;
    }
  }
  return tasks;
}
