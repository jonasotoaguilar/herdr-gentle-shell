'use strict';
// Surviving surface of the Herdr package after the plugin-tools / worktree /
// warp / ODD / issues removal (odd/tasks/split-odd-worktree.md S1, S3).
//
// What must survive: the Herdr sidebar state integration only (the producer
// sidecar, its token contract, the Herdr runtime plugin under herdr-plugin/).
// What must be gone: the Herdr panel opener, customize panel/bridge/command,
// Moshi integration, sidebar/theme switches, worktree/ODD/issues tools, their
// libraries, commands and documentation. These assertions read the shipped
// artifacts the installer and Pi consume, so a leftover file, a dangling
// manifest entry, or a document that still teaches a removed surface fails
// here instead of after an install.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

// The package ships only the Herdr state producer.
const DECLARED_EXTENSIONS = ['./extensions/gentle-herdr-state.ts'];
const EXTENSION = path.join(ROOT, 'extensions', 'gentle-herdr-state.ts');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function exists(rel) {
  return fs.existsSync(path.join(ROOT, rel));
}

function docsMatching(pattern) {
  const dir = path.join(ROOT, 'docs');
  return fs.readdirSync(dir).filter((name) => pattern.test(name)).sort();
}

const REMOVED_LIB_FAMILIES = [
  'checkout-facts.js',
  'gh-issues.js',
  'issue-preview.js',
  'issues-cache.js',
  'issues-view.js',
  'live-session-changes.js',
  'odd-docs.js',
  'odd-markdown.js',
  'odd-view.js',
  'session-worktree-register.js',
  'warp-create-panel.js',
  'warp-create-picker.js',
  'warp-delete-confirm.js',
  'warp-selector-view.js',
  'worktree-card.js',
  'worktree-changes.js',
  'worktree-close-herdr.js',
  'worktree-git.js',
  'worktree-hooks.js',
  'worktree-mode.js',
  'worktree-model-result.js',
  'worktree-registry.js',
  'worktree-symlinks.js',
  'worktree-warp-sessions.js',
  'customize-panel.js',
  'customize-rows.js',
  'gentle-sidebar.js',
  'herdr-session-open.js',
  'herdr-theme-apply.js',
  'herdr-theme-config.js',
  'pi-extension-exclusion.js',
  'theme-projection.js',
  'theme-store.js',
];

describe('package manifest', () => {
  test('declares only the state sidecar as Pi extension', () => {
    const pkg = JSON.parse(read('package.json'));
    assert.deepEqual(pkg.pi.extensions, DECLARED_EXTENSIONS);
  });

  test('ships no extension beyond the state sidecar', () => {
    const entries = fs.readdirSync(path.join(ROOT, 'extensions'))
      .filter((name) => name !== '.gitkeep')
      .sort();
    assert.deepEqual(entries, ['gentle-herdr-state.ts']);
  });
});

describe('removed libraries', () => {
  for (const lib of REMOVED_LIB_FAMILIES) {
    test(`lib/${lib} is gone`, () => {
      assert.equal(exists(path.join('lib', lib)), false, `lib/${lib} still ships`);
    });
  }
});

describe('state sidecar', () => {
  const source = fs.readFileSync(EXTENSION, 'utf8');

  test('still publishes the Herdr token contract', () => {
    for (const token of [
      'gentle_work_v1',
      'gentle_roles_v1',
      'gentle_orchestrating_v1',
      'gentle_pending_v1',
      'gentle_changes_v2',
      'gentle_ask_v1',
      'gentle_review_v1',
      'herdr:blocked',
    ]) {
      assert.ok(source.includes(token), `token ${token} left the producer`);
    }
  });

  test('carries no customize, bridge, Moshi, theme or panel-opener surface', () => {
    for (const needle of [
      'moshiSendEnvelope',
      'gentle-moshi.json',
      'herdr-gentle:customize',
      'gentle-shell-bridge',
      'registerCustomizePage',
      'registerCommand',
      'herdr_session_open',
      'herdr-theme-sync',
      'gentle-theme.json',
      'gentle-sidebar-mode.json',
    ]) {
      assert.equal(source.includes(needle), false, `${needle} left in the producer`);
    }
  });

  test('registers no Pi command or standalone Moshi surface', () => {
    const registrations = [...source.matchAll(/registerCommand\(\s*"([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(registrations, [], 'the package registers no command');
  });

  test('no longer carries worktree, ODD or issues surfaces', () => {
    for (const needle of ['worktree_warp', 'worktree_create', 'herdr-gentle:odd', 'herdr-gentle:issues']) {
      assert.equal(source.includes(needle), false, `${needle} left in the producer`);
    }
  });
});

describe('documentation', () => {
  test('teaches no removed command or tool', () => {
    const files = ['README.md', ...fs.readdirSync(path.join(ROOT, 'docs'))
      .filter((name) => name.endsWith('.md'))
      .map((name) => path.join('docs', name))];
    const banned = [
      '/herdr-gentle:odd',
      '/herdr-gentle:issues',
      '/herdr-gentle:moshi',
      '/herdr-gentle:warp',
      '/herdr-gentle:worktree',
      'worktree_create',
      'worktree_warp',
      'worktree_close',
      'worktree_list',
      'worktree_session_open',
      'odd-list',
      'herdr_session_open',
      '/herdr-gentle:customize',
      'gentle-shell-bridge',
      'gentle-moshi.json',
      'gentle-theme.json',
      'docs/sidebar-control.md',
      'docs/theme-sync.md',
      'docs/herdr-session-open.md',
    ];
    for (const file of files) {
      const text = read(file);
      for (const needle of banned) {
        assert.equal(text.includes(needle), false, `${file} still teaches ${needle}`);
      }
    }
  });

  test('keeps no removed feature handbook', () => {
    assert.deepEqual(docsMatching(/^(?:worktree|warp|odd|issues|sidebar-control|theme-sync|herdr-session-open)-/), []);
  });

  test('still documents the surviving Herdr state behavior only', () => {
    const readme = read('README.md');
    assert.match(readme, /Herdr/);
    assert.match(readme, /gentle_changes_v2|changes/);
    assert.equal(/Moshi|customize|herdr_session_open|theme sync/i.test(readme), false);
  });
});

describe('Herdr runtime plugin', () => {
  test('keeps the sidebar daemon and its actions', () => {
    const toml = read(path.join('herdr-plugin', 'herdr-plugin.toml'));
    assert.match(toml, /id = "herdr-gentle-shell"/);
    assert.match(toml, /bin\/gentle-status\.js/);
    assert.match(toml, /id = "configure"/);
    assert.match(toml, /id = "unconfigure"/);
  });
});
