import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const SKIP_DIRECTORIES = new Set([
  '.changeset',
  '.git',
  '.husky',
  '.idea',
  '.nyc_output',
  '.vscode',
  '.yarn',
  'coverage',
  'cypress',
  'dist',
  'docs',
  'node_modules',
  'playwright-report',
  'public',
  'test-results',
  'tmp',
  'vendor',
]);

// Names such as "output" are also valid feature folders below the project root.
const ROOT_OUTPUTS = new Set([
  '.ipfs-workspace',
  '.playwright-cli',
  'artifacts',
  'dist-electron',
  'out',
  'output',
  'tmp-discover-dist',
]);

type SourceFilter = {
  extensions: ReadonlySet<string>;
  ignoredFiles: ReadonlySet<string>;
};

/**
 * Stream regular source files one at a time without following symlinks.
 * Each analyzer passes its extensions and ignored paths in the same root-relative
 * POSIX format used in reports.
 */
export async function* readSourceFiles(root: string, { extensions, ignoredFiles }: SourceFilter) {
  const directories = [''];
  while (directories.length) {
    const directory = directories.pop()!;
    const entries = await readdir(path.join(root, directory), { withFileTypes: true });

    for (const entry of entries) {
      const file = directory ? `${directory}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIP_DIRECTORIES.has(entry.name) && !ROOT_OUTPUTS.has(file)) directories.push(file);
        continue;
      }
      if (!entry.isFile() || !extensions.has(path.extname(entry.name)) || ignoredFiles.has(file)) continue;
      yield { file, content: await readFile(path.join(root, file), 'utf8') };
    }
  }
}
