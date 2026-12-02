import { connection } from 'next/server';
import { eq } from 'drizzle-orm';
import { getDb, schema } from '@/db';
import { caseLeaderboard } from '@/lib/queries';
import { sessionVariant } from '@/lib/tests/registry';

/**
 * The per-case leaderboard of a session's test in the session's language (lib/queries.ts caseLeaderboard), with the
 * session's variant so the page can find its own models in each ranking.
 */
export async function GET(_req: Request, ctx: RouteContext<'/api/sessions/[id]/case-leaderboard'>) {
  const { id } = await ctx.params;
  await connection();
  const s = getDb().select().from(schema.sessions).where(eq(schema.sessions.id, id)).get();
  if (!s) return Response.json({ error: 'not found' }, { status: 404 });
  return Response.json({ ...caseLeaderboard(s.testId, s.lang), variant: sessionVariant(s.testId, s.config) });
}
