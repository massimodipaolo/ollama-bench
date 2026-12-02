'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

interface ImportResult {
  sessions: { added: number; merged: number };
  runs: { added: number; existing: number };
  cases: number;
  judgments: number;
  models: number;
  warnings: string[];
  error?: string;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Merges a runs CSV and a cases CSV (both from the export links) into the database, then re-renders the page. */
export function ImportCsvButton() {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [runs, setRuns] = useState<File | null>(null);
  const [cases, setCases] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, startTransition] = useTransition();
  const [msg, setMsg] = useState<{ text: string; bad?: boolean; warnings?: string[] } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!runs || !cases) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ runs: await runs.text(), cases: await cases.text() }),
      });
      const r = (await res.json()) as ImportResult;
      if (!res.ok) throw new Error(r.error ?? `HTTP ${res.status}`);
      const parts = [
        `${plural(r.runs.added, 'run')} added (${plural(r.sessions.added, 'new session')}, ${plural(r.sessions.merged, 'merged session')})`,
        `${plural(r.cases, 'case')}, ${plural(r.judgments, 'judgment')}`,
      ];
      if (r.models) parts.push(plural(r.models, 'new model'));
      if (r.runs.existing) parts.push(`${plural(r.runs.existing, 'run')} already here`);
      setMsg({ text: parts.join(' · '), warnings: r.warnings });
      startTransition(() => router.refresh());
    } catch (e) {
      setMsg({ text: (e as Error).message, bad: true });
    } finally {
      setBusy(false);
    }
  }

  const working = busy || pending;
  const file = (label: string, set: (f: File | null) => void) => (
    <label className="flex flex-col gap-1">
      <span className="text-muted">{label}</span>
      <input
        type="file"
        accept=".csv,text/csv"
        required
        onChange={(e) => set(e.target.files?.[0] ?? null)}
        className="text-xs file:mr-2 file:rounded-md file:border file:border-line file:bg-transparent file:px-2 file:py-1 file:text-xs"
      />
    </label>
  );

  return (
    <>
      <button
        onClick={() => {
          setMsg(null);
          dialog.current?.showModal();
        }}
        className="rounded-md border border-line px-2.5 py-1 text-xs hover:border-accent hover:text-accent"
        title="Merge exported runs and cases CSV files into this database"
      >
        Import CSV
      </button>
      <dialog
        ref={dialog}
        className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg border border-line bg-panel p-0 text-sm text-inherit backdrop:bg-black/40"
      >
        <form onSubmit={submit} className="space-y-4 p-5">
          <div>
            <h2 className="font-semibold">Import CSV</h2>
            <p className="mt-1 text-xs text-muted">
              Both files from the same export. New sessions are added, and runs missing from a session already here are merged into it;
              results already here are kept as they are. The CSV carries no reasoning, passed checks or judge rationales, so imported
              results lack them.
            </p>
          </div>
          {file('Runs (Export runs)', setRuns)}
          {file('Cases (Export cases)', setCases)}
          {msg && (
            <div className={`text-xs ${msg.bad ? 'text-bad' : 'text-muted'}`}>
              <p>{msg.text}</p>
              {!!msg.warnings?.length && (
                <details className="mt-1">
                  <summary className="cursor-pointer">{plural(msg.warnings.length, 'row')} skipped</summary>
                  <ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-4">
                    {msg.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
          <div className="flex justify-end gap-2 text-xs">
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="rounded-md border border-line px-2.5 py-1 hover:border-accent"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={working || !runs || !cases}
              className="rounded-md border border-accent px-2.5 py-1 text-accent hover:bg-accent/10 disabled:opacity-50"
            >
              {working ? 'Importing…' : 'Import'}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
