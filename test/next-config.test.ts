// Security regression test for the Content-Security-Policy (src/lib/security-headers.ts, sent by next.config.ts and
// src/proxy.ts): no site may frame the app, and model output rendered on a page (Markdown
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

  it('frame-ancestors: no site may frame the app', async () => {
    expect((await policy()).get('frame-ancestors')).toEqual(["'none'"]);
  });

  // The proxy's header replaces the config's on every response it lets through. When the two sent different values
  // (frame-ancestors in one, img-src in the other), the browser only ever got the proxy's, and remote images loaded.
  it("the proxy sends the very same policy, so neither one's directives are lost", async () => {
    const { proxy } = await import('@/proxy');
    const { NextRequest } = await import('next/server');
    const res = proxy(new NextRequest('http://127.0.0.1:3000/run', { headers: { host: '127.0.0.1:3000' } }));
    const rules = (await nextConfig.headers?.()) ?? [];
    const configured = rules.flatMap((r) => r.headers).find((h) => h.key === 'Content-Security-Policy')?.value;
    expect(configured).toBeTruthy();
    expect(res.headers.get('content-security-policy')).toBe(configured);
  });
});
