'use client';

import { useEffect, useRef, useState } from 'react';
import type { CaseBoard, CaseEntry } from '@/lib/queries';
import { CaseRanking } from '@/components/case-leaderboard';
import { PASS_SCORE, caseMetricNote } from '@/components/score';

export type SessionCaseBoard = CaseBoard & { variant: string };

/** The per-case leaderboard of the session's test and language; loaded once the session isn't running, and again after. */
export function useCaseBoard(sessionId: string, ready: boolean): SessionCaseBoard | null {
  const [board, setBoard] = useState<SessionCaseBoard | null>(null);
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    fetch(`/api/sessions/${sessionId}/case-leaderboard`, { cache: 'no-store' })
      .then((res) => (res.ok ? (res.json() as Promise<SessionCaseBoard>) : null))
      .then((b) => !cancelled && b && setBoard(b))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [sessionId, ready]);
  return board;
}

/** Whether a ranking entry is one of this session's models (its name, in the session's variant). */
export const ofSession = (board: SessionCaseBoard, models: string[]) => (e: CaseEntry) =>
  e.variant === board.variant && models.includes(e.model);

/** "#3 of 8" on a model's case result: where the model's best run on this case ranks. */
export function RankBadge({ board, caseId, model }: { board: SessionCaseBoard | null; caseId: string; model: string }) {
  const entries = board?.cases.find((c) => c.id === caseId)?.entries;
  const i = entries?.findIndex(ofSession(board!, [model])) ?? -1;
  if (!entries || i < 0) return null;
  const e = entries[i];
  return (
    <span
      className={`rounded px-1.5 py-0.5 text-[11px] tabular ${i === 0 ? 'bg-good/10 text-good' : 'bg-code text-muted'}`}
      title={`${model}'s best run on this case ranks #${i + 1} of ${entries.length} models (${board!.metric === 'judge' ? 'judge average' : 'automatic score'}); it passed ${e.passes} of ${e.attempts} runs (score ≥ ${PASS_SCORE})`}
    >
      #{i + 1} of {entries.length}
    </span>
  );
}

/** "Ranking" button on a case card: the case's full leaderboard in an overlay, this session's models highlighted. */
export function CaseRankButton({
  board,
  caseId,
  title,
  models,
}: {
  board: SessionCaseBoard | null;
  caseId: string;
  title: string;
  models: string[];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const entries = board?.cases.find((c) => c.id === caseId)?.entries ?? [];
  if (!board) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-0.5 text-xs font-normal text-muted hover:border-accent hover:text-accent"
        title="Every model's best result on this case"
        aria-haspopup="dialog"
      >
        <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
          <path d="M2.5 13.5h11M4 13.5v-4h2.5v4M6.75 13.5v-8h2.5v8M9.5 13.5v-6H12v6" strokeLinejoin="round" />
        </svg>
        Ranking
      </button>
      <dialog
        ref={dialog}
        onClick={(e) => e.target === dialog.current && dialog.current?.close()}
        className="m-auto w-[min(48rem,calc(100vw-2rem))] max-h-[85vh] rounded-lg border border-line bg-panel p-0 text-fg backdrop:bg-black/50"
      >
        <div className="flex max-h-[85vh] flex-col">
          <header className="flex items-start gap-3 border-b border-line px-4 py-3">
            <div className="min-w-0">
              <h2 className="font-semibold">{title}</h2>
              <p className="text-xs text-muted">
                <span className="font-mono">{caseId}</span> · {entries.length} models · {caseMetricNote(board.metric)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="ml-auto rounded-md px-2 py-0.5 text-muted hover:bg-code hover:text-fg"
              aria-label="Close"
            >
              ✕
            </button>
          </header>
          <div className="overflow-y-auto">
            <CaseRanking entries={entries} highlight={ofSession(board, models)} />
          </div>
        </div>
      </dialog>
    </>
  );
}
