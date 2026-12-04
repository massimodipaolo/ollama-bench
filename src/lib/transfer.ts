import 'server-only';
import crypto from 'node:crypto';
import { z } from 'zod';
import { and, eq, inArray } from 'drizzle-orm';
import { getDb, schema } from '@/db';
import type { SessionConfig } from '@/db/schema';
import { isKnownTest } from '@/lib/tests/registry';

/**
 * The transfer file: one JSON document holding finished sessions with their completed runs, every case result and
 * every judgment, nested as the database is. It is how results move between installations (GET /api/export,
 * POST /api/import), so it carries everything a result is made of: outputs, reasoning, test data, every check, judge
 * rationales and criteria, the session's config. Database ids are left out: sessions keep their id (a UUID, the same
 * everywhere), the rest is identified by what it is (a run by its model and role in its session).
 *
 * Merge rule on import: a session the database doesn't have is added with its runs; for a session it has (same id),
 * only the runs it lacks (model, digest and role) are added; a run already there is left as it is. Importing the same
 * file twice adds nothing, so people can swap their files back and forth.
 *
 * `version` changes only when an older app could no longer read the file: a new field gets a default here instead.
 */

export const FORMAT = 'ollama-bench';
export const VERSION = 1;

/** a value the database may lack: missing in the file reads as null */
const opt = <T extends z.ZodType>(t: T) => t.nullable().default(null);
const time = z.int().nonnegative();

const Judgment = z.object({
  judge: z.string().min(1),
  judgeModel: z.string(),
  rubricVersion: z.string(),
  score: opt(z.number()),
  criteria: opt(z.array(z.object({ name: z.string(), score: z.number(), comment: z.string() }))),
  rationale: opt(z.string()),
  latencyMs: opt(z.number()),
  cached: z.boolean().default(false),
  error: opt(z.string()),
  withoutAttachments: z.boolean().default(false),
  createdAt: time,
});

const Case = z.object({
  caseId: z.string().min(1),
  output: opt(z.string()),
  reasoning: opt(z.string()),
  data: z.unknown().optional(),
  latencyMs: opt(z.number()),
  ttftMs: opt(z.number()),
  tokensIn: opt(z.int()),
  tokensOut: opt(z.int()),
  reasoningTokens: opt(z.int()),
  tokPerSec: opt(z.number()),
  execMs: opt(z.number()),
  autoScore: opt(z.number()),
  checks: opt(z.array(z.object({ name: z.string(), pass: z.boolean(), detail: z.string().optional(), value: z.number().optional() }))),
  error: opt(z.string()),
  createdAt: time,
  judgments: z.array(Judgment).default([]),
});

const Model = z.object({
  provider: z.enum(['ollama', 'cohere']),
  name: z.string().min(1),
  digest: z.string().default(''),
  family: opt(z.string()),
  parameterSize: opt(z.string()),
  quantization: opt(z.string()),
  contextLength: opt(z.int()),
  experts: opt(z.int()),
  expertsActive: opt(z.int()),
  capabilities: z.array(z.string()).default([]),
});

const Run = z.object({
  model: Model,
  role: z.enum(['candidate', 'baseline']),
  blindLabel: z.string().min(1),
  status: z.enum(['done', 'error']).default('done'),
  error: opt(z.string()),
  loadMs: opt(z.number()),
  autoScore: opt(z.number()),
  judgeScores: opt(z.record(z.string(), z.number().nullable())),
  judgeAvg: opt(z.number()),
  avgLatencyMs: opt(z.number()),
  avgTtftMs: opt(z.number()),
  avgTokPerSec: opt(z.number()),
  stats: opt(z.record(z.string(), z.union([z.number(), z.string()]))),
  startedAt: opt(time),
  finishedAt: opt(time),
  execMs: opt(z.number()),
  cases: z.array(Case).default([]),
});

const Config = z.looseObject({
  temperature: z.number(),
  seed: z.number(),
  numCtx: z.int().positive(),
  numCtxRequested: z.int().positive().optional(),
  think: z.boolean(),
  subset: z.enum(['quick', 'full']),
  judges: z.array(z.string()),
  ollamaVersion: z.string().optional(),
  sdk: z.record(z.string(), z.string()).optional(),
  extra: z.record(z.string(), z.unknown()).optional(),
});

