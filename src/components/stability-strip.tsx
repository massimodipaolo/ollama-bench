import Link from 'next/link';
import { SPREAD_WARN, type StabilityLine, type StabilityRow } from '@/lib/stability';
import { Score, fmtNum, scoreColor } from '@/components/score';

const pct = (score: number) => `${(score / 10) * 100}%`;
const series = (i: number) => `var(--series-${i + 1})`;

/**
 * One run per dot on a 0–10 line (latest filled), the range between the worst and the best run shaded. Dots take
 * the score's colour, or with `side` the compared model's series colour (as in the compare charts).
 */
function Strip({ row, side }: { row: StabilityRow; side?: number }) {
  return (
    <div className="relative h-5">
      <div className="absolute inset-x-0 top-1/2 h-px bg-line" />
      {[0, 5, 10].map((t) => (
        <div key={t} className="absolute top-1/2 h-2 w-px -translate-y-1/2 bg-line" style={{ left: pct(t) }} />
      ))}
      {row.min != null && row.max != null && row.max > row.min && (
        <div
          className={`absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full ${side == null ? 'bg-accent/20' : ''}`}
          style={{
            left: pct(row.min),
            width: pct(row.max - row.min),
            ...(side != null ? { background: `color-mix(in srgb, ${series(side)} 25%, transparent)` } : {}),
          }}
        />
      )}
      {/* older runs first, so the latest is drawn on top */}
      {[...row.points]
        .sort((a, b) => Number(a.latest) - Number(b.latest))
        .map((p) => (
          <Link
            key={`${p.sessionId}-${p.at}`}
            href={`/sessions/${p.sessionId}`}
            title={`${fmtNum(p.score)} · ${new Date(p.at).toLocaleString()} · digest ${p.digest}${p.ollamaVersion ? ` · Ollama ${p.ollamaVersion}` : ''}${p.latest ? ' · latest' : ''}`}
            className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-current ${
              side == null ? scoreColor(p.score) : ''
            } ${p.latest ? 'bg-current' : 'bg-panel'} hover:scale-125`}
            style={{ left: pct(p.score), ...(side != null ? { color: series(side) } : {}) }}
          />
        ))}
    </div>
  );
}

/** The cells of one side of a line: latest score, runs, strip, spread and what differed. */
function SideCells({ r, side, names }: { r: StabilityRow; side?: number; names?: string[] }) {
  const swatch = side != null && names && (
    <span className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle" style={{ background: series(side) }} title={names[side]} />
  );
  const warn = r.spread >= SPREAD_WARN;
  return (
    <>
      <td className="px-3 py-1 text-right whitespace-nowrap" title={r.metric === 'judge' ? 'judge average' : 'automatic score'}>
        {swatch}
        <Score value={r.latest} />
      </td>
      <td
        className="px-3 py-1 text-right text-muted tabular"
        title={
          r.unscored
            ? `${r.unscored} more ${r.unscored === 1 ? 'run' : 'runs'} without a ${r.metric === 'judge' ? 'judge' : 'automatic'} score, not shown`
            : undefined
        }
      >
        {r.points.length}
        {r.unscored ? <span className="text-[11px]"> +{r.unscored}</span> : null}
      </td>
      <td className="px-4 py-1">
        <Strip row={r} side={side} />
      </td>
      <td className={`px-3 py-1 text-right tabular ${warn ? 'font-medium text-mid' : 'text-muted'}`}>
        {r.points.length > 1 ? `${fmtNum(r.spread)}${warn ? ' ⚠' : ''}` : '–'}
      </td>
      <td className={`px-4 py-1 text-xs ${warn ? 'text-mid' : 'text-muted'}`}>
        {r.differs.length ? r.differs.join(' · ') : warn ? 'same setup: run-to-run variance' : ''}
      </td>
    </>
  );
}

/**
 * Score stability per test: latest score, number of runs, every run on a 0–10 strip, the spread between the best and
 * worst run, and what differed between the runs (digest, test version, Ollama…), the likely cause of a spread; a
 * spread of SPREAD_WARN or more is flagged. One line per side: a model page has one, the compare page one per model
 * (`names`, in the series colours), on the same scale.
 */
export function StabilityStrip({ lines, testName, names }: { lines: StabilityLine[]; testName: (id: string) => string; names?: string[] }) {
  if (!lines.length) return <p className="px-4 py-6 text-muted">No completed runs in this language.</p>;
  const compared = !!names && names.length > 1;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs uppercase tracking-wide text-muted">
          <tr className="border-b border-line">
            <th className="px-4 py-2 font-medium">Test</th>
            <th className="px-3 py-2 text-right font-medium">Latest</th>
            <th className="px-3 py-2 text-right font-medium">Runs</th>
            <th className="w-[34%] min-w-[12rem] px-4 py-2 font-medium">
              <span className="flex justify-between font-normal normal-case">
                <span>0</span>
                <span>5</span>
                <span>10</span>
              </span>
            </th>
            <th className="px-3 py-2 text-right font-medium" title="Best run minus worst run">
              Spread
            </th>
            <th className="px-4 py-2 font-medium" title="What differed between the runs: the likely causes of a spread">
              Differs
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.flatMap((l) => {
            // a side without runs of this test is left out: the swatch says whose line each one is
            const present = l.sides.flatMap((r, side) => (r ? [{ r, side }] : []));
            return present.map(({ r, side }, i) => (
              <tr key={`${l.key}|${side}`} className={i === present.length - 1 ? 'border-b border-line last:border-0' : ''}>
                {i === 0 && (
                  <td rowSpan={present.length} className="px-4 py-1.5 align-middle">
                    <span className="flex flex-wrap items-baseline gap-1.5">
                      <Link href={`/tests/${l.testId}?lang=${l.lang}`} className="hover:underline">
                        {testName(l.testId)}
                      </Link>
                      {l.variant && <span className="rounded bg-code px-1.5 text-[11px] text-muted">{l.variant}</span>}
                    </span>
                  </td>
                )}
                <SideCells r={r} side={compared ? side : undefined} names={names} />
              </tr>
            ));
          })}
        </tbody>
      </table>
    </div>
  );
}
