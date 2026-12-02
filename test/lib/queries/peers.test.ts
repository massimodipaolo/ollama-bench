/**
 * A model against the average of the compatible models (compareWithPeers, the model page's comparison): who is in
 * the average, per test and per capability, on a small history written into the test database.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { compareWithPeers } from '@/lib/queries';
import { currentSuite, seedModel, seedRun } from '../../helpers/seed';

const T = 1_800_000_000_000;

beforeAll(async () => {
  const tg = await currentSuite('text-generation');
  const so = await currentSuite('structured-output');
  const at = (i: number) => T + i * 60_000;
  const me = seedModel('me:8b');
  const [p1, p2] = [seedModel('peer-one:8b'), seedModel('peer-two:8b')];
  const old = seedModel('old:8b');
  const remote = seedModel('remote-baseline', { provider: 'cohere' });

  seedRun({ modelId: me, testId: 'text-generation', suiteVersion: tg, at: at(0), judgeAvg: 8, avgTokPerSec: 40, cases: [10_000] });
  seedRun({ modelId: p1, testId: 'text-generation', suiteVersion: tg, at: at(1), judgeAvg: 6, avgTokPerSec: 60, cases: [20_000] });
  seedRun({ modelId: p2, testId: 'text-generation', suiteVersion: tg, at: at(2), judgeAvg: 4, avgTokPerSec: 80, cases: [40_000] });
  // not in the average: a result of an older test version, and a remote baseline
  seedRun({ modelId: old, testId: 'text-generation', suiteVersion: 'older', at: at(3), judgeAvg: 10 });
  seedRun({ modelId: remote, testId: 'text-generation', suiteVersion: tg, role: 'baseline', at: at(4), judgeAvg: 10 });
  // a test only the others ran: not on this model's page
  seedRun({ modelId: p1, testId: 'structured-output', suiteVersion: so, at: at(5), judgeAvg: 2 });
  // a test nobody else ran: the model's result, no average
  seedRun({ modelId: me, testId: 'doc-to-markdown', suiteVersion: await currentSuite('doc-to-markdown'), at: at(6), judgeAvg: 7 });
});

describe('compareWithPeers', () => {
  it("per test: the model's result against the mean of the other local models' current results", async () => {
    const cmp = (await compareWithPeers('me:8b', 'en'))!;
    expect(cmp.peers).toBe(2);
    expect(cmp.tests.map((t) => t.id)).toEqual(['text-generation', 'doc-to-markdown']);
    const tg = cmp.tests[0];
    expect(tg.a?.score).toBe(8);
    expect(tg.b).toEqual({ score: 5, n: 2, stale: false });
    expect(tg.speed.b).toEqual({ tokPerSec: 70, caseMs: 30_000, approx: false });
    expect(cmp.tests[1].b).toBeUndefined();
  });

  it("per capability: the average over the tests this model has, against the model's own capability score", async () => {
    const text = (await compareWithPeers('me:8b', 'en'))!.capabilities.find((c) => c.id === 'text')!;
    expect(text.a?.score).toBe(7.5); // 8 and 7
    // only text generation has other models' results among this model's tests; structured output isn't this model's
    expect(text.b).toEqual({ score: 5, ranked: true, covered: 1, required: 1, n: 2 });
    expect(text.speed.b).toMatchObject({ tokPerSec: 70 });
  });

  it('another model sees this one in its average', async () => {
    const tg = (await compareWithPeers('peer-one:8b', 'en'))!.tests.find((t) => t.id === 'text-generation')!;
    expect(tg.b).toEqual({ score: 6, n: 2, stale: false }); // me 8 and peer-two 4
  });

  it('null for an unknown model', async () => {
    expect(await compareWithPeers('nope:1b', 'en')).toBeNull();
  });
});