const Session = z.object({
  id: z.string().min(1),
  testId: z.string().min(1),
  suiteVersion: z.string(),
  lang: z.string().min(1),
  config: Config,
  status: z.enum(['done', 'error', 'cancelled']),
  error: opt(z.string()),
  createdAt: time,
  finishedAt: opt(time),
  runs: z.array(Run),
});

const BundleSchema = z.object({
  format: z.literal(FORMAT),
  version: z.literal(VERSION),
  exportedAt: z.string(),
  sessions: z.array(Session),
});

export type Bundle = z.output<typeof BundleSchema>;

// ---------------------------------------------------------------------------------------------------------- export

/**
 * Finished sessions (done, error or cancelled) with their completed runs, oldest first; optionally for one test and/or
 * one model name (all digests: a session then carries only that model's runs). Sessions still running are left out,
 * and so are runs that failed: the same runs the leaderboards count.
 */
export function exportBundle(filter: { testId?: string; model?: string } = {}): Bundle {
  const db = getDb();
  const where = and(
    eq(schema.runs.status, 'done'),
    inArray(schema.sessions.status, ['done', 'error', 'cancelled']),
    filter.testId ? eq(schema.sessions.testId, filter.testId) : undefined,
    filter.model ? eq(schema.models.name, filter.model) : undefined,
  );
  const runs = db
    .select({ run: schema.runs, model: schema.models, session: schema.sessions })
    .from(schema.runs)
    .innerJoin(schema.sessions, eq(schema.runs.sessionId, schema.sessions.id))
    .innerJoin(schema.models, eq(schema.runs.modelId, schema.models.id))
    .where(where)
    .orderBy(schema.sessions.createdAt, schema.runs.id)
    .all()
    .filter((r) => isKnownTest(r.session.testId));
  const runIds = new Set(runs.map((r) => r.run.id));

  // joined, not listed by id: an id list can pass SQLite's limit on bound parameters
  const cases = new Map<number, Bundle['sessions'][number]['runs'][number]['cases']>();
  const judgments = new Map<number, Bundle['sessions'][number]['runs'][number]['cases'][number]['judgments']>();
  for (const { j } of db
    .select({ j: schema.judgments })
    .from(schema.judgments)
    .innerJoin(schema.caseResults, eq(schema.judgments.caseResultId, schema.caseResults.id))
    .innerJoin(schema.runs, eq(schema.caseResults.runId, schema.runs.id))
    .innerJoin(schema.sessions, eq(schema.runs.sessionId, schema.sessions.id))
    .innerJoin(schema.models, eq(schema.runs.modelId, schema.models.id))
    .where(where)
    .orderBy(schema.judgments.id)
    .all()) {
    const list = judgments.get(j.caseResultId) ?? [];
    list.push({
      judge: j.judge,
      judgeModel: j.judgeModel,
      rubricVersion: j.rubricVersion,
      score: j.score,
      criteria: j.criteria,
      rationale: j.rationale,
      latencyMs: j.latencyMs,
      cached: j.cached,
      error: j.error,
      withoutAttachments: j.withoutAttachments,
      createdAt: j.createdAt,
    });
    judgments.set(j.caseResultId, list);
  }
  for (const { c } of db
    .select({ c: schema.caseResults })
    .from(schema.caseResults)
    .innerJoin(schema.runs, eq(schema.caseResults.runId, schema.runs.id))
    .innerJoin(schema.sessions, eq(schema.runs.sessionId, schema.sessions.id))
    .innerJoin(schema.models, eq(schema.runs.modelId, schema.models.id))
    .where(where)
    .orderBy(schema.caseResults.id)
    .all()) {
    if (!runIds.has(c.runId)) continue;
    const list = cases.get(c.runId) ?? [];
    list.push({
      caseId: c.caseId,
      output: c.output,
      reasoning: c.reasoning,
      ...(c.data != null ? { data: c.data } : {}),
      latencyMs: c.latencyMs,
      ttftMs: c.ttftMs,
      tokensIn: c.tokensIn,
      tokensOut: c.tokensOut,
      reasoningTokens: c.reasoningTokens,
      tokPerSec: c.tokPerSec,
      execMs: c.execMs,
      autoScore: c.autoScore,
      checks: c.checks,
      error: c.error,
      createdAt: c.createdAt,
      judgments: judgments.get(c.id) ?? [],
    });
    cases.set(c.runId, list);
  }

  const sessions = new Map<string, Bundle['sessions'][number]>();
  for (const { run, model, session: s } of runs) {
    let out = sessions.get(s.id);
    if (!out) {
      out = {
        id: s.id,
        testId: s.testId,
        suiteVersion: s.suiteVersion,
        lang: s.lang,
        config: s.config as Bundle['sessions'][number]['config'],
        status: s.status as 'done' | 'error' | 'cancelled',
        error: s.error,
        createdAt: s.createdAt,
        finishedAt: s.finishedAt,
        runs: [],
      };
      sessions.set(s.id, out);
    }
    out.runs.push({
      model: {
        provider: model.provider,
        name: model.name,
        digest: model.digest,
        family: model.family,
        parameterSize: model.parameterSize,
        quantization: model.quantization,
        contextLength: model.contextLength,
        experts: model.experts,
        expertsActive: model.expertsActive,
        capabilities: model.capabilities,
      },
      role: run.role,
      blindLabel: run.blindLabel,
      status: 'done',
      error: run.error,
      loadMs: run.loadMs,
      autoScore: run.autoScore,
      judgeScores: run.judgeScores,
      judgeAvg: run.judgeAvg,
      avgLatencyMs: run.avgLatencyMs,
      avgTtftMs: run.avgTtftMs,
      avgTokPerSec: run.avgTokPerSec,
      stats: run.stats,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      execMs: run.execMs,
      cases: cases.get(run.id) ?? [],
    });
  }
  return { format: FORMAT, version: VERSION, exportedAt: new Date().toISOString(), sessions: [...sessions.values()] };
}

