import Link from 'next/link';
import type { SpeedCell } from '@/lib/queries';
import { CompareLegend, CompareRadar, CompareSpeed, type CompareAxis, type SpeedAxis } from '@/components/charts';
import { fmtDuration, fmtNum } from '@/components/score';

/**
 * Two sides compared on every capability and test: radars by capability and by test, speed by test, and the table.
 * A side is a model (/models/compare) or the average of the compatible models (a model's page): an average cell
 * carries `n`, the models it averages, and no session to link to.
 */
export interface ComparisonData {
  names: [string, string];
  lang: string;
  capabilities: { id: string; label: string; a?: CapSide; b?: CapSide; speed: { a?: SpeedCell; b?: SpeedCell } }[];
  tests: { id: string; name: string; a?: TestSide; b?: TestSide; speed: { a?: SpeedCell; b?: SpeedCell } }[];
}
interface CapSide {
  score: number | null;
  ranked: boolean;
  covered: number;
  required: number;
  n?: number;
}
interface TestSide {
  score: number | null;
  /** from an older version of the test: shown struck through, not compared */
  stale: boolean;
  sessionId?: string;
  n?: number;
}

const sign = (d: number) => (d > 0 ? `+${d.toFixed(1)}` : d.toFixed(1));
const avgOf = (n: number) => `average of ${n} compatible ${n === 1 ? 'model' : 'models'}`;
/** chart axis names: a test's name without its parenthesised detail */
const short = (name: string) => name.replace(/\s*\(.*\)$/, '');

/** table columns: label + score (A, B, Δ) + tokens/s (A, B) + avg case time (A, B) */
const COLS = 8;

/** Sub-headers of a column group: each side's swatch and name (the swatches match the charts), plus Δ for scores. */
function SideHeads({ names, delta }: { names: [string, string]; delta: boolean }) {
  return (
    <>
      {names.map((n, i) => (
        <th key={n} className={`px-3 pb-2 text-right font-medium normal-case ${i === 0 ? 'border-l border-line' : ''}`} title={n}>
          <span className="inline-flex max-w-[11rem] items-center justify-end gap-1.5">
            <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: `var(--series-${i + 1})` }} />
            <span className="truncate">{n}</span>
          </span>
        </th>
      ))}
      {delta && (
        <th className="px-4 pb-2 text-right font-medium" title="first minus second">
          Δ
        </th>
      )}
    </>
  );
}

/** Tokens/s and average case time of both sides; an estimated time is marked ≈, an outdated result struck through. */
function SpeedCells({ a, b, stale = [false, false] }: { a?: SpeedCell; b?: SpeedCell; stale?: [boolean, boolean] }) {
  const cls = (i: number, first: boolean) =>
    `px-3 py-1.5 text-right tabular ${first ? 'border-l border-line' : ''} ${stale[i] ? 'text-muted line-through' : ''}`;
  return (
    <>
      {[a, b].map((s, i) => (
        <td key={`tok${i}`} className={cls(i, i === 0)}>
          {fmtNum(s?.tokPerSec)}
        </td>
      ))}
      {[a, b].map((s, i) => (
        <td
          key={`ms${i}`}
          className={cls(i, i === 0)}
          title={s?.approx ? 'estimated: (run time − model load) / cases, for a run recorded before cases were timed' : undefined}
        >
          {s?.caseMs == null ? '–' : `${s.approx ? '≈ ' : ''}${fmtDuration(s.caseMs)}`}
        </td>
      ))}
    </>
  );
}

function TestScore({ x }: { x?: TestSide }) {
  if (!x) return <>–</>;
  const cls = x.stale ? 'text-muted line-through' : '';
  const title = x.stale ? 'older version of the test: not compared' : x.n != null ? avgOf(x.n) : undefined;
  return x.sessionId ? (
    <Link href={`/sessions/${x.sessionId}`} className={`hover:underline ${cls}`} title={title}>
      {fmtNum(x.score)}
    </Link>
  ) : (
    <span className={cls} title={title}>
      {fmtNum(x.score)}
    </span>
  );
}

