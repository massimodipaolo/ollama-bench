// Security regression test for the Content-Security-Policy in next.config.ts: model output rendered on a page (Markdown
// preview, Mermaid diagrams with image shapes or CSS url()) must not make the browser load images, media or fonts
// from another host.
import { describe, expect, it } from 'vitest';
import nextConfig from '../next.config';

async function policy(): Promise<Map<string, string[]>> {
  const rules = (await nextConfig.headers?.()) ?? [];
  const value = rules
    .filter((r) => r.source === '/:path*')
    .flatMap((r) => r.headers)
    .find((h) => h.key.toLowerCase() === 'content-security-policy')?.value;
  const directives = (value ?? '')
    .split(';')
    .map((d) => d.trim().split(/\s+/))
    .filter((d) => d[0]);
  return new Map(directives.map(([name, ...sources]): [string, string[]] => [name, sources]));
}

describe('Content-Security-Policy on every path', () => {
  it.each(['img-src', 'media-src', 'font-src'])('%s allows only this origin and local data:/blob: URLs', async (directive) => {
    const sources = (await policy()).get(directive);
    expect(sources?.length).toBeGreaterThan(0);
    for (const s of sources ?? []) expect(["'self'", 'data:', 'blob:']).toContain(s);
  });
});