// ---------------------------------------------------------------------------------------------------------- import

export interface ImportResult {
  sessions: { added: number; merged: number };
  runs: { added: number; existing: number };
  cases: number;
  judgments: number;
  models: number;
  /** what was left out, and why */
  warnings: string[];
}

export class ImportError extends Error {}

const MAX_ISSUES = 5;

function parseBundle(input: unknown): Bundle {
  const head = input as { format?: unknown; version?: unknown } | null;
  if (typeof head !== 'object' || head === null || Array.isArray(head) || head.format !== FORMAT)
    throw new ImportError('This is not an ollama-bench export (use "Export")');
  if (typeof head.version === 'number' && head.version > VERSION)
    throw new ImportError(`The file was made by a newer ollama-bench (format version ${head.version}): update this app to import it`);
  const parsed = BundleSchema.safeParse(input);
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues;
  const lines = issues.slice(0, MAX_ISSUES).map(
    (i) =>
      `${
        i.path
          .map((p) => (typeof p === 'number' ? `[${p}]` : `.${String(p)}`))
          .join('')
          .replace(/^\./, '') || '(file)'
      }: ${i.message}`,
  );
  if (issues.length > MAX_ISSUES) lines.push(`…and ${issues.length - MAX_ISSUES} more`);
  throw new ImportError(`The file is not a valid ollama-bench export: ${lines.join('; ')}`);
}

const runKey = (m: { provider: string; name: string; digest: string }, role: string) => [m.provider, m.name, m.digest, role].join('\u0000');

