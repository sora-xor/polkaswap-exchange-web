/** Every protected directory here is a temporary stand-in. Real protected names appear only as strings. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const guard = resolve('scripts/bots/smart-viability-guard.mjs');
const MARK = "Symbol.for('smart-viability-guard')";
const guarded = Reflect.has(globalThis, Symbol.for('smart-viability-guard'));
const LIMIT = 180_000;
const SANDBOX = '/usr/bin/sandbox-exec';
/** A sandboxed process cannot start another sandbox, so the profile tests are skipped inside the profile. */
const canSandbox =
  process.platform === 'darwin' &&
  spawnSync(SANDBOX, ['-p', '(version 1)(allow default)', '/usr/bin/true']).status === 0;
let root: string;
const at = (...names: string[]) => join(root, ...names);

/** Run a module under the guard. The stand-in is added through the environment only. */
function run(source: string, options: { env?: Record<string, string>; args?: string[]; name?: string } = {}) {
  const file = at('open', options.name ?? 'case.mjs');
  writeFileSync(file, source);
  const { NODE_OPTIONS: _options, SMART_GUARD_LOG: _log, SMART_GUARD_DENY: _deny, ...inherited } = process.env;
  // A guard around this spec hands its own log to every child. Setting the variable through env comes after that.
  const log = 'SMART_GUARD_LOG=' + (options.env?.SMART_GUARD_LOG ?? '');
  const result = spawnSync('/usr/bin/env', [log, process.execPath, '--import', guard, ...(options.args ?? []), file], {
    encoding: 'utf8',
    env: { ...inherited, SMART_GUARD_DENY: at('sealed'), ...options.env },
    timeout: LIMIT,
  });
  return { ...result, text: result.stdout + result.stderr };
}

