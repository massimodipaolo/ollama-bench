import 'server-only';
import crypto from 'node:crypto';
import Papa from 'papaparse';
import { and, eq } from 'drizzle-orm';
import { getDb, schema } from '@/db';
import type { CheckResult, SessionConfig } from '@/db/schema';
import { getTest, isKnownTest } from '@/lib/tests/registry';

/**
 * Merges a pair of CSV exports (/api/export: runs and cases, the same filter) into the database. Both are needed:
 * the runs file holds the run aggregates (judge average, load time, stats), the cases file the per-case results and
 * judge scores.
 *
 * Merge rule: a session the database doesn't have is added with its runs; for a session it has (same id), only the
 * runs it lacks (model, digest and role) are added; a run already there is left as it is. Importing the same files
 * twice adds nothing.
 *
 * The CSV is a report, not a backup, so an imported result lacks what it doesn't carry: the reasoning and test data
 * of each case, the passed checks (only failed ones are exported), judge rationales and criteria, the judge model,
 * and the session's temperature and seed (the runner's defaults are recorded). Times and speeds are as rounded in
 * the export.
 */

const JUDGES = ['openai', 'google', 'anthropic'];
const RUN_COLS = ['date', 'session_id', 'test', 'lang', 'model', 'provider', 'digest', 'role', 'suite_version'];
const RUN_FILE_COLS = [...RUN_COLS, 'judge_avg', 'auto', 'load_ms', 'exec_ms', 'stats'];
const CASE_FILE_COLS = [...RUN_COLS, 'case_id', 'auto', 'failed_checks', 'latency_ms', 'output'];

export interface ImportResult {
  sessions: { added: number; merged: number };
  runs: { added: number; existing: number };
  cases: number;
  judgments: number;
  models: number;
  /** rows that were left out, and why */
  warnings: string[];
}

export class ImportError extends Error {}

type Row = Record<string, string>;

/**
 * Undoes the export's protection against CSV injection (csvCell in app/api/export/route.ts): the apostrophe it put
 * before a formula trigger at the start of the value and after a ';', tab or line break. A value that itself had an
 * apostrophe right there loses it.
 */
export function unescapeCell(s: string): string {
  return s.replace(/([;\t\r\n])'(?=[\u0000-\u0008\u000b\u000c\u000e- "]*[=+\-@])/g, '$1').replace(/^'(?=[\u0000- ]*[=+\-@])/, '');
}

function parse(text: string, file: string, required: string[]): Row[] {
  const res = Papa.parse<Row>(text.replace(/^﻿/, ''), { header: true, skipEmptyLines: 'greedy' });
  const fatal = res.errors.find((e) => e.type !== 'FieldMismatch' || e.code === 'TooFewFields');
  if (fatal) throw new ImportError(`${file}: ${fatal.message}${fatal.row != null ? ` (row ${fatal.row + 1})` : ''}`);
  const cols = res.meta.fields ?? [];
  if (file === 'runs' && cols.includes('case_id')) throw new ImportError('runs: this is a cases export (are the two files swapped?)');
  const missing = required.filter((c) => !cols.includes(c));
  if (missing.length) throw new ImportError(`${file}: not an ollama-bench ${file} export (missing columns: ${missing.join(', ')})`);
  return res.data.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, unescapeCell(v ?? '')])));
}

const str = (v: string | undefined) => (v ? v : null);
function num(v: string | undefined): number | null {
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function json<T>(v: string | undefined): T | null {
  if (!v) return null;
  try {
    return JSON.parse(v) as T;
  } catch {
    return null;
  }
}

/** "ai@7.0.183 @ai-sdk/openai@4.0.125" → { ai: '7.0.183', '@ai-sdk/openai': '4.0.125' } */
function parseSdk(v: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of v.split(/\s+/).filter(Boolean)) {
    const at = part.lastIndexOf('@');
    if (at > 0) out[part.slice(0, at)] = part.slice(at + 1);
  }
  return out;
}

