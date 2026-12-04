/**
 * The transfer file (GET /api/export → POST /api/import): every result in one JSON document, merged back
 * into the database. Exporting what was imported gives the very same file; importing twice adds nothing; a session
 * already here gets only its missing runs.
 */
import { NextRequest } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { getDb, schema } from '@/db';
import type { Bundle } from '@/lib/transfer';
import { currentSuite, seedModel, seedRun } from '../helpers/seed';

const exportRoute = await import('@/app/api/export/route');
const importRoute = await import('@/app/api/import/route');

const exportRes = (q = '') => exportRoute.GET(new NextRequest(`http://localhost:3000/api/export${q}`));
/** the export, without the one field that changes every time */
const exportJson = async (q = ''): Promise<Omit<Bundle, 'exportedAt'>> => {
  const { exportedAt, ...rest } = (await (await exportRes(q)).json()) as Bundle;
  expect(Date.parse(exportedAt)).not.toBeNaN();
  return rest;
};
const post = (body: unknown) =>
  importRoute.POST(
    new NextRequest('http://localhost:3000/api/import', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    }),
  );
/** runs in a stable order: a merged run is stored after the ones that were kept */
const sorted = (b: Omit<Bundle, 'exportedAt'>) => ({
  ...b,
  sessions: b.sessions.map((s) => ({ ...s, runs: [...s.runs].sort((x, y) => x.model.name.localeCompare(y.model.name)) })),
});

let file: Bundle;
/** the file as a later export must give it */
const want = (): Omit<Bundle, 'exportedAt'> => ({ ...file, exportedAt: undefined }) as Omit<Bundle, 'exportedAt'>;
let sessions: string[];

beforeAll(async () => {
  const db = getDb();
  const suite = await currentSuite('text-generation');
  const alpha = seedModel('alpha:7b');
  const beta = seedModel('beta:3b', { digest: 'sha256:beta' });
  const config = {
    numCtx: 16384,
    numCtxRequested: 32768,
    judges: ['openai', 'anthropic'],
    extra: { style: 'terse' },
    ollamaVersion: '0.12.3',
    sdk: { ai: '7.0.183', '@ai-sdk/openai': '4.0.125', 'ai-sdk-ollama': '4.6.3' },
  };
  const a = seedRun({
    modelId: alpha,
    testId: 'text-generation',
    suiteVersion: suite,
    at: Date.UTC(2026, 10, 3, 10, 0, 0, 123),
    config,
    judgeScores: { openai: 7.5, anthropic: 8 },
    judgeAvg: 7.75,
    autoScore: 0.5,
    avgTokPerSec: 41.25,
    loadMs: 1200,
    execMs: 9000,
    cases: [4000, 5000],
    caseIds: ['tg-1', 'tg-2'],
  });
  const b = seedRun({
    modelId: beta,
    testId: 'text-generation',
    suiteVersion: suite,
    at: 0,
    sessionId: a.sessionId,
    autoScore: 1,
    cases: [3000],
  });
  db.update(schema.runs).set({ blindLabel: 'B', role: 'baseline' }).where(eq(schema.runs.id, b.runId)).run();
  // the second session: no execution time recorded, and a judgment-less case
  const c = seedRun({
    modelId: beta,
    testId: 'text-generation',
    suiteVersion: suite,
    lang: 'it',
    at: Date.UTC(2026, 10, 4),
    execMs: null,
    cases: [null],
  });
  // left out of the export: a session still running, and a failed run
  seedRun({ modelId: alpha, testId: 'text-generation', suiteVersion: suite, at: Date.UTC(2026, 10, 5), status: 'running', cases: [1] });
  seedRun({ modelId: alpha, testId: 'text-generation', suiteVersion: suite, at: Date.UTC(2026, 10, 6), status: 'error' });

  db.update(schema.runs)
    .set({ stats: { 'chunks/s': 12.5, note: 'a, "quoted" note' }, avgLatencyMs: 812.4, avgTtftMs: 90 })
    .where(eq(schema.runs.id, a.runId))
    .run();
  const [x, y] = a.caseIds;
  db.update(schema.caseResults)
    .set({
      output: '=HYPERLINK("http://evil.example")',
      reasoning: 'thinking…',
      data: { mermaid: { blocks: 1, valid: 1 }, nested: [1, 'two', null] },
      checks: [
        { name: 'length', pass: true, detail: '120 words' },
        { name: 'language', pass: false, value: 0.25 },
      ],
      latencyMs: 812.4,
      ttftMs: 90,
      tokensIn: 120,
      tokensOut: 300,
      reasoningTokens: 40,
      tokPerSec: 41.25,
      createdAt: Date.UTC(2026, 10, 3, 10, 1),
    })
    .where(eq(schema.caseResults.id, x))
    .run();
  db.update(schema.caseResults).set({ output: 'ok;=1+1\nline two', error: 'timeout, retried' }).where(eq(schema.caseResults.id, y)).run();
  for (const [caseResultId, judge, score] of [
    [x, 'openai', 7],
    [x, 'anthropic', 8],
    [y, 'openai', 8],
  ] as const)
    db.insert(schema.judgments)
      .values({
        caseResultId,
        judge,
        judgeModel: `${judge}-model`,
        rubricVersion: '3',
        cacheKey: `${caseResultId}${judge}`,
        score,
        criteria: [{ name: 'accuracy', score, comment: 'fine' }],
        rationale: 'because',
        latencyMs: 1500,
        withoutAttachments: judge === 'anthropic',
      })
      .run();

  sessions = [a.sessionId, c.sessionId];
  file = (await (await exportRes()).json()) as Bundle;
});

