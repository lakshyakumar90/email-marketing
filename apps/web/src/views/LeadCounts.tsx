import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import { Input } from '../components/ui';

interface Counts {
  id?: string; name?: string; email?: string;
  day: number; week: number; month: number; total: number;
}

export function LeadCounts({ personal = false, revision = 0 }) {
  const [date, setDate] = useState(() => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(new Date()));
  const [rows, setRows] = useState<Counts[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!date) return;
    const controller = new AbortController();
    setFailed(false);
    setRows(undefined);
    void apiFetch<Counts[]>('/unibox/lead-counts?date=' + date, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setRows(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [date, revision]);

  return <section className="space-y-3 rounded-lg border bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">{personal ? 'My marked leads' : 'Leads marked by team member'}</h2>
      <Input aria-label="Reporting date" className="w-44" type="date" value={date} onChange={e => setDate(e.target.value)} />
    </div>
    <p className="text-xs text-muted-foreground">Selected date, Monday–Sunday week and calendar month in IST. Reversed leads are excluded.</p>
    {!date ? <p>Select a date.</p> : failed ? <p role="alert">Could not load counts.</p> : !rows ? <p>Loading counts…</p> :
      <div className="overflow-x-auto"><table className="w-full text-right text-sm tabular-nums">
        <thead><tr>{!personal && <th className="text-left">Member</th>}
          {['Day','Week','Month','All time'].map(label => <th key={label} className="px-2 py-2">{label}</th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.id ?? 'me'} className="border-t">
          {!personal && <th scope="row" className="py-2 text-left font-medium">{row.name}<span className="block text-xs text-muted-foreground">{row.email}</span></th>}
          {(['day','week','month','total'] as const).map(k => <td key={k} className="px-2 py-3">{row[k].toLocaleString('en-IN')}</td>)}
        </tr>)}</tbody>
      </table></div>}
  </section>;
}
