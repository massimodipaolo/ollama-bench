import { connection, type NextRequest } from 'next/server';
import { exportBundle } from '@/lib/transfer';

/**
 * Export: the transfer file, every finished result in one JSON document, for POST /api/import (lib/transfer.ts).
 * Filters: ?testId=…  ?model=… (model name, all digests).
 */
export async function GET(req: NextRequest) {
  await connection();
  const p = req.nextUrl.searchParams;
  const testId = p.get('testId') ?? undefined;
  const model = p.get('model') ?? undefined;
  // a model name can't break out of the quoted file name
  const name = ['ollama-bench', testId, model?.replace(/[^\w.-]+/g, '_')].filter(Boolean).join('-');
  return new Response(JSON.stringify(exportBundle({ testId, model })), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.json"` },
  });
}
