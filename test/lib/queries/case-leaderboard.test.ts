/**
 * The per-case leaderboard (caseLeaderboard, and the session route that serves it): each model's best run on every
 * case, its pass rate, the ranking, and what counts as an attempt; on a small history written into the test database.
 */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { getDb, schema } from '@/db';
import { caseLeaderboard, type CaseBoard } from '@/lib/queries';
import { currentSuite, seedModel, seedRun } from '../../helpers/seed';
import { routeParams } from '../../helpers/sessions';

const route = await import('@/app/api/sessions/[id]/case-leaderboard/route');

const T = 1_800_000_000_000;
const TG = 'text-generation';
const [A, B] = ['summary-bullets', 'reasoning-math']; // fixture order: summary-bullets comes first

/** One run of a model on the given cases: { caseId: auto score | 'error' | 'skipped' }, optionally judged. */
function run(
  modelId: number,
  at: number,
  scores: Record<string, number | 'error' | 'skipped'>,
  o: { testId?: string; lang?: string; judge?: Record<string, number[]>; status?: 'done' | 'error'; execMs?: number; config?: object } = {},
) {
  const db = getDb();
  const ids = Object.keys(scores);
  const seeded = seedRun({
    modelId,
    testId: o.testId ?? TG,
    suiteVersion: 'any',
    lang: o.lang,
    at,
    status: o.status,
    config: o.config,
    cases: ids.map(() => o.execMs ?? 1000),
    caseIds: ids,
  });
  seeded.caseIds.forEach((crId, i) => {
    const s = scores[ids[i]];
    db.update(schema.caseResults)
      .set(
        s === 'error'
          ? { autoScore: null, error: 'model crashed' }
          : s === 'skipped'
            ? { autoScore: null, error: 'skipped: needs vision' }
            : { autoScore: s },
      )
      .where(eq(schema.caseResults.id, crId))
      .run();
    for (const score of o.judge?.[ids[i]] ?? [])
      db.insert(schema.judgments)
        .values({ caseResultId: crId, judge: `j${score}`, judgeModel: 'm', rubricVersion: '1', cacheKey: `${crId}-${score}`, score })
        .run();
  });
  return seeded.sessionId;
}

const ranking = (b: CaseBoard, caseId: string) =>
  b.cases
    .find((c) => c.id === caseId)
    ?.entries.map((e) => [e.model + (e.variant ? ` (${e.variant})` : ''), e.best, `${e.passes}/${e.attempts}`]);

let session: string;
beforeAll(async () => {
  void (await currentSuite(TG));
  const alpha = seedModel('alpha:7b', { parameterSize: '7B' });
  const beta = seedModel('beta:3b', { parameterSize: '3B' });
  const gamma = seedModel('gamma:70b', { parameterSize: '70B' });
  // alpha: best 9 on A over three runs (2 of 3 pass), and errors once on B
  session = run(alpha, T, { [A]: 9, [B]: 'error' });
  run(alpha, T + 1, { [A]: 4, [B]: 6 });
  run(alpha, T + 2, { [A]: 8 });
  // beta: 9 on A too, but passed only once, and the same 6 on B, faster
  run(beta, T, { [A]: 9, [B]: 6 }, { execMs: 500 });
  run(beta, T + 1, { [A]: 2 });
  // gamma: a skipped case is no attempt; an Italian run, an unfinished run and another test don't count
  run(gamma, T, { [A]: 'skipped', [B]: 10 });
  run(gamma, T + 1, { [A]: 10 }, { lang: 'it' });
  run(gamma, T + 2, { [A]: 10 }, { status: 'error' });
  run(gamma, T + 3, { [A]: 10 }, { testId: 'structured-output' });
  // a variant of alpha is an entry of its own
  run(alpha, T + 3, { [A]: 10 }, { config: { extra: { style: 'terse' } } });
});

describe('caseLeaderboard', () => {
  it('ranks each case by best score, then pass rate, then the faster best run; cases in fixture order', () => {
    const b = caseLeaderboard(TG, 'en');
    expect(b.metric).toBe('auto');
    expect(b.cases.map((c) => c.id)).toEqual([A, B]);
    expect(b.cases[0].title).toBe('Summarize in exactly 3 bullets');
    expect(ranking(b, A)).toEqual([
      ['alpha:7b (style=terse)', 10, '1/1'],
      ['alpha:7b', 9, '2/3'],
      ['beta:3b', 9, '1/2'],
    ]);
    // an error is a failed attempt; equal best and pass rate: the faster best run first
    expect(ranking(b, B)).toEqual([
      ['gamma:70b', 10, '1/1'],
      ['beta:3b', 6, '0/1'],
      ['alpha:7b', 6, '0/2'],
    ]);
  });

  it("an entry links to its best run's session", () => {
    const alpha = caseLeaderboard(TG, 'en').cases[0].entries[1];
    expect(alpha).toMatchObject({ model: 'alpha:7b', sessionId: session, at: T, execMs: 1000 });
  });

  it('another language is a board of its own', () => {
    expect(ranking(caseLeaderboard(TG, 'it'), A)).toEqual([['gamma:70b', 10, '1/1']]);
  });

  it('at the same best score and pass rate, more passes rank first, even when slower', () => {
    const [often, once] = [seedModel('often:7b'), seedModel('once:7b')];
    run(often, T, { [A]: 10 }, { lang: 'de', execMs: 9000 });
    run(often, T + 1, { [A]: 10 }, { lang: 'de', execMs: 9000 });
    run(once, T, { [A]: 10 }, { lang: 'de', execMs: 100 });
    expect(ranking(caseLeaderboard(TG, 'de'), A)).toEqual([
      ['often:7b', 10, '2/2'],
      ['once:7b', 10, '1/1'],
    ]);
  });

  it('the size tier filters the models', () => {
    expect(ranking(caseLeaderboard(TG, 'en', 'large'), B)).toEqual([['gamma:70b', 10, '1/1']]);
  });

  it("once a case is judged, the judges' average scores every case, and unjudged results don't count", () => {
    const delta = seedModel('delta:1b');
    run(delta, T + 5, { [A]: 3 }, { testId: 'structured-output', judge: { [A]: [8, 9] } });
    run(delta, T + 6, { [A]: 10 }, { testId: 'structured-output' });
    const b = caseLeaderboard('structured-output', 'en');
    expect(b.metric).toBe('judge');
    // (the seeded num_ctx isn't this test's default: a variant label)
    expect(ranking(b, A)).toEqual([[expect.stringMatching(/^delta:1b/), 8.5, '1/1']]);
  });
});

describe('GET /api/sessions/[id]/case-leaderboard', () => {
  it("the board of the session's test and language, with its variant", async () => {
    const res = await route.GET(new Request('http://localhost/'), routeParams({ id: session }));
    const body = await res.json();
    expect(body.variant).toBe('');
    expect(body.cases.map((c: { id: string }) => c.id)).toEqual([A, B]);
  });

  it('404 for an unknown session', async () => {
    expect((await route.GET(new Request('http://localhost/'), routeParams({ id: 'nope' }))).status).toBe(404);
  });
});
