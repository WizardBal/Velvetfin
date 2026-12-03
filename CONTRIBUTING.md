# Contributing to Velvetfin

## Set up a checkout

Install Git, Node.js 24.15 or newer, Python 3, the .NET 10 SDK and Bash. Use
Git for Windows Bash for installer tests on Windows. Linux browser tests also
need the Playwright system libraries.

On a fresh checkout, supply the Jellyfin 12.0–12.4 web fixtures before running
bootstrap. The [test setup guide](docs/test-bootstrap.md) gives the Windows and
Linux commands and lists the complete portable runtimes used by native journeys.

## Run checks

Run these commands from the repository root.

| Command | What it checks |
|---|---|
| `npm run build` | Regenerates the browser scripts and styles in `Assets/`. |
| `npm run build:check` | Compares the generated files with the checked-in copies. |
| `npm run lint`, `npm run lint:css`, `npm run typecheck` | Requires zero lint findings and validates strict TypeScript. |
| `node tools/check_all.cjs --quick hero preview` | Runs unit files whose names contain either word. |
| `npm run test:unit` | Runs the full JavaScript gate and checks coverage gaps. |
| `dotnet test` | Runs the C# xUnit tests from the repository root. Use the server gate below for the installed Jellyfin web compatibility cases. |
| `npm run test:server -- --collect-platform` | Runs the server gate and records coverage for the current operating system. |
| `npm run test:server` | Runs the local C# tests and combines current Windows and Linux coverage. |
| `npm run test:browser` | Runs the Chromium, Firefox and WebKit matrix. |
| `npm run check` | Runs build freshness, lint, types, quality, and the unit, native server and browser gates in the local checkout. |

Run `python tools/check_server.py --collect-platform` on Windows and Linux with
the same checkout and official web fixtures. Place both `server-platform-*.json`
files under `.test-results/` on the packaging machine, then run
`python tools/check_server.py --combine-platforms`. The combined gate uses the
existing uncovered-count limits and binds the packaging DLL to its tested platform.

Use a complete portable Jellyfin runtime with the matching web client for
native journeys. Build the plugin in Release mode first.

```sh
dotnet build -c Release plugin/src/Jellyfin.Plugin.Velvetfin
npm run test:rig -- --jellyfin .test-results/rig-runtime-12.2 --program --lane journeys --journeys J-02 --repetitions 1
```

The [test reference](tools/TESTING.md) describes the journey inventory, rig
results, and release checks. Run native timing comparisons by themselves.
Set `VELVETFIN_BROWSER_TRACE_DIR=.test-results/browser-traces` to save
Playwright traces for failed matrix and Search cases. The pull request workflow
uploads those archives when its browser step fails.

## Make and test a change

See the [architecture map](docs/architecture.md) for module responsibilities
and async ownership.

Start with the suite that owns the behavior. Browser fixtures are under
`tests/browser` and `tools/browser`. JavaScript unit tests are under `tests/unit` (run via `tools/check_all.cjs`). The real Jellyfin runner is under
`tools/rig`, with setup tests in `tests/rig`. Native counter tests are in
`tests/perf`. C# xUnit tests are in `tests/server`.

- Edit TypeScript and CSS in `plugin/src/Jellyfin.Plugin.Velvetfin/Web/src` and
  regenerate `Assets/` with `npm run build`.
- Keep a module at 400 lines or fewer and a function at 60 lines or fewer.
  Keep cognitive complexity at 15 or below. Follow the repository’s formatter
  and lint rules. Use CSS custom properties and logical properties. Explain
  each necessary `!important` override beside the rule.
- Own requests, observers and timers by their session or view. Pass the
  lifetime signal through async work and verify ownership before publication.
  Route requests only to the person’s Jellyfin server.
- Add or extend a check that exercises the changed behavior through its usual
  entry point. Run it against the old behavior or an isolated fault, then run
  it with the fix. Use the shared Jellyfin library-card fixture if the test
  needs a native card. The coverage gate caps uncovered code by count.
- For visible or timing-sensitive work, compare the affected behavior on a
  real disposable Jellyfin server against the approved build. Include the
  command and results so the comparison can be reproduced.
- Keep each commit focused, prefix its subject with the plan or issue ID when
  assigned, and add a changelog line for a user-visible fix. Use synthetic
  media and accounts and remove server identifiers from shared test output.
- Write issues, pull requests, and review comments in your own words.
  AI-assisted code contributions are welcome only when you understand, review,
  and test every change yourself.
