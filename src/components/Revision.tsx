import React, { useState, useEffect, useRef } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import {
  initialPlan,
  read,
  write,
  schedule,
  dayKey,
  reviewHistory,
  type Note,
  type Plan,
} from '../utils/revision';
import type { TopicMasteryMetric } from '../utils/practiceEngine';
import type { TopicalQuestion, SubjectMeta, PracticeTestRecord } from '../types/vault';
type Journal = { notes: Record<string, Note>; plan: Plan; recent: string[] };
export function useJournal(uid?: string, verified = false) {
  const key = 'syllabex:journal:' + (uid || 'guest');
  const [data, set] = useState<Journal>(() => read(key, { notes: {}, plan: initialPlan, recent: [] }));
  const [error, report] = useState('');
  const dirty = useRef(read(key + ':pending', false));
  useEffect(() => {
    if (!uid || !verified || !db) return;
    const ref = doc(db, 'users', uid, 'revision', 'journal');
    return onSnapshot(
      ref,
      (s) => {
        if (!dirty.current && !s.metadata.hasPendingWrites && s.exists()) {
          try {
            const remote = JSON.parse(s.get('payload'));
            if (remote.notes && remote.plan && remote.recent) {
              set(remote);
              write(key, remote);
            }
          } catch {
            report('Could not read synced revision data.');
          }
        }
      },
      () => report('Revision sync unavailable. Changes stay on this device.')
    );
  }, [key, uid, verified]);
  useEffect(() => {
    if (!dirty.current) return;
    if (!write(key, data)) report('Storage full. Save a copy of your notes.');
    if (!uid || !verified || !db) return;
    const payload = JSON.stringify(data);
    if (new Blob([payload]).size > 700000) {
      report('Journal too large to sync. Remove older drawings.');
      return;
    }
    const id = setTimeout(
      () =>
        void setDoc(doc(db, 'users', uid, 'revision', 'journal'), { userId: uid, payload })
          .then(() => {
            if (JSON.stringify(read(key, null)) === payload) {
              dirty.current = false;
              write(key + ':pending', false);
              report('');
            }
          })
          .catch(() => report('Revision sync unavailable. Changes stay on this device.')),
      600
    );
    return () => clearTimeout(id);
  }, [data, key, uid, verified]);
  function update(change: (old: Journal) => Journal) {
    dirty.current = true;
    write(key + ':pending', true);
    set(change);
  }
  return {
    ...data,
    error,
    edit: (id: string, n: Note) =>
      update((old) => ({
        ...old,
        notes: { ...old.notes, [id]: { ...old.notes[id], ...n, at: Date.now() } },
      })),
    visit: (id: string) =>
      update((old) => ({ ...old, recent: [id, ...old.recent.filter((x) => x !== id)].slice(0, 8) })),
    save: (plan: Plan) => update((old) => ({ ...old, plan })),
  };
}
type Book = ReturnType<typeof useJournal>;
export function NoteEditor({ book, id, question }: { book: Book; id: string; question: boolean }) {
  const note = book.notes[id] || {},
    canvas = useRef<HTMLCanvasElement>(null);
  const [drawing, draw] = useState(false);
  useEffect(() => {
    if (!drawing || !note.ink) return;
    const image = new Image();
    image.onload = () => canvas.current?.getContext('2d')?.drawImage(image, 0, 0);
    image.src = note.ink;
  }, [id, drawing]);
  return (
    <div className="study space-y-2">
      <input
        aria-label="Folder"
        placeholder="Folder name"
        maxLength={60}
        value={note.folder || ''}
        onChange={(e) => book.edit(id, { folder: e.target.value })}
      />
      <textarea
        aria-label="Personal notes"
        placeholder="What should you remember?"
        maxLength={3000}
        value={note.text || ''}
        onChange={(e) => book.edit(id, { text: e.target.value })}
      />
      {question && (
        <button onClick={() => book.edit(id, { flag: !note.flag })}>
          {note.flag ? 'Unflag' : 'Flag for revision'}
        </button>
      )}
      <button onClick={() => draw(!drawing)}>{drawing ? 'Hide' : 'Show'} sketchpad</button>
      {drawing && (
        <>
          <canvas
            ref={canvas}
            width={560}
            height={300}
            className="bg-white border rounded w-full touch-none"
            onPointerDown={(e) => {
              const c = e.currentTarget;
              c.setPointerCapture(e.pointerId);
              const ctx = c.getContext('2d')!;
              ctx.beginPath();
              ctx.moveTo(
                (e.nativeEvent.offsetX * 560) / c.clientWidth,
                (e.nativeEvent.offsetY * 300) / c.clientHeight
              );
            }}
            onPointerMove={(e) => {
              const c = e.currentTarget;
              if (!c.hasPointerCapture(e.pointerId)) return;
              const ctx = c.getContext('2d')!;
              ctx.lineWidth = 3;
              ctx.lineTo(
                (e.nativeEvent.offsetX * 560) / c.clientWidth,
                (e.nativeEvent.offsetY * 300) / c.clientHeight
              );
              ctx.stroke();
            }}
            onPointerUp={(e) => book.edit(id, { ink: e.currentTarget.toDataURL() })}
          />
          <button
            onClick={() => {
              canvas.current?.getContext('2d')?.clearRect(0, 0, 560, 300);
              book.edit(id, { ink: '' });
            }}
          >
            Clear sketch
          </button>
        </>
      )}
    </div>
  );
}
type Props = {
  book: Book;
  subjects: SubjectMeta[];
  metrics: TopicMasteryMetric[];
  tests: PracticeTestRecord[];
  questions: Record<string, TopicalQuestion>;
  reviews: ReturnType<typeof reviewHistory>;
  open: (id: string) => void;
  run: (ids: string[]) => void;
  topic: (s: string, t: string) => void;
  view: string;
  resume: (id: string) => void;
  bookmarks: Set<string>;
};
export function Revision({
  book,
  subjects,
  metrics,
  tests,
  questions,
  reviews,
  open,
  run,
  topic,
  view,
  resume,
  bookmarks,
}: Props) {
  const [search, filter] = useState(''),
    [subject, choose] = useState(''),
    [mastered, toggle] = useState(false);
  const { notes, plan, save } = book;
  const today = dayKey(new Date());
  const complete = tests
    .filter((t) => t.status === 'COMPLETED')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const weekly = complete.filter((t) => Date.now() - Date.parse(t.updatedAt) < 604800000);
  const options = subjects.filter((s) => metrics.some((t) => t.subjectCode === s.code));
  const byId = Object.fromEntries(metrics.map((m) => [m.topicId, m]));
  const due = new Set(
    [...reviews]
      .filter(([id, e]) => e.due <= Date.now() && e.streak < plan.intervals.length)
      .map(([id]) => questions[id]?.topicId)
  );
  const rank = metrics.map((m) => ({
    id: m.topicId,
    subject: m.subjectCode,
    priority: due.has(m.topicId) ? 10 : m.accuracyPct === null ? 2 : (100 - m.accuracyPct) / 20,
  }));
  const tasks = schedule(plan, rank);
  const recentScores = complete.filter((t) => t.scorePossible > 0);
  const change =
    recentScores.length >= 2
      ? Math.round(
          (recentScores[0].scoreEarned / recentScores[0].scorePossible -
            recentScores[1].scoreEarned / recentScores[1].scorePossible) *
            100
        )
      : null;
  const draft = tests.find((t) => t.status === 'IN_PROGRESS');
  const setTask = (key: string, date: string) =>
    save({ ...plan, tasks: { ...plan.tasks, [key]: date } });
  const list =
    view === 'mistakes'
      ? [...reviews]
          .filter(
            ([id, e]) =>
              !!questions[id] && (e.streak >= plan.intervals.length && !notes[id]?.flag) === mastered
          )
          .map(([id]) => id)
      : [...new Set([...bookmarks, ...Object.keys(notes)])];
  const matching = list.filter(
    (id) =>
      (!subject || questions[id]?.subjectCode === subject) &&
      [id, notes[id]?.folder, notes[id]?.text, byId[questions[id]?.topicId]?.topicName]
        .join(' ')
        .toLowerCase()
        .includes(search.toLowerCase())
  );
  const codes = [...new Set(matching.map((id) => questions[id]?.subjectCode).filter(Boolean))];
  const taskList = tasks.slice(0, view === 'planner' ? tasks.length : 3).map((t) => (
    <div className="line" key={t.key}>
      <span>
        {t.date} · {t.minutes} min · {t.subject}
      </span>
      <button onClick={() => topic(t.subject, t.id)}>{byId[t.id].topicName}</button>
      {view === 'planner' && (
        <>
          <button onClick={() => setTask(t.key, 'done')}>Done</button>
          <button onClick={() => setTask(t.key, 'skipped')}>Skip</button>
          <input
            type="date"
            aria-label="Reschedule"
            value={t.date}
            min={today}
            max={plan.exams[t.subject].date}
            onChange={(e) => setTask(t.key, e.target.value)}
          />
        </>
      )}
    </div>
  ));
  if (view === 'dashboard')
    return (
      <section className="study panel">
        <h2>Continue studying</h2>
        {draft && <button onClick={() => resume(draft.testId)}>Resume {draft.title}</button>}
        {book.recent.slice(0, 3).map((id) => (
          <button key={id} onClick={() => open(id)}>
            {id.replaceAll('_', ' ')}
          </button>
        ))}
        {metrics
          .filter((m) => m.status === 'NEEDS_FOCUS')
          .sort((a, b) => a.accuracyPct! - b.accuracyPct!)
          .slice(0, 3)
          .map((m) => (
            <button key={m.topicId} onClick={() => topic(m.subjectCode, m.topicId)}>
              Review {m.topicName} · {m.accuracyPct}%
            </button>
          ))}
        <p>
          Last 7 days · {weekly.length} tests ·{' '}
          {Math.round(weekly.reduce((n, t) => n + t.elapsedSeconds, 0) / 60)} minutes · {due.size} topics
          due
        </p>
        {Object.entries(plan.exams)
          .filter(([, v]) => v.date >= today)
          .map(([s, v]) => (
            <p key={s}>
              {s} · {Math.round((Date.parse(v.date) - Date.parse(today)) / 86400000)} days until exam ·
              Target {v.grade || 'unset'}
            </p>
          ))}
        {taskList.length ? taskList : <a href="#planner">Set up a revision plan →</a>}
      </section>
    );
  if (view === 'progress') {
    const graded = metrics
      .filter((m) => m.accuracyPct !== null)
      .sort((a, b) => a.accuracyPct! - b.accuracyPct!);
    const count = complete.reduce((n, t) => n + t.questionIds.length, 0),
      seconds = complete.reduce((n, t) => n + t.elapsedSeconds, 0);
    return (
      <section className="study panel">
        <h2>Revision overview</h2>
        <p>
          {metrics.filter((m) => m.completedCount).length} / {metrics.length} topics covered ·{' '}
          {graded.length} marked · {Math.round(seconds / 60)} minutes{' '}
          {count > 0 && ' · ' + Math.round(seconds / count) + ' sec per question'}
        </p>
        {graded.length > 0 && (
          <p>
            Strongest · {graded.at(-1)?.topicName}{' '}
            <button onClick={() => topic(graded[0].subjectCode, graded[0].topicId)}>
              Review {graded[0].topicName}
            </button>
          </p>
        )}
        <div className="flex gap-1 flex-wrap">
          {graded.map((m) => (
            <button
              key={m.topicId}
              style={{
                background:
                  m.accuracyPct! >= 80 ? '#047857' : m.accuracyPct! >= 50 ? '#92400e' : '#be123c',
                color: 'white',
              }}
              onClick={() => topic(m.subjectCode, m.topicId)}
            >
              {m.subjectCode} {m.topicName} {m.accuracyPct}%
            </button>
          ))}
        </div>
        <h3>Recent test scores · oldest first</h3>
        {change !== null && recentScores[0].subjectCode === recentScores[1].subjectCode && (
          <p>
            Last two graded tests in {recentScores[0].subjectCode} · {change > 0 ? '+' : ''}
            {change} percentage points
          </p>
        )}
        {complete
          .filter((t) => t.scorePossible)
          .slice(0, 7)
          .reverse()
          .map((t) => (
            <div key={t.testId}>
              {t.updatedAt.slice(0, 10)} · {t.subjectCode}{' '}
              <progress max={t.scorePossible} value={t.scoreEarned} />{' '}
              {Math.round((100 * t.scoreEarned) / t.scorePossible)}%
            </div>
          ))}
      </section>
    );
  }
  if (view === 'planner')
    return (
      <section className="study panel">
        <h2>Revision planner</h2>
        <p>Two weeks at a time. Due reviews, weaker topics and upcoming exams come first.</p>
        <div className="line">
          <label>
            Minutes per day
            <input
              type="number"
              min={5}
              max={480}
              value={plan.minutes}
              onChange={(e) => save({ ...plan, minutes: Math.min(480, Math.max(0, +e.target.value)) })}
            />
          </label>
          {'Sun Mon Tue Wed Thu Fri Sat'.split(' ').map((label, i) => (
            <button
              key={i}
              aria-pressed={plan.days.includes(i)}
              onClick={() =>
                save({
                  ...plan,
                  days: plan.days.includes(i) ? plan.days.filter((x) => x !== i) : [...plan.days, i],
                })
              }
            >
              {label}
            </button>
          ))}
        </div>
        {options.map((s) => {
          const exam = plan.exams[s.code] || { date: '', grade: '' };
          return (
            <div className="line" key={s.code}>
              <strong>
                {s.code} {s.name}
              </strong>
              <input
                aria-label={s.code + ' exam'}
                type="date"
                min={today}
                value={exam.date}
                onChange={(e) =>
                  save({
                    ...plan,
                    exams: { ...plan.exams, [s.code]: { ...exam, date: e.target.value } },
                  })
                }
              />
              <input
                aria-label={s.code + ' target grade'}
                placeholder="Target grade"
                maxLength={4}
                value={exam.grade}
                onChange={(e) =>
                  save({
                    ...plan,
                    exams: { ...plan.exams, [s.code]: { ...exam, grade: e.target.value } },
                  })
                }
              />
            </div>
          );
        })}
        <h3>Study sessions</h3>
        {taskList.length
          ? taskList
          : 'Choose a future exam date and study days to schedule available topics.'}
        {Object.entries(plan.tasks).map(
          ([k, v]) =>
            v && (
              <button key={k} onClick={() => setTask(k, '')}>
                Undo {v} · {byId[k]?.topicName}
              </button>
            )
        )}
        <h3>Review intervals in days</h3>
        {plan.intervals.map((v, i) => (
          <input
            key={i}
            type="number"
            min={1}
            max={365}
            aria-label={'Interval ' + (i + 1)}
            style={{ width: 70 }}
            value={v}
            onChange={(e) =>
              save({
                ...plan,
                intervals: plan.intervals.map((x, j) =>
                  j === i ? Math.max(1, Math.min(365, +e.target.value)) : x
                ),
              })
            }
          />
        ))}
      </section>
    );
  return (
    <section className="study panel">
      <h2>{view === 'mistakes' ? 'Mistake bank' : 'Folders and personal notes'}</h2>
      <div className="line">
        <input
          placeholder="Search notes, folder or topic"
          value={search}
          onChange={(e) => filter(e.target.value)}
        />
        <select aria-label="Subject" value={subject} onChange={(e) => choose(e.target.value)}>
          <option value="">All subjects</option>
          {options.map((s) => (
            <option value={s.code} key={s.code}>
              {s.code} {s.name}
            </option>
          ))}
        </select>
        {view === 'mistakes' && (
          <button onClick={() => toggle(!mastered)}>
            {mastered ? 'Show reviews' : 'Show mastered'}
          </button>
        )}
      </div>
      {codes.map((c) => (
        <button key={c} onClick={() => run(matching.filter((id) => questions[id]?.subjectCode === c))}>
          Build {c} test
        </button>
      ))}
      {!matching.length && (
        <p>Nothing here yet. Flag a question in the viewer or complete a marked test.</p>
      )}
      {matching.map((id) => {
        const e = reviews.get(id);
        return (
          <article key={id} className="border-t border-slate-300 pt-3">
            <strong>
              {id.replaceAll('_', ' ')} · {byId[questions[id]?.topicId]?.topicName}
            </strong>{' '}
            {notes[id]?.folder}
            <button onClick={() => open(id)}>Open</button>
            {questions[id] && <button onClick={() => run([id])}>Retry</button>}
            {e && (
              <>
                <p>
                  {e.errors} missed · Last answer {e.answer || '—'} · Key {e.correctOption || '—'} ·{' '}
                  {e.streak} consecutive correct ·{' '}
                  {mastered
                    ? 'Mastered'
                    : e.due <= Date.now()
                      ? 'Due now'
                      : 'Review ' + new Date(e.due).toLocaleDateString()}
                </p>
                <details>
                  <summary>Attempt history</summary>
                  {e.history.map((v, i) => (
                    <p key={i}>{v}</p>
                  ))}
                </details>
              </>
            )}
            <details>
              <summary>Notes and folder</summary>
              <NoteEditor book={book} id={id} question={!!questions[id]} />
            </details>
          </article>
        );
      })}
    </section>
  );
}