/** the label itself when the session doesn't use it, else the first free letter (as the runner assigns them) */
function freeLabel(wanted: string, used: Set<string>): string {
  if (!used.has(wanted)) return wanted;
  for (let i = 0; ; i++) {
    const l = i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(65 + (i % 26))}${Math.floor(i / 26)}`;
    if (!used.has(l)) return l;
  }
}

/** Merges a transfer file (the parsed JSON) into the database, in one transaction. Throws ImportError on a bad file. */
export function importBundle(input: unknown): ImportResult {
  const bundle = parseBundle(input);
  const warnings: string[] = [];
  const result: ImportResult = {
    sessions: { added: 0, merged: 0 },
    runs: { added: 0, existing: 0 },
    cases: 0,
    judgments: 0,
    models: 0,
    warnings,
  };

  const db = getDb();
  db.transaction((tx) => {
    const modelIds = new Map<string, number>();
    const modelId = (m: Bundle['sessions'][number]['runs'][number]['model'], seenAt: number): number => {
      const key = runKey(m, '');
      let id = modelIds.get(key);
      if (id != null) return id;
      id = tx
        .select({ id: schema.models.id })
        .from(schema.models)
        .where(and(eq(schema.models.provider, m.provider), eq(schema.models.name, m.name), eq(schema.models.digest, m.digest)))
        .get()?.id;
      if (id == null) {
        id = tx
          .insert(schema.models)
          .values({ ...m, firstSeen: seenAt, lastSeen: seenAt })
          .returning({ id: schema.models.id })
          .get().id;
        result.models++;
      }
      modelIds.set(key, id);
      return id;
    };

    for (const s of bundle.sessions) {
      if (!isKnownTest(s.testId)) {
        warnings.push(`session ${s.id} skipped: unknown test "${s.testId}"`);
        continue;
      }
      if (!s.runs.length) {
        warnings.push(`session ${s.id} skipped: it has no runs`);
        continue;
      }
      const existing = tx.select().from(schema.sessions).where(eq(schema.sessions.id, s.id)).get();
      const have = new Set<string>();
      const labels = new Set<string>();
      if (existing) {
        if (existing.testId !== s.testId) {
          warnings.push(`session ${s.id} skipped: it is a ${existing.testId} session here, ${s.testId} in the file`);
          continue;
        }
        for (const { run, model } of tx
          .select({ run: schema.runs, model: schema.models })
          .from(schema.runs)
          .innerJoin(schema.models, eq(schema.runs.modelId, schema.models.id))
          .where(eq(schema.runs.sessionId, s.id))
          .all()) {
          have.add(runKey(model, run.role));
          labels.add(run.blindLabel);
        }
      } else {
        tx.insert(schema.sessions)
          .values({
            id: s.id,
            testId: s.testId,
            suiteVersion: s.suiteVersion,
            lang: s.lang,
            config: s.config as SessionConfig,
            status: s.status,
            error: s.error,
            createdAt: s.createdAt,
            finishedAt: s.finishedAt,
          })
          .run();
      }

      const inFile = new Set<string>();
      let added = 0;
      for (const r of s.runs) {
        const key = runKey(r.model, r.role);
        if (inFile.has(key)) {
          warnings.push(`session ${s.id}: ${r.model.name} (${r.role}) appears twice in the file; the second is skipped`);
          continue;
        }
        inFile.add(key);
        if (have.has(key)) {
          result.runs.existing++;
          continue;
        }
        const blindLabel = freeLabel(r.blindLabel, labels);
        labels.add(blindLabel);
        const { model, cases, ...run } = r;
        const runId = tx
          .insert(schema.runs)
          .values({ ...run, blindLabel, sessionId: s.id, modelId: modelId(model, s.createdAt) })
          .returning({ id: schema.runs.id })
          .get().id;
        added++;
        result.runs.added++;

        for (const { judgments, data, ...c } of cases) {
          const caseResultId = tx
            .insert(schema.caseResults)
            .values({ ...c, data: data ?? null, runId })
            .returning({ id: schema.caseResults.id })
            .get().id;
          result.cases++;
          for (const j of judgments) {
            tx.insert(schema.judgments)
              .values({
                ...j,
                caseResultId,
                // never matches a judge call: a verdict from another installation is not reused for a new judgment
                cacheKey: `imported:${crypto.randomUUID()}`,
              })
              .run();
            result.judgments++;
          }
        }
      }
      if (!existing) result.sessions.added++;
      else if (added) result.sessions.merged++;
    }
  });
  return result;
}