const wipe = () => getDb().delete(schema.sessions).run(); // runs, cases and judgments go with them

describe('GET /api/export', () => {
  it('is one JSON file with the finished sessions and their completed runs, nested', async () => {
    const res = await exportRes();
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="ollama-bench.json"');
    expect(file).toMatchObject({ format: 'ollama-bench', version: 1 });
    expect(file.sessions.map((s) => s.id)).toEqual(sessions);
    const [s] = file.sessions;
    expect(s.config).toMatchObject({ numCtx: 16384, numCtxRequested: 32768, extra: { style: 'terse' }, ollamaVersion: '0.12.3' });
    expect(s.runs.map((r) => [r.model.name, r.role, r.blindLabel])).toEqual([
      ['alpha:7b', 'candidate', 'A'],
      ['beta:3b', 'baseline', 'B'],
    ]);
    expect(s.runs[0].model).toMatchObject({ provider: 'ollama', digest: expect.any(String), quantization: 'Q4_K_M', contextLength: 32768 });
    const [c] = s.runs[0].cases;
    expect(c).toMatchObject({ caseId: 'tg-1', reasoning: 'thinking…', data: { nested: [1, 'two', null] }, reasoningTokens: 40 });
    expect(c.checks).toEqual([
      { name: 'length', pass: true, detail: '120 words' },
      { name: 'language', pass: false, value: 0.25 },
    ]);
    expect(c.judgments[0]).toMatchObject({
      judge: 'openai',
      judgeModel: 'openai-model',
      rationale: 'because',
      criteria: [{ name: 'accuracy' }],
    });
    expect(c.judgments[0]).not.toHaveProperty('cacheKey');
  });

  it('filters by model: a session carries only that model’s runs', async () => {
    const b = await exportJson('?model=beta%3A3b');
    expect(b.sessions.map((s) => s.runs.map((r) => r.model.name))).toEqual([['beta:3b'], ['beta:3b']]);
    expect((await exportRes('?model=beta%3A3b&testId=text-generation')).headers.get('content-disposition')).toBe(
      'attachment; filename="ollama-bench-text-generation-beta_3b.json"',
    );
  });

  it('a model name cannot break out of the download file name', async () => {
    expect((await exportRes('?model=weird%2Fmodel%3A1b%20%22x%22')).headers.get('content-disposition')).toBe(
      'attachment; filename="ollama-bench-weird_model_1b_x_.json"',
    );
  });
});