/** The export's variant label ("mode=prompt · num_ctx=16384") back to the session's options and num_ctx. */
function parseVariant(v: string): { extra: Record<string, string>; numCtx: number | null } {
  const extra: Record<string, string> = {};
  let numCtx: number | null = null;
  for (const part of v.split(' · ').filter(Boolean)) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const [k, val] = [part.slice(0, eq), part.slice(eq + 1)];
    if (k === 'num_ctx') numCtx = num(val);
    else extra[k] = val;
  }
  return { extra, numCtx };
}

const runKey = (r: Row) => [r.session_id, r.provider, r.model, r.digest, r.role].join('\u0000');

function invalid(r: Row): string | null {
  if (!r.session_id) return 'no session_id';
  if (!r.model) return 'no model';
  if (r.provider !== 'ollama' && r.provider !== 'cohere') return `unknown provider "${r.provider}"`;
  if (r.role !== 'candidate' && r.role !== 'baseline') return `unknown role "${r.role}"`;
  if (Number.isNaN(Date.parse(r.date))) return `invalid date "${r.date}"`;
  if (!isKnownTest(r.test)) return `unknown test "${r.test}"`;
  return null;
}

export function importCsv(runsCsv: string, casesCsv: string): ImportResult {
  const runRows = parse(runsCsv, 'runs', RUN_FILE_COLS);
  const caseRows = parse(casesCsv, 'cases', CASE_FILE_COLS);
  if (!runRows.length) throw new ImportError('runs: the file has no rows');

  const warnings: string[] = [];
  const result: ImportResult = {
    sessions: { added: 0, merged: 0 },
    runs: { added: 0, existing: 0 },
    cases: 0,
    judgments: 0,
    models: 0,
    warnings,
  };

  // runs file rows, by run (first wins) and session, in file order
  const runs = new Map<string, Row>();
  runRows.forEach((r, i) => {
    const why = invalid(r);
    if (why) return void warnings.push(`runs row ${i + 2} skipped: ${why}`);
    if (runs.has(runKey(r))) return void warnings.push(`runs row ${i + 2} skipped: the same run appears earlier in the file`);
    runs.set(runKey(r), r);
  });
  const cases = new Map<string, Row[]>();
  caseRows.forEach((c, i) => {
    if (!c.case_id) return void warnings.push(`cases row ${i + 2} skipped: no case_id`);
    if (!runs.has(runKey(c))) {
      if (!invalid(c)) warnings.push(`cases row ${i + 2} skipped: its run (${c.model} in session ${c.session_id}) isn't in the runs file`);
      return;
    }
    const list = cases.get(runKey(c)) ?? [];
    list.push(c);
    cases.set(runKey(c), list);
  });
  const bySession = new Map<string, Row[]>();
  for (const r of runs.values()) bySession.set(r.session_id, [...(bySession.get(r.session_id) ?? []), r]);

  const db = getDb();
  db.transaction((tx) => {
    const modelIds = new Map<string, number>();
    const modelId = (r: Row): number => {
      const key = [r.provider, r.model, r.digest].join('\u0000');
      let id = modelIds.get(key);
      if (id != null) return id;
      const provider = r.provider as 'ollama' | 'cohere';
      id = tx
        .select({ id: schema.models.id })
        .from(schema.models)
        .where(and(eq(schema.models.provider, provider), eq(schema.models.name, r.model), eq(schema.models.digest, r.digest)))
        .get()?.id;
      if (id == null) {
        const at = Date.parse(r.date);
        id = tx
          .insert(schema.models)
          .values({ provider, name: r.model, digest: r.digest, quantization: str(r.quantization), firstSeen: at, lastSeen: at })
          .returning({ id: schema.models.id })
          .get().id;
        result.models++;
      }
      modelIds.set(key, id);
      return id;
    };

    for (const [sessionId, sessionRuns] of bySession) {
      const first = sessionRuns[0];
      const existing = tx.select().from(schema.sessions).where(eq(schema.sessions.id, sessionId)).get();
      let labels = 0;
      const have = new Set<string>();
      if (existing) {
        if (existing.testId !== first.test) {
          warnings.push(`session ${sessionId} skipped: it is a ${existing.testId} session here, ${first.test} in the file`);
          continue;
        }
        const theirs = tx
          .select({ run: schema.runs, model: schema.models })
          .from(schema.runs)
          .innerJoin(schema.models, eq(schema.runs.modelId, schema.models.id))
          .where(eq(schema.runs.sessionId, sessionId))
          .all();
        labels = theirs.length;
        for (const { run, model } of theirs) have.add([sessionId, model.provider, model.name, model.digest, run.role].join('\u0000'));
      } else {
        const { extra, numCtx } = parseVariant(first.variant ?? '');
        const createdAt = Date.parse(first.date);
        const execs = sessionRuns.map((r) => num(r.exec_ms)).filter((n): n is number => n != null);
        const config: SessionConfig = {
          temperature: 0,
          seed: 42,
          numCtx: numCtx ?? getTest(first.test).numCtx ?? 8192,
          think: first.think === 'true',
          subset: first.subset === 'full' ? 'full' : 'quick',
          judges: JUDGES.filter((j) => sessionRuns.some((r) => r[`judge_${j}`])),
          ...(first.ollama_version ? { ollamaVersion: first.ollama_version } : {}),
          ...(first.sdk_all ? { sdk: parseSdk(first.sdk_all) } : {}),
          extra,
        };
        tx.insert(schema.sessions)
          .values({
            id: sessionId,
            testId: first.test,
            suiteVersion: first.suite_version,
            lang: first.lang,
            config,
            status: 'done',
            createdAt,
            finishedAt: createdAt + execs.reduce((a, b) => a + b, 0),
          })
          .run();
      }

      // candidates first, as the runner labels them
      const ordered = [...sessionRuns.filter((r) => r.role === 'candidate'), ...sessionRuns.filter((r) => r.role === 'baseline')];
      let added = 0;
      for (const r of ordered) {
        if (have.has(runKey(r))) {
          result.runs.existing++;
          continue;
        }
        const judgeScores = Object.fromEntries(JUDGES.filter((j) => r[`judge_${j}`]).map((j) => [j, num(r[`judge_${j}`])]));
        const runId = tx
          .insert(schema.runs)
          .values({
            sessionId,
            modelId: modelId(r),
            role: r.role as 'candidate' | 'baseline',
            blindLabel: String.fromCharCode(65 + labels++),
            status: 'done',
            loadMs: num(r.load_ms),
            autoScore: num(r.auto),
            judgeScores: Object.keys(judgeScores).length ? judgeScores : null,
            judgeAvg: num(r.judge_avg),
            avgLatencyMs: num(r.avg_latency_ms),
            avgTtftMs: num(r.avg_ttft_ms),
            avgTokPerSec: num(r.avg_tok_s),
            stats: json<Record<string, number | string>>(r.stats),
            execMs: num(r.exec_ms),
          })
          .returning({ id: schema.runs.id })
          .get().id;
        added++;
        result.runs.added++;

        for (const c of cases.get(runKey(r)) ?? []) {
          const failed = (c.failed_checks ?? '').split('; ').filter(Boolean);
          const checks: CheckResult[] = failed.map((name) => ({ name, pass: false }));
          const caseResultId = tx
            .insert(schema.caseResults)
            .values({
              runId,
              caseId: c.case_id,
              output: str(c.output),
              latencyMs: num(c.latency_ms),
              ttftMs: num(c.ttft_ms),
              tokensIn: num(c.tokens_in),
              tokensOut: num(c.tokens_out),
              tokPerSec: num(c.tok_s),
              execMs: num(c.exec_ms),
              autoScore: num(c.auto),
              checks: checks.length ? checks : null,
              error: str(c.error),
              createdAt: Date.parse(c.date),
            })
            .returning({ id: schema.caseResults.id })
            .get().id;
          result.cases++;
          for (const judge of JUDGES) {
            const score = num(c[`judge_${judge}`]);
            if (score == null) continue;
            tx.insert(schema.judgments)
              .values({
                caseResultId,
                judge,
                judgeModel: 'imported',
                rubricVersion: 'imported',
                // never matches a judge call: an imported verdict is not reused for a new judgment
                cacheKey: `imported:${crypto.randomUUID()}`,
                score,
              })
              .run();
            result.judgments++;
          }
        }
      }
      if (existing && added) result.sessions.merged++;
      if (!existing) result.sessions.added++;
    }
  });
  return result;
}
