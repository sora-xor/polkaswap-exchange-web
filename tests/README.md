## Testing Conventions

### Vitest workers

Run `yarn test:unit` once to cover the application and script projects in sequence.
Run `yarn test:translation` separately. All three use one forked worker at a time,
a fresh process for each file and zero retries. The 60-second shutdown allowance
applies to cleanup. Test and hook limits are unchanged.

When partitioning a release run, assign each spec to a single batch and keep the
worker pool configured in `vitest.config.mjs`. Each CLI invocation has its own
worker limit. Avoid starting many of them at once, especially during full SDK
and WebAssembly replays.

### Playwright screenshots

The Chromium project shares its platform-specific screenshot references across
the site root and IPFS previews. Inherit the Chromium project settings when
naming a project for a deployment target. Normal runs fail on a missing image
without creating a new baseline. Use `--update-snapshots` only for an intentional
visual change and review the image diff before committing.

### Wallet runtime

- Mock the wallet runtime through `createWalletMock` from `@tests/stubs/createWalletMock` or by overriding the concrete wallet modules your suite imports.
- `createWalletMock` merges the shared wallet runtime stubs in `tests/stubs/walletRuntime` with required fallbacks such as translations, storages, and `WALLET_CONSTS`, so suites start from a consistent baseline without relying on deleted shim paths.
- Pass overrides for the specific pieces a suite needs, for example:

```ts
import { walletRuntimeFactory } from '@tests/stubs/createWalletMock';

vi.mock(
  '@tests/stubs/walletRuntime',
  walletRuntimeFactory({
    components: { DialogBase: DialogBaseStub },
    api: { kensetsu: { closeVault: vi.fn() } },
  })
);
```

- Reuse stubs exported from `tests/stubs/walletComponents.ts` (e.g., `tokenLogoStub`) instead of redefining local placeholders when possible.

### Offline runtime fixtures

Exact-runtime bot tests use the public, hash-pinned binaries and metadata in
[`fixtures/bots/runtime-artifacts`](fixtures/bots/runtime-artifacts/README.md) and
[`fixtures/bots/runtime-metadata`](fixtures/bots/runtime-metadata/README.md).
Resolve them through `runtime-artifacts.ts` or `runtime-metadata.ts`; tests must
not depend on ignored operator output or an absolute developer checkout path.
The fixture documentation records provenance and explains which inputs are
invented. These fixtures are test inputs, not application or deployment assets.

Reviewed historical source helpers live in
[`fixtures/bots/runtime-tools`](fixtures/bots/runtime-tools/README.md).
Tests provide fake transports and never invoke their collection entrypoints.
The cases proving operating-system network denial require macOS and
`/usr/bin/sandbox-exec`; the portable host and decoder cases run on every
platform. Missing fixture files are errors, not grounds for skipping tests.

`yarn test:unit` runs the application and script projects in separate processes.
The complete script suite includes long offline runtime replays; allow those
cases to finish without replacing their real runtime execution with mocks.

### Browser regression checks

Build the static app with `yarn build --base ./`. Run `yarn test:e2e:all` for
the IPFS prefix, root path and live runtime projects. The live wallet and
transaction tests require separate opt-in settings. Leave them off for
ordinary regression runs.

- Use `yarn test:e2e:render` to compare route screenshots. Inspect the actual
  page before updating references. A closed mobile menu spans the viewport
  even when hidden, so the mask must target only a visible menu. The transfer
  widget must fit on screen and the Kensetsu search text must clear its icon.
- The offline Bots scenarios use synthetic pool reserves in a test-only
  build under Playwright's output directory. They exercise the real asset
  selector without a chain connection. The unmodified build is checked
  separately for disabled actions when it cannot establish pool eligibility.
- Keep longer replay budgets local to the relevant tests. Preserve every
  archive row, fold, fee combination and runtime assertion when rerunning them.
