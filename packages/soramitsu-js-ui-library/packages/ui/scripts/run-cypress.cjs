const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawnSync } = require('node:child_process')

// The synchronous dispatcher owns no live browser while it waits between files.
const sleepBuffer = new Int32Array(new SharedArrayBuffer(4))

/** Measure a fresh Node startup before spending a browser connection window. */
function canStartBrowser(spawn = spawnSync) {
  const probe = spawn(process.execPath, ['-e', 'void 0'], { stdio: 'ignore', timeout: 250 })
  if (probe.error && probe.error.code !== 'ETIMEDOUT') {
    throw probe.error
  }

  return !probe.error && probe.status === 0
}

/**
 * Electron uses background workers even when its main process starts quickly.
 * Only the disposable probe runs with macOS background scheduling.
 */
function canScheduleElectron(spawn = spawnSync) {
  return (
    canStartBrowser(spawn) &&
    canStartBrowser((node, args, options) =>
      spawn('/usr/sbin/taskpolicy', ['-b', node, ...args], { ...options, timeout: 1_000, killSignal: 'SIGKILL' }),
    )
  )
}

/** A saturated host can starve Electron after the preceding file passed. Wait only before spawning. */
function waitForBrowserCapacity({
  ready = canScheduleElectron,
  cores = os.availableParallelism(),
  load = os.loadavg,
  now = () => performance.now(),
  sleep = (ms) => Atomics.wait(sleepBuffer, 0, 0, ms),
} = {}) {
  const deadline = now() + 30 * 60_000
  let stable = 0
  let waiting = false
  while (now() < deadline) {
    if (ready()) {
      stable += 1
      // Load can stay high after startup latency recovers. Require a longer healthy streak then.
      const [one, five] = load()
      const samples = one > 5 * cores || five > 6.25 * cores ? 8 : 3
      if (stable >= samples) return
    } else {
      stable = 0
      if (!waiting) {
        console.info('Waiting for macOS to have capacity for the next Cypress browser')
        waiting = true
      }
    }
    sleep(stable ? 500 : 5_000)
  }

  throw new Error('Browser startup remained blocked for 30 minutes. No Cypress process started for this file.')
}

/** Run each component spec in a fresh process so it never waits for the previous Electron tab. */
function runCypress(args, { cwd, env, launch, beforeBrowser }) {
  if (args[0] !== 'run' || !args.includes('--component')) {
    return launch(args, env)
  }

  // Cypress reads this before loading the project config. Keep assertion timeouts unchanged.
  const browserEnv = {
    ...env,
    CYPRESS_INTERNAL_BROWSER_CONNECT_TIMEOUT: env.CYPRESS_INTERNAL_BROWSER_CONNECT_TIMEOUT || '300000',
  }
  if (args.some((arg) => /^(?:-s|--spec)(?:=|$)/.test(arg))) {
    beforeBrowser?.()
    return launch(args, browserEnv)
  }

  const specs = fs.globSync('cypress/component/**/*.spec.cy.{js,jsx,ts,tsx}', { cwd }).sort()
  if (!specs.length) {
    throw new Error('No Cypress component specs found')
  }

  const config = args.some((arg) => /^(?:-c|--config)(?:=|$)/.test(arg)) ? [] : ['--config', 'retries=0']
  for (const spec of specs) {
    beforeBrowser?.()
    console.info(`[cypress] ${spec}`)
    const result = launch([...args, ...config, '--spec', spec], browserEnv)
    if (result.status !== 0 || result.signal) {
      return result
    }
  }

  return { status: 0 }
}

/** Use the configured Cypress cache or install the pinned binary in the workspace cache. */
function main() {
  const cwd = path.resolve(__dirname, '..')
  const cacheDir = path.resolve(process.env.CYPRESS_CACHE_FOLDER || path.join(cwd, '.cypress-cache'))
  const packagePath = require.resolve('cypress/package.json')
  const { bin, version } = require(packagePath)
  const cypressBin = path.resolve(path.dirname(packagePath), bin.cypress)
  const env = {
    ...process.env,
    CYPRESS_CACHE_FOLDER: cacheDir,
    CYPRESS_VERIFY_TIMEOUT: process.env.CYPRESS_VERIFY_TIMEOUT || '180000',
  }
  const binary =
    process.platform === 'darwin'
      ? 'Cypress.app/Contents/MacOS/Cypress'
      : process.platform === 'win32'
        ? 'Cypress/Cypress.exe'
        : 'Cypress/Cypress'

  if (process.platform === 'darwin' && !process.env.CYPRESS_CACHE_FOLDER && !env.CYPRESS_RUN_BINARY) {
    const installed = path.join(os.homedir(), 'Library', 'Caches', 'Cypress', version, binary)
    if (fs.existsSync(installed)) {
      env.CYPRESS_RUN_BINARY = installed
    }
  }

  /** Wait for the CLI to exit before admitting the next file and propagate spawn failures. */
  function launch(args, childEnv) {
    const result = spawnSync(process.execPath, [cypressBin, ...args], { cwd, env: childEnv, stdio: 'inherit' })
    if (result.error) {
      throw result.error
    }
    return result
  }

  if (!env.CYPRESS_RUN_BINARY && !fs.existsSync(path.join(cacheDir, version, binary))) {
    fs.mkdirSync(cacheDir, { recursive: true })
    const install = launch(['install'], env)
    if (install.status !== 0) {
      return install
    }
  }

  return runCypress(process.argv.slice(2), {
    cwd,
    env,
    launch,
    beforeBrowser: process.platform === 'darwin' ? waitForBrowserCapacity : undefined,
  })
}

if (require.main === module) {
  const { status, signal } = main()
  if (signal) {
    process.kill(process.pid, signal)
  }
  process.exitCode = status ?? 1
}

module.exports = { canScheduleElectron, canStartBrowser, runCypress, waitForBrowserCapacity }
