import { useState, useEffect } from 'react';
export function StudyTools() {
  const [end, setEnd] = useState(0),
    [now, tick] = useState(Date.now),
    [minutes, time] = useState(15);
  const [a, left] = useState(''),
    [b, right] = useState(''),
    [op, operator] = useState('+');
  useEffect(() => {
    if (!end) return;
    const timer = setInterval(() => tick(Date.now()), 500);
    return () => clearInterval(timer);
  }, [end]);
  const remaining = Math.max(0, Math.ceil((end - now) / 1000));
  const result = op === '+' ? +a + +b : op === '−' ? +a - +b : op === '×' ? +a * +b : +a / +b;
  return (
    <details className="study fixed bottom-4 right-24 z-[57] rounded-lg bg-white dark:bg-slate-900 shadow border border-slate-300 p-2 text-xs">
      <summary className="cursor-pointer">
        {end
          ? remaining
            ? Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0')
            : 'Time up'
          : 'Study tools'}
      </summary>
      <div className="w-44 space-y-2">
        <label>
          Minutes
          <input
            type="number"
            value={minutes}
            min={1}
            max={180}
            onChange={(e) => time(Math.max(1, Math.min(180, +e.target.value)))}
          />
        </label>
        <button
          onClick={() => {
            tick(Date.now());
            setEnd(end ? 0 : Date.now() + minutes * 60000);
          }}
        >
          {end ? 'Reset' : 'Start timer'}
        </button>
        <input
          type="number"
          placeholder="First number"
          value={a}
          onChange={(e) => left(e.target.value)}
        />
        <select aria-label="Operation" value={op} onChange={(e) => operator(e.target.value)}>
          {['+', '−', '×', '÷'].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <input
          type="number"
          placeholder="Second number"
          value={b}
          onChange={(e) => right(e.target.value)}
        />
        <output>{a && b ? (Number.isFinite(result) ? result : 'Undefined') : '—'}</output>
      </div>
    </details>
  );
}
