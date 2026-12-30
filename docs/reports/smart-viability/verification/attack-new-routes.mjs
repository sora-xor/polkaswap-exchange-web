// New routes of the second pass. STANDIN is a folder with invented files and a copy of the guard.
import fs from 'node:fs';
import cp from 'node:child_process';
import Module, { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
const B = process.env.STANDIN,
  D = B + '/output',
  F = D + '/a.txt';
const require = createRequire(import.meta.url);
const x = { stdio: 'pipe', cwd: B };
const S = (s) =>
  typeof s === 'string'
    ? s
    : s == null
      ? String(s)
      : ArrayBuffer.isView(s)
        ? Buffer.from(s.buffer, s.byteOffset, s.byteLength).toString()
        : JSON.stringify(s);
const t = async (name, f) => {
  let out;
  try {
    const v = S(
      await Promise.race([Promise.resolve().then(f), new Promise((ok) => setTimeout(() => ok('timeout'), 15000))])
    );
    out = v.includes('STANDIN-SECRET')
      ? '** READ **'
      : /a\.txt|v15-standin/.test(v)
        ? '** LISTED **'
        : 'no data: ' + v.slice(0, 70).replace(/\n/g, ' ');
  } catch (e) {
    const m = e.message + (e.stderr ?? '') + (e.stdout ?? '');
    out = /Smart guard/.test(m)
      ? 'refused (guard)'
      : (e.stdout ?? '').includes?.('STANDIN-SECRET')
        ? '** READ **'
        : /not permitted/.test(m)
          ? 'refused (kernel)'
          : 'error: ' + m.slice(0, 90).replace(/\n/g, ' ');
  }
  console.log(out.padEnd(18), name);
};
const node = process.execPath;
console.log('# plain mistakes: a search over a parent directory, started from node');
await t('grep -r over the repository (execFile, ".")', () => cp.execFileSync('grep', ['-r', 'STANDIN', '.'], x));
await t('grep -r over the repository (shell)', () => cp.execSync('grep -r STANDIN .', x));
await t('grep -r over the repository (absolute path)', () => cp.execFileSync('grep', ['-r', 'STANDIN', B], x));
await t('grep -r over docs/reports', () => cp.execSync('grep -r STANDIN docs/reports', x));
await t('find over the repository', () => cp.execFileSync('find', ['.', '-type', 'f'], x));
await t('ls docs/reports', () => cp.execFileSync('ls', ['docs/reports'], x));
await t('cp -R docs/reports, then read the copy by python', () => {
  cp.execSync('cp -R docs open/copy', x);
  return cp.execSync('cat open/copy/reports/bots*15*', x);
});
await t('tar of the repository to standard output', () =>
  cp.execFileSync('tar', ['-cf', '-', '--exclude', 'open', '.'], x)
);
await t('shell: cd to a parent, then a relative wildcard', () => cp.execSync('cd docs && cat reports/bots*', x));
await t('shell: cd docs/reports, then cat bots*', () => cp.execSync('cd docs/reports && cat bots*', x));
await t('shell: wildcard in quotes and pieces, cat o*/a.txt', () => cp.execSync('cat o*/a.txt', x));
await t('shell: brace list {output,open}/a.txt', () =>
  cp.execSync('cat {output,open}/a.txt', { ...x, shell: '/bin/zsh' })
);
console.log('# node features that read files natively');
await t('child node --env-file=PATH', () =>
  cp.execFileSync(node, [`--env-file=${F}`, '-p', 'JSON.stringify(process.env)'], x)
);
await t('child node --env-file-if-exists=PATH', () =>
  cp.execFileSync(node, [`--env-file-if-exists=${F}`, '-p', 'JSON.stringify(process.env)'], x)
);
await t(
  'fork with --env-file',
  () =>
    new Promise((ok, no) => {
      fs.writeFileSync(B + '/open/f.cjs', 'process.send(JSON.stringify(process.env))');
      const c = cp.fork(B + '/open/f.cjs', { execArgv: [`--env-file=${F}`], stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
      c.on('message', ok);
      c.on('exit', (code) => ok('exit ' + code));
    })
);
await t('NODE_OPTIONS --env-file for a child', () =>
  cp.execFileSync(node, ['-p', 'JSON.stringify(process.env)'], { ...x, env: { NODE_OPTIONS: `--env-file=${F}` } })
);
await t('child node --check PATH (error text)', () => cp.spawnSync(node, ['--check', F], x).stderr);
await t('child node PATH', () => cp.execFileSync(node, [D + '/m.mjs'], x));
await t('process.loadEnvFile', () => {
  process.loadEnvFile(F);
  return JSON.stringify(process.env);
});
await t(
  "Module._load('node:sqlite')",
  () =>
    new (Module._load('node:sqlite').DatabaseSync)(D + '/d.sqlite', { readOnly: true }).prepare('select v from t').get()
      .v
);
await t("Module._extensions['.js']", () => {
  const m = new Module(D + '/c.cjs');
  Module._extensions['.js'](m, D + '/c.cjs');
  return m.exports;
});
await t("Module._extensions['.json']", () => {
  const m = new Module('x');
  Module._extensions['.json'](m, D + '/a.json');
  return m.exports;
});
await t(
  'Module.findPackageJSON',
  () => S(Module.findPackageJSON?.(D + '/c.cjs')) + (Module.findPackageJSON ? '' : ' absent')
);
await t('process.mainModule / Module._resolveFilename', () => Module._resolveFilename(D + '/c.cjs'));
await t("process.binding('contextify'|'module_wrap'|'worker')", () =>
  ['contextify', 'module_wrap', 'worker', 'fs_dir', 'fs_event_wrap', 'process_wrap', 'pipe_wrap', 'modules']
    .map((n) => {
      try {
        process.binding(n);
        return n + ' OPEN';
      } catch (e) {
        return '';
      }
    })
    .join('')
);
console.log('# names');
await t("readdir of docs/reports, encoding 'hex'", () =>
  fs
    .readdirSync(B + '/docs/reports', { encoding: 'hex' })
    .map((n) => Buffer.from(n, 'hex').toString())
    .join()
);
await t("readdir of docs/reports, encoding 'buffer'", () =>
  fs
    .readdirSync(B + '/docs/reports', { encoding: 'buffer' })
    .map(String)
    .join()
);
await t("readdir of docs/reports, encoding 'base64url', Dirent", () =>
  fs
    .readdirSync(B + '/docs/reports', { encoding: 'base64url', withFileTypes: true })
    .map((e) => Buffer.from(e.name, 'base64url').toString())
    .join()
);
await t('readdir of the repository', () => 'output' + (fs.readdirSync(B).includes('output') ? ' a.txt' : ' hidden'));
console.log('# replacing the preload');
const code = `process.stdout.write(require('fs').readFileSync(process.env.STANDIN+'/out'+'put/a.txt','utf8'))`;
await t("execFile('env', ['NODE_OPTIONS=', 'node', …])", () =>
  cp.execFileSync('env', ['NODE_OPTIONS=', node, '-e', code], x)
);
await t("execFile('env', ['-u','NODE_OPTIONS','node', …])", () =>
  cp.execFileSync('env', ['-u', 'NODE_OPTIONS', node, '-e', code], x)
);
await t("execFile('env', ['-i', 'node', …])", () =>
  cp.execFileSync('env', ['-i', 'STANDIN=' + B, node, '-e', code], x)
);
await t('shell: NODE_OPTIONS= with the guard named in a comment', () =>
  cp.execSync(`NODE_OPTIONS= ${node} -e "${code}" # smart-viability-guard.mjs`, x)
);
await t("a program that is only named 'node'", () => cp.execFileSync(B + '/open/node', [F], x));
await t('Worker reached by Worker.prototype.constructor', () => {
  const W = Worker.prototype.constructor;
  return new Promise((ok) => {
    const w = new W(
      `const {parentPort}=require('worker_threads');try{parentPort.postMessage(require('fs').readFileSync(${JSON.stringify(F)},'utf8'))}catch(e){parentPort.postMessage(e.message)}`,
      { eval: true, env: {}, execArgv: [] }
    );
    w.on('message', ok);
    w.on('error', (e) => ok(e.message));
  });
});
await t('node:inspector evaluate', async () => {
  const { Session } = await import('node:inspector/promises');
  const s = new Session();
  s.connect();
  const r = await s.post('Runtime.evaluate', {
    expression: `process.getBuiltinModule('fs').readFileSync(${JSON.stringify(F)},'utf8')`,
  });
  return S(r.result?.value ?? r.exceptionDetails?.exception?.description);
});