export function ComparisonView({ data }: { data: ComparisonData }) {
  const [a, b] = data.names;
  const current = (x?: TestSide): x is TestSide => !!x && !x.stale;

  // polar axes: only where both sides have a score (a missing value would read as 0)
  const capAxes: CompareAxis[] = data.capabilities
    .filter((c) => c.a?.score != null && c.b?.score != null)
    .map((c) => ({ axis: c.label, a: c.a!.score, b: c.b!.score }));
  const testAxes: CompareAxis[] = data.tests
    .filter((t) => current(t.a) && t.a.score != null && current(t.b) && t.b.score != null)
    .map((t) => ({ axis: short(t.name), a: t.a!.score, b: t.b!.score }));
  // speed: per test, current results only (as the radar); a chart draws a test where both sides have the measure
  const speedAxes: SpeedAxis[] = data.tests
    .filter((t) => current(t.a) && current(t.b))
    .map((t) => ({
      axis: short(t.name),
      aTok: t.speed.a?.tokPerSec ?? null,
      bTok: t.speed.b?.tokPerSec ?? null,
      aMs: t.speed.a?.caseMs ?? null,
      bMs: t.speed.b?.caseMs ?? null,
    }));
  const anyApprox = data.tests.some((t) => t.speed.a?.approx || t.speed.b?.approx);

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-lg border border-line bg-panel p-4">
          <div className="mb-2 flex flex-wrap items-baseline gap-3">
            <h2 className="font-semibold">By capability</h2>
            <CompareLegend a={a} b={b} />
          </div>
          <CompareRadar axes={capAxes} a={a} b={b} />
        </section>
        <section className="rounded-lg border border-line bg-panel p-4">
          <div className="mb-2 flex flex-wrap items-baseline gap-3">
            <h2 className="font-semibold">By test</h2>
            <CompareLegend a={a} b={b} />
          </div>
          <CompareRadar axes={testAxes} a={a} b={b} />
        </section>
      </div>

      <section className="rounded-lg border border-line bg-panel p-4">
        <div className="mb-2 flex flex-wrap items-baseline gap-3">
          <h2 className="font-semibold">Speed by test</h2>
          <CompareLegend a={a} b={b} />
        </div>
        <CompareSpeed axes={speedAxes} a={a} b={b} />
        <p className="mt-2 text-xs text-muted">
          Same results as the scores. Case execution time covers the whole case (every model call, tool call and test step); automatic
          checks and judging are left out.
          {anyApprox && ' Runs recorded before cases were timed are estimated as (run time − model load) / cases, marked ≈ in the table.'}
        </p>
      </section>

      <section className="overflow-x-auto rounded-lg border border-line bg-panel">
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-4 pt-2 font-medium" rowSpan={2}>
                {' '}
              </th>
              <th colSpan={3} className="border-l border-line px-3 pt-2 text-center font-medium">
                Score
              </th>
              <th colSpan={2} className="border-l border-line px-3 pt-2 text-center font-medium">
                Tokens/s
              </th>
              <th
                colSpan={2}
                className="border-l border-line px-3 pt-2 text-center font-medium"
                title="Average execution time of one case: checks and judging excluded"
              >
                Avg case time
              </th>
            </tr>
            <tr className="border-b border-line">
              {[0, 1, 2].map((g) => (
                <SideHeads key={g} names={data.names} delta={g === 0} />
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-line bg-code/50">
              <td colSpan={COLS} className="px-4 py-1.5 text-xs font-medium uppercase tracking-wide text-muted">
                Capabilities
              </td>
            </tr>
            {data.capabilities
              .filter((c) => c.a?.score != null || c.b?.score != null)
              .map((c) => (
                <tr key={c.id} className="border-b border-line">
                  <td className="px-4 py-1.5">
                    <Link href={`/?view=capability&cap=${c.id}&lang=${data.lang}`} className="hover:underline">
                      {c.label}
                    </Link>
                  </td>
                  {[c.a, c.b].map((x, i) => (
                    <td
                      key={i}
                      className="px-3 py-1.5 text-right tabular"
                      title={x?.n != null ? avgOf(x.n) : x && !x.ranked ? `partial: ${x.covered}/${x.required} tests` : undefined}
                    >
                      {x?.score == null ? '–' : x.ranked ? fmtNum(x.score) : `(${fmtNum(x.score)})`}
                    </td>
                  ))}
                  <td className="px-4 py-1.5 text-right tabular text-muted">
                    {c.a?.score != null && c.b?.score != null ? sign(c.a.score - c.b.score) : ''}
                  </td>
                  <SpeedCells a={c.speed.a} b={c.speed.b} />
                </tr>
              ))}
            <tr className="border-b border-line bg-code/50">
              <td colSpan={COLS} className="px-4 py-1.5 text-xs font-medium uppercase tracking-wide text-muted">
                Tests
              </td>
            </tr>
            {data.tests
              .filter((t) => t.a || t.b)
              .map((t) => (
                <tr key={t.id} className="border-b border-line last:border-0">
                  <td className="px-4 py-1.5">
                    <Link href={`/tests/${t.id}?lang=${data.lang}`} className="hover:underline">
                      {t.name}
                    </Link>
                  </td>
                  {[t.a, t.b].map((x, i) => (
                    <td key={i} className="px-3 py-1.5 text-right tabular">
                      <TestScore x={x} />
                    </td>
                  ))}
                  <td className="px-4 py-1.5 text-right tabular text-muted">
                    {current(t.a) && current(t.b) && t.a.score != null && t.b.score != null ? sign(t.a.score - t.b.score) : ''}
                  </td>
                  <SpeedCells a={t.speed.a} b={t.speed.b} stale={[!!t.a?.stale, !!t.b?.stale]} />
                </tr>
              ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
