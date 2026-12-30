/**
 * Bundle the app's own order code for a plain Node process.
 *
 * The bundle comes from the repository's `vite.config.mjs`, so aliases, plugins and patched packages are the
 * ones of a release. Only the target differs: one server bundle instead of browser chunks. The output goes to
 * a scratch folder, together with a manifest that names the exact source of every bundled bot module.
 *
 * Usage: `node --import <guard> --import tsx scripts/chain-tests/app/build.ts <output folder> [worktree|head|pairs]`
 *
 * `head` takes every file under `src` that differs from the last commit from that commit instead. Nothing in
 * the checkout changes.
 *
 * `pairs` is `worktree` with one constant replaced inside the bundle: Smart accepts only SORA mainnet, so two modules
 * get the genesis hash of the private chain instead. Such a bundle cannot start Smart on mainnet.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { Plugin } from 'vite';

/** Where the bundled sources come from. */
export type SourceChoice = 'worktree' | 'head' | 'pairs';

/** What a bundle was made of. Stored beside it and copied into the evidence. */
export interface BundleManifest {
  source: SourceChoice;
  commit: string;
  builtAt: string;
  bundleSha256: string;
  /** SHA-256 of each bundled file of the bot and agent features, by repository path. */
  files: Record<string, string>;
  /** Modules in which the pinned network was replaced, with the hash that stands there now. */
  genesis?: Record<string, string>;
}

/** Genesis of every private chain that `chain.sh` starts. */
export const PRIVATE_GENESIS = '0xea0fd5f14e999507bd69b9c1b055ee934b4610a5910f87c91993f21eef57a597';
const MAINNET_GENESIS = '0x7e4e32d0feafd4f9c9414b0be86373f9a1efa904809b683453a9af6856d38ad5';
/** The modules that pin Smart to mainnet: its saved contract and its review. */
export const PINNED = ['src/features/bot-trading/engine.ts', 'src/features/bot-trading/smart-launch.ts'];

/** Replace the one pinned mainnet hash of a module. Fails when the module has none or several. */
export function pinToPrivateChain(source: string): string {
  const parts = source.split(MAINNET_GENESIS);
  if (parts.length !== 2) throw new Error(`Expected one pinned network, found ${parts.length - 1}`);
  return parts.join(PRIVATE_GENESIS);
}

const ROOT = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const RECORDED = /^src\/(?:features\/(?:bot-trading|agent-trading)|lib\/substrate\/connection)\/[\w./-]+\.ts$/;

export const sha256 = (content: string | Uint8Array): string => createHash('sha256').update(content).digest('hex');

/** The repository path of a Vite module ID, or `null` for a virtual or foreign module. */
export function repositoryPath(id: string, root = ROOT): string | null {
  const path = relative(root, id.replace(/[?#].*$/, ''));
  return path && !path.startsWith('..') && !path.includes('\0') ? path : null;
}

const git = (args: string[]): string =>
  execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

/** Committed text of every tracked file under `src` that the working tree changed. */
function committedSources(): Map<string, string> {
  const changed = git(['diff', '--name-only', '--diff-filter=MD', 'HEAD', '--', 'src']).split('\n').filter(Boolean);
  return new Map(changed.map((path) => [path, git(['show', `HEAD:${path}`])]));
}

/** Serve the committed text of changed files and record what was bundled. */
function sourcePlugin(
  overrides: Map<string, string>,
  files: Record<string, string>,
  genesis?: Record<string, string>
): Plugin {
  return {
    name: 'chain-tests-source',
    enforce: 'pre',
    load(id) {
      const path = id.includes('?') ? null : repositoryPath(id);
      if (!path) return null;
      const text = overrides.get(path);
      if (RECORDED.test(path)) files[path] = sha256(text ?? readFileSync(join(ROOT, path)));
      if (!genesis || !PINNED.includes(path)) return text ?? null;
      genesis[path] = PRIVATE_GENESIS;
      return pinToPrivateChain(text ?? readFileSync(join(ROOT, path), 'utf8'));
    },
  };
}

/** Build the bundle and return the path of its entry file. */
export async function buildSession(outDir: string, source: SourceChoice = 'worktree'): Promise<string> {
  process.env.DISABLE_VITE_NODE_POLYFILLS = '1';
  const { build } = await import('vite');
  const files: Record<string, string> = {};
  const genesis: Record<string, string> | undefined = source === 'pairs' ? {} : undefined;
  mkdirSync(outDir, { recursive: true });
  await build({
    configFile: join(ROOT, 'vite.config.mjs'),
    root: ROOT,
    logLevel: 'warn',
    publicDir: false,
    plugins: [sourcePlugin(source === 'head' ? committedSources() : new Map(), files, genesis)],
    // The app runs in Node here, so everything except Node's own modules goes into the bundle.
    ssr: { noExternal: true, target: 'node' },
    build: {
      ssr: join(ROOT, 'scripts/chain-tests/app/session.ts'),
      outDir,
      emptyOutDir: true,
      minify: false,
      sourcemap: false,
      target: 'node22',
      rollupOptions: { output: { entryFileNames: 'session.mjs', chunkFileNames: 'chunks/[name]-[hash].mjs' } },
    },
  });
  const entry = join(outDir, 'session.mjs');
  const manifest: BundleManifest = {
    source,
    commit: git(['rev-parse', 'HEAD']).trim(),
    builtAt: new Date().toISOString(),
    bundleSha256: sha256(readFileSync(entry)),
    files: Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b))),
    ...(genesis ? { genesis } : {}),
  };
  if (genesis && Object.keys(genesis).length !== PINNED.length) throw new Error('A pinned module is not bundled');
  writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return entry;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [outDir, source = 'worktree'] = process.argv.slice(2);
  if (!outDir || !['worktree', 'head', 'pairs'].includes(source)) {
    console.error(`Usage: ${basename(process.argv[1])} <output folder> [worktree|head|pairs]`);
    process.exit(2);
  }
  const started = Date.now();
  buildSession(resolve(outDir), source as SourceChoice).then(
    (entry) => console.log(`${entry} built in ${Math.round((Date.now() - started) / 1000)} s`),
    (error: unknown) => {
      console.error(error);
      process.exit(1);
    }
  );
}
