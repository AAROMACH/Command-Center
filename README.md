# Firebase Studio

This is a NextJS starter in Firebase Studio.

To get started, take a look at src/app/page.tsx.

## Web quality checks

Node.js 24 is the web CI runtime. Install the exact locked dependencies with
`npm ci`, then run:

```sh
npm run lint
npm run lint:ui
npm run typecheck
npm test
```

The Web CI workflow runs these checks on pull requests, pushes to main and
manual dispatch. It has read-only repository permissions and does not deploy,
read production secrets, start the app, or connect to a production Firebase
project.

`npm run lint` uses non-interactive ESLint with correctness and React Hooks
rules; it is separate from TypeScript checking and the UI consistency lint.
Legacy exhaustive-deps, explicit-any, image-element, and unused disable
comments remain visible as warnings for incremental remediation, not a mass
source rewrite. Syntax and enabled correctness-rule errors fail the job. At the audited baseline
(e97beae), lint produced 0 errors and 719 warnings: 660 explicit-any, 34
Hook dependency warnings, 17 raw image warnings, and 8 unused disable
comments. These are outstanding cleanup work, not an all-clear.
`npm test` finds `*.test.ts`, `*.test.tsx`, `*.test.js`,
`*.test.mjs`, and `*.test.cjs` recursively under `src/` and `scripts/`.
It runs with a temporary home and synthetic demo Firebase configuration;
do not put live credentials in unit tests. Integration or emulator suites
must be invoked separately with their documented local fixture setup.

Passing these gates is not a production release or a replacement for
browser/device acceptance tests, emulator rules tests, or a staging build.

### Repository checkout integrity

The repository root is the web application. A historical empty-nested-repository gitlink at `command-center` had no `.gitmodules` entry or URL, which made GitHub Actions checkout fail before any checks ran. The integrated repair removes only that broken index entry (no working files were present). The original pointer remains in history at base commit `e97beae` and referenced commit `8ba7e1ffa24e6c783fcdbe40d38b2a6a7352b722`; if it must be recovered, identify its actual repository before adding a valid submodule configuration.