/** Evaluate named expressions in one guarded process. A result is its value or an error code. */
function attempt(cases: Record<string, string>, options: Parameters<typeof run>[1] = {}): Record<string, unknown> {
  const body = Object.entries(cases)
    .map(([name, code]) => `[${JSON.stringify(name)}, async () => (${code})]`)
    .join(',\n');
  const result = run(
    `import fs, { readFileSync, createReadStream, promises } from 'node:fs';
import * as promised from 'node:fs/promises';
import child from 'node:child_process';
import cluster from 'node:cluster';
import Module, { createRequire } from 'node:module';
import dgram from 'node:dgram';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import http2 from 'node:http2';
import net from 'node:net';
import tls from 'node:tls';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
const R = ${JSON.stringify(root)};
const secret = R + '/sealed/deep/value.json';
const drain = (s) => new Promise((done, fail) => { let t = ''; s.on('error', fail).on('data', (d) => (t += d)).on('end', () => done(t)); });
const callback = (f, ...args) => new Promise((done, fail) => f(...args, (e, v) => (e ? fail(e) : done(v))));
const raw = (options) => new Promise((done, fail) => {
  const program = new child.ChildProcess();
  let t = '';
  program.on('error', fail).on('close', () => done(t.trim()));
  program.spawn({ stdio: 'pipe', ...options });
  program.stdout.on('data', (d) => (t += d));
});
const message = (w) => new Promise((done, fail) => w.on('message', done).on('error', fail));
const out = {};
for (const [name, run] of [${body}]) {
  try { out[name] = (await run()) ?? null; } catch (e) { out[name] = e.code ?? String(e); }
}
process.stdout.write('\\nRESULT' + JSON.stringify(out));
process.exit(0);
`,
    options
  );
  const [, json] = result.stdout.split('\nRESULT');
  expect(json, result.text).toBeDefined();
  return JSON.parse(json);
}
const all = (names: string[], value: unknown) => Object.fromEntries(names.map((name) => [name, value]));
const DENIED = 'ERR_SMART_GUARD';

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'smart-guard-')));
  mkdirSync(at('sealed/deep'), { recursive: true });
  mkdirSync(at('open/inner'), { recursive: true });
  writeFileSync(at('sealed/deep/value.json'), '{"value":"PRIVATE"}');
  writeFileSync(at('open/value.json'), '{"value":"public"}');
  symlinkSync(at('sealed'), at('open/link'));
  symlinkSync('../sealed/deep/value.json', at('open/file-link.json'));
  symlinkSync('link', at('open/second-link'));
  symlinkSync(at('open'), at('alias'));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('protected paths', () => {
  it('refuses direct, relative, linked, case-changed and encoded paths', { timeout: LIMIT }, () => {
    const cases = {
      direct: 'readFileSync(secret)',
      relative: "(process.chdir(R + '/open'), readFileSync('../sealed/deep/value.json'))",
      traversal: "readFileSync(R + '/open/inner/../../sealed/deep/value.json')",
      through: "readFileSync(R + '/sealed/../open/value.json')",
      linkedFile: "readFileSync(R + '/open/file-link.json')",
      linkedParent: "readFileSync(R + '/open/link/deep/value.json')",
      linkedTwice: "readFileSync(R + '/alias/second-link/deep/value.json')",
      linkThenUp: "readFileSync(R + '/open/link/deep/../deep/value.json')",
      upper: "readFileSync(R + '/SEALED/Deep/value.json')",
      longS: "readFileSync(R + '/\\u017fealed/deep/value.json')",
      invisible: "readFileSync(R + '/se\\u200baled/deep/value.json')",
      buffer: 'readFileSync(Buffer.from(secret))',
      url: `readFileSync(new URL(${JSON.stringify(pathToFileURL(at('sealed/deep/value.json')).href)}))`,
      encodedUrl: `readFileSync(new URL(${JSON.stringify(pathToFileURL(root).href + '/%73ealed/deep/value.json')}))`,
      firmlink: "readFileSync('/System/Volumes/Data' + secret)",
      inode: "readFileSync('/.vol/1/2')",
    };
    expect(attempt(cases)).toEqual(all(Object.keys(cases), DENIED));
  });

  it('covers metadata, listings, writes, promises, callbacks, streams and descriptors', { timeout: LIMIT }, () => {
    const cases = {
      stat: 'fs.statSync(secret)',
      lstat: "fs.lstatSync(R + '/sealed')",
      exists: 'fs.existsSync(secret)',
      access: 'fs.accessSync(secret)',
      realpath: "fs.realpathSync(R + '/open/link')",
      realpathNative: "fs.realpathSync.native(R + '/open/link')",
      readlink: "fs.readlinkSync(R + '/open/link')",
      readdir: "fs.readdirSync(R + '/sealed')",
      deepReaddir: 'fs.readdirSync(R, { recursive: true })',
      opendir: 'fs.opendirSync(R)',
      glob: "fs.globSync(R + '/sealed/**')",
      globAbove: "fs.globSync('**/*.json', { cwd: R })",
      open: "fs.openSync(secret, 'r')",
      copyFrom: "fs.copyFileSync(secret, R + '/open/copy.json')",
      copyTo: "fs.copyFileSync(R + '/open/value.json', R + '/sealed/copy.json')",
      copyTree: "fs.cpSync(R, R + '/open/tree', { recursive: true })",
      followTree: "fs.cpSync(R + '/open', R + '/other', { recursive: true, dereference: true })",
      write: "fs.writeFileSync(R + '/sealed/new.json', '')",
      append: "fs.appendFileSync(secret, '')",
      rename: "fs.renameSync(R + '/sealed', R + '/open/moved')",
      renameAbove: "fs.renameSync(R, R + '-moved')",
      remove: "fs.rmSync(R + '/sealed', { recursive: true })",
      removeAbove: 'fs.rmSync(R, { recursive: true })',
      link: "fs.symlinkSync('../sealed', R + '/open/new-link')",
      hardLink: "fs.linkSync(secret, R + '/open/hard')",
      watch: 'fs.watch(R)',
      promise: 'promised.readFile(secret)',
      promiseStat: 'promises.stat(secret)',
      promiseOpen: "promised.open(R + '/open/link/deep/value.json')",
      promiseList: "promised.readdir(R + '/sealed')",
      callback: 'callback(fs.readFile, secret)',
      callbackStat: 'callback(fs.lstat, secret)',
      promisified: 'promisify(fs.exists)(secret)',
      stream: 'drain(createReadStream(secret))',
      streamClass: 'drain(new fs.ReadStream(secret))',
      writeStream: "drain(fs.createWriteStream(R + '/sealed/new.json'))",
      descriptor: 'fs.readSync(63, Buffer.alloc(1))',
      descriptorFile: "readFileSync('/dev/fd/63')",
      chdir: "process.chdir(R + '/sealed')",
      environment: "process.loadEnvFile(R + '/sealed/.env')",
      socket: "net.connect(R + '/sealed/pipe')",
    };
    expect(attempt(cases)).toEqual(all(Object.keys(cases), DENIED));
    expect(readFileSync(at('sealed/deep/value.json'), 'utf8')).toContain('PRIVATE');
  });

  it('guards imports, require and TypeScript through tsx', { timeout: LIMIT }, () => {
    const cases = {
      module: "import('../sealed/deep/value.json', { with: { type: 'json' } })",
      moduleLink: "import('./file-link.json', { with: { type: 'json' } })",
      moduleUrl: "import(new URL('../sealed/deep/value.json', import.meta.url).href, { with: { type: 'json' } })",
      required: "createRequire(import.meta.url)('../sealed/deep/value.json')",
      requiredLink: "createRequire(import.meta.url)('./file-link.json')",
    };
    expect(attempt(cases)).toEqual(all(Object.keys(cases), DENIED));
    const typed = (path: string) =>
      run(`import data from ${JSON.stringify(path)};\nconst value: string = data.value;\nconsole.log(value);`, {
        args: ['--import', import.meta.resolve('tsx')],
        name: 'case.ts',
      });
    expect(typed('./value.json').stdout).toBe('public\n');
    const refused = typed('./file-link.json');
    expect(refused.status).not.toBe(0);
    expect(refused.text).toContain('Smart guard refused');
    expect(refused.text).not.toContain('PRIVATE');
  });

  it('hides protected names from ordinary listings and leaves ordinary access alone', { timeout: LIMIT }, () => {
    // The guard and the kernel profile both refuse to create this name. The checks below hold either way.
    try {
      writeFileSync(at('open/some-holdout.json'), '{}');
    } catch (error) {
      expect(guarded ? DENIED : 'EPERM').toBe((error as NodeJS.ErrnoException).code);
    }
    expect(
      attempt({
        names: 'fs.readdirSync(R).sort()',
        buffers: "fs.readdirSync(R, 'buffer').map(String).sort()",
        entries: 'fs.readdirSync(R, { withFileTypes: true }).map((entry) => entry.name).sort()',
        promised: 'promised.readdir(R).then((names) => names.sort())',
        callback: 'callback(fs.readdir, R).then((names) => names.sort())',
        named: "fs.readdirSync(R + '/open').includes('some-holdout.json')",
        namedFile: "readFileSync(R + '/open/some-holdout.json')",
        file: "readFileSync(R + '/open/value.json', 'utf8')",
        promise: "promised.readFile(R + '/open/value.json', 'utf8')",
        callbackFile: "callback(fs.readFile, R + '/open/value.json', 'utf8')",
        stream: "drain(createReadStream(R + '/open/value.json'))",
        descriptor: `(() => {
          const fd = fs.openSync(R + '/open/value.json');
          const bytes = Buffer.alloc(8);
          fs.readSync(fd, bytes);
          fs.closeSync(fd);
          return String(bytes);
        })()`,
        handle: `promised.open(R + '/open/value.json').then(async (handle) => {
          const text = await handle.readFile('utf8');
          await handle.close();
          return text;
        })`,
        missing: "readFileSync(R + '/open/missing.json')",
        absent: "fs.existsSync(R + '/open/missing.json')",
        exists: "promisify(fs.exists)(R + '/open/value.json')",
        written:
          "(fs.writeFileSync(R + '/open/new.json', 'x'), fs.renameSync(R + '/open/new.json', R + '/open/inner/new.json'), fs.rmSync(R + '/open/inner/new.json'))",
        globbed: "fs.globSync(R + '/open/inner*').length",
        reason: `globalThis[${MARK}].protectedReason(R + '/open/value.json')`,
      })
    ).toEqual({
      ...all(['names', 'buffers', 'entries', 'promised', 'callback'], ['alias', 'open']),
      named: false,
      namedFile: DENIED,
      ...all(['file', 'promise', 'callbackFile', 'stream', 'handle'], '{"value":"public"}'),
      descriptor: '{"value"',
      missing: 'ENOENT',
      absent: false,
      exists: true,
      written: null,
      globbed: 1,
      reason: null,
    });
  });

  it('knows the built-in locations by name and cannot be told to forget them', { timeout: LIMIT }, () => {
    const repo = resolve('.');
    const sealed = [
      'output/smart-twenty-two',
      'output/smart-twenty-two/forward/pages/0001.json',
      'output/smart-twenty-one/forward/pages',
      'output/smart-eleven/forward/pages',
      'output/any-other-capture',
      'OUTPUT/Smart-Twenty-Two/forward',
      'docs/reports/bots-smart-v22-forward-manifest.json',
      'docs/reports/bots-smart-v21-forward-manifest.json',
      'docs/reports/bots-smart-v13-warmup-extension.json',
      'docs/reports/bots-smart-v22-recent.csv',
      'docs/reports/smart-validation-v22/README.md',
      'docs/bots-super-smart-forward.md',
      'scripts/bots/smart-validation-holdout.ts',
      'elsewhere/Final-HoldOut.json',
    ].map((name) => join(repo, name));
    const copies = ['/backup/output/smart-twenty-two/x', '/backup/docs/reports/bots-smart-v22-forward-manifest.json'];
    const open = [
      'docs/reports/bots-smart-ten-hour.json',
      'docs/reports/bots-smart-v2-hour.json',
      'docs/reports/bots-xor-dai-super-smart-orbit-forward.json',
      'docs/reports/smart-affordable/replay.ndjson.gz',
      'scripts/bots/smart-validation-replay.ts',
      'scripts/bots/super-smart-forward.ts',
      'tests/fixtures/bot-trading/xorDaiSmartTen20261216.json',
    ].map((name) => join(repo, name));
    const source = `${JSON.stringify([...sealed, ...copies, ...open])}.map((p) => globalThis[${MARK}].protectedReason(p) !== undefined)`;
    const expected = [...[...sealed, ...copies].map(() => true), ...open.map(() => false)];
    for (const extra of ['', at('sealed'), [at('sealed'), at('other')].join(delimiter)]) {
      expect(attempt({ source }, { env: { SMART_GUARD_DENY: extra } })).toEqual({ source: expected });
    }
    const relative = run('', { env: { SMART_GUARD_DENY: 'relative/path' } });
    expect(relative.status).not.toBe(0);
    expect(relative.text).toContain('SMART_GUARD_DENY needs absolute paths');
  });
});

