# Scripts

Command-line tools for running benchmarks, fetching data, maintaining reference fixtures and running security
checks. Run them from the project root. The root [README](../README.md) explains the app and the tests these scripts
work with.

| Command                                                 | What it does                                                  | Needs                   | VS Code (Run and Debug)                                            |
| ------------------------------------------------------- | ------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------ |
| [`pnpm test`](#pnpm-test)                               | The test suite (Vitest), with `test:coverage` and `verify`    | —                       | `test`, `test:watch`, `test:coverage`, `test:debug-file`, `verify` |
| [`pnpm smoke`](#pnpm-smoke)                             | One tiny call to Ollama and to each judge                     | `.env.local`            | `ai-sdk:update` (after updating the SDK)                           |
| [`pnpm bench`](#pnpm-bench)                             | Batch runs: tests × models through the app's API              | the app running         | `bench:dry-run`, `bench:quick`, `bench:terminal-bench`             |
| [`pnpm rejudge`](#pnpm-rejudge)                         | Re-judge a session, or repair broken verdicts                 | `.env.local`            | —                                                                  |
| [`pnpm datasets:fetch`](#pnpm-datasetsfetch)            | Download the public benchmark datasets                        | network                 | —                                                                  |
| [`pnpm tb:verify`](#pnpm-tbverify)                      | Check the Terminal-Bench harness with the reference solutions | Docker                  | —                                                                  |
| [`pnpm security`](#security-checks-scanboard)           | Five security checks, one report of every finding             | the tools of each check | `security:all`, `security:<check>`                                 |
| [`build-doc2md-refs.mts`](#reference-data-builders)     | Rebuild the doc-to-markdown reference Markdown                | `.env.local` (PDF only) | —                                                                  |
| [`render-pdf-pages.mjs`](#reference-data-builders)      | Render PDF pages to the image-recognition fixtures            | —                       | —                                                                  |
| [`judge-image-experiment.mts`](#judge-image-experiment) | One-off judge calibration experiment                          | `.env.local`            | —                                                                  |

The Run and Debug list groups its entries as **run** (`dev`, `start`, `docker:run`), **bench**, **security** and
**test**.

`scripts/mcp/benchmark-server.mjs` isn't run by hand: the app starts it for the `mcp` test (see
[Web search and MCP tests](../README.md#web-search-and-mcp-tests)).

**Environment.** `smoke` and `rejudge` load `.env.local` themselves (`tsx --env-file=.env.local`). The scripts run with
`pnpm tsx …` need it passed explicitly, as shown below. Scripts that import app code reading the database also need
`--conditions=react-server`, as the app's modules are server-only. `bench` reads no secrets: the app it talks to
holds them. `pnpm security` (scanboard) reads only `SEMGREP_APP_TOKEN` from `.env.local`, itself.

Everything a script writes goes under `.data/` (git-ignored), except the fixture builders, which write into
`fixtures/` on purpose.

---

## `pnpm test`

The test suite, with [Vitest](https://vitest.dev). Tests live in `test/`, mirroring `src/`: for example
`test/lib/tests/checks.test.ts` tests `src/lib/tests/checks.ts`.

```bash
pnpm test                          # the whole suite, once (a few seconds)
pnpm test test/proxy.test.ts       # one file (or a name pattern: pnpm test -t "BFCL")
pnpm test:watch                    # re-runs the affected tests on every change
pnpm test:coverage                 # + coverage report: .data/coverage/index.html
pnpm verify                        # typecheck + lint + tests: before a commit, after an SDK update
```

**What the tests can't touch.** `test/setup.ts` runs before every test file, in that file's own process:

- **Database:** a fresh temporary one, with every migration applied on first use, deleted afterwards. The real
  `~/.ollama-bench/bench.db` is never opened.
- **Providers:** no judge or Cohere API keys, and Ollama is pointed at a port where nothing listens. No test spends
  money or reaches a real model by accident; a test that needs a model fakes one explicitly.
- **`server-only`:** replaced by an empty stub (`test/stubs/server-only.ts`), so tests can import server modules
  directly.

**What's covered so far:**

- the automatic checks;
- judge-verdict validation;
- the real Mermaid parser analysis;
- the BFCL checker;
- the file adapters, run on the real sample files in `.data/files/`;
- the leaderboard ranking;
- execution-time maths, size tiers and math normalisation;
- the database migrations;
- **security regression tests** for the request guard (`src/proxy.ts`): foreign or spoofed `Host`, cross-origin and
  cross-site writes, non-JSON bodies, framing by other sites;
- **AI SDK contract tests** (`test/sdk/`): what the app sends to Ollama and reads back. They run the real `ai` +
  `ai-sdk-ollama` + `ollama` packages over real HTTP. Covered: streaming, token counts and decode speed, the session
  settings sent (num_ctx, seed, temperature, think, keep_alive), thinking, the tool-calling loop, structured output
  (JSON schema as Ollama `format`), mid-stream errors, cancellation. **Run them after updating any of those
  packages**: a failure names the behaviour that changed;
- **the runner end to end** (`test/runner/`), against the fake Ollama and a temporary database:
  - a whole session: every quick case, runs and case results, execution times, scores;
  - warm-up with the session context, the generation settings, unloading;
  - two models one after the other; num_ctx capped at the model maximum;
  - a failed warm-up, a mid-stream error with partial output, cancellation;
- **the API routes** (`test/api/`), called the way Next calls them (handler + request), against the fake Ollama and
  the temporary database:
  - sessions: input validation (400), errors from the runner, detail and list, live events, cancel, re-judge (409
    while running);
  - run history;
  - export and import (`import.test.ts`): exporting what was imported gives the same file, importing twice adds
    nothing, a session already here gets only its missing runs, file names that can't be broken by a model name, and
    a bad file is rejected before anything is written;
  - prompt preview and attached files: inline only for safe types, `nosniff`, index validation;
  - the model list (502 when Ollama fails), sync, models in memory, unload (409 while a session needs the model),
    host default context;
  - the test list, active sessions, capability batches.

  `test/setup.ts` replaces Next's `connection()` with a no-op: it only exists to stop prerendering, and it throws
  outside a real Next request;

- **the benchmark tests** (`test/lib/tests/`, `test/lib/rag/`), each one's `run()` against the fake Ollama and its
  `check()` on the result: a correct answer scores 10, typical mistakes fail the right check. Every benchmark test is
  covered:
  - tool use (and its tools: the calculator refuses anything but arithmetic);
  - BFCL;
  - structured output (native and prompt mode);
  - doc-to-markdown and image recognition (CSV and PDF as extracted text, images as native Ollama images);
  - embeddings, reranking (listwise, yes/no log-probabilities, embedding rerankers), RAG;
  - corpus chunking, ranking metrics and BM25.

  Retrieval runs on an **oracle embedder** served by the fake Ollama, which ranks perfectly by construction, so every
  check must pass; a flat embedder must fail them. A **fixture integrity** test checks that every answerable query, in
  both languages, points at chunks that exist.

  The tests that need Docker, the live web or downloaded datasets are covered without them:
  - **MCP** runs end to end with the real MCP server (`scripts/mcp/benchmark-server.mjs`), spawned as in the app; the
    app-only tool must never reach the model;
  - **web search** tests `run()` and its scoring with stand-in search/fetch tools (its `prepare()` needs Docker and
    the live web);
  - **Terminal-Bench** replaces `src/lib/docker.ts` with a scripted fake that records every call. It checks the agent
    loop, the sandbox flags (no network, resource limits, no mounts, owner label), the separate verifier container,
    how `reward.txt` is read, the "stuck" detection, and that containers are removed even when verification fails;
  - **OmniDocBench and MMMU-Pro** test their scoring, plus an MMMU-Pro run, on inline cases: a test must not depend
    on a dataset being downloaded on the machine running it;

- **the queries behind the pages** (`test/lib/queries/`), on a small history written straight into the database by
  `test/helpers/seed.ts`. It covers judged and unjudged runs, two languages, a non-default context, a result from an
  older suite version, a failed run, a re-pulled model and a removed test. Checked:
  - which run represents each model in the leaderboards;
  - capability scores and ranking (only models with a current result on every test they can take), size tiers;
  - the overview's overall score;
  - the model list;
  - the comparison: scores, tokens/s, and the average case time, measured or estimated for older runs;
  - active sessions with their progress, and batch status.
- **the judges** (`test/lib/judges/`, `test/runner/judged-session.test.ts`), with stand-in judge models
  (`MockLanguageModelV4` from `ai/test`, built by `test/helpers/judges.ts`) in place of the paid providers:
  - what each judge is asked, the clamped verdict, only the enabled judges;
  - the cache: an identical case is served from it, while a different response, rubric version or judge model is not
    a hit;
  - broken verdicts are retried; after three attempts the judge error is stored with no score (left out of averages,
    never a 0), and a broken verdict in the cache is not reused;
  - the "flat verdict" fallback: a flat mid-scale verdict on a case with an attachment is asked again without the
    file;
  - a judged session end to end (blind, per-judge means and their average), and re-judging one judge on chosen cases;
- **recovery and infrastructure** (`test/lib/runner/recovery-and-infra.test.ts`):
  - on start-up, sessions of stopped servers are interrupted and their containers removed, while live servers are
    left alone;
  - the GPU lock: one session at a time, in arrival order, surviving a failure;
  - the live event stream: replay, then new events, then the close;
  - which judges count as configured, and the Cohere rate limit;
- **the two pages with the most logic**, in two layers:
  - their logic, moved out of the components into plain modules and tested directly:
    - `src/app/sessions/[id]/session-state.ts`: the stored session turned into page state, each live event applied
      to it, execution times, judge disagreement;
    - `src/app/run/run-form-state.ts`: which tests run, which models qualify, the context cap, thinking, and the
      request that starts a session or a batch;
  - **component tests** (`test/app/*.test.tsx`), rendering the real components in a simulated browser (jsdom +
    React Testing Library), with `fetch`, `EventSource` and Next's router replaced:
    - the session page loads a finished session and follows a live one through its event stream;
    - Re-judge and Cancel post to the API;
    - the run form offers only the models that fit the chosen test, then starts a session or a capability batch;
    - it shows the server's refusal and stays on the page.

  A component test opts into the browser environment with `// @vitest-environment jsdom` as its first line; every
  other test runs in Node. The other pages (dashboard, leaderboards, comparison) are mostly display over the tested
  queries, and are not covered by component tests.

**Known failures** are written as `it.fails(…)`: the suite stays green while the bug exists, and that test turns red
once the bug is fixed, as a reminder to make it a plain `it(…)`. None at the moment.

**Fake Ollama** (`test/helpers/fake-ollama.ts`): a real HTTP server on a random local port that answers like Ollama.
It streams scripted `/api/chat` replies (text, thinking, tool calls, counts and durations, errors), records every
request, and answers warm-up, unload, `/api/tags`, `/api/show`, `/api/ps` and `/api/version`. A test points
`OLLAMA_HOST` at it before importing the modules that read it:

```ts
const ollama = await startFakeOllama();
process.env.OLLAMA_HOST = ollama.url;
const { runStream } = await import('@/lib/tests/generate');
ollama.replies.push(chatReply({ text: 'Hello', evalCount: 20, evalDurationMs: 500 }));
```

**Coverage** (`.data/coverage/`: `index.html` per file and line, `coverage-summary.json` for scripts) works as a
ratchet. The thresholds in `vitest.config.mts` start at the current coverage, so a drop fails
`pnpm test:coverage`. When coverage grows, Vitest raises them in the config file itself; commit that change with the
tests. Plain `pnpm test` doesn't measure coverage, and stays fast.

**VS Code:**

- the **test** group in Run and Debug: `test`, `test:watch`, `test:coverage` and `verify` run the commands above.
- `test:debug-file` runs the test file open in the editor under the debugger, so breakpoints work in the test and in
  the code it calls. Vitest runs each file in a child process, which the debugger follows. Timeouts are off while
  debugging, so a test paused at a breakpoint doesn't fail. It starts Vitest through pnpm: running
  `node_modules/vitest/vitest.mjs` directly loads a second copy of Vitest, and every test fails in `test/setup.ts`.
- the "AI SDK: verify" task runs `pnpm verify`, then the smoke test.

## `pnpm smoke`

Connectivity check: one call to Ollama (`granite4.2:3b`, "Reply with exactly: pong") and one structured-output call
per configured judge (90 s timeout each).

```bash
pnpm smoke
```

- **Output:** stdout only. It prints the Ollama reply, token usage, performance metadata and each judge's answer with
  its latency, or `judge <id> FAILED: …`.
- A judge without both a key and a model in `.env.local` is skipped, not reported as failed.
- A judge failure doesn't change the exit code, so read the output.

## `pnpm bench`

Batch runner: every selected test on every compatible model. It doesn't run anything itself. It drives the running
app through its API, so batch and browser runs share the GPU lock, the judges and the history, and every session can
be watched live in the UI.

Start the app first (`pnpm dev`, or `pnpm build && pnpm start` for long runs), then:

```bash
pnpm bench --dry-run                                  # the plan: sessions and case counts, nothing runs
pnpm bench                                            # every test × every compatible model, quick set, all judges
pnpm bench --subset full --skip-existing              # overnight: only what's missing for the current suites
pnpm bench --tests rag,tool-use --models "/^qwen/,gemma4:31b" --lang it --judges openai,anthropic
pnpm bench --tests structured-output --all-variants   # every option combination
pnpm bench --tests doc-to-markdown --num-ctx 32768    # non-default context: separate variant
pnpm bench --capabilities vision,tools --tier small   # every test of these capabilities
pnpm bench --tests terminal-bench --models qwen3.8:27b --judges none   # hours-long: only when named
```

| Option                                 | Meaning                                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `--url <url>`                          | App URL (default `$BENCH_URL` or `http://localhost:3000`)                                        |
| `--tests <ids>`                        | Comma-separated test ids. Default: all except the CLI-only ones (`terminal-bench`, `web-search`) |
| `--capabilities <ids>`                 | The tests of these capabilities, as the app at `--url` lists them. Combines with `--tests`       |
| `--models <list>` / `--exclude <list>` | Model names or `/regex/`, comma-separated                                                        |
| `--tier small\|medium\|large\|all`     | Model size: < 10B, 10–50B, > 50B                                                                 |
| `--lang <codes>`                       | Languages (default: every language with cases)                                                   |
| `--subset quick\|full`                 | Case set (default `quick`)                                                                       |
| `--judges <ids\|none>`                 | Judges to use (default: all configured)                                                          |
| `--think`                              | Enable thinking for models that support it                                                       |
| `--num-ctx <n>`                        | Context window, capped at each model's maximum. A non-default value is a separate variant        |
| `--option key=value`                   | Test option override, repeatable                                                                 |
| `--all-variants`                       | Every combination of each test's options                                                         |
| `--skip-existing`                      | Skip combinations already completed with the same model digest, suite version and SDK versions   |
| `--ignore-sdk`                         | With `--skip-existing`: an SDK version change doesn't make a combination due again               |
| `--max-sessions <n>`                   | Stop after n sessions                                                                            |
| `--report <file>`                      | Report path (default `.data/reports/bench-<timestamp>.md`)                                       |
| `--dry-run`                            | Print the plan and exit                                                                          |

- **Strict flags:** a flag with an empty or invalid value is an error, never its default. So `--judges "$JUDGES"` with
  the variable unset can't quietly use every paid judge. An empty plan is an error too, unless `--skip-existing`
  found everything already done.
- **Order:** sessions are grouped by model, so each model loads once and is unloaded when the CLI moves on.
- **Output:** progress on stdout, plus a report in two formats: `.data/reports/bench-<timestamp>.md` (readable) and
  `.json` (the same data for scripts). Results are also stored in the app's database like any session.
- **Ctrl+C** cancels the current session and still writes the report.
- **Exit code:** non-zero if any session failed or was interrupted.

More context: [Batch runs (CLI)](../README.md#batch-runs-cli) and
[Context window](../README.md#context-window-num_ctx) in the root README.

## `pnpm rejudge`

Re-runs the judges on stored answers, without re-running the models.

```bash
pnpm rejudge <sessionId>                    # whole session, every configured judge
pnpm rejudge <sessionId> openai,anthropic   # only some judges
pnpm rejudge --invalid --dry-run            # list degenerate or flat stored verdicts
pnpm rejudge --invalid                      # re-ask only those judges on those cases
```

- `--invalid` finds verdicts with missing criteria, a leaked judge scratchpad, or flat mid-scale criteria. A flat verdict on a case with attached files
  is retried without the files.
- It only repairs verdicts from the judge model configured now, so a session never mixes judge models. For older ones
  it prints the override to use, e.g. `GOOGLE_MODEL=gemini-4-carbon pnpm rejudge --invalid`.
- **Output:** stdout. New verdicts go to the database and appear on the session page.

See [Re-judging and broken verdicts](../README.md#re-judging-and-broken-verdicts).

## `pnpm datasets:fetch`

Downloads the public benchmark data. The repo holds only pinned manifests (`fixtures/<test>/manifest.json`); this
fetches exactly those items into `.data/datasets/<test>/` and builds the cases the tests read.

```bash
pnpm datasets:fetch                          # OmniDocBench, BFCL, MMMU-Pro (~180 MB on disk)
pnpm datasets:fetch bfcl mmmu-pro            # some of them
pnpm datasets:fetch terminal-bench [--pull]  # Terminal-Bench tasks (+ pre-pull the quick tasks' Docker images)
pnpm datasets:fetch --select                 # maintainer: re-select the subsets and rewrite the manifests
```

- Files already downloaded are skipped, so a run can be repeated after a network failure.
- `--select` changes `fixtures/*/manifest.json`, and so the suite version. Commit it only on purpose.
- **Licences:** OmniDocBench is research use only / non-commercial, so its data must never be committed. BFCL,
  MMMU-Pro and Terminal-Bench are Apache-2.0.

See [Public benchmarks](../README.md#public-benchmarks-omnidocbench-bfcl-mmmu-pro).

## `pnpm tb:verify`

Checks the Terminal-Bench harness, not a model. For each task it runs the reference `solution/solve.sh` in the task
container, then the verifier, exactly as a benchmark run does after the agent. Reward 1 means the harness works for
that task. Anything else is a harness or environment problem.

```bash
pnpm tb:verify               # the quick tasks
pnpm tb:verify --all         # all 89 (pulls every image: tens of GB)
pnpm tb:verify fix-git       # specific tasks
```

- Needs `pnpm datasets:fetch terminal-bench` first, and Docker.
- **Output:** a summary on stdout (`n/m reference solutions verified`, with the tail of the log for each failure) and
  `.data/datasets/terminal-bench/verify.json` with each task's reward and duration.

See [Coding test (Terminal-Bench)](../README.md#coding-test-terminal-bench).

## Security checks (scanboard)

Five checks, one report of every open finding, most urgent first, with its fix:
[scanboard](https://github.com/massimodipaolo/scanboard), a dev dependency (`@massimo.dipaolo/scanboard`). Its
README explains each check, the report, the finding IDs and every setting; this section covers what's specific to
this project.

| Check     | Tool         | Looks at                         | Finds                                                                                  |
| --------- | ------------ | -------------------------------- | -------------------------------------------------------------------------------------- |
| `audit`   | pnpm audit   | `pnpm-lock.yaml`                 | published advisories for the dependencies, production and dev told apart               |
| `scout`   | Docker Scout | the built image                  | CVEs in Alpine packages, Node itself and every npm package in the image                |
| `secrets` | gitleaks     | git history, working tree, image | secrets outside `.env.local`: committed, in build output or logs, baked into the image |
| `semgrep` | Semgrep      | our sources, Dockerfiles         | insecure patterns and configuration, by the registry rulesets                          |
| `codeql`  | CodeQL       | our sources                      | vulnerable data flows: injection, unsafe file or network use, …                        |

None runs in the pre-commit hook, which only scans the staged changes for secrets and lints them (see
[Secrets and security checks](../README.md#secrets-and-security-checks)).

```bash
pnpm security                  # every check, in parallel (about 6 minutes, Semgrep's)
pnpm security --build          # rebuild the Docker image first: scout and the image secret scan read it
pnpm security audit scout      # some checks; the others keep their last result in the report
pnpm security --report-only    # run nothing: rebuild the report (after editing security-suppressions.json)
pnpm security:codeql --help    # one scanner on its own, with its options (also :secrets, :semgrep)
pnpm exec scanboard doctor     # what each check needs on this machine
```

- **Report:** `.scanboard/security/report.md` (and `findings.json`), each check's output in
  `.scanboard/security/logs/`, the scanners' own reports in `.scanboard/codeql/`, `.scanboard/gitleaks/`,
  `.scanboard/semgrep/`. All git-ignored, apart from the project's own `.data/`.
- **Settings:** `scanboard.config.json`. Here: CodeQL also skips `.data/` (datasets, DB backups, reports), and the working
  tree secret scan skips the downloaded datasets and the copy `next build` traces into `.next/standalone`. Every
  other setting is scanboard's default: areas `src/` (app), `scripts/`, `test/`; own secrets read from every root
  `.env*` file but the example (`.env.local`, `.env.docker`); the image `ollama-bench:local`, built from the
  `Dockerfile`. `--build` adds `--no-cache-filter runner` (`image.buildArgs`): the runner stage's `apk upgrade` runs
  on every build, so Alpine fixes released since the last build reach the image even when the base image hasn't
  changed (a cached layer would keep the old packages).
- **Suppressions:** `security-suppressions.json`, each with its reason; a gitleaks false positive can also go in
  `.gitleaksignore`.
- **VS Code:** `security:all` (`pnpm security --build`, before a push or a pull request) and one entry per check
  (`pnpm security <check>`; Scout then also prints the base image recommendations). Each updates the one report.
- **Fixing findings:** the `scanboard-fix` skill (Claude Code), declared as a plugin in `.claude/settings.json`.
  Install it once per machine: `claude plugin install scanboard@scanboard --scope project`. Then `/scanboard-fix`,
  optionally with finding IDs, a check name or a minimum severity.
- **CodeQL:** install the CLI in a folder of its own (e.g. `%LOCALAPPDATA%\codeql-home\codeql`): in a crowded
  folder such as `%LOCALAPPDATA%` itself, a 1-minute scan takes half an hour. `doctor` warns about it.
- **Updates:** `pnpm up @massimo.dipaolo/scanboard` for a new version, then `pnpm security` to compare the report.

## Reference data builders

These rewrite fixtures, the ground truth of some tests. Review the diff before committing. A fixture change also
changes the suite version, which keeps old and new results apart.

```bash
# doc-to-markdown references (fixtures/doc-to-markdown/reference/*.md), any of: csv xlsx docx pdf
pnpm tsx --conditions=react-server --env-file=.env.local scripts/build-doc2md-refs.mts csv xlsx docx

# image-recognition pages (fixtures/image-recognition/images/i1095a-p<n>.png) from .data/files/i1095a.pdf
node scripts/render-pdf-pages.mjs
```

- `build-doc2md-refs.mts`: CSV, XLSX and DOCX are converted deterministically. `pdf` asks Claude to read the PDF
  (needs `ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL`) and produces a draft that must be reviewed. With no arguments, it
  rebuilds all four. The image reference is hand-written.
- Both read their sources from `.data/files/`.

## Judge image experiment

A calibration experiment, kept for reference rather than routine use. It re-judges one stored, known-good answer N
times per image variant (format, size, position in the message) to see whether the Google judge's flat 7 on image
cases depends on them. It found it doesn't (see
[Re-judging and broken verdicts](../README.md#re-judging-and-broken-verdicts)).

```bash
pnpm tsx --conditions=react-server --env-file=.env.local scripts/judge-image-experiment.mts [reps=4] [variant-filter]
```

**Output:** stdout only. It loads `sharp` by its path inside `node_modules/.pnpm`, so it breaks when that version
changes.
