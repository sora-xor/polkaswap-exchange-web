# Dependency checks for a Polkaswap release

Use Node 26 and the pinned Yarn 4 release. Run `yarn install --immutable` followed by
`yarn explain peer-requirements` in the repository root and again in
`tools/community-store`. Both graphs should install without warnings and have
no failed peer requirements. The Community Store and the standalone UI library
use independent dependency graphs, so each resets the root package extensions.

## App dependencies

- Keep the SORA v2 keyring and its Polkadot.js utility packages on the same patch
  version. The keyring resolution also applies to older transitive API clients.
- The generated storage types require the original double-map declaration.
  `vendor/open-web3-api-mobx-types` retains the three storage interfaces from
  `@open-web3/api-mobx@0.9.4-26` under the upstream Apache license and resolves
  their original MobX 5 types. It has no runtime entry point. Keep the generated
  imports type-only. The app itself keeps MobX 6.
- WalletConnect's legacy modal uses Valtio 1. Its React peer and external store
  adapter must both support the installed React version. Keep the adapter
  override scoped to Valtio 1.11.2.
- The DNS resolver provides the fetch peer needed by native-fetch. The CSS
  parser selected for cssstyle must meet the CSS syntax patcher's peer range.

## Production build

The [Zod consumer patches](zod-migration.md) share a single Zod 4.6.7 runtime.
The additional `zod-npm-4.6.7-rollup-comments.patch` changes two prose comments
in its ESM output that Rollup misinterprets as purity directives. All executable
code and actual purity directives are preserved. Check the production build
and the CSP and schema tests whenever Zod is updated. Remove this patch once
the published comments no longer trigger the Rollup diagnostics.

In the standalone library, the declaration export precedes the import and
require conditions so TypeScript can resolve it. Its Vue ESLint plugin resolves
its own compatible parser independently of the legacy Alloy preset.