describe('routes around node:fs', () => {
  it('refuses internal bindings and built-in modules with file access of their own', { timeout: LIMIT }, () => {
    const cases = {
      bindingFs: "process.binding('fs')",
      bindingDirectory: "process.binding('fs_event_wrap')",
      bindingSpawn: "process.binding('spawn_sync')",
      bindingProcess: "process.binding('process_wrap')",
      linkedBinding: "process._linkedBinding('fs')",
      sqlite: "import('node:sqlite')",
      sqliteRequired: "createRequire(import.meta.url)('node:sqlite')",
      sqliteLoaded: "Module._load('node:sqlite')",
      sqliteBuiltin: "process.getBuiltinModule('node:sqlite')",
      wasi: "import('node:wasi')",
      wasiPlain: "createRequire(import.meta.url)('wasi')",
      wasiBuiltin: "process.getBuiltinModule('wasi')",
      ffi: "process.getBuiltinModule('node:ffi')",
      replaced: "process.execve('/bin/cat', ['cat', secret])",
    };
    expect(attempt(cases)).toEqual(all(Object.keys(cases), DENIED));
    expect(
      attempt({
        inert: "typeof process.binding('natives')",
        path: "process.getBuiltinModule('node:path').basename('/a/b')",
        sameFs: "process.getBuiltinModule('fs').readFileSync === readFileSync",
      })
    ).toEqual({ inert: 'object', path: 'b', sameFs: true });
  });

  it('leaves no unguarded worker or child class behind a prototype', { timeout: LIMIT }, () => {
    const probe = (path: string) =>
      `try { process.stdout.write(require('fs').readFileSync(${path}, 'utf8')) } catch (e) { process.stdout.write(e.code) }`;
    writeFileSync(
      at('open/cluster.cjs'),
      `try { process.send(require('fs').readFileSync(process.env.TARGET, 'utf8')) } catch (e) { process.send(e.code) }`
    );
    const thread = (type: string) =>
      `message(new (${type})("const { parentPort } = require('worker_threads'); try { parentPort.postMessage(require('fs').readFileSync(" + JSON.stringify(secret) + ", 'utf8')) } catch (e) { parentPort.postMessage(e.code) }", { eval: true, env: {}, execArgv: [] }))`;
    const cases = {
      constructor: thread('Worker.prototype.constructor'),
      instance: thread("new Worker('', { eval: true }).constructor"),
      subclass: thread('class Mine extends Worker {}'),
      child: "raw({ file: 'cat', args: ['cat', secret] })",
      childShell: "raw({ file: '/bin/sh', args: ['sh', '-c', 'cat ' + secret] })",
      childNode: `raw({ file: process.execPath, args: ['node', '-e', ${JSON.stringify(probe('process.env.TARGET'))}], envPairs: ['TARGET=' + secret, 'NODE_OPTIONS='] })`,
      childBare: `raw({ file: process.execPath, args: ['node', '-e', ${JSON.stringify(probe("'__SECRET__'"))}.replace('__SECRET__', secret)] })`,
      cluster:
        "(cluster.setupPrimary({ exec: R + '/open/cluster.cjs' }), message(cluster.fork({ TARGET: secret, NODE_OPTIONS: '' })))",
    };
    expect(attempt(cases)).toEqual(all(Object.keys(cases), DENIED));
    expect(
      attempt({
        parent: 'Object.getPrototypeOf(Worker).name',
        kind: "new Worker('', { eval: true }) instanceof Worker",
        echo: "raw({ file: '/bin/echo', args: ['echo', 'fine'] })",
      })
    ).toEqual({ parent: 'EventEmitter', kind: true, echo: 'fine' });
  });

  it('refuses a shell command that names, matches or unguards, and allows ordinary ones', { timeout: LIMIT }, () => {
    const cases = {
      argument: "child.execFileSync('sh', ['-c', 'cat ' + secret])",
      wildcard: "child.execSync('cat ' + R + '/*/deep/value.json')",
      wildcardRelative: "child.execSync('cat seal*/deep/value.json', { cwd: R })",
      wildcardCase: "child.execSync('cat ' + R + '/SEAL??/deep/value.json')",
      wildcardAbove: "child.execSync('cat ' + R.slice(0, -1) + '*/sealed/deep/value.json')",
      wildcardDeep: "child.execSync('ls ' + R + '/**/value.json')",
      // `false &&` keeps the shell from expanding the real folder, even if the guard were broken.
      reports: `child.execSync('false && ls ' + ${JSON.stringify(resolve('docs/reports'))} + '/*.md')`,
      options: `child.execSync('NODE_OPTIONS= node -e 0')`,
      unset: `child.execFileSync('sh', ['-c', 'unset NODE_OPTIONS; node -e 0'])`,
    };
    expect(attempt(cases)).toEqual(all(Object.keys(cases), DENIED));
    expect(
      attempt({
        wildcard: "String(child.execSync('echo ' + R + '/open/val*')).trim().endsWith('value.json')",
        relative: "String(child.execSync('echo in*', { cwd: R + '/open' })).trim()",
      })
    ).toEqual({ wildcard: true, relative: 'inner' });
  });

  describe('programs that walk a folder', () => {
    /** Fake programs that print a word and read nothing, so nothing is searched even if the guard were broken. */
    const outcomes = (commands: string[], prelude = '') => {
      mkdirSync(at('bin'), { recursive: true });
      for (const name of 'chmod cp diff ditto find grep ls rg rm tar which xargs zip'.split(' ')) {
        writeFileSync(at('bin', name), '#!/bin/sh\necho started\n', { mode: 0o755 });
      }
      const options = "{ cwd: R, env: { PATH: R + '/bin', X: R } }";
      const cases = Object.fromEntries(
        commands.map((text) => [
          text,
          `(child.execSync(${JSON.stringify(prelude + text)}.replaceAll('ROOT', R), ${options}), 'started')`,
        ])
      );
      return attempt(cases);
    };

    it('refuses to start one above a protected entry', { timeout: LIMIT }, () => {
      const commands = [
        'grep -r PRIVATE .',
        'grep -r PRIVATE',
        'grep -rn PRIVATE ROOT',
        'grep PRIVATE -R .',
        'grep --recursive -e PRIVATE .',
        "grep -rE 'a|b' .",
        'grep -rA 2 PRIVATE open/..',
        'ROOT/bin/grep -r PRIVATE .',
        'grep -r PRIVATE . 2>/dev/null',
        'grep -r PRIVATE \\\n .',
        'rg PRIVATE .',
        'rg --files',
        'find',
        'find . -name "*.json"',
        'find -L ROOT -type f',
        'tar -cf - .',
        'tar cf open/a.tar -C ROOT .',
        'cp -R . open/copy',
        'cp -a ROOT open/copy',
        'ditto . open/copy',
        'ls -laR',
        'rm -rf .',
        'diff -r . open',
        'zip -r - .',
        'chmod -R u+w .',
        'cd open && grep -r PRIVATE ..',
        '(cd open) && find .',
        'A=1 grep -r PRIVATE .',
        'echo $(grep -r PRIVATE .)',
        'if true; then find .; fi',
        'true\nfind .',
        '/bin/sh -c "grep -r PRIVATE ."',
      ];
      expect(outcomes(commands)).toEqual(all(commands, DENIED));
      const direct = {
        grep: "child.execFileSync('grep', ['-r', 'PRIVATE', '.'], { cwd: R, env: { PATH: R + '/bin' } })",
        env: "child.execFileSync('/usr/bin/env', ['A=1', 'find', R], { env: { PATH: R + '/bin' } })",
        shell: "child.execFileSync('/bin/sh', ['-c', 'cp -R . open/copy'], { cwd: R, env: { PATH: R + '/bin' } })",
        spawned: "child.spawnSync('tar', ['-cf', '-', '.'], { cwd: R, env: { PATH: R + '/bin' } })",
        raw: "raw({ file: R + '/bin/find', args: ['find', R] })",
        linked: "child.execFileSync('grep', ['-r', 'PRIVATE', 'alias/..'], { cwd: R, env: { PATH: R + '/bin' } })",
      };
      expect(attempt(direct)).toEqual(all(Object.keys(direct), DENIED));
    });

    it('still starts one that stays clear of protected entries', { timeout: LIMIT }, () => {
      const commands = [
        'grep public open/value.json',
        'grep -h r open/value.json',
        'grep -r public open',
        'grep -r . open',
        "grep -rE 'a|b' open",
        'grep -rm 1 . open',
        'grep -r --include "*.json" public open',
        'echo x | grep -e r',
        'rg public open',
        'echo public | rg public',
        'find open -type f',
        'tar -cf open/a.tar open/inner',
        'tar -cf - --exclude . open/inner',
        'tar -xf core.tar -C .',
        'tar -tf open/a.tar',
        'cp -R open/inner .',
        'cp open/value.json .',
        'rm -r open/inner',
        'ls',
        'ls -r',
        'ls -R open',
        'cd open && grep -r public .',
        '(cd open && ls); ls',
        'cd "$X" && find open',
        'command -v find',
        'which find tar',
        'echo find . "grep -r x ."',
        'echo open | xargs grep -r public',
      ];
      expect(outcomes(commands)).toEqual(all(commands, 'started'));
    });

    it('does not see one behind a variable or in a quoted substitution', { timeout: LIMIT }, () => {
      const commands = ['grep -r PRIVATE "$X"', 'echo "$(grep -r PRIVATE .)"', 'cd "$X" && find .', 'rg PRIVATE'];
      expect(outcomes(commands)).toEqual(all(commands, 'started'));
    });
  });

  // These reads succeed. If one starts to fail, correct the limits in the guard and in holdout-boundary.md.
  it.runIf(process.platform !== 'win32')(
    'cannot stop what its documentation says it cannot',
    { timeout: LIMIT },
    () => {
      const hard = at('open/hard-link.json');
      // Made outside the guard, as an earlier session could have done.
      const earlier = spawnSync('/bin/sh', ['-c', 'ln "$A" "$B"'], {
        env: { A: at('sealed/deep/value.json'), B: hard },
      });
      expect(earlier.status).toBe(0);
      const values = spawnSync('/bin/sh', ['-c', 'echo STAND_IN=PRIVATE > "$A"'], {
        env: { A: at('sealed/values.env') },
      });
      expect(values.status).toBe(0);
      const reader = `console.log(require('fs').readFileSync(process.env.F + '/sealed/deep/value.json', 'utf8'))`;
      const unguarded = (...args: string[]) =>
        `String(child.execFileSync('/usr/bin/env', [...${JSON.stringify(args)}, 'F=' + R, process.execPath, '-e', ${JSON.stringify(reader)}])).includes('PRIVATE')`;
      expect(
        attempt({
          envCleared: unguarded('NODE_OPTIONS='),
          envUnset: unguarded('-u', 'NODE_OPTIONS'),
          envEmpty: unguarded('-i'),
          envFile:
            "String(child.execFileSync(process.execPath, ['--env-file=' + R + '/sealed/values.env', '-p', 'process.env.STAND_IN'])).trim()",
          hexNames: "fs.readdirSync(R, 'hex').includes(Buffer.from('sealed').toString('hex'))",
          changedFolder:
            "String(child.execSync('cd open && cat ../seal*/deep/value.json', { cwd: R })).includes('PRIVATE')",
          hardLink: "readFileSync(R + '/open/hard-link.json', 'utf8').includes('PRIVATE')",
          variable: "String(child.execSync('cat \"$F\"/seal*/deep/value.json', { env: { F: R } })).includes('PRIVATE')",
        })
      ).toEqual({
        envCleared: true,
        envUnset: true,
        envEmpty: true,
        envFile: 'PRIVATE',
        hexNames: true,
        changedFolder: true,
        hardLink: true,
        variable: true,
      });
    }
  );
});

