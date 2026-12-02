/**
 * The model page's score stability (stabilityRows): one row per test and variant, every scored run, the spread
 * between the best and worst, and what differed between the runs.
 */
import { describe, expect, it } from 'vitest';
import type { RunRow } from '@/lib/queries';
import { stabilityLines, stabilityRows } from '@/lib/stability';

let id = 0;
const run = (o: Partial<RunRow>): RunRow => ({
  runId: ++id,
  sessionId: `s${id}`,
  date: 1_800_000_000_000 + id,
  testId: 'text-generation',
  lang: 'en',
  variant: '',
  subset: 'quick',
  think: false,
  suiteVersion: '2-4f59c8f058',
  modelId: 1,
  model: 'm:7b',
  provider: 'ollama',
  digest: 'sha256:aaaaaaaa1111',
  quantization: null,
  parameterSize: null,
  role: 'candidate',
  status: 'done',
  judgeScores: {},
  judgeAvg: null,
  autoScore: null,
  avgLatencyMs: null,
  avgTtftMs: null,
  avgTokPerSec: null,
  loadMs: null,
  execMs: null,
  stats: null,
  ollamaVersion: '0.40.16',
  sdk: { ai: '7.0.183' },
  sdkLabel: '',
  ...o,
});

describe('stabilityRows', () => {
  it('a row per test and variant in the given test order, in one language, completed candidate runs only', () => {
    const rows = stabilityRows(
      [
        run({ testId: 'tool-use', autoScore: 5 }),
        run({ autoScore: 7 }),
        run({ autoScore: 8, variant: 'num_ctx=32768' }),
        run({ autoScore: 1, lang: 'it' }),
        run({ autoScore: 1, status: 'error' }),
        run({ autoScore: 1, role: 'baseline' }),
      ],
      'en',
      ['text-generation', 'tool-use'],
    );
    expect(rows.map((r) => [r.testId, r.variant, r.points.length])).toEqual([
      ['text-generation', '', 1],
      ['text-generation', 'num_ctx=32768', 1],
      ['tool-use', '', 1],
    ]);
  });

  it('scored by the judges once a run is judged: unjudged runs are left out and counted, never mixed in', () => {
    const [r] = stabilityRows([run({ judgeAvg: 6, autoScore: 9 }), run({ autoScore: 10 }), run({ judgeAvg: 8.5, autoScore: 9 })], 'en');
    expect(r).toMatchObject({ metric: 'judge', latest: 8.5, min: 6, max: 8.5, spread: 2.5, unscored: 1 });
    expect(r.points.map((p) => [p.score, p.latest])).toEqual([
      [6, false],
      [8.5, true],
    ]);
  });

  it('differs: what changed between the runs, two values as "a → b", more as a count', () => {
    const [r] = stabilityRows(
      [
        run({ autoScore: 4, digest: 'sha256:aaaaaaaa1111', suiteVersion: '1-8b05c71c66', ollamaVersion: '0.40.16' }),
        run({ autoScore: 9, digest: 'sha256:bbbbbbbb2222', suiteVersion: '2-4f59c8f058', ollamaVersion: '0.40.17', subset: 'full' }),
        run({ autoScore: 8, digest: 'sha256:bbbbbbbb2222', suiteVersion: '2-4f59c8f058', ollamaVersion: '0.40.18', think: true }),
      ],
      'en',
    );
    expect(r.differs).toEqual([
      'digest aaaaaaaa → bbbbbbbb',
      'test v1 → v2',
      '3 Ollama versions',
      'quick & full case sets',
      'thinking on & off',
    ]);
  });

  it('two test versions with the same number are told apart by their hash; the same setup differs in nothing', () => {
    const [a] = stabilityRows([run({ autoScore: 4, suiteVersion: '2-aaaaaa1' }), run({ autoScore: 9, suiteVersion: '2-bbbbbb2' })], 'en');
    expect(a.differs).toEqual(['test v2·aaaaaa → v2·bbbbbb']);
    const [b] = stabilityRows([run({ autoScore: 4 }), run({ autoScore: 9 })], 'en');
    expect(b).toMatchObject({ spread: 5, differs: [] });
  });
});

describe('stabilityLines', () => {
  it("lines up two models' rows by test and variant, in the test order; a test only one ran has one side", () => {
    const a = stabilityRows([run({ autoScore: 7 }), run({ testId: 'tool-use', autoScore: 5, variant: 'num_ctx=32768' })], 'en');
    const b = stabilityRows(
      [run({ testId: 'tool-use', autoScore: 6, variant: 'num_ctx=32768' }), run({ testId: 'bfcl', autoScore: 9 })],
      'en',
    );
    const lines = stabilityLines([a, b], ['text-generation', 'tool-use', 'bfcl']);
    expect(lines.map((l) => [l.testId, l.variant, l.sides.map((s) => s?.latest ?? null)])).toEqual([
      ['text-generation', '', [7, null]],
      ['tool-use', 'num_ctx=32768', [5, 6]],
      ['bfcl', '', [null, 9]],
    ]);
  });
});
