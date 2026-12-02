/**
 * How stable a model's score is on each test across its runs (the model page's stability strip), and what differed
 * between those runs that could explain a change. Client-safe: works on the RunRow list the page already has.
 */
import type { RunRow } from '@/lib/queries';

/** A spread (best − worst run) at least this large flags the test as unstable. */
export const SPREAD_WARN = 2;

export interface StabilityPoint {
  score: number;
  at: number;
  sessionId: string;
  digest: string;
  ollamaVersion: string | null;
  latest: boolean;
}

export interface StabilityRow {
  key: string;
  testId: string;
  lang: string;
  variant: string;
  /** what the runs are scored by: the judges' average once any run is judged, else the automatic score (never a mix) */
  metric: 'judge' | 'auto';
  /** scored runs, oldest first */
  points: StabilityPoint[];
  latest: number | null;
  min: number | null;
  max: number | null;
  /** best − worst run; 0 with a single run */
  spread: number;
  /** runs left out: no score of this row's kind (e.g. an unjudged quick run of a judged test) */
  unscored: number;
  /** what differed between the scored runs (digest, test version, Ollama…): the likely causes of a spread */
  differs: string[];
}

const short = (d: string) => d.replace(/^sha256:/, '').slice(0, 8);

/** "Ollama 0.40.16 → 0.40.18" for two values (in the order they first appeared), "3 Ollama versions" for more. */
function differ(label: string, plural: string, values: (string | null | undefined)[]): string | null {
  const seen = [...new Set(values.filter((v): v is string => !!v))];
  if (seen.length < 2) return null;
  return seen.length === 2 ? `${label} ${seen[0]} → ${seen[1]}` : `${seen.length} ${plural}`;
}

/**
 * Suite versions ("2-4f59c8f058": the test's version, then a hash of its cases) as "v2"; with the hash's start
 * when two of them share the version number ("v2·4f59c8").
 */
function suiteLabels(versions: string[]): string[] {
  const num = (v: string) => (/^(\d+)-/.exec(v)?.[1] ? `v${/^(\d+)-/.exec(v)![1]}` : v.slice(0, 8));
  const distinct = [...new Set(versions)];
  const clash = new Set(distinct.map(num)).size < distinct.length;
  return versions.map((v) => (clash && v.includes('-') ? `${num(v)}·${v.split('-')[1].slice(0, 6)}` : num(v)));
}

/** One row per (test, variant) in one language, in the given order of tests; runs oldest first (as runRows lists them). */
export function stabilityRows(runs: RunRow[], lang: string, testOrder: string[] = []): StabilityRow[] {
  const groups = new Map<string, RunRow[]>();
  for (const r of runs) {
    if (r.lang !== lang || r.status !== 'done' || r.role !== 'candidate') continue;
    const key = `${r.testId}|${r.variant}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const rank = (id: string) => (testOrder.includes(id) ? testOrder.indexOf(id) : testOrder.length);
  return [...groups.entries()]
    .map(([key, rs]): StabilityRow => {
      const metric = rs.some((r) => r.judgeAvg != null) ? 'judge' : 'auto';
      const scored = rs.filter((r) => (metric === 'judge' ? r.judgeAvg : r.autoScore) != null);
      const points = scored.map((r, i) => ({
        score: (metric === 'judge' ? r.judgeAvg : r.autoScore)!,
        at: r.date,
        sessionId: r.sessionId,
        digest: short(r.digest),
        ollamaVersion: r.ollamaVersion,
        latest: i === scored.length - 1,
      }));
      const scores = points.map((p) => p.score);
      const [min, max] = scores.length ? [Math.min(...scores), Math.max(...scores)] : [null, null];
      const differs = [
        differ(
          'digest',
          'digests',
          scored.map((r) => short(r.digest)),
        ),
        differ('test', 'test versions', suiteLabels(scored.map((r) => r.suiteVersion))),
        differ(
          'Ollama',
          'Ollama versions',
          scored.map((r) => r.ollamaVersion),
        ),
        differ(
          'ai',
          'ai SDK versions',
          scored.map((r) => r.sdk['ai']),
        ),
        new Set(scored.map((r) => r.subset)).size > 1 ? 'quick & full case sets' : null,
        new Set(scored.map((r) => r.think)).size > 1 ? 'thinking on & off' : null,
      ].filter((d): d is string => !!d);
      return {
        key,
        testId: rs[0].testId,
        lang,
        variant: rs[0].variant,
        metric,
        points,
        latest: points.at(-1)?.score ?? null,
        min,
        max,
        spread: min == null || max == null ? 0 : max - min,
        unscored: rs.length - scored.length,
        differs,
      };
    })
    .sort((a, b) => rank(a.testId) - rank(b.testId) || a.variant.localeCompare(b.variant));
}

/** One test (and variant) with a stability row per side: one model, or the models compared (undefined: no runs). */
export interface StabilityLine {
  key: string;
  testId: string;
  lang: string;
  variant: string;
  sides: (StabilityRow | undefined)[];
}

/** Lines up the stability rows of several models by test and variant, in the given order of tests. */
export function stabilityLines(sides: StabilityRow[][], testOrder: string[] = []): StabilityLine[] {
  const lines = new Map<string, StabilityLine>();
  sides.forEach((rows, i) => {
    for (const r of rows) {
      const line = lines.get(r.key) ?? {
        key: r.key,
        testId: r.testId,
        lang: r.lang,
        variant: r.variant,
        sides: sides.map(() => undefined),
      };
      line.sides[i] = r;
      lines.set(r.key, line);
    }
  });
  const rank = (id: string) => (testOrder.includes(id) ? testOrder.indexOf(id) : testOrder.length);
  return [...lines.values()].sort((a, b) => rank(a.testId) - rank(b.testId) || a.variant.localeCompare(b.variant));
}
