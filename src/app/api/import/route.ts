import { connection, type NextRequest } from 'next/server';
import { z } from 'zod';
import { importCsv, ImportError } from '@/lib/import';

const Body = z.object({
  runs: z.string({ error: 'the runs CSV is required' }).min(1, 'the runs CSV is empty'),
  cases: z.string({ error: 'the cases CSV is required' }).min(1, 'the cases CSV is empty'),
});

/**
 * CSV import: merges a runs export and a cases export (/api/export, both required) into the database (see
 * lib/import.ts). JSON body { runs, cases } with each file's text: the proxy accepts no other content type for writes.
 */
export async function POST(req: NextRequest) {
  await connection();
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    // also what a body cut at the proxy's size limit (next.config.ts) looks like
    return Response.json({ error: 'The request is not valid JSON (or the files are too large)' }, { status: 400 });
  }
  const parsed = Body.safeParse(body);
  if (!parsed.success) return Response.json({ error: parsed.error.issues.map((i) => i.message).join('; ') }, { status: 400 });
  try {
    return Response.json(importCsv(parsed.data.runs, parsed.data.cases));
  } catch (e) {
    if (e instanceof ImportError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