describe('POST /api/import', () => {
  it('into an empty database: exporting the imported data gives the same file', async () => {
    wipe();
    const res = await post(file);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      sessions: { added: 2, merged: 0 },
      runs: { added: 3, existing: 0 },
      cases: 4,
      judgments: 3,
      models: 0,
      warnings: [],
    });
    expect(await exportJson()).toEqual(want());
    const s = getDb().select().from(schema.sessions).where(eq(schema.sessions.id, sessions[0])).get()!;
    expect(s).toMatchObject({ status: 'done', batchId: null, instanceId: null });
  });

  it('an imported judgment is never reused as a judge call’s cache', () => {
    const keys = getDb().select({ k: schema.judgments.cacheKey }).from(schema.judgments).all();
    expect(keys).toHaveLength(3);
    for (const { k } of keys) expect(k).toMatch(/^imported:[0-9a-f-]{36}$/);
  });

  it('importing the same file again adds nothing', async () => {
    const res = await post(file);
    expect(await res.json()).toMatchObject({ sessions: { added: 0, merged: 0 }, runs: { added: 0, existing: 3 }, cases: 0, judgments: 0 });
    expect(await exportJson()).toEqual(want());
  });

  it('a session already here gets only the runs it lacks', async () => {
    const db = getDb();
    const alpha = db.select().from(schema.models).where(eq(schema.models.name, 'alpha:7b')).get()!;
    db.delete(schema.runs)
      .where(and(eq(schema.runs.sessionId, sessions[0]), eq(schema.runs.modelId, alpha.id)))
      .run();
    const res = await post(file);
    expect(await res.json()).toMatchObject({ sessions: { added: 0, merged: 1 }, runs: { added: 1, existing: 2 }, cases: 2, judgments: 3 });
    expect(sorted(await exportJson())).toEqual(sorted(want()));
  });

  it('a merged run whose blind label is taken in the session gets the first free one', async () => {
    const db = getDb();
    const alpha = db.select().from(schema.models).where(eq(schema.models.name, 'alpha:7b')).get()!;
    db.delete(schema.runs)
      .where(and(eq(schema.runs.sessionId, sessions[0]), eq(schema.runs.modelId, alpha.id)))
      .run();
    db.update(schema.runs).set({ blindLabel: 'A' }).where(eq(schema.runs.sessionId, sessions[0])).run();
    await post(file);
    const labels = db
      .select({ name: schema.models.name, label: schema.runs.blindLabel })
      .from(schema.runs)
      .innerJoin(schema.models, eq(schema.runs.modelId, schema.models.id))
      .where(eq(schema.runs.sessionId, sessions[0]))
      .all();
    expect(labels).toEqual(
      expect.arrayContaining([
        { name: 'beta:3b', label: 'A' },
        { name: 'alpha:7b', label: 'B' },
      ]),
    );
  });

  it('adds a model the database has never seen, with its details', async () => {
    wipe();
    getDb().delete(schema.models).where(eq(schema.models.name, 'beta:3b')).run();
    const res = await post(file);
    expect(await res.json()).toMatchObject({ models: 1, runs: { added: 3 } });
    expect(await exportJson()).toEqual(want());
    const beta = getDb().select().from(schema.models).where(eq(schema.models.name, 'beta:3b')).get()!;
    expect(beta).toMatchObject({ digest: 'sha256:beta', family: 'llama', parameterSize: '8B', capabilities: ['completion'] });
  });

  it('fields the file lacks read as empty; extra fields are ignored', async () => {
    wipe();
    const [s] = file.sessions;
    const run = s.runs[0];
    const res = await post({
      format: 'ollama-bench',
      version: 1,
      exportedAt: '',
      sessions: [
        {
          ...s,
          futureField: 1,
          runs: [{ model: { provider: 'ollama', name: 'alpha:7b', digest: run.model.digest }, role: 'candidate', blindLabel: 'A' }],
        },
      ],
    });
    expect(await res.json()).toMatchObject({ runs: { added: 1 }, cases: 0, warnings: [] });
    const r = getDb().select().from(schema.runs).where(eq(schema.runs.sessionId, s.id)).get()!;
    expect(r).toMatchObject({ status: 'done', judgeAvg: null, stats: null });
  });

  it('skips with a warning: an unknown test, a session of another test, a run listed twice', async () => {
    wipe();
    const [s, t] = file.sessions;
    await post({ ...file, sessions: [t] });
    const res = await post({
      ...file,
      sessions: [
        { ...s, testId: 'no-such-test' },
        { ...t, testId: 'rag' },
        { ...s, runs: [s.runs[0], s.runs[0]] },
      ],
    });
    expect((await res.json()).warnings).toEqual([
      `session ${s.id} skipped: unknown test "no-such-test"`,
      `session ${t.id} skipped: it is a text-generation session here, rag in the file`,
      `session ${s.id}: alpha:7b (candidate) appears twice in the file; the second is skipped`,
    ]);
  });

  it.each([
    ['the body is not JSON', () => '{"sessions": [', /^The file is not valid JSON/],
    ['the file is a CSV export', () => JSON.stringify('date,session_id\r\n'), /^This is not an ollama-bench export/],
    ['the file is another JSON', () => ({ sessions: [] }), /^This is not an ollama-bench export/],
    ['the file is from a newer app', () => ({ ...file, version: 2 }), /newer ollama-bench \(format version 2\)/],
    [
      'a field has the wrong type',
      () => ({ ...file, sessions: [{ ...file.sessions[0], runs: [{ ...file.sessions[0].runs[0], role: 'judge' }] }] }),
      /^The file is not a valid ollama-bench export: sessions\[0\]\.runs\[0\]\.role: /,
    ],
  ])('400 when %s, and nothing is written', async (_, body, error) => {
    wipe();
    const res = await post(body());
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(error);
    expect(getDb().select().from(schema.sessions).all()).toEqual([]);
  });
});
