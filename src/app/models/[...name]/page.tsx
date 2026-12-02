import { Suspense } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { compareWithPeers, modelIndex, runRows } from '@/lib/queries';
import { TESTS } from '@/lib/tests/registry';
import { listOllamaModels } from '@/lib/ollama';
import { RunsTable, ExportLinks } from '@/components/runs-table';
import { StabilityStrip } from '@/components/stability-strip';
import { SPREAD_WARN, stabilityLines, stabilityRows } from '@/lib/stability';
import { MoeBadge } from '@/components/moe-badge';
import { ComparisonView } from '@/components/comparison-view';
import { modelHref } from '@/components/leaderboard-table';
import { LinkTabs, hrefWith } from '@/components/link-tabs';
import { LANGUAGES } from '@/config/languages';

export default function ModelPage({ params, searchParams }: PageProps<'/models/[...name]'>) {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <ModelView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function ModelView({ params, searchParams }: Pick<PageProps<'/models/[...name]'>, 'params' | 'searchParams'>) {
  const { name: parts } = await params;
  const sp = await searchParams;
  const name = parts.map((p) => decodeURIComponent(p)).join('/');
  await connection();
  const info = modelIndex().find((m) => m.name === name);
  if (!info) notFound();
  const runs = runRows({ model: name });
  const live = (await listOllamaModels().catch(() => [])).find((m) => m.name === name);
  const testName = (id: string) => TESTS.find((t) => t.id === id)?.name ?? id;

  // against the average of the compatible models, in one language (default: the first one the model has results in)
  const langs = LANGUAGES.filter((l) => runs.some((r) => r.lang === l.code));
  const asked = Array.isArray(sp.lang) ? sp.lang[0] : sp.lang;
  const lang = LANGUAGES.find((l) => l.code === asked)?.code ?? langs[0]?.code ?? LANGUAGES[0].code;
  const peers = runs.length ? await compareWithPeers(name, lang) : null;
  const avgName = `Compatible avg (${peers?.peers ?? 0})`;

  // how stable each test's score is across this model's runs, in the same language
  const stability = stabilityRows(
    runs,
    lang,
    TESTS.map((t) => t.id),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div>
          <Link href="/models" className="text-xs text-muted hover:text-fg">
            ← Models
          </Link>
          <h1 className="text-xl font-semibold tracking-tight">
            {name}
            <MoeBadge
              experts={live?.experts ?? info.experts}
              active={live?.expertsActive ?? info.expertsActive}
              className="ml-2 align-middle font-normal"
            />
          </h1>
          <p className="font-mono text-xs text-muted">
            {[info.provider, info.family, info.parameterSize, info.quantization].filter(Boolean).join(' · ')} · {info.digests}{' '}
            {info.digests === 1 ? 'digest' : 'digests'} · capabilities: {(live?.capabilities ?? info.capabilities).join(', ')}
          </p>
          {live?.capabilityNotes.map((n) => (
            <p key={n} className="mt-1 text-xs text-mid">
              {n}
            </p>
          ))}
        </div>
        <span className="ml-auto flex items-center gap-3">
          <Link
            href={`/models?compare=${encodeURIComponent(name)}#compare`}
            className="rounded-md border border-line px-2 py-1 text-xs text-muted hover:text-fg"
          >
            Compare with…
          </Link>
          <ExportLinks query={`model=${encodeURIComponent(name)}`} />
        </span>
      </div>

      {peers && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex-1">
              <h2 className="font-semibold">Against the compatible models</h2>
              <p className="text-xs text-muted">
                Each test: this model&apos;s latest current result with default options (as on the dashboard) against the average of every
                other local model with one ({peers.peers} models; baselines left out). A capability averages the tests this model has a
                result on.
              </p>
            </div>
            <LinkTabs
              variant="segmented"
              label="Language"
              current={lang}
              items={LANGUAGES.map((l) => ({
                id: l.code,
                label: l.code.toUpperCase(),
                href: hrefWith(modelHref(name), { lang: l.code }),
                title: l.englishName,
              }))}
            />
          </div>
          <ComparisonView data={{ names: [name, avgName], lang, capabilities: peers.capabilities, tests: peers.tests }} />
        </>
      )}

      {runs.length > 0 && (
        <section className="rounded-lg border border-line bg-panel">
          <div className="border-b border-line px-4 py-3">
            <h2 className="font-semibold">Score stability ({lang.toUpperCase()})</h2>
            <p className="text-xs text-muted">
              Every completed run of each test (latest filled; click a dot for its session). Spread is the best run minus the worst, flagged
              ⚠ from {SPREAD_WARN}; Differs lists what changed between the runs, the likely cause.
            </p>
          </div>
          <StabilityStrip lines={stabilityLines([stability])} testName={testName} />
        </section>
      )}

      <section className="rounded-lg border border-line bg-panel">
        <h2 className="border-b border-line px-4 py-3 font-semibold">All runs ({runs.length})</h2>
        <RunsTable runs={runs} show="test" />
      </section>
    </div>
  );
}
