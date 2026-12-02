'use client';

import { Fragment, useState } from 'react';
import Link from 'next/link';
import type { CaseBoard, CaseEntry } from '@/lib/queries';
import { PASS_SCORE, Score, fmtDuration } from '@/components/score';
import { modelHref } from '@/components/leaderboard-table';

const TOP = 5;

function PassRate({ e }: { e: CaseEntry }) {
  return (
    <span className="text-[11px] text-muted tabular" title={`${e.passes} of ${e.attempts} runs passed (score ≥ ${PASS_SCORE})`}>
      {e.passes}/{e.attempts}
    </span>
  );
}

function Tags({ e }: { e: CaseEntry }) {
  return (
    <>
      {e.provider !== 'ollama' && <span className="rounded bg-accent/15 px-1.5 text-[11px] text-accent">baseline</span>}
      {e.variant && <span className="rounded bg-code px-1.5 text-[11px] text-muted">{e.variant}</span>}
    </>
  );
}

/** One case's full ranking: #, model, best score, pass rate, the best run's time and session. */
export function CaseRanking({ entries, highlight }: { entries: CaseEntry[]; highlight?: (e: CaseEntry) => boolean }) {
  if (!entries.length) return <p className="px-4 py-3 text-xs text-muted">No results on this case yet.</p>;
  return (
    <table className="w-full text-left text-sm">
      <thead className="text-[11px] uppercase tracking-wide text-muted">
        <tr className="border-b border-line">
          <th className="w-10 px-3 py-1.5 font-medium">#</th>
          <th className="px-3 py-1.5 font-medium">Model</th>
          <th className="px-3 py-1.5 text-right font-medium">Best</th>
          <th className="px-3 py-1.5 text-right font-medium">Passed</th>
          <th className="px-3 py-1.5 text-right font-medium" title="Execution time of the best run on this case">
            Time
          </th>
          <th className="px-3 py-1.5 font-medium">Best run</th>
        </tr>
      </thead>
      <tbody>
        {entries.map((e, i) => {
          const mine = highlight?.(e);
          return (
            <tr
              key={`${e.provider}|${e.model}|${e.variant}`}
              className={`border-b border-line last:border-0 ${mine ? 'bg-accent/10' : ''}`}
            >
              <td className="px-3 py-1.5 text-muted tabular">#{i + 1}</td>
              <td className="px-3 py-1.5">
                <span className="flex flex-wrap items-center gap-1.5">
                  <Link href={modelHref(e.model)} className="font-medium hover:underline">
                    {e.model}
                  </Link>
                  <Tags e={e} />
                  {mine && <span className="text-[11px] text-accent">this session</span>}
                </span>
              </td>
              <td className="px-3 py-1.5 text-right">
                <Score value={e.best} />
              </td>
              <td className="px-3 py-1.5 text-right">
                <PassRate e={e} />
              </td>
              <td className="px-3 py-1.5 text-right text-xs text-muted tabular">{fmtDuration(e.execMs)}</td>
              <td className="px-3 py-1.5 text-xs">
                <Link href={`/sessions/${e.sessionId}`} className="text-muted hover:text-fg hover:underline">
                  {new Date(e.at).toLocaleDateString()}
                </Link>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Per-case leaderboard: one row per case with its top 5 inline; a row opens the case's full ranking. */
export function CaseLeaderboard({ board }: { board: CaseBoard }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!board.cases.length) return <p className="px-4 py-6 text-muted">No case results yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left">
        <thead className="text-xs uppercase tracking-wide text-muted">
          <tr className="border-b border-line">
            <th className="px-4 py-2 font-medium">Case</th>
            {Array.from({ length: TOP }, (_, i) => (
              <th key={i} className="px-3 py-2 font-medium">
                #{i + 1}
              </th>
            ))}
            <th
              className="px-4 py-2 text-right font-medium"
              title={`Models that passed the case (score ≥ ${PASS_SCORE}) at least once, of the models that ran it`}
            >
              Solved by
            </th>
          </tr>
        </thead>
        <tbody>
          {board.cases.map((c) => {
            const expanded = open === c.id;
            const solved = c.entries.filter((e) => e.passes > 0).length;
            return (
              <Fragment key={c.id}>
                <tr
                  onClick={() => setOpen(expanded ? null : c.id)}
                  className={`cursor-pointer border-b border-line hover:bg-code ${expanded ? 'bg-code' : ''}`}
                  aria-expanded={expanded}
                >
                  <td className="max-w-[16rem] px-4 py-2">
                    <span className="flex items-baseline gap-1.5">
                      <span className="text-xs text-muted">{expanded ? '▾' : '▸'}</span>
                      <span className="min-w-0">
                        <span className="block truncate font-medium" title={c.title}>
                          {c.title}
                        </span>
                        {c.title !== c.id && <span className="block truncate font-mono text-[11px] text-muted">{c.id}</span>}
                      </span>
                    </span>
                  </td>
                  {Array.from({ length: TOP }, (_, i) => {
                    const e = c.entries[i];
                    return (
                      <td key={i} className="px-3 py-2 align-top">
                        {e ? (
                          <span className="flex min-w-0 flex-col">
                            <span className="max-w-[10rem] truncate text-sm" title={[e.model, e.variant].filter(Boolean).join(' · ')}>
                              {e.model}
                            </span>
                            <span className="flex items-baseline gap-1.5 text-sm">
                              <Score value={e.best} />
                              <PassRate e={e} />
                              {/* the variant only tells apart a model listed twice; it's in the tooltip and full ranking */}
                              {e.variant && c.entries.filter((x) => x.model === e.model).length > 1 && (
                                <span className="truncate text-[11px] text-muted">{e.variant}</span>
                              )}
                            </span>
                          </span>
                        ) : (
                          <span className="text-muted">–</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-4 py-2 text-right tabular">
                    {solved}/{c.entries.length}
                  </td>
                </tr>
                {expanded && (
                  <tr className="border-b border-line">
                    <td colSpan={TOP + 2} className="bg-code/40 px-4 py-2">
                      <CaseRanking entries={c.entries} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
