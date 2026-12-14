'use strict';
// One known-file family for every state-dir resolver after the state-only
// cleanup. The stored plugin state dir is proven "ours" by the surviving state
// files; every resolver must agree on the same family and on the stored-dir
// preference, or state splits between `herdr-gentle-shell` and the stored
// `herdr-gentle-agents` segment.

const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { pathToFileURL } = require('node:url');

const DIAGNOSTICS = require('../herdr-plugin/lib/gentle-diagnostics.js');
const TRACE = require('../lib/perf-trace.js');
const STATUS = require('../herdr-plugin/bin/gentle-status.js');

const STORED_SEGMENT = path.join('herdr', 'plugins', 'herdr-gentle-agents');
const ACTIVE_ID_SEGMENT = path.join('herdr', 'plugins', 'herdr-gentle-shell');
const REFRESH_FILE = 'gentle-status.refresh';

const RESOLVER_SOURCES = [
  'extensions/gentle-herdr-state.ts',
  'lib/perf-trace.js',
  'herdr-plugin/bin/gentle-status.js',
  'herdr-plugin/lib/gentle-diagnostics.js',
];

const KNOWN_FILES = [
  'gentle-status.pid',
  'gentle-interruptions.json',
  'installer-state',
];

function knownFileFamilyOf(relativePath) {
  const source = fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');
  const match = /(?:STATE_KNOWN_FILES|SIDEBAR_STATE_KNOWN_FILES)\s*=\s*\[([\s\S]*?)\]/.exec(source);
  assert.ok(match, `${relativePath} declares a known-file family`);
  return [...match[1].matchAll(/'([^']+)'|"([^"]+)"/g)].map((entry) => entry[1] ?? entry[2]);
}

const roots = [];
after(() => {
  for (const dir of roots) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
});

function track(dir) {
  roots.push(dir);
  return dir;
}

function sandbox(tag) {
  const root = track(fs.mkdtempSync(path.join(os.tmpdir(), `state-known-${tag}-`)));
  const xdg = path.join(root, 'xdg');
  const stored = path.join(xdg, STORED_SEGMENT);
  const activeId = path.join(xdg, ACTIVE_ID_SEGMENT);
  const injected = path.join(root, 'injected-shell');
  fs.mkdirSync(stored, { recursive: true });
  fs.mkdirSync(injected, { recursive: true });
  return {
    root,
    xdg,
    stored,
    activeId,
    injected,
    env: { XDG_STATE_HOME: xdg, HERDR_PLUGIN_STATE_DIR: injected },
  };
}

function touch(dir, name, body) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), body ?? 'placeholder\n');
}

const MANAGED_ENV = [
  'XDG_STATE_HOME',
  'HERDR_PLUGIN_STATE_DIR',
  'GENTLE_STATUS_STATE_DIR',
  'GENTLE_PI_AGENT_HOME',
  'PI_CODING_AGENT_DIR',
  'HERDR_ENV',
  'HERDR_SOCKET_PATH',
  'HERDR_PANE_ID',
];
const savedEnv = new Map(MANAGED_ENV.map((key) => [key, process.env[key]]));

