// @vitest-environment node
import { readFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(__dirname, '../../..');
const srcRoot = path.join(repoRoot, 'src');
const testsRoot = path.join(repoRoot, 'tests');
const scriptsRoot = path.join(repoRoot, 'scripts');

const runtimeFilePattern = /\.(ts|vue)$/;
const textFilePattern = /\.(ts|vue|mjs|json|md)$/;

const walletPackage = `@${'wallet'}`;
const walletAliasRe = new RegExp(`${walletPackage}(?!connect)(?:${path.posix.sep}|['"\`])`);
// Assemble the paths so this suite can scan its own source for obsolete references.
const removedWrappers = [
  ['shared', 'ui', 'wallet-components'],
  ['shared', 'ui', 'wallet'],
  ['utils', 'walletCore'],
  ['shims', 'wallet'],
  ['components', 'registry'],
  ['components', 'App', 'BrowserNotification', 'MSTWarningBridge.vue'],
].map((parts) => parts.join('/'));
const removedModules = new Set([
  '@/utils/asyncComponent',
  '@/modules/pool/router',
  '@/components/shared/Button/EvmConnectButton.vue',
  '@/stores/bridge/history',
  '@/stores/bridge/form',
  '@/stores/bridge/transactions',
  '@/stores/bridge/sync',
  '@/stores/router/sync',
]);
const allowedViewImports = new Set(['@/views/Sccp.vue']);
const allowedModuleViewImports = new Set(['@/modules/pool/views/Pool.vue']);

const removedScripts = new Set([
  path.join(scriptsRoot, 'refactors', 'lazyWalletCore.mjs'),
  path.join(scriptsRoot, 'refactors', 'lazyWalletCoreVue.mjs'),
]);

const configFiles = [
  path.join(repoRoot, 'package.json'),
  path.join(repoRoot, 'tsconfig.json'),
  path.join(repoRoot, 'vite.config.mjs'),
  path.join(repoRoot, 'electron.vite.config.ts'),
];

const importSpecifierRe = /from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
const deletedLazyHelperRe =
  /\b(?:lazy|(?:pool|staking|demeterStaking|soraStaking|vault|dashboard)Lazy)(?:View|Component|ViewComponent)\b/;

const deletedRegistryUseRe = /\b(?:Pool|Vault|Dashboard|DemeterStaking|SoraStaking)?Components\s*\./;

const relativeToRepo = (file: string): string => path.relative(repoRoot, file);

/** Read each source tree once, including nested feature directories. */
const collectFiles = async (directory: string, pattern: RegExp): Promise<string[]> => {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && pattern.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
};

const collectImports = (source: string): string[] =>
  [...source.matchAll(importSpecifierRe)]
    .map((match) => match[1] ?? match[2])
    .filter((specifier): specifier is string => Boolean(specifier));

/** Check source files and their imports against the same migration rules. */
const hasDeletedBoundaryImport = (specifier: string): boolean => {
  const normalized = specifier.replaceAll('\\', '/');
  const normalizedPath = normalized.split('?')[0] ?? normalized;
  const isDeletedViewImport = normalizedPath.startsWith('@/views/') && !allowedViewImports.has(normalizedPath);
  const isDeletedModuleViewImport =
    normalizedPath.includes('/views/') &&
    normalizedPath.startsWith('@/modules/') &&
    !allowedModuleViewImports.has(normalizedPath);

  return (
    removedModules.has(normalizedPath.replace(/\.ts$/, '')) ||
    normalizedPath.startsWith('@/router/') ||
    normalizedPath.includes('components/pages/') ||
    isDeletedViewImport ||
    isDeletedModuleViewImport ||
    removedWrappers.some((segment) => normalizedPath.includes(segment)) ||
    normalizedPath.includes('/legacy/')
  );
};

describe('direct-import architecture guards', () => {
  it.each([
    ['@/views/Sccp.vue', false],
    ['@/modules/pool/views/Pool.vue', false],
    ['@/modules/staking/demeter/views/DataContainer.vue?raw', true],
    ['@/router/lazy.ts', true],
    ['@/modules/pool/router', true],
    ['@/components/pages/Rewards/AmountTable.vue', true],
    ['@/stores/bridge/history.ts', true],
  ])('checks the migration status of %s', (specifier, removed) => {
    expect(hasDeletedBoundaryImport(specifier)).toBe(removed);
  });

  it('keeps runtime source off deleted entrypoints and lazy helpers', async () => {
    const files = await collectFiles(srcRoot, runtimeFilePattern);
    expect(files).toContain(path.join(srcRoot, 'app', 'router', 'index.ts'));
    const offenders: string[] = [];

    // This isolated fork scans thousands of small files. Read one at a time without
    // scheduling separate thread-pool jobs for each open, stat, read and close.
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      const runtimePath = `@/${path.relative(srcRoot, file)}`;
      if (
        hasDeletedBoundaryImport(runtimePath) ||
        deletedLazyHelperRe.test(source) ||
        deletedRegistryUseRe.test(source)
      ) {
        offenders.push(relativeToRepo(file));
      }
      const blockedImports = collectImports(source).filter(
        (item) => item === '@/router' || hasDeletedBoundaryImport(item)
      );

      if (blockedImports.length) {
        offenders.push(`${relativeToRepo(file)} -> ${blockedImports.join(', ')}`);
      }
    }

    expect(offenders).toEqual([]);
  });

  it('keeps tests, configs, and scripts off removed aliases and wrappers', async () => {
    const testFiles = await collectFiles(testsRoot, textFilePattern);
    const scriptFiles = await collectFiles(scriptsRoot, textFilePattern);
    expect(testFiles).toContain(path.join(testsRoot, 'setup', 'vitest.setup.ts'));
    expect(testFiles).toContain(path.join(testsRoot, 'README.md'));
    const files = [
      ...testFiles.filter((file) => !file.includes(`${path.sep}coverage${path.sep}`)),
      ...scriptFiles,
      ...configFiles,
    ];
    const offenders: string[] = [];

    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      const hasDeletedWrapperReference =
        walletAliasRe.test(source) ||
        removedWrappers.some((segment) => source.includes(segment)) ||
        removedScripts.has(file);
      const blockedImports = collectImports(source).filter(hasDeletedBoundaryImport);

      if (hasDeletedWrapperReference || blockedImports.length) {
        offenders.push(`${relativeToRepo(file)}${blockedImports.length ? ` -> ${blockedImports.join(', ')}` : ''}`);
      }
    }

    expect(offenders).toEqual([]);
  });
});
