import { connection, type NextRequest } from 'next/server';
import { importBundle, ImportError } from '@/lib/transfer';

/**
 * Import: merges a transfer file (GET /api/export) into the database (see lib/transfer.ts). The body is
 * the file itself, as JSON: the proxy accepts no other content type for writes.
 */
export async function POST(req: NextRequest) {
  await connection();
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    // also what a body cut at the proxy's size limit (next.config.ts) looks like
    return Response.json({ error: 'The file is not valid JSON (or it is too large)' }, { status: 400 });
  }
  try {
    return Response.json(importBundle(body));
  } catch (e) {
    if (e instanceof ImportError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
