import Link from 'next/link';
import { connection } from 'next/server';
import { recentSessions } from '@/lib/queries';
import { listTests } from '@/lib/tests/registry';
import { Score, fmtDuration } from '@/components/score';
import { StatusPill } from '@/components/status-pill';

/** The latest sessions, newest first: date, test, language and case set, each model's score, time and status. */
export async function RecentRuns() {
  await connection();
  const [recent, tests] = [recentSessions(15), await listTests()];
  return (
    <section className="rounded-lg border border-line bg-panel">
      <h2 className="border-b border-line px-4 py-3 font-semibold">Recent runs</h2>
      {recent.length === 0 ? (
        <p className="px-4 py-6 text-muted">Nothing yet.</p>
      ) : (
        <ul>
          {recent.map((s) => (
            <li key={s.id} className="flex items-center border-b border-line last:border-0 hover:bg-code">
              <Link href={`/sessions/${s.id}`} className="flex flex-1 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2">
                <span className="w-36 text-muted tabular">{new Date(s.createdAt).toLocaleString()}</span>
                <span className="w-36 font-medium">{tests.find((t) => t.id === s.testId)?.name ?? s.testId}</span>
                <span className="w-16 uppercase text-muted">
                  {s.lang} · {s.subset}
                </span>
                {s.variant && <span className="text-xs text-muted">{s.variant}</span>}
                <span className="flex flex-1 flex-wrap gap-4">
                  {s.runs.map((r, i) => (
                    <span key={i}>
                      {r.model} <Score value={r.judgeAvg ?? r.autoScore} />
                    </span>
                  ))}
                </span>
                {s.execMs != null && (
                  <span
                    className="text-xs text-muted tabular"
                    title="Execution time: the models' work; automatic checks, judging and time queued excluded"
                  >
                    {fmtDuration(s.execMs)}
                  </span>
                )}
                <StatusPill status={s.status} />
              </Link>
              {s.batchId && (
                <Link
                  href={`/batches/${s.batchId}`}
                  className="mr-4 rounded bg-code px-1.5 py-0.5 text-xs text-muted hover:text-fg"
                  title="Part of a capability batch"
                >
                  batch
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