function applyEnv(vars) {
  for (const key of MANAGED_ENV) {
    const value = Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : savedEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

after(() => {
  applyEnv({});
});

function dirOfTrace(env) {
  return path.dirname(TRACE.tracePath(env));
}

function daemonResolvedDir(env, candidates) {
  for (const dir of candidates) {
    try {
      fs.rmSync(path.join(dir, REFRESH_FILE), { force: true });
    } catch {}
  }
  applyEnv(env);
  try {
    assert.equal(STATUS.requestRefresh(), true, 'daemon refresh request writes to its resolved state dir');
  } finally {
    applyEnv({});
  }
  return candidates.filter((dir) => fs.existsSync(path.join(dir, REFRESH_FILE)));
}

function extensionSource() {
  return fs.readFileSync(path.resolve(__dirname, '../extensions/gentle-herdr-state.ts'), 'utf8');
}

async function extensionResolvedDir(env, candidates, waitMs = 1500) {
  for (const dir of candidates) {
    try {
      fs.rmSync(path.join(dir, REFRESH_FILE), { force: true });
    } catch {}
  }
  const sockPath = path.join(track(fs.mkdtempSync(path.join(os.tmpdir(), 'state-known-sock-'))), 'herdr.sock');
  const server = net.createServer((socket) => {
    socket.on('data', () => {
      try {
        socket.write('{}\n');
      } catch {}
    });
    socket.on('error', () => {});
  });
  await new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(sockPath, resolve);
  });
  if (typeof server.unref === 'function') server.unref();
  const copy = path.join(track(fs.mkdtempSync(path.join(os.tmpdir(), 'state-known-ext-'))), 'gentle-herdr-state.mjs');
  fs.writeFileSync(copy, extensionSource());
  applyEnv({
    ...env,
    HERDR_ENV: '1',
    HERDR_SOCKET_PATH: sockPath,
    HERDR_PANE_ID: 'known-files-pane',
  });
  try {
    const mod = await import(pathToFileURL(copy).href);
    const handlers = new Map();
    const pi = {
      on: (kind, fn) => {
        if (!handlers.has(kind)) handlers.set(kind, []);
        handlers.get(kind).push(fn);
      },
      events: { on: () => {}, emit: () => {} },
    };
    mod.default(pi);
    const cwd = track(fs.mkdtempSync(path.join(os.tmpdir(), 'state-known-repo-')));
    const sessionFile = path.join(cwd, 'session.json');
    fs.writeFileSync(sessionFile, '{}\n');
    const ctx = {
      mode: 'tui',
      cwd,
      sessionManager: { getSessionId: () => 'known-files-session', getSessionFile: () => sessionFile, getEntries: () => [] },
      isIdle: () => true,
      hasUI: false,
    };
    for (const fn of handlers.get('session_start') ?? []) fn({}, ctx);
    for (const fn of handlers.get('agent_settled') ?? []) fn({}, ctx);
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline && !candidates.some((dir) => fs.existsSync(path.join(dir, REFRESH_FILE)))) {
      await new Promise((r) => setTimeout(r, 50));
    }
  } finally {
    applyEnv({});
    server.close();
  }
  return candidates.filter((dir) => fs.existsSync(path.join(dir, REFRESH_FILE)));
}

describe('state-dir known-file family', () => {
  test('every resolver declares the identical three-file family in the same order', () => {
    for (const relativePath of RESOLVER_SOURCES) {
      assert.deepEqual(knownFileFamilyOf(relativePath), KNOWN_FILES, `${relativePath} declares the pinned family`);
    }
  });

  for (const name of KNOWN_FILES) {
    test(`a stored dir holding only ${name} wins on every resolver`, async () => {
      const fixture = sandbox(name.replace(/\W+/g, '-'));
      touch(fixture.stored, name);
      assert.equal(DIAGNOSTICS.resolveStateDir(fixture.env), fixture.stored, 'diagnostics resolves stored');
      assert.equal(dirOfTrace(fixture.env), fixture.stored, 'perf-trace resolves stored');
      assert.deepEqual(
        daemonResolvedDir(fixture.env, [fixture.stored, fixture.injected]),
        [fixture.stored],
        'daemon resolves stored',
      );
      assert.deepEqual(
        await extensionResolvedDir(fixture.env, [fixture.stored, fixture.injected]),
        [fixture.stored],
        'extension resolves stored',
      );
    });
  }

  test('a stray injected file never outranks the stored family', () => {
    const fixture = sandbox('trapped');
    touch(fixture.stored, 'gentle-status.pid', '1\n');
    touch(fixture.injected, 'gentle-interruptions.json', '{"version":1,"panes":{}}\n');
    assert.equal(DIAGNOSTICS.resolveStateDir(fixture.env), fixture.stored);
    assert.equal(dirOfTrace(fixture.env), fixture.stored);
    assert.deepEqual(daemonResolvedDir(fixture.env, [fixture.stored, fixture.injected]), [fixture.stored]);
  });

  test('an explicit GENTLE_STATUS_STATE_DIR is used as-is', () => {
    const fixture = sandbox('explicit');
    const explicit = path.join(fixture.root, 'explicit');
    fs.mkdirSync(explicit, { recursive: true });
    touch(fixture.stored, 'gentle-status.pid', '1\n');
    const env = { ...fixture.env, GENTLE_STATUS_STATE_DIR: explicit };
    assert.equal(DIAGNOSTICS.resolveStateDir(env), explicit);
    assert.equal(dirOfTrace(env), explicit);
    assert.deepEqual(daemonResolvedDir(env, [explicit, fixture.stored]), [explicit]);
  });

  test('a fresh install converges on the stored canonical dir on every resolver', () => {
    const fixture = sandbox('fresh');
    assert.equal(DIAGNOSTICS.resolveStateDir(fixture.env), fixture.stored);
    assert.equal(dirOfTrace(fixture.env), fixture.stored);
    assert.deepEqual(daemonResolvedDir(fixture.env, [fixture.stored, fixture.injected]), [fixture.stored]);
  });
});