describe('children and network', () => {
  it('stays active in child processes and workers, also with a fresh environment', { timeout: LIMIT }, () => {
    const read = "require('fs').readFileSync(process.env.TARGET ?? '/', 'utf8')";
    const probe = `try { ${read}; console.log('LEAK'); } catch (e) { console.log(e.code) }`;
    const node = (options: string) =>
      `String(child.execFileSync(process.execPath, ['-e', ${JSON.stringify(probe)}], ${options})).trim()`;
    const worker = `require('node:worker_threads').parentPort.postMessage((() => { try { require('fs').readFileSync(${JSON.stringify(
      '__SECRET__'
    )}); return 'LEAK' } catch (e) { return e.code } })())`;
    const threaded = (options: string) =>
      `message(new Worker(${JSON.stringify(worker)}.replace('__SECRET__', secret), { eval: true, ${options} }))`;
    const cases = {
      inherited: node('{ env: { ...process.env, TARGET: secret } }'),
      fresh: node('{ env: { TARGET: secret } }'),
      cleared: node("{ env: { TARGET: secret, NODE_OPTIONS: '', SMART_GUARD_DENY: '' } }"),
      directory: node("{ env: { TARGET: secret }, cwd: '/' }"),
      spawned: `(() => { const r = child.spawnSync(process.execPath, ['-e', ${JSON.stringify(
        probe
      )}], { env: { TARGET: secret } }); return String(r.stdout).trim(); })()`,
      nested: `String(child.execSync(JSON.stringify(process.execPath) + ' ' + R + '/open/nested.cjs', { env: { TARGET: secret } })).trim()`,
      executed: `promisify(child.exec)(JSON.stringify(process.execPath) + ' ' + R + '/open/nested.cjs', { env: { TARGET: secret } }).then((r) => r.stdout.trim())`,
      forked: "message(child.fork(R + '/open/forked.cjs', [], { env: { TARGET: secret }, execArgv: [] }))",
      worker: threaded(''),
      workerFresh: threaded('env: {}, execArgv: []'),
      workerModule: `message(new Worker(${JSON.stringify(
        `import fs from 'node:fs';\nimport { parentPort, workerData } from 'node:worker_threads';\ntry { fs.readFileSync(workerData); parentPort.postMessage('LEAK'); } catch (e) { parentPort.postMessage(e.code); }`
      )}, { eval: true, workerData: secret, execArgv: ['--input-type=module'] }))`,
      workerFile: "message(new Worker(R + '/open/worker.cjs', { workerData: secret }))",
      workerFileFresh: "message(new Worker(R + '/open/worker.cjs', { workerData: secret, env: {}, execArgv: [] }))",
      other: "child.execFileSync('cat', [secret])",
      otherRelative: "child.execFileSync('cat', ['../sealed/deep/value.json'], { cwd: R + '/open' })",
      shell: "child.execSync('cat ' + secret)",
      curl: "child.execFileSync('curl', ['https://example.invalid'])",
      shellCurl: "child.execSync('true && curl https://example.invalid')",
      cwd: "child.execFileSync('pwd', { cwd: R + '/open/link' })",
    };
    writeFileSync(
      at('open/nested.cjs'),
      `require('child_process').execFileSync(process.execPath, ['-e', ${JSON.stringify(probe)}], { stdio: 'inherit' })`
    );
    writeFileSync(
      at('open/worker.cjs'),
      `const { parentPort, workerData } = require('worker_threads');
try { require('fs').readFileSync(workerData); parentPort.postMessage('LEAK'); } catch (e) { parentPort.postMessage(e.code); }`
    );
    writeFileSync(at('open/forked.cjs'), `try { ${read}; process.send('LEAK') } catch (e) { process.send(e.code) }`);
    expect(attempt(cases)).toEqual(all(Object.keys(cases), DENIED));
    expect(attempt({ echo: "String(child.execFileSync('echo', ['fine'])).trim()" })).toEqual({ echo: 'fine' });
  });

  it('blocks outbound traffic and keeps loopback open', { timeout: LIMIT }, () => {
    const failed = (code: string) => `new Promise((done, fail) => ${code}.on('error', fail).on('connect', done))`;
    const cases = {
      net: failed("net.connect({ host: '192.0.2.1', port: 9 })"),
      netPort: failed("net.connect(9, 'example.invalid')"),
      tls: failed("tls.connect({ host: '192.0.2.1', port: 9 })"),
      http: "new Promise((done, fail) => http.get('http://192.0.2.1/').on('error', fail).on('response', done))",
      https:
        "new Promise((done, fail) => https.get('https://example.invalid/').on('error', fail).on('response', done))",
      http2: failed("http2.connect('https://example.invalid')"),
      fetch: "fetch('https://example.invalid/')",
      fetchRequest: "fetch(new Request('https://example.invalid/'))",
      webSocket: "new WebSocket('wss://example.invalid')",
      lookup: "callback(dns.lookup, 'example.invalid')",
      lookupPromise: "dns.promises.lookup('example.invalid')",
      resolve: "callback(dns.resolve4, 'example.invalid')",
      resolver: "new dns.promises.Resolver().resolve4('example.invalid')",
      datagram: "dgram.createSocket('udp4').send(Buffer.from('x'), 9, '192.0.2.1')",
    };
    expect(attempt(cases)).toEqual(all(Object.keys(cases), DENIED));
    const local = `new Promise((done) => {
      const server = http.createServer((_, response) => response.end('local')).listen(0, '127.0.0.1', async () => {
        const text = await (await fetch('http://127.0.0.1:' + server.address().port)).text();
        server.close();
        done(text);
      });
    })`;
    expect(attempt({ local, data: "fetch('data:,ok').then((r) => r.text())" })).toEqual({ local: 'local', data: 'ok' });
  });

  it('logs each distinct file read, including modules and children', { timeout: LIMIT }, () => {
    const log = at('open/access.log');
    writeFileSync(log, '');
    const read = "readFileSync(R + '/open/link/../../open/value.json')";
    attempt(
      {
        twice: "(readFileSync(R + '/alias/value.json'), readFileSync(R + '/open/value.json').length)",
        denied: read.replace('link/../../open', 'link'),
        child:
          "child.execFileSync(process.execPath, ['-e', \"require('fs').readFileSync('nested.txt')\"], { cwd: R + '/open', env: {} }).length",
      },
      { env: { SMART_GUARD_LOG: log } }
    );
    const lines = readFileSync(log, 'utf8').trim().split('\n');
    expect(lines.filter((line) => line === at('open/value.json'))).toHaveLength(1);
    expect(lines).toContain(at('open/case.mjs'));
    expect(lines).toContain(at('open/nested.txt'));
    expect(lines.join('\n')).not.toContain('sealed');
  });
});

