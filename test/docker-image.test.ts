/**
 * No settings in the Docker image. `next build` copies every .env file it loads into the standalone output, which the
 * image ships: a .env given to the build (once a BuildKit secret mounted as /app/.env) ended up as /app/.env in the
 * image, API keys included. Settings come only at run time. These checks read the files; `pnpm security` scans the
 * built image itself.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..');
const read = (f: string) => readFileSync(join(root, f), 'utf8');
const lines = (f: string) =>
  read(f)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

describe('the Docker image gets no settings at build time', () => {
  it('.dockerignore keeps every .env file out of the build context (only the example gets in)', () => {
    const ignore = lines('.dockerignore');
    expect(ignore).toContain('.env*');
    expect(ignore.filter((l) => l.startsWith('!.env'))).toEqual(['!.env.example']);
  });

  it('the Dockerfile mounts no secret and copies no .env', () => {
    const docker = lines('Dockerfile').join('\n');
    expect(docker).not.toMatch(/--mount=type=secret/);
    expect(docker).not.toMatch(/^(COPY|ADD)\b.*\.env(?!\.example)/m);
  });

  it('the build deletes any .env that next build copied into the standalone output', () => {
    expect(read('Dockerfile')).toMatch(/RUN pnpm build \\\s*\n\s*&& rm -f \.next\/standalone\/\.env\*/);
  });

  it('no build command passes a secret either (VS Code task, pnpm security --build)', () => {
    expect(read('.vscode/tasks.json')).not.toMatch(/--secret/);
    // scanboard builds the image with the project's own extra arguments, image.buildArgs in scanboard.config.json
    const config = JSON.parse(read('scanboard.config.json')) as { image?: { buildArgs?: string[] } };
    expect(config.image?.buildArgs ?? []).not.toContain('--secret');
    expect((config.image?.buildArgs ?? []).some((a) => a.startsWith('--secret='))).toBe(false);
  });
});

describe('the Docker image reports its health', () => {
  // the runner: everything after the last FROM
  const runner = () =>
    read('Dockerfile')
      .split(/^FROM /m)
      .at(-1)!;

  it('the runner stage declares a HEALTHCHECK', () => {
    expect(runner()).toMatch(/^HEALTHCHECK /m);
  });

  it("it probes the server on loopback (the proxy answers other hosts with 403) at the app's port", () => {
    const check = /^HEALTHCHECK [\s\S]*?(?=\n\S)/m.exec(runner())?.[0] ?? '';
    expect(check).toMatch(/CMD \["node", "-e"/);
    expect(check).toContain('http://127.0.0.1:');
    expect(check).toContain('process.env.PORT');
  });
});
