import { Suspense } from 'react';
import Link from 'next/link';
import { connection } from 'next/server';
import { compareModels, modelIndex, runRows, type ModelComparison } from '@/lib/queries';
import { TESTS } from '@/lib/tests/registry';
import { SPREAD_WARN, stabilityLines, stabilityRows } from '@/lib/stability';
import { StabilityStrip } from '@/components/stability-strip';
import { LANGUAGES } from '@/config/languages';
import { CompareForm } from '@/components/compare-form';
import { CompareLegend } from '@/components/charts';
import { ComparisonView } from '@/components/comparison-view';
import { LinkTabs, hrefWith } from '@/components/link-tabs';
import { modelHref } from '@/components/leaderboard-table';

const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default function ComparePage({ searchParams }: PageProps<'/models/compare'>) {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <CompareView searchParams={searchParams} />
    </Suspense>
  );
}

async function CompareView({ searchParams }: { searchParams: PageProps<'/models/compare'>['searchParams'] }) {
  const sp = await searchParams;
  const a = str(sp.a) ?? '';
  const b = str(sp.b) ?? '';
  const lang = LANGUAGES.some((l) => l.code === str(sp.lang)) ? str(sp.lang)! : LANGUAGES[0].code;
  await connection();
  const options = modelIndex().map((m) => ({ name: m.name, capabilities: m.capabilities, parameterSize: m.parameterSize }));
  const cmp = a && b ? await compareModels(a, b, lang) : null;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/models" className="text-xs text-muted hover:text-fg">
          ← Models
        </Link>
        <h1 className="text-xl font-semibold tracking-tight">{cmp ? `${a} vs ${b}` : 'Compare models'}</h1>
      </div>
      <section className="rounded-lg border border-line bg-panel px-4 py-3">
        <CompareForm key={`${a}|${b}`} models={options} initialA={a} initialB={b} lang={lang} />
      </section>
      {a && b && !cmp && <p className="text-bad">Unknown model: {[a, b].filter((n) => !options.some((o) => o.name === n)).join(', ')}</p>}
      {cmp && <Comparison cmp={cmp} />}
    </div>
  );
}

function Comparison({ cmp }: { cmp: ModelComparison }) {
  const [ma, mb] = cmp.models;
  const link = (p: Record<string, string>) => hrefWith('/models/compare', { a: ma.name, b: mb.name, lang: cmp.lang, ...p });

  // score stability: both models' runs per test, one line each on the same scale
  const order = TESTS.map((t) => t.id);
  const stability = stabilityLines(
    [ma, mb].map((m) => stabilityRows(runRows({ model: m.name }), cmp.lang, order)),
    order,
  );
  const testName = (id: string) => TESTS.find((t) => t.id === id)?.name ?? id;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <div className="grid flex-1 gap-1 text-sm sm:grid-cols-2">
          {[ma, mb].map((m, i) => (
            <div key={m.name} className="flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: `var(--series-${i + 1})` }} />
              <Link href={modelHref(m.name)} className="font-medium hover:underline">
                {m.name}
              </Link>
              <span className="font-mono text-xs text-muted">{[m.parameterSize, m.quantization].filter(Boolean).join(' · ')}</span>
            </div>
          ))}
        </div>
        <Link href={link({ a: mb.name, b: ma.name })} className="rounded-md border border-line px-2 py-1 text-xs text-muted hover:text-fg">
          ⇄ Swap
        </Link>
        <LinkTabs
          variant="segmented"
          label="Language"
          current={cmp.lang}
          items={LANGUAGES.map((l) => ({ id: l.code, label: l.code.toUpperCase(), href: link({ lang: l.code }), title: l.englishName }))}
        />
      </div>
      <p className="text-xs text-muted">
        Shared capabilities: {cmp.commonCapabilities.join(', ')}. Scores are the latest current results with default options (as on the
        dashboard): judge average, or the automatic score for unjudged tests.
      </p>

      <ComparisonView data={{ names: [ma.name, mb.name], lang: cmp.lang, capabilities: cmp.capabilities, tests: cmp.tests }} />

      <section className="rounded-lg border border-line bg-panel">
        <div className="border-b border-line px-4 py-3">
          <div className="flex flex-wrap items-baseline gap-3">
            <h2 className="font-semibold">Score stability ({cmp.lang.toUpperCase()})</h2>
            <CompareLegend a={ma.name} b={mb.name} />
          </div>
          <p className="text-xs text-muted">
            Every completed run of each test, one line per model on the same scale (latest filled; click a dot for its session). Spread is
            the best run minus the worst, flagged ⚠ from {SPREAD_WARN}; Differs lists what changed between that model&apos;s runs, the
            likely cause.
          </p>
        </div>
        <StabilityStrip lines={stability} testName={testName} names={[ma.name, mb.name]} />
      </section>
    </>
  );
}