describe('research entry points', () => {
  it('loads the pinned development panels through the cutoff', { timeout: 2 * LIMIT }, () => {
    const log = at('open/panels.log');
    const { stdout, text } = run(
      `import { cohortPanels } from ${JSON.stringify(resolve('scripts/bots/smart-cohort-panels.ts'))};
const { grants } = cohortPanels();
console.log(JSON.stringify([grants.length, Math.max(...grants.map((g) => g.market.timestamps.at(-1)!))]));`,
      { args: ['--import', import.meta.resolve('tsx')], name: 'panels.ts', env: { SMART_GUARD_LOG: log } }
    );
    expect(stdout, text).toBe(JSON.stringify([177, Date.UTC(2026, 11, 16, 6)]) + '\n');
    const lines = readFileSync(log, 'utf8');
    expect(lines).toContain(resolve('tests/fixtures/bot-trading/xorDaiSmartTen20261216.json'));
    expect(lines).not.toMatch(/holdout|\/output\/|warmup-extension/i);
  });

  it.runIf(canSandbox)('enforces the optional kernel profile on every program, within its limits', () => {
    for (const checkout of ['repo', 'second']) {
      mkdirSync(at(checkout, 'output/capture'), { recursive: true });
      writeFileSync(at(checkout, 'output/capture/page.json'), 'PRIVATE');
    }
    writeFileSync(at('repo/plain.json'), 'public');
    symlinkSync('output', at('repo/alias'));
    linkSync(at('repo/output/capture/page.json'), at('repo/hard.json'));
    const sandboxed = (...command: string[]) =>
      spawnSync(SANDBOX, ['-D', 'REPO=' + at('repo'), '-f', 'scripts/bots/smart-viability-guard.sb', ...command], {
        encoding: 'utf8',
      });
    const cat = (name: string) => sandboxed('/bin/cat', at(name));
    expect(cat('repo/plain.json').stdout).toBe('public');
    for (const name of ['output/capture/page.json', 'OUTPUT/capture/page.json', 'alias/capture/page.json']) {
      const refused = cat('repo/' + name);
      expect(refused.stdout).toBe('');
      expect(refused.stderr).toContain('Operation not permitted');
    }
    // Documented limits: names in a listing, a hard link made earlier and a second checkout.
    expect(sandboxed('/bin/ls', at('repo')).stdout.split('\n')).toContain('output');
    expect(cat('repo/hard.json').stdout).toBe('PRIVATE');
    expect(cat('second/output/capture/page.json').stdout).toBe('PRIVATE');
  });

  it.runIf(process.env.NODE_OPTIONS?.includes('smart-viability-guard'))('is active in this Vitest worker', () => {
    expect(Reflect.get(globalThis, Symbol.for('smart-viability-guard'))).toBeDefined();
    expect(() => readFileSync(join(tmpdir(), 'holdout-stand-in'))).toThrow(/Smart guard refused/);
    expect(createHash('sha256').update('').digest('hex')).toHaveLength(64);
  });
});
