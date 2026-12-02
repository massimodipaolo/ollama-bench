/**
 * The CSV import (/api/import): a runs export and a cases export, merged back into the database. Exporting what was
 * imported gives the very same files; importing twice adds nothing; a session already here gets only its missing runs.
 */
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { getDb, schema } from '@/db';
import { currentSuite, seedModel, seedRun } from '../helpers/seed';

const exportCsv = await import('@/app/api/export/route');
const importCsv = await import('@/app/api/import/route');

const get = async (q: string) => (await exportCsv.GET(new NextRequest(`http://localhost:3000/api/export${q}`))).text();
const post = (body: unknown) =>
  importCsv.POST(
    new NextRequest('http://localhost:3000/api/import', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    }),
  );
const exportBoth = async () => ({ runs: await get(''), cases: await get('?level=case') });
/** A CSV's records, sorted (a record may span lines: split only at the CRLF the export ends records with) */
const rows = (csv: string) => csv.split('\r\n').sort();

let files: { runs: string; cases: string };
let sessions: string[];

beforeAll(async () => {
  const db = getDb();
  const suite = await currentSuite('text-generation');
  const alpha = seedModel('alpha:7b');
  const beta = seedModel('beta:3b', { digest: 'sha256:beta' });
  const config = {
    numCtx: 16384,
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
  // the second session: no execution time recorded (start → end), and a judgment-less case
  const c = seedRun({
    modelId: beta,
    testId: 'text-generation',
    suiteVersion: suite,
    lang: 'it',
    at: Date.UTC(2026, 10, 4),
    execMs: null,
    cases: [null],
  });
  db.update(schema.runs)
    .set({ stats: { 'chunks/s': 12.5, note: 'a, "quoted" note' }, avgLatencyMs: 812.4, avgTtftMs: 90 })
    .where(eq(schema.runs.id, a.runId))
    .run();
  const [x, y] = a.caseIds;
  db.update(schema.caseResults)
    .set({
      output: '=HYPERLINK("http://evil.example")',
      checks: [
        { name: 'length', pass: true },
        { name: 'language', pass: false },
        { name: 'format', pass: false },
      ],
      latencyMs: 812.4,
      ttftMs: 90,
      tokensIn: 120,
      tokensOut: 300,
      tokPerSec: 41.25,
    })
    .where(eq(schema.caseResults.id, x))
    .run();
  db.update(schema.caseResults)
    .set({ output: 'ok;=1+1\nline two\n-3 is negative', error: 'timeout, retried' })
    .where(eq(schema.caseResults.id, y))
    .run();
  for (const [caseResultId, judge, score] of [
    [x, 'openai', 7],
    [x, 'anthropic', 8],
    [y, 'openai', 8],
  ] as const)
    db.insert(schema.judgments)
      .values({ caseResultId, judge, judgeModel: 'm', rubricVersion: '1', cacheKey: `${caseResultId}${judge}`, score })
      .run();

  sessions = [a.sessionId, c.sessionId];
  files = await exportBoth();
  void b;
});

const wipe = () => getDb().delete(schema.sessions).run(); // runs, cases and judgments go with them

describe('POST /api/import', () => {
  it('into an empty database: exporting the imported data gives the same files', async () => {
    wipe();
    const res = await post(files);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      sessions: { added: 2, merged: 0 },
      runs: { added: 3, existing: 0 },
      cases: 4,
      judgments: 3,
      models: 0,
      warnings: [],
    });
    expect(await exportBoth()).toEqual(files);

    const s = getDb().select().from(schema.sessions).where(eq(schema.sessions.id, sessions[0])).get()!;
    expect(s.status).toBe('done');
    expect(s.config).toMatchObject({ numCtx: 16384, extra: { style: 'terse' }, judges: ['openai', 'anthropic'], ollamaVersion: '0.12.3' });
    expect(s.config.sdk).toEqual({ ai: '7.0.183', '@ai-sdk/openai': '4.0.125', 'ai-sdk-ollama': '4.6.3' });
    const out = getDb().select({ output: schema.caseResults.output }).from(schema.caseResults).all();
    expect(out.map((o) => o.output)).toContain('=HYPERLINK("http://evil.example")');
    expect(out.map((o) => o.output)).toContain('ok;=1+1\nline two\n-3 is negative');
  });

  it('importing the same files again adds nothing', async () => {
    const res = await post(files);
    expect(await res.json()).toMatchObject({ sessions: { added: 0, merged: 0 }, runs: { added: 0, existing: 3 }, cases: 0, judgments: 0 });
    expect(await exportBoth()).toEqual(files);
  });

  it('a session already here gets only the runs it lacks', async () => {
    const db = getDb();
    const beta = db.select().from(schema.models).where(eq(schema.models.name, 'beta:3b')).get()!;
    db.delete(schema.runs).where(eq(schema.runs.sessionId, sessions[0])).run();
    const kept = db.select().from(schema.runs).where(eq(schema.runs.modelId, beta.id)).all();
    expect(kept).toHaveLength(1); // the other session's
    const res = await post(files);
    expect(await res.json()).toMatchObject({ sessions: { added: 0, merged: 1 }, runs: { added: 2, existing: 1 }, cases: 3 });
    // the cases export lists results in the order they were stored: the merged ones now come after the kept ones
    const after = await exportBoth();
    expect(after.runs).toEqual(files.runs);
    expect(rows(after.cases)).toEqual(rows(files.cases));
  });

  it('adds a model the database has never seen', async () => {
    wipe();
    getDb().delete(schema.models).where(eq(schema.models.name, 'beta:3b')).run();
    const res = await post(files);
    expect(await res.json()).toMatchObject({ models: 1, runs: { added: 3 } });
    expect(await exportBoth()).toEqual(files);
  });

  it('a case whose run is not in the runs file is skipped with a warning', async () => {
    wipe();
    const [head, ...rows] = files.runs.trim().split('\r\n');
    const res = await post({ runs: [head, ...rows.filter((r) => !r.includes(',it,'))].join('\r\n'), cases: files.cases });
    const r = await res.json();
    expect(r.runs.added).toBe(2);
    expect(r.warnings).toEqual([
      expect.stringMatching(/^cases row \d+ skipped: its run \(beta:3b in session .+\) isn't in the runs file$/),
    ]);
  });

  it.each([
    ['the cases file is missing', () => ({ runs: files.runs }), /cases CSV is required/],
    ['the runs file is empty', () => ({ runs: '', cases: files.cases }), /runs CSV is empty/],
    [
      'the files are swapped',
      () => ({ runs: files.cases, cases: files.runs }),
      /^runs: this is a cases export \(are the two files swapped\?\)$/,
    ],
    [
      'the cases file is a runs export',
      () => ({ runs: files.runs, cases: files.runs }),
      /^cases: not an ollama-bench cases export \(missing columns: case_id/,
    ],
    ['a file is not an export', () => ({ runs: 'a,b\r\n1,2\r\n', cases: files.cases }), /^runs: not an ollama-bench runs export/],
    ['the body is not JSON', () => '{"runs": "cut', /not valid JSON/],
  ])('400 when %s', async (_, body, error) => {
    const res = await post(body());
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(error);
  });
});
