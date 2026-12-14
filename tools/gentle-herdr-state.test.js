'use strict';
// Focused behavior tests for the generic tool-blocking UI prompt leg in
// extensions/gentle-herdr-state.ts (mirrors the installed herdr-pi-tree
// herdr-prompt-state pattern: a Pi `ui_prompt_start` contributes to ask only
// when it opens while at least one `tool_execution_start`ed tool call is in
// flight; nested/duplicate lifecycle coalesces into one boolean leg).
// `kind: "custom"` is a panel or overlay, never a question, and never
// contributes: opening a panel must not change the session state.
//
// The extension is TypeScript with one package import that is unresolvable
// under plain node (@earendil-works/pi-coding-agent, used only for
// transcript patch accounting). The tests load a renamed copy with exactly
// that import line srcText — production is untouched — the same approach as
// the installed herdr-pi-tree tools/prompt-state.test.js.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const src = path.resolve(__dirname, '../extensions/gentle-herdr-state.ts');
const srcText = fs.readFileSync(src, 'utf8');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gentle-herdr-state-'));
// Single-file deployment boundary: state.ts ships alone (installed copy or
// symlink) with no sibling helper, so the copy is exactly one file and the
// load proves no relative import is needed.
assert.ok(
  !/^import .* from "\.\//m.test(srcText),
  'state.ts must stay self-contained (no relative imports)',
);
const copy = path.join(root, 'gentle-herdr-state.mjs');
fs.writeFileSync(copy, srcText);
const copyUrl = pathToFileURL(copy).href;

// Module-level env/pane binding is captured at import, so it is pinned
// before the first import resolves.
process.env.HERDR_ENV = '1';
process.env.HERDR_SOCKET_PATH = '/tmp/nonexistent-gentle-herdr-state.sock';
process.env.HERDR_PANE_ID = 'test-pane';
const factoryPromise = import(copyUrl);

function harness() {
  const handlers = new Map(); // pi.on kinds
  const eventHandlers = new Map(); // pi.events.on kinds
  const emitted = [];
  const on = (registry) => (kind, fn) => {
    if (!registry.has(kind)) registry.set(kind, []);
    registry.get(kind).push(fn);
  };
  const pi = {
    on: on(handlers),
    events: {
      on: on(eventHandlers),
      emit: (kind, payload) => emitted.push([kind, payload]),
    },
  };
  return {
    pi,
    handlers,
    emitted,
    fire: (kind, event, ctx) => {
      for (const fn of handlers.get(kind) ?? []) fn(event, ctx);
    },
    fireEvent: (kind, event) => {
      for (const fn of eventHandlers.get(kind) ?? []) fn(event);
    },
  };
}

// sessionHash stays undefined (no session file), so beats build zero tokens
// and never touch the socket/CLI transport; the `herdr:blocked` label leg
// (which shares askActiveNow with the durable gentle_ask_v1 token) is fully
// observable without network side effects.
function startRootSession(h, sessionId = 'sess-1') {
  const ctx = {
    mode: 'tui',
    sessionManager: {
      getSessionId: () => sessionId,
      getSessionFile: () => {
        throw new Error('no session file in tests');
      },
      getEntries: () => [],
    },
    isIdle: () => false,
  };
  h.fire('session_start', {}, ctx);
  return ctx;
}

function blockedLabels(h) {
  return h.emitted
    .filter(([kind]) => kind === 'herdr:blocked')
    .map(([, payload]) => payload);
}

test('prompt during a tool call enters ask and coalesces nested lifecycle', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fire('tool_execution_start', { toolCallId: 't1' });
  h.fire('ui_prompt_start', { reason: 'ui_prompt', kind: 'select' });
  let labels = blockedLabels(h);
  assert.equal(labels.length, 1);
  assert.equal(labels[0].active, true);
  assert.match(labels[0].label, /^ask:q1-/);
  h.fire('ui_prompt_start', { reason: 'ui_prompt', kind: 'confirm' });
  assert.equal(blockedLabels(h).length, 1, 'nested start must not re-emit');
  h.fire('tool_execution_end', { toolCallId: 't1' });
  assert.equal(blockedLabels(h).length, 1, 'tool end mid-prompt must not clear the span');
  h.fire('ui_prompt_end', {});
  labels = blockedLabels(h);
  assert.equal(labels.length, 2);
  assert.deepEqual(labels[1], { active: false });
  h.fire('ui_prompt_end', {});
  assert.equal(blockedLabels(h).length, 2, 'duplicate end must not re-emit');
});

test('prompt with no tool in flight never becomes ask', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fire('ui_prompt_start', { reason: 'ui_prompt', kind: 'custom' });
  h.fire('ui_prompt_end', {});
  assert.equal(blockedLabels(h).length, 0);
});

test('a custom panel never becomes ask, even mid-execution', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fire('tool_execution_start', { toolCallId: 't1' });
  // Opening a panel (/gentle:agents, ODD viewer, changes view, design canvas)
  // is navigation, never a question: ask stays reserved for real questions
  // (choice/questionnaire/ask tools/permission waiting).
  h.fire('ui_prompt_start', { reason: 'ui_prompt', kind: 'custom' });
  assert.equal(blockedLabels(h).length, 0, 'a panel must not raise ask');
  // Its matching end must not emit a clear either.
  h.fire('ui_prompt_end', {});
  assert.equal(blockedLabels(h).length, 0, 'a panel end must not emit a clear');
  // The dialog kinds the leg exists for still ask while a tool is in flight.
  h.fire('tool_execution_end', { toolCallId: 't1' });
  h.fire('tool_execution_start', { toolCallId: 't2' });
  h.fire('ui_prompt_start', { reason: 'ui_prompt', kind: 'confirm' });
  const labels = blockedLabels(h);
  assert.equal(labels.length, 1, 'a real dialog mid-execution still asks');
  assert.equal(labels[0].active, true);
  assert.match(labels[0].label, /^ask:q1-/);
});

test('tool end before the prompt leaves the session working', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fire('tool_execution_start', { toolCallId: 't1' });
  h.fire('tool_execution_end', { toolCallId: 't1' });
  h.fire('ui_prompt_start', { reason: 'ui_prompt', kind: 'input' });
  h.fire('ui_prompt_end', {});
  assert.equal(blockedLabels(h).length, 0);
});

test('overlapping executions keep the gate for a later prompt', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fire('tool_execution_start', { toolCallId: 't1' });
  h.fire('tool_execution_start', { toolCallId: 't2' });
  h.fire('tool_execution_end', { toolCallId: 't1' });
  h.fire('ui_prompt_start', { reason: 'ui_prompt', kind: 'editor' });
  const labels = blockedLabels(h);
  assert.equal(labels.length, 1);
  assert.equal(labels[0].active, true);
  assert.match(labels[0].label, /^ask:/);
});

test('prompt leg shares one intent episode with the questionnaire leg', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fireEvent('rpiv:ask-user:blocked', { active: true });
  let labels = blockedLabels(h);
  assert.equal(labels.length, 1);
  const intent = labels[0].label;
  assert.match(intent, /^ask:/);
  // A tool-gated prompt opening mid-episode must not mint a second intent.
  h.fire('tool_execution_start', { toolCallId: 't1' });
  h.fire('ui_prompt_start', { reason: 'ui_prompt', kind: 'select' });
  assert.equal(blockedLabels(h).length, 1);
  h.fire('ui_prompt_end', {});
  assert.equal(blockedLabels(h).length, 1, 'questionnaire still holds ask after prompt end');
  h.fireEvent('rpiv:ask-user:blocked', { active: false });
  labels = blockedLabels(h);
  assert.equal(labels.length, 2);
  assert.deepEqual(labels[1], { active: false });
  assert.equal(labels[0].label, intent);
});

test('session shutdown clears the prompt leg', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fire('tool_execution_start', { toolCallId: 't1' });
  h.fire('ui_prompt_start', { reason: 'ui_prompt', kind: 'select' });
  assert.equal(blockedLabels(h).length, 1);
  h.fire('session_shutdown', {});
  let labels = blockedLabels(h);
  assert.equal(labels.length, 2);
  assert.deepEqual(labels[1], { active: false });
  // After shutdown the handlers are inert until a new root session starts,
  // and the fresh session carries no prompt state.
  h.fire('ui_prompt_start', { reason: 'ui_prompt', kind: 'select' });
  assert.equal(blockedLabels(h).length, 2);
  startRootSession(h, 'sess-2');
  h.fire('ui_prompt_start', { reason: 'ui_prompt', kind: 'select' });
  h.fire('ui_prompt_end', {});
  assert.equal(blockedLabels(h).length, 2);
});

// --- ui-prompt-ask-origin S1-S6: withdrawal of the generic leg ----------
// The host emits no origin signal for `ui_prompt_start`, so a Gentle Shell
// slash command that renders its option menu through `ctx.ui.select`
// (`kind: "select"` — `/rdd`, `/warp` list, the `customize` fallback) looks
// exactly like a real question at entry. The one asymmetry that cannot lie:
// a run genuinely blocked on a dialog cannot also start new TOP-LEVEL tool
// executions (a nested `codemode` call starts while a sibling dialog is still
// awaited, so it proves nothing) or finish assistant messages. Either signal
// withdraws the generic leg for the rest of that prompt span; every dedicated
// ask leg is untouched.

test('S1/S4: a command menu mid-execution withdraws ask on the next tool start', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fire('tool_execution_start', { toolCallId: 't1', toolName: 'read' });
  // Entry stays immediate: the tool-gated span still asks at first sight,
  // because a missed real question is worse than a briefly wrong label.
  h.fire('ui_prompt_start', { reason: 'ui_prompt', kind: 'select' });
  let labels = blockedLabels(h);
  assert.equal(labels.length, 1);
  assert.match(labels[0].label, /^ask:/, 'the span enters ask like any tool-gated dialog');
  // `/rdd`, `/warp list`, the `customize` fallback: the command keeps the
  // agent working while its menu is open, so a NEW tool execution starts
  // inside the span. That proves the run was never waiting on the prompt.
  h.fire('tool_execution_start', { toolCallId: 't2', toolName: 'bash' });
  labels = blockedLabels(h);
  assert.equal(labels.length, 2, 'withdrawal republishes the row on that beat');
  assert.deepEqual(
    labels[1],
    { active: false },
    'the row drops out of ask on the real activity label instead of holding ask:',
  );
  assert.ok(
    !labels.slice(1).some((payload) => /^ask:/.test(payload.label ?? '')),
    'a withdrawn span publishes no ask label',
  );
  // Coalesced lifecycle for the SAME span (a nested/duplicate start) never
  // re-enters ask: the withdrawal holds until the span ends.
  h.fire('ui_prompt_start', { reason: 'ui_prompt', kind: 'confirm' });
  assert.equal(blockedLabels(h).length, 2, 'a withdrawn span never re-enters ask');
  // `ui_prompt_end` leaves the session consistent: the withdrawn span ends
  // silently, and the next span starts fresh.
  h.fire('ui_prompt_end', {});
  assert.equal(blockedLabels(h).length, 2, 'ending a withdrawn span emits nothing');
  h.fire('ui_prompt_start', { reason: 'ui_prompt', kind: 'confirm' });
  labels = blockedLabels(h);
  assert.equal(labels.length, 3, 'a fresh span after the end is not withdrawn');
  assert.match(labels[2].label, /^ask:/, 'a real dialog mid-execution still asks');
  h.fire('ui_prompt_end', {});
  labels = blockedLabels(h);
  assert.equal(labels.length, 4);
  assert.deepEqual(labels[3], { active: false });
});

test('S1: an assistant message while a prompt is open withdraws ask', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fire('tool_execution_start', { toolCallId: 't1', toolName: 'read' });
  h.fire('ui_prompt_start', { reason: 'ui_prompt', kind: 'select' });
  assert.match(blockedLabels(h)[0].label, /^ask:/);
  // A finished assistant message is the same proof as a new execution: a run
  // blocked on a dialog cannot produce one while the dialog is open.
  h.fire('message_end', { message: { role: 'assistant', content: [], stopReason: 'stop' } });
  let labels = blockedLabels(h);
  assert.equal(labels.length, 2, 'withdrawal republishes the row on that beat');
  assert.deepEqual(
    labels[1],
    { active: false },
    'the row drops out of ask on the real activity label instead of holding ask:',
  );
  assert.ok(
    !labels.slice(1).some((payload) => /^ask:/.test(payload.label ?? '')),
    'no ask label survives the withdrawal',
  );
  // The withdrawal holds for the rest of the span, and its end is silent.
  h.fire('ui_prompt_start', { reason: 'ui_prompt', kind: 'confirm' });
  assert.equal(blockedLabels(h).length, 2, 'a withdrawn span never re-enters ask');
  h.fire('ui_prompt_end', {});
  assert.equal(blockedLabels(h).length, 2, 'ending a withdrawn span emits nothing');
});

test('S3: a prompt the run really waits on holds ask until the span ends', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fire('tool_execution_start', { toolCallId: 't1', toolName: 'read' });
  h.fire('ui_prompt_start', { reason: 'ui_prompt', kind: 'select' });
  let labels = blockedLabels(h);
  assert.equal(labels.length, 1);
  const intent = labels[0].label;
  assert.match(intent, /^ask:q1-/);
  // Live background jobs (`bash_background` / `monitor`) emit
  // `tool_execution_update` while a real ask may legitimately be open, so an
  // update is never proof the run was not waiting: ask holds.
  h.fire('tool_execution_update', { toolCallId: 't1', toolName: 'bash_background' });
  h.fire('tool_execution_update', { toolCallId: 't1', toolName: 'monitor' });
  assert.equal(blockedLabels(h).length, 1, 'a live job update never withdraws ask');
  assert.equal(blockedLabels(h)[0].label, intent, 'the intent episode stays stable');
  // No assistant message, no new execution: the run is blocked on the user.
  h.fire('tool_execution_end', { toolCallId: 't1' });
  assert.equal(blockedLabels(h).length, 1, 'a tool end mid-span never clears ask');
  h.fire('ui_prompt_end', {});
  labels = blockedLabels(h);
  assert.equal(labels.length, 2);
  assert.deepEqual(labels[1], { active: false }, 'ask releases on the real prompt end');
});

test('nested sibling execution cannot hide an awaited generic question', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  try {
    // Independent verification finding: codemode's `ctx.executeTool` emits a
    // nested start immediately, even before its own queue wait, while a
    // sibling tool's dialog is still awaited. A nested start is therefore
    // never proof that the run was not waiting, and must not withdraw ask.
    h.fire('tool_execution_start', {
      toolCallId: 'code',
      toolName: 'codemode',
    });
    h.fire('tool_execution_start', {
      toolCallId: 'code/1',
      parentToolCallId: 'code',
      toolName: 'deployment_confirmation',
    });
    h.fire('ui_prompt_start', {
      reason: 'ui_prompt',
      kind: 'confirm',
    });
    const intent = blockedLabels(h).at(-1).label;

    // Confirmation still awaits the user while its sibling starts.
    h.fire('tool_execution_start', {
      toolCallId: 'code/2',
      parentToolCallId: 'code',
      toolName: 'read',
    });
    h.fire('tool_execution_end', {
      toolCallId: 'code/2',
      parentToolCallId: 'code',
      toolName: 'read',
    });
    assert.deepEqual(blockedLabels(h).at(-1), {
      active: true,
      label: intent,
    });

    h.fire('ui_prompt_end', {});
    assert.deepEqual(blockedLabels(h).at(-1), { active: false });
  } finally {
    h.fire('session_shutdown', {});
  }
});

test('review call emits review and clears immediately on resolve (no grace)', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  const acked = { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true };
  // Proposal alone never opens review — only acknowledged execution does.
  h.fire('tool_call', { toolName: 'gentle_review_capture', toolCallId: 'c1', input: acked });
  assert.equal(blockedLabels(h).length, 0, 'proposal must not open review');
  h.fire('tool_execution_start', { toolCallId: 'c1', toolName: 'gentle_review_capture', args: acked });
  let labels = blockedLabels(h);
  assert.equal(labels.length, 1);
  assert.equal(labels[0].active, true);
  assert.match(labels[0].label, /^review:r-/);
  const review = labels[0].label;
  // A controller status check never enters the review leg.
  h.fire('tool_call', { toolName: 'gentle_review', toolCallId: 's1', input: { operation: 'status' } });
  h.fire('tool_execution_start', { toolCallId: 's1', toolName: 'gentle_review', args: { operation: 'status' } });
  assert.equal(blockedLabels(h).length, 1, 'controller calls must not disturb the episode');
  h.fire('tool_result', { toolName: 'gentle_review', toolCallId: 's1' });
  h.fire('tool_execution_end', { toolCallId: 's1', toolName: 'gentle_review' });
  assert.equal(blockedLabels(h).length, 1);
  h.fire('tool_result', { toolName: 'gentle_review_capture', toolCallId: 'c1' });
  labels = blockedLabels(h);
  assert.equal(labels.length, 2, 'last resolve clears on the same beat — no grace');
  assert.deepEqual(labels[1], { active: false });
  assert.equal(labels[0].label, review);
});

test('overlapping review calls share one review episode until the last resolves', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  const ackedCapture = { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true };
  const ackedGroup = { lineageId: 'lin-1', collectBindings: ['{}'], reviewerRunAcknowledged: true };
  h.fire('tool_execution_start', { toolCallId: 'c1', toolName: 'gentle_review_capture', args: ackedCapture });
  h.fire('tool_execution_start', { toolCallId: 'c2', toolName: 'gentle_review_capture_group', args: ackedGroup });
  let labels = blockedLabels(h);
  assert.equal(labels.length, 1);
  const review = labels[0].label;
  assert.match(review, /^review:/);
  h.fire('tool_result', { toolName: 'gentle_review_capture', toolCallId: 'c1' });
  assert.equal(blockedLabels(h).length, 1, 'one surviving call holds the episode');
  assert.equal(blockedLabels(h)[0].label, review, 'episode id stays stable across overlap');
  h.fire('tool_result', { toolName: 'gentle_review_capture_group', toolCallId: 'c2' });
  labels = blockedLabels(h);
  assert.equal(labels.length, 2);
  assert.deepEqual(labels[1], { active: false });
});

test('reserved review hook events are fully ignored', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  // No producer exists and no handler is registered: well-formed,
  // duplicate, malformed, and inactive payloads are all inert.
  h.fireEvent('gentle-pi:review:blocked', { active: true, reviewId: 'hook1' });
  h.fireEvent('gentle-pi:review:blocked', { active: true, reviewId: 'hook1' });
  h.fireEvent('gentle-pi:review:blocked', { active: false });
  h.fireEvent('gentle-pi:review:blocked', { active: 'yes' });
  h.fireEvent('gentle-pi:review:blocked', {});
  assert.equal(blockedLabels(h).length, 0, 'hook signals must never hold review');
});

test('eligible start never asks; acked capture still reviews while it is pending', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  // Ordinary-mode start never speculates ask — before, during, or after.
  h.fire('tool_call', {
    toolName: 'gentle_review',
    toolCallId: 's1',
    input: { operation: 'start', input: { mode: 'ordinary' } },
  });
  h.fire('tool_execution_start', {
    toolCallId: 's1',
    toolName: 'gentle_review',
    args: { operation: 'start', input: { mode: 'ordinary' } },
  });
  assert.equal(blockedLabels(h).length, 0, 'eligible start must never speculate ask');
  // An acknowledged capture execution holds review independently of it.
  const acked = { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true };
  h.fire('tool_execution_start', { toolCallId: 'c1', toolName: 'gentle_review_capture', args: acked });
  let labels = blockedLabels(h);
  assert.equal(labels.length, 1);
  assert.match(labels[0].label, /^review:/);
  h.fire('tool_result', { toolName: 'gentle_review', toolCallId: 's1' });
  h.fire('tool_execution_end', { toolCallId: 's1', toolName: 'gentle_review' });
  assert.equal(blockedLabels(h).length, 1, 'start resolve must not disturb the live execution');
  h.fire('tool_result', { toolName: 'gentle_review_capture', toolCallId: 'c1' });
  labels = blockedLabels(h);
  assert.equal(labels.length, 2);
  assert.deepEqual(labels[1], { active: false });
});

test('select-intended-untracked start never enters ask or review', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fire('tool_call', {
    toolName: 'gentle_review',
    toolCallId: 's1',
    input: { operation: 'select-intended-untracked' },
  });
  h.fire('tool_execution_start', {
    toolCallId: 's1',
    toolName: 'gentle_review',
    args: { operation: 'select-intended-untracked' },
  });
  assert.equal(blockedLabels(h).length, 0);
  h.fire('tool_result', { toolName: 'gentle_review', toolCallId: 's1' });
  h.fire('tool_execution_end', { toolCallId: 's1', toolName: 'gentle_review' });
  assert.equal(blockedLabels(h).length, 0);
});

test('error outranks ask outranks review across legs', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  const acked = { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true };
  h.fire('tool_execution_start', { toolCallId: 'c1', toolName: 'gentle_review_capture', args: acked });
  assert.match(blockedLabels(h)[0].label, /^review:/);
  h.fireEvent('rpiv:ask-user:blocked', { active: true });
  let labels = blockedLabels(h);
  assert.equal(labels.length, 2);
  assert.match(labels[1].label, /^ask:/);
  // The one real error leg: the run itself stopped on an error (an assistant
  // message whose stopReason is `error`), never a failed tool.
  h.fire('message_end', { message: { role: 'assistant', content: [], stopReason: 'error' } });
  labels = blockedLabels(h);
  assert.equal(labels.length, 3);
  assert.equal(labels[2].label, 'error:run-failed', 'the error leg is our own sidebar label');
  // The error label releases on the next agent_start; ask still holds.
  h.fire('agent_start', {}, { sessionManager: { getSessionFile: () => { throw new Error('no session file'); } } });
  labels = blockedLabels(h);
  assert.equal(labels.length, 4);
  assert.match(labels[3].label, /^ask:/);
  h.fireEvent('rpiv:ask-user:blocked', { active: false });
  labels = blockedLabels(h);
  assert.equal(labels.length, 5);
  assert.match(labels[4].label, /^review:/, 'ask release falls back to the live review call');
  h.fire('tool_result', { toolName: 'gentle_review_capture', toolCallId: 'c1' });
  assert.deepEqual(blockedLabels(h)[5], { active: false });
  // S-E1 pin: every tool-level failure publishes nothing — no label at all.
  const before = blockedLabels(h).length;
  h.fire('tool_result', { toolName: 'subagent_run', toolCallId: 'run-pin-1', isError: true });
  h.fire('tool_result', {
    toolName: 'subagent_run',
    toolCallId: 'run-pin-2',
    details: { gentleAgents: { taskId: 'pin-task', agent: 'gentle-ai-worker', status: 'failed' } },
  });
  h.fire('message_end', {
    message: {
      role: 'custom',
      customType: 'gentle-agents.result',
      details: { gentleAgents: { taskId: 'pin-bg', agent: 'gentle-ai-worker', status: 'failed' } },
    },
  });
  assert.equal(blockedLabels(h).length, before, 'a failed tool, failed task and failed background result publish no label');
});

test('settled session keeps review until the last call resolves (beats stay alive)', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  const ackedSettle = { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true };
  h.fire('tool_execution_start', { toolCallId: 'c1', toolName: 'gentle_review_capture', args: ackedSettle });
  assert.equal(blockedLabels(h).length, 1);
  const idleCtx = { isIdle: () => true };
  h.fire('agent_settled', {}, idleCtx);
  assert.equal(blockedLabels(h).length, 1, 'settle must not clear a live review leg');
  h.fire('tool_result', { toolName: 'gentle_review_capture', toolCallId: 'c1' });
  h.fire('agent_settled', {}, idleCtx);
  const labels = blockedLabels(h);
  assert.deepEqual(labels[labels.length - 1], { active: false });
});

// NO GRACE regression: the last review call resolving while ask owns the
// visible label used to emit no label transition and schedule no publish,
// so `gentle_review_v1` stayed live until the next 15s beat/TTL. This test
// observes actual token bytes on a fake Herdr socket with a valid session
// hash — labels alone cannot catch the bug.
test('review token bytes clear immediately when the last call resolves under ask', async () => {
  const net = require('node:net');
  const { createHash } = require('node:crypto');
  const sockPath = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'gentle-review-bytes-')),
    'herdr.sock',
  );
  const received = [];
  const conns = new Set();
  const server = net.createServer((conn) => {
    conns.add(conn);
    conn.on('close', () => conns.delete(conn));
    let buf = '';
    conn.on('data', (chunk) => {
      buf += String(chunk);
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        if (!line) continue;
        let req;
        try {
          req = JSON.parse(line);
        } catch {
          continue;
        }
        if (
          req &&
          req.method === 'pane.report_metadata' &&
          req.params &&
          typeof req.params.tokens === 'object'
        ) {
          received.push(req.params.tokens);
        }
        try {
          conn.write(`${JSON.stringify({ id: req && req.id, result: true })}\n`);
        } catch {}
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(sockPath, resolve);
  });
  const prevEnv = {
    HERDR_ENV: process.env.HERDR_ENV,
    HERDR_SOCKET_PATH: process.env.HERDR_SOCKET_PATH,
    HERDR_PANE_ID: process.env.HERDR_PANE_ID,
  };
  process.env.HERDR_ENV = '1';
  process.env.HERDR_SOCKET_PATH = sockPath;
  process.env.HERDR_PANE_ID = 'test-pane-bytes';
  try {
    // Fresh module instance so the socket endpoint binds to the fake server.
    // Single file only — no sibling helper alongside the copy.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gentle-herdr-state-bytes-'));
    const copy2 = path.join(dir, 'gentle-herdr-state-bytes.mjs');
    fs.writeFileSync(copy2, srcText);
    const { default: factory2 } = await import(pathToFileURL(copy2).href);
    const h = harness();
    factory2(h.pi);
    const sessionFile = '/tmp/gentle-review-bytes-session';
    const expectedHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    assert.match(expectedHash, /^[A-Za-z0-9_-]{43}$/);
    h.fire(
      'session_start',
      {},
      {
        mode: 'tui',
        sessionManager: {
          getSessionId: () => 'sess-bytes',
          getSessionFile: () => sessionFile,
          getEntries: () => [],
        },
        isIdle: () => false,
      },
    );
    const waitForFrom = async (from, pred, timeoutMs, what) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const found = received.slice(from).find(pred);
        if (found) return found;
        await new Promise((r) => setTimeout(r, 25));
      }
      assert.fail(`timed out waiting for ${what}; ${received.length - from} new patches seen`);
    };
    // 1. The acknowledged capture execution publishes a fresh review token on the wire.
    h.fire('tool_execution_start', { toolCallId: 'c1', toolName: 'gentle_review_capture', args: { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true } });
    const fresh = await waitForFrom(
      0,
      (p) => typeof p.gentle_review_v1 === 'string',
      5000,
      'fresh gentle_review_v1 bytes',
    );
    const [tokHash, tokId, tokExp] = fresh.gentle_review_v1.split(':');
    assert.equal(tokHash, expectedHash, 'token carries the valid session hash');
    const reviewLabel = blockedLabels(h).find((p) => p.active)?.label;
    assert.match(reviewLabel ?? '', /^review:/);
    assert.equal(tokId, reviewLabel.split(':')[1], 'token reuses the sanitized reviewId episode');
    const expiry = Number(tokExp);
    assert.ok(expiry > Date.now() && expiry <= Date.now() + 60000, 'token expiry is TTL-fresh');
    // 2. Ask takes the visible label while the review token stays fresh.
    // Drain every scheduled beat first: the ask publish must flush (fresh
    // ask token on the wire) and the loop must go quiescent, otherwise a
    // still-pending ask beat would flush after the resolve below and mask
    // a missing immediate clear.
    h.fireEvent('rpiv:ask-user:blocked', { active: true });
    assert.match(blockedLabels(h)[blockedLabels(h).length - 1].label, /^ask:/);
    await waitForFrom(
      0,
      (p) => typeof p.gentle_ask_v1 === 'string' && typeof p.gentle_review_v1 === 'string',
      5000,
      'ask beat flushed with review token still fresh',
    );
    await new Promise((r) => setTimeout(r, 350));
    const countAfterSettle = received.length;
    await new Promise((r) => setTimeout(r, 350));
    assert.equal(
      received.length,
      countAfterSettle,
      'no beat pending before the resolve — the clear below must be newly scheduled',
    );
    const labelsBefore = blockedLabels(h).length;
    const patchesBefore = received.length;
    // 3. The last review call resolves while ask owns the label: no label
    // transition fires, but the null clear must still ship immediately.
    h.fire('tool_result', { toolName: 'gentle_review_capture', toolCallId: 'c1' });
    assert.equal(blockedLabels(h).length, labelsBefore, 'label stays ask — the stale-token bug hid here');
    const cleared = await waitForFrom(
      patchesBefore,
      (p) => 'gentle_review_v1' in p && p.gentle_review_v1 === null,
      5000,
      'immediate gentle_review_v1=null clear (must not wait for the 15s beat)',
    );
    assert.ok(cleared, 'clear patch observed');
    assert.match(
      blockedLabels(h)[blockedLabels(h).length - 1].label,
      /^ask:/,
      'ask still owns the visible label',
    );
  } finally {
    process.env.HERDR_ENV = prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = prevEnv.HERDR_PANE_ID;
    for (const conn of conns) {
      try {
        conn.destroy();
      } catch {}
    }
    await new Promise((r) => server.close(r));
  }
});

// --- T1 presence reconciliation wiring -------------------------------------
// The producer must reconcile delegate completion from the bounded passive
// presence snapshot independently of deferred chat results. These tests use
// real session ref fixtures (profile dir + header/activity files with valid
// digests) and observe actual token bytes on a fake Herdr socket, because
// label legs alone cannot catch a stuck work count or a retained role.

const WIRE_INCARNATION = '323e4567-e89b-42d3-a456-426614174002';

function wirePresenceRoot(agentHome) {
  const shared = path.join(agentHome, 'gentle-agents');
  const presenceRoot = path.join(shared, 'presence');
  fs.mkdirSync(presenceRoot, { recursive: true });
  fs.chmodSync(agentHome, 0o755);
  fs.chmodSync(shared, 0o700);
  fs.chmodSync(presenceRoot, 0o700);
  return presenceRoot;
}

function wireSummary(id, status, agent = 'gentle-ai-worker') {
  return {
    id,
    agent,
    label: `label ${id}`,
    status,
    model: 'test-model',
    createdAt: 1700000000000,
    startedAt: 1700000000001,
    endedAt: null,
    lastActivityAt: 1700000000002,
  };
}

function writeWireSnapshot(presenceRoot, { sessionId, generation, heartbeat, tasks }) {
  const { createHash } = require('node:crypto');
  const sessionHash = createHash('sha256').update(sessionId, 'utf8').digest('hex');
  const counts = { running: 0, queued: 0, waiting: 0, finished: 0 };
  for (const task of tasks) {
    if (task.status === 'running') counts.running += 1;
    else if (task.status === 'queued') counts.queued += 1;
    else if (task.status === 'waiting') counts.waiting += 1;
    else counts.finished += 1;
  }
  const activityBytes = JSON.stringify({
    schema: 1,
    sessionHash,
    incarnation: WIRE_INCARNATION,
    generation,
    activity: {
      tasks: tasks.map((task) => ({
        summary: wireSummary(task.id, task.status, task.agent),
        thread: { version: 0, dropped: 0, items: [] },
      })),
    },
  });
  fs.writeFileSync(
    path.join(presenceRoot, `${sessionHash}.${WIRE_INCARNATION}.header.json`),
    JSON.stringify({
      schema: 1,
      sessionHash,
      incarnation: WIRE_INCARNATION,
      label: 'Wire Session',
      heartbeat,
      generation,
      counts,
      digest: createHash('sha256').update(activityBytes, 'utf8').digest('hex'),
      unavailable: null,
    }),
  );
  fs.writeFileSync(
    path.join(presenceRoot, `${sessionHash}.${WIRE_INCARNATION}.activity.json`),
    activityBytes,
  );
}

async function loadWireFactory(sockPath, paneId) {
  const prevEnv = {
    HERDR_ENV: process.env.HERDR_ENV,
    HERDR_SOCKET_PATH: process.env.HERDR_SOCKET_PATH,
    HERDR_PANE_ID: process.env.HERDR_PANE_ID,
  };
  process.env.HERDR_ENV = '1';
  process.env.HERDR_SOCKET_PATH = sockPath;
  process.env.HERDR_PANE_ID = paneId;
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gentle-herdr-wire-'));
    const wireCopy = path.join(dir, 'gentle-herdr-state-wire.mjs');
    fs.writeFileSync(wireCopy, srcText);
    const { default: factory } = await import(pathToFileURL(wireCopy).href);
    return { factory, prevEnv };
  } catch (error) {
    process.env.HERDR_ENV = prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = prevEnv.HERDR_PANE_ID;
    throw error;
  }
}

// `options.maxTokenBytes` mirrors Herdr's real rule: one token value over the
// ceiling rejects the WHOLE `pane.report_metadata` beat. Rejected beats are
// recorded in `rejections` and never counted as received.
async function startWireServer(options = {}) {
  const net = require('node:net');
  const sockPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gentle-wire-')), 'herdr.sock');
  const received = [];
  const rejections = [];
  const conns = new Set();
  const server = net.createServer((conn) => {
    conns.add(conn);
    conn.on('close', () => conns.delete(conn));
    let buf = '';
    conn.on('data', (chunk) => {
      buf += String(chunk);
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        if (!line) continue;
        let req;
        try {
          req = JSON.parse(line);
        } catch {
          continue;
        }
        if (req && req.method === 'pane.report_metadata' && req.params && typeof req.params.tokens === 'object') {
          const over =
            options.maxTokenBytes === undefined
              ? []
              : Object.entries(req.params.tokens).filter(
                  ([, value]) =>
                    typeof value === 'string' && Buffer.byteLength(value, 'utf8') > options.maxTokenBytes,
                );
          if (over.length > 0) {
            rejections.push({ names: over.map(([name]) => name), tokens: req.params.tokens });
            try {
              conn.write(
                `${JSON.stringify({ id: req.id, error: { message: `token value over ${options.maxTokenBytes} bytes` } })}\n`,
              );
            } catch {}
            continue;
          }
          received.push(req.params.tokens);
        }
        try {
          conn.write(`${JSON.stringify({ id: req && req.id, result: true })}\n`);
        } catch {}
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(sockPath, resolve);
  });
  const waitForFrom = async (from, pred, timeoutMs, what) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const found = received.slice(from).find(pred);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.fail(`timed out waiting for ${what}; ${received.length - from} new patches seen`);
  };
  const close = async () => {
    for (const conn of conns) {
      try {
        conn.destroy();
      } catch {}
    }
    await new Promise((r) => server.close(r));
  };
  return { sockPath, received, rejections, waitForFrom, close };
}

test('deferred chat: witnessed presence absence completes the last delegate', async () => {
  const { sockPath, received, waitForFrom, close } = await startWireServer();
  const { factory, prevEnv } = await loadWireFactory(sockPath, 'test-pane-wire');
  const agentHome = fs.mkdtempSync(path.join(os.tmpdir(), 'gentle-wire-home-'));
  const presenceRoot = wirePresenceRoot(agentHome);
  const prevProfile = process.env.GENTLE_PI_AGENT_HOME;
  process.env.GENTLE_PI_AGENT_HOME = agentHome;
  try {
    const h = harness();
    factory(h.pi);
    const sessionId = 'sess-wire-absence';
    const sessionFile = '/tmp/gentle-wire-session';
    h.fire(
      'session_start',
      {},
      {
        mode: 'tui',
        sessionManager: {
          getSessionId: () => sessionId,
          getSessionFile: () => sessionFile,
          getEntries: () => [],
        },
        isIdle: () => false,
      },
    );
    // Launch observed locally as running; chat completion will be deferred
    // (no message_end), so only passive presence reconciliation may resolve it.
    h.fire('tool_call', {
      toolName: 'subagent_run',
      toolCallId: 'run-w1',
      input: { agent: 'gentle-ai-worker', label: 'wire work' },
    });
    h.fire('tool_result', {
      toolName: 'subagent_run',
      toolCallId: 'run-w1',
      details: { gentleAgents: { taskId: 'w1', agent: 'gentle-ai-worker', status: 'running' } },
    });
    const { createHash } = require('node:crypto');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    // Upstream still lists the delegate running: witness, no completion.
    writeWireSnapshot(presenceRoot, {
      sessionId,
      generation: 1,
      heartbeat: Date.now(),
      tasks: [{ id: 'w1', status: 'running' }],
    });
    h.fire('agent_start', {});
    const running = await waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'work count 1 while the delegate runs',
    );
    assert.equal(running.gentle_roles_v1, 'worker');
    // Upstream settles the delegate: the next generation drops it. The chat
    // result stays deferred — reconciliation must still clear the role.
    writeWireSnapshot(presenceRoot, {
      sessionId,
      generation: 2,
      heartbeat: Date.now(),
      tasks: [],
    });
    const before = received.length;
    h.fire('agent_start', {});
    const cleared = await waitForFrom(
      before,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:0:`),
      5000,
      'work count 0 after witnessed presence absence',
    );
    assert.equal(cleared.gentle_roles_v1, null, 'last delegate completion clears the role');
    assert.equal(
      typeof cleared.gentle_orchestrating_v1,
      'string',
      'principal active retains the orchestrating marker',
    );
  } finally {
    if (prevProfile === undefined) delete process.env.GENTLE_PI_AGENT_HOME;
    else process.env.GENTLE_PI_AGENT_HOME = prevProfile;
    process.env.HERDR_ENV = prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = prevEnv.HERDR_PANE_ID;
    await close();
  }
});

test('deferred chat result still completes the delegate under a settled principal', async () => {
  const { sockPath, received, waitForFrom, close } = await startWireServer();
  const { factory, prevEnv } = await loadWireFactory(sockPath, 'test-pane-deferred');
  try {
    const h = harness();
    factory(h.pi);
    const sessionId = 'sess-wire-deferred';
    const sessionFile = '/tmp/gentle-wire-deferred-session';
    h.fire(
      'session_start',
      {},
      {
        mode: 'tui',
        sessionManager: {
          getSessionId: () => sessionId,
          getSessionFile: () => sessionFile,
          getEntries: () => [],
        },
        isIdle: () => false,
      },
    );
    h.fire('tool_call', {
      toolName: 'subagent_run',
      toolCallId: 'run-d1',
      input: { agent: 'gentle-ai-worker', label: 'deferred work' },
    });
    h.fire('tool_result', {
      toolName: 'subagent_run',
      toolCallId: 'run-d1',
      details: { gentleAgents: { taskId: 'd1', agent: 'gentle-ai-worker', status: 'running' } },
    });
    // Principal settles while the delegate runs; the completion chat is
    // deferred past settlement and arrives late.
    h.fire('agent_settled', {}, { isIdle: () => true });
    const { createHash } = require('node:crypto');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    await waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'running delegate still counted while the principal is settled',
    );
    h.fire('message_end', {
      message: {
        role: 'custom',
        customType: 'gentle-agents.result',
        details: { gentleAgents: { taskId: 'd1', agent: 'gentle-ai-worker', status: 'completed' } },
      },
    });
    // Principal resumes working with no delegates left.
    const before = received.length;
    h.fire('agent_start', {});
    const cleared = await waitForFrom(
      before,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:0:`),
      5000,
      'work count 0 after the deferred completion lands',
    );
    assert.equal(cleared.gentle_roles_v1, null);
    assert.equal(typeof cleared.gentle_orchestrating_v1, 'string');
  } finally {
    process.env.HERDR_ENV = prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = prevEnv.HERDR_PANE_ID;
    await close();
  }
});

// --- Installed single-file boundary ----------------------------------------
// Deployment incident: the installed ~/.pi/agent/extensions/ directory holds
// only one file (a copy per the public installer, or a symlink of the repo
// file). A relative helper import resolves against the installed directory
// and breaks child startup there. These tests simulate the installed
// directory exactly — one state.ts plus a srcText Pi package — and prove the
// deployed file loads and reconciles with no sibling helper present.

function makeInstalledDir() {
  const installedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gentle-installed-'));
  const stubPkg = path.join(installedDir, 'node_modules', '@earendil-works', 'pi-coding-agent');
  fs.mkdirSync(stubPkg, { recursive: true });
  fs.writeFileSync(
    path.join(stubPkg, 'package.json'),
    JSON.stringify({
      name: '@earendil-works/pi-coding-agent',
      version: '0.0.0-test',
      type: 'module',
      exports: { '.': './index.js' },
    }),
  );
  fs.writeFileSync(
    path.join(stubPkg, 'index.js'),
    'export const generateUnifiedPatch = () => { throw new Error("srcText in installed-dir test"); };\n',
  );
  return installedDir;
}

async function loadInstalled(statePath) {
  const prevEnv = {
    HERDR_ENV: process.env.HERDR_ENV,
    HERDR_SOCKET_PATH: process.env.HERDR_SOCKET_PATH,
    HERDR_PANE_ID: process.env.HERDR_PANE_ID,
  };
  process.env.HERDR_ENV = '1';
  process.env.HERDR_SOCKET_PATH = '/tmp/nonexistent-gentle-installed.sock';
  process.env.HERDR_PANE_ID = 'test-pane-installed';
  try {
    return await import(pathToFileURL(statePath).href);
  } finally {
    process.env.HERDR_ENV = prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = prevEnv.HERDR_PANE_ID;
  }
}

function assertLiveHelpers(mod, what) {
  assert.equal(typeof mod.default, 'function', `${what}: default factory must load`);
  for (const name of [
    'resolvePresenceProfile',
    'readPresenceSnapshot',
    'createPresenceReconciler',
    'reconcilePresenceTasks',
  ]) {
    assert.equal(typeof mod[name], 'function', `${what}: ${name} must be live (not a stub)`);
  }
  // Live end-to-end through the installed file: witness then absence.
  const now = Date.now();
  const tasks = new Map([
    ['only', { agent: 'gentle-ai-worker', label: 'only', status: 'running', at: now - 5000 }],
  ]);
  const reconciler = mod.createPresenceReconciler();
  const witnessed = {
    sessionHash: 's',
    incarnation: 'i',
    generation: 1,
    heartbeat: now,
    tasks: [{ id: 'only', agent: 'gentle-ai-worker', label: 'only', status: 'running' }],
  };
  assert.deepEqual(mod.reconcilePresenceTasks(tasks, reconciler, witnessed, now).applied, []);
  const gone = { ...witnessed, generation: 2, tasks: [] };
  const { applied } = mod.reconcilePresenceTasks(tasks, reconciler, gone, now);
  assert.equal(applied.length, 1, `${what}: witnessed absence must complete`);
  assert.equal(tasks.get('only').status, 'completed');
  // And the factory itself must start a session without throwing.
  const h = harness();
  mod.default(h.pi);
  h.fire(
    'session_start',
    {},
    {
      mode: 'tui',
      sessionManager: {
        getSessionId: () => 'sess-installed',
        getSessionFile: () => {
          throw new Error('no session file in tests');
        },
        getEntries: () => [],
      },
      isIdle: () => false,
    },
  );
}

test('installed copy loads self-contained with live reconciliation', async () => {
  const installedDir = makeInstalledDir();
  const statePath = path.join(installedDir, 'gentle-herdr-state.ts');
  fs.copyFileSync(src, statePath);
  assertLiveHelpers(await loadInstalled(statePath), 'installed copy');
});

test('installed symlink loads self-contained with live reconciliation', async () => {
  // ESM realpaths symlinks for bare-package lookup, so an in-process
  // symlink import would resolve the Pi package from the repo tree instead
  // of the simulated installed dir. A child with --preserve-symlinks keeps
  // lookup rooted at the installed dir, exactly like Pi opening the
  // deployed symlink.
  const { execFile } = require('node:child_process');
  const installedDir = makeInstalledDir();
  fs.symlinkSync(src, path.join(installedDir, 'gentle-herdr-state.ts'));
  const script = path.join(installedDir, 'check.mjs');
  fs.writeFileSync(
    script,
    [
      "import * as mod from './gentle-herdr-state.ts';",
      "if (typeof mod.default !== 'function') throw new Error('no default factory');",
      "for (const name of ['resolvePresenceProfile', 'readPresenceSnapshot', 'createPresenceReconciler', 'reconcilePresenceTasks']) {",
      "  if (typeof mod[name] !== 'function') throw new Error('stub: ' + name);",
      '}',
      'const now = Date.now();',
      "const tasks = new Map([['only', { agent: 'a', label: 'only', status: 'running', at: now - 5000 }]]);",
      'const r = mod.createPresenceReconciler();',
      "mod.reconcilePresenceTasks(tasks, r, { sessionHash: 's', incarnation: 'i', generation: 1, heartbeat: now, tasks: [{ id: 'only', agent: 'a', label: 'only', status: 'running' }] }, now);",
      "const { applied } = mod.reconcilePresenceTasks(tasks, r, { sessionHash: 's', incarnation: 'i', generation: 2, heartbeat: now, tasks: [] }, now);",
      "if (applied.length !== 1 || tasks.get('only').status !== 'completed') throw new Error('reconcile dead');",
      "console.log('installed-symlink-ok');",
      '',
    ].join('\n'),
  );
  await new Promise((resolvePromise, reject) => {
    execFile(
      process.execPath,
      ['--preserve-symlinks', script],
      { cwd: installedDir, timeout: 30000 },
      (err, stdout, stderr) => {
        if (err) reject(new Error(`installed symlink load failed: ${stderr || err.message}`));
        else if (!String(stdout).includes('installed-symlink-ok')) {
          reject(new Error('installed symlink check printed no ok marker'));
        } else resolvePromise();
      },
    );
  });
});

test('progress observation does not strand the delegate: absence still resolves', async () => {
  const { sockPath, received, waitForFrom, close } = await startWireServer();
  const { factory, prevEnv } = await loadWireFactory(sockPath, 'test-pane-progress');
  const agentHome = fs.mkdtempSync(path.join(os.tmpdir(), 'gentle-wire-home-'));
  const presenceRoot = wirePresenceRoot(agentHome);
  const prevProfile = process.env.GENTLE_PI_AGENT_HOME;
  process.env.GENTLE_PI_AGENT_HOME = agentHome;
  try {
    const h = harness();
    factory(h.pi);
    const sessionId = 'sess-wire-progress';
    const sessionFile = '/tmp/gentle-wire-progress-session';
    h.fire(
      'session_start',
      {},
      {
        mode: 'tui',
        sessionManager: {
          getSessionId: () => sessionId,
          getSessionFile: () => sessionFile,
          getEntries: () => [],
        },
        isIdle: () => false,
      },
    );
    h.fire('tool_call', {
      toolName: 'subagent_run',
      toolCallId: 'run-p1',
      input: { agent: 'gentle-ai-worker', label: 'progress work' },
    });
    h.fire('tool_result', {
      toolName: 'subagent_run',
      toolCallId: 'run-p1',
      details: { gentleAgents: { taskId: 'p1', agent: 'gentle-ai-worker', status: 'running' } },
    });
    const { createHash } = require('node:crypto');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    writeWireSnapshot(presenceRoot, {
      sessionId,
      generation: 1,
      heartbeat: Date.now(),
      tasks: [{ id: 'p1', status: 'running' }],
    });
    h.fire('agent_start', {});
    await waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'work count 1 while the delegate runs',
    );
    // A same-status progress read (status poll, still running) bumps recency
    // but starts no new execution: the presence witness must survive it.
    h.fire('tool_result', {
      toolName: 'subagent_status',
      toolCallId: 'status-p1',
      details: { gentleAgents: { taskId: 'p1', agent: 'gentle-ai-worker', status: 'running' } },
    });
    // Upstream settles the delegate while the chat result stays deferred.
    writeWireSnapshot(presenceRoot, {
      sessionId,
      generation: 2,
      heartbeat: Date.now(),
      tasks: [],
    });
    const before = received.length;
    h.fire('agent_start', {});
    const cleared = await waitForFrom(
      before,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:0:`),
      5000,
      'work count 0 after witnessed absence past a progress read',
    );
    assert.equal(cleared.gentle_roles_v1, null, 'progress must not strand the role');
    assert.equal(
      typeof cleared.gentle_orchestrating_v1,
      'string',
      'principal active retains the orchestrating marker',
    );
  } finally {
    if (prevProfile === undefined) delete process.env.GENTLE_PI_AGENT_HOME;
    else process.env.GENTLE_PI_AGENT_HOME = prevProfile;
    process.env.HERDR_ENV = prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = prevEnv.HERDR_PANE_ID;
    await close();
  }
});

// The count, role words and names are the intersection of the local task map
// with the ids a valid presence snapshot lists running. A record the upstream
// store does not list is not running whatever the local map still says, so a
// stranded record (epoch bumped after its last witnessed generation, final
// never delivered) contributes no count, no role and no name and an idle
// session reaches idle.
test('T1 count source: a stranded running record contributes no count, role or name', async () => {
  const { sockPath, received, waitForFrom, close } = await startWireServer();
  const { factory, prevEnv } = await loadWireFactory(sockPath, 'test-pane-stranded');
  const agentHome = fs.mkdtempSync(path.join(os.tmpdir(), 'gentle-wire-home-'));
  const presenceRoot = wirePresenceRoot(agentHome);
  const prevProfile = process.env.GENTLE_PI_AGENT_HOME;
  process.env.GENTLE_PI_AGENT_HOME = agentHome;
  try {
    const h = harness();
    factory(h.pi);
    const sessionId = 'sess-wire-stranded';
    const sessionFile = '/tmp/gentle-wire-stranded-session';
    h.fire(
      'session_start',
      {},
      {
        mode: 'tui',
        sessionManager: {
          getSessionId: () => sessionId,
          getSessionFile: () => sessionFile,
          getEntries: () => [],
        },
        isIdle: () => false,
      },
    );
    launchRunning(h, 'run-st1', 'st1', 'gentle-ai-worker');
    launchRunning(h, 'run-st2', 'st2', 'gentle-ai-explore');
    const { createHash } = require('node:crypto');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    writeWireSnapshot(presenceRoot, {
      sessionId,
      generation: 1,
      heartbeat: Date.now(),
      tasks: [
        { id: 'st1', status: 'running' },
        { id: 'st2', status: 'running' },
      ],
    });
    h.fire('agent_start', {});
    const both = await waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'both listed runs counted',
    );
    assert.equal(both.gentle_roles_v1, 'worker,explorer');
    // The live trigger: a resume reuses the id and bumps its execution epoch
    // after the last generation that witnessed it, while the upstream store
    // stops listing the finished run and never delivers its final.
    h.fire('tool_call', {
      toolName: 'subagent_continue',
      toolCallId: 'resume-st2',
      input: { task_id: 'st2', prompt: 'keep going' },
    });
    h.fire('tool_result', {
      toolName: 'subagent_continue',
      toolCallId: 'resume-st2',
      details: { gentleAgents: { taskId: 'st2', agent: 'gentle-ai-explore', status: 'running' } },
    });
    writeWireSnapshot(presenceRoot, {
      sessionId,
      generation: 2,
      heartbeat: Date.now(),
      tasks: [{ id: 'st1', status: 'running' }],
    });
    const before = received.length;
    h.fire('agent_start', {});
    const live = await waitForFrom(
      before,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'only the run the snapshot lists stays counted',
    );
    assert.equal(live.gentle_roles_v1, 'worker', 'the stranded record contributes no role word');
    assert.equal(live.gentle_names_v1, 'st1 work', 'the stranded record contributes no name');
    // The stranded record finalizes locally so the last beat is a genuinely
    // idle session: it must read idle, never a stale role or count.
    h.fire('agent_settled', {}, { isIdle: () => true });
    h.fire('message_end', {
      message: {
        role: 'custom',
        customType: 'gentle-agents.result',
        details: { gentleAgents: { taskId: 'st2', agent: 'gentle-ai-explore', status: 'completed' } },
      },
    });
    h.fire('message_end', {
      message: {
        role: 'custom',
        customType: 'gentle-agents.result',
        details: { gentleAgents: { taskId: 'st1', agent: 'gentle-ai-worker', status: 'completed' } },
      },
    });
    const idleBefore = received.length;
    h.fire('agent_start', {});
    const idle = await waitForFrom(
      idleBefore,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:0:`),
      5000,
      'count 0 with no roles once the runs finished',
    );
    assert.equal(idle.gentle_roles_v1, null, 'an idle session keeps no role word');
    assert.equal(idle.gentle_names_v1, null, 'an idle session keeps no name');
  } finally {
    if (prevProfile === undefined) delete process.env.GENTLE_PI_AGENT_HOME;
    else process.env.GENTLE_PI_AGENT_HOME = prevProfile;
    process.env.HERDR_ENV = prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = prevEnv.HERDR_PANE_ID;
    await close();
  }
});

// The snapshot is the authoritative display source only while it is evidence:
// a stale header yields no snapshot, and the local map then stands in full.
// Never zero — a zero fallback would flip the consumer's done gate and hide
// real running work.
test('T1 count source: no valid snapshot falls back to the local map, never to zero', async () => {
  const { sockPath, received, waitForFrom, close } = await startWireServer();
  const { factory, prevEnv } = await loadWireFactory(sockPath, 'test-pane-stale-snapshot');
  const agentHome = fs.mkdtempSync(path.join(os.tmpdir(), 'gentle-wire-home-'));
  const presenceRoot = wirePresenceRoot(agentHome);
  const prevProfile = process.env.GENTLE_PI_AGENT_HOME;
  process.env.GENTLE_PI_AGENT_HOME = agentHome;
  try {
    const h = harness();
    factory(h.pi);
    const sessionId = 'sess-wire-stale-snapshot';
    const sessionFile = '/tmp/gentle-wire-stale-snapshot-session';
    h.fire(
      'session_start',
      {},
      {
        mode: 'tui',
        sessionManager: {
          getSessionId: () => sessionId,
          getSessionFile: () => sessionFile,
          getEntries: () => [],
        },
        isIdle: () => false,
      },
    );
    launchRunning(h, 'run-fb1', 'fb1', 'gentle-ai-worker');
    launchRunning(h, 'run-fb2', 'fb2', 'gentle-ai-explore');
    // A heartbeat older than the freshness bound elects nothing, so the beat
    // has no snapshot even though the run is genuinely live.
    writeWireSnapshot(presenceRoot, {
      sessionId,
      generation: 1,
      heartbeat: Date.now() - 60000,
      tasks: [],
    });
    h.fire('agent_start', {});
    const { createHash } = require('node:crypto');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    const beat = await waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'the local map still supplies the count without a valid snapshot',
    );
    assert.equal(beat.gentle_roles_v1, 'worker,explorer');
    assert.equal(beat.gentle_names_v1, 'fb1 work,fb2 work');
    assert.equal(received.length > 0, true);
  } finally {
    if (prevProfile === undefined) delete process.env.GENTLE_PI_AGENT_HOME;
    else process.env.GENTLE_PI_AGENT_HOME = prevProfile;
    process.env.HERDR_ENV = prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = prevEnv.HERDR_PANE_ID;
    await close();
  }
});

// --- T2 ask/review observation -------------------------------------------
// The native questionnaire emits `gentle-pi:ask-user-question:blocked`
// independently of the choice leg and the rpiv legacy leg (upstream
// gentle-ai.ts keeps three independent flags): closing one leg must never
// erase another still-open leg, and all three share one intent episode.
// The review sidebar publishes session-bound observational snapshots on
// `gentle-ai:review-sidebar`, but entry publishes fire before the forecast
// branch, so no snapshot proves execution: the producer observes none of
// them. Real execution tracks call ids via tool_execution_start/end plus
// tool_result; `assess` never lights review.

test('native questionnaire leg holds ask independently of choice and legacy', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fireEvent('gentle-pi:ask-user-question:blocked', { active: true });
  let labels = blockedLabels(h);
  assert.equal(labels.length, 1);
  const intent = labels[0].label;
  assert.match(intent, /^ask:/);
  h.fireEvent('gentle-pi:ask-user-choice:blocked', { active: true });
  assert.equal(blockedLabels(h).length, 1);
  h.fireEvent('gentle-pi:ask-user-choice:blocked', { active: false });
  assert.equal(blockedLabels(h).length, 1, 'choice close must not erase the questionnaire leg');
  h.fireEvent('rpiv:ask-user:blocked', { active: true });
  assert.equal(blockedLabels(h).length, 1);
  h.fireEvent('rpiv:ask-user:blocked', { active: false });
  assert.equal(blockedLabels(h).length, 1, 'legacy close must not erase the native leg');
  assert.equal(blockedLabels(h)[0].label, intent, 'one intent episode across all three legs');
  h.fireEvent('gentle-pi:ask-user-question:blocked', { active: false });
  labels = blockedLabels(h);
  assert.equal(labels.length, 2);
  assert.deepEqual(labels[1], { active: false });
});

test('choice leg survives a native questionnaire close', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fireEvent('gentle-pi:ask-user-choice:blocked', { active: true });
  const intent = blockedLabels(h)[0].label;
  h.fireEvent('gentle-pi:ask-user-question:blocked', { active: true });
  assert.equal(blockedLabels(h).length, 1);
  h.fireEvent('gentle-pi:ask-user-question:blocked', { active: false });
  assert.equal(blockedLabels(h).length, 1, 'questionnaire close must not erase the choice leg');
  assert.equal(blockedLabels(h)[0].label, intent);
  h.fireEvent('gentle-pi:ask-user-choice:blocked', { active: false });
  assert.deepEqual(blockedLabels(h)[1], { active: false });
});

test('stray sidebar snapshots never hold review; terminal clears the hint', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h, 'sess-1');
  // A stray call-start hint with no executing capture holds nothing.
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'sess-1',
    snapshot: { state: 'reviewing', scope: 'plan.md' },
  });
  assert.equal(blockedLabels(h).length, 0, 'stray reviewing must not stick review');
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'sess-1',
    snapshot: { state: 'closed', scope: 'plan.md' },
  });
  assert.equal(blockedLabels(h).length, 0, 'terminal clears the hint with no label churn');
});

test('lifecycle snapshots never imply execution', async () => {
  const { default: factory } = await factoryPromise;
  for (const state of ['in_review', 'approved', 'correction', 'consent', 'forecast']) {
    const h = harness();
    factory(h.pi);
    startRootSession(h, 'sess-1');
    h.fireEvent('gentle-ai:review-sidebar', {
      sessionId: 'sess-1',
      snapshot: { state, scope: 'plan.md' },
    });
    assert.equal(blockedLabels(h).length, 0, `${state} must not light review alone`);
  }
});

test('sidebar snapshots validate session ownership and shape', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h, 'sess-1');
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'other',
    snapshot: { state: 'reviewing', scope: 'plan.md' },
  });
  h.fireEvent('gentle-ai:review-sidebar', { sessionId: 'sess-1' });
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'sess-1',
    snapshot: { state: 'nope', scope: 'plan.md' },
  });
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'sess-1',
    snapshot: { state: 'reviewing', scope: '' },
  });
  assert.equal(blockedLabels(h).length, 0);
  startRootSession(h, 'sess-2');
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'sess-1',
    snapshot: { state: 'reviewing', scope: 'plan.md' },
  });
  assert.equal(blockedLabels(h).length, 0, 'stale previous session must stay ignored');
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'sess-2',
    snapshot: { state: 'checking', scope: 'plan.md' },
  });
  assert.equal(blockedLabels(h).length, 0, 'checking never holds review, even for the own session');
});

test('terminal sidebar snapshot never clears an unrelated in-flight call', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h, 'sess-1');
  const ackedUnrelated = { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true };
  h.fire('tool_execution_start', { toolCallId: 'c1', toolName: 'gentle_review_capture', args: ackedUnrelated });
  assert.match(blockedLabels(h)[0].label, /^review:/);
  for (const state of ['closed', 'declined', 'unknown', 'consent', 'forecast', 'in_review']) {
    h.fireEvent('gentle-ai:review-sidebar', {
      sessionId: 'sess-1',
      snapshot: { state, scope: 'plan.md' },
    });
  }
  assert.equal(blockedLabels(h).length, 1, 'no terminal snapshot clears a tracked call');
  h.fire('tool_result', { toolName: 'gentle_review_capture', toolCallId: 'c1' });
  assert.deepEqual(blockedLabels(h)[1], { active: false });
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'sess-1',
    snapshot: { state: 'consent', scope: 'plan.md' },
  });
  assert.equal(blockedLabels(h).length, 2, 'result after close leaves no review behind');
});

test('assess never lights review on any execution seam', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fire('tool_call', {
    toolName: 'gentle_review',
    toolCallId: 'a1',
    input: { operation: 'assess' },
  });
  h.fire('tool_execution_start', { toolCallId: 'a1', toolName: 'gentle_review', args: { operation: 'assess' } });
  h.fire('tool_execution_end', { toolCallId: 'a1', toolName: 'gentle_review' });
  h.fire('tool_result', { toolName: 'gentle_review', toolCallId: 'a1' });
  assert.equal(blockedLabels(h).length, 0, 'assess must stay out of the review leg');
});

test('tool_execution_end clears a review call missing its tool_result', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fire('tool_execution_start', {
    toolCallId: 'c9',
    toolName: 'gentle_review_capture',
    args: { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true },
  });
  assert.match(blockedLabels(h)[0].label, /^review:/);
  h.fire('tool_execution_end', {
    toolCallId: 'c9',
    toolName: 'gentle_review_capture',
    isError: true,
  });
  const labels = blockedLabels(h);
  assert.equal(labels.length, 2);
  assert.deepEqual(labels[1], { active: false });
});

test('shutdown clears executing review', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h, 'sess-1');
  h.fire('tool_execution_start', {
    toolCallId: 'c1',
    toolName: 'gentle_review_capture',
    args: { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true },
  });
  assert.equal(blockedLabels(h).length, 1);
  h.fire('session_shutdown', {});
  assert.deepEqual(blockedLabels(h)[1], { active: false });
});

test('dual-seam normal flow stays one episode; start never routes to ask', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  const ackedDual = { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true };
  // Production order tool_call → execution_start for the same id: proposal
  // stays silent, execution opens exactly one label.
  h.fire('tool_call', { toolName: 'gentle_review_capture', toolCallId: 'c2', input: ackedDual });
  assert.equal(blockedLabels(h).length, 0, 'proposal must not open review');
  h.fire('tool_execution_start', { toolCallId: 'c2', toolName: 'gentle_review_capture', args: ackedDual });
  assert.equal(blockedLabels(h).length, 1);
  h.fire('tool_execution_end', { toolCallId: 'c2', toolName: 'gentle_review_capture' });
  assert.deepEqual(blockedLabels(h)[1], { active: false });
  // A start seen via execution start alone still never holds ask.
  h.fire('tool_execution_start', {
    toolCallId: 's9',
    toolName: 'gentle_review',
    args: { operation: 'start', input: { mode: 'ordinary' } },
  });
  assert.equal(blockedLabels(h).length, 2, 'start must never route to ask');
  h.fire('tool_execution_end', { toolCallId: 's9', toolName: 'gentle_review' });
  assert.equal(blockedLabels(h).length, 2);
});

// --- T2 context-reset regressions ----------------------------------------
// Actual upstream order: execution_start -> tool_call -> sidebar
// checking/reviewing inside execute, completion BEFORE tool_result/end. The
// producer observes none of the sidebar signals: only the acknowledged
// execution's own end seams release review — never left indefinite, never
// clearing an unrelated tracked call's true execution. session_tree and
// same-session re-announcements carry no review state and are no-ops.

test('sidebar noise and tree reset never disturb acked execution release', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h, 'sess-1');
  // Acknowledged execution holds review; sidebar noise is fully inert.
  h.fire('tool_execution_start', {
    toolCallId: 'c1',
    toolName: 'gentle_review_capture',
    args: { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true },
  });
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'sess-1',
    snapshot: { state: 'reviewing', scope: 'plan.md' },
  });
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'sess-1',
    snapshot: { state: 'forecast', scope: 'plan.md' },
  });
  assert.match(blockedLabels(h)[0].label, /^review:/);
  assert.equal(blockedLabels(h).length, 1, 'sidebar noise must not churn the episode');
  // Same-session tree rebuild carries no review state: still holding.
  h.fire('session_tree', {});
  assert.equal(blockedLabels(h).length, 1, 'reset alone must not clear true execution');
  // The span ends with no tool_result: review must drop on the end seam.
  h.fire('tool_execution_end', { toolCallId: 'c1', toolName: 'gentle_review_capture' });
  const labels = blockedLabels(h);
  assert.equal(labels.length, 2);
  assert.deepEqual(labels[1], { active: false });
});

test('same-id session_start never disturbs execution state', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h, 'sess-1');
  // No observer hint exists anymore: stray sidebar signals stay dark.
  h.fire('tool_execution_start', { toolCallId: 'c1', toolName: 'gentle_review_capture', args: {} });
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'sess-1',
    snapshot: { state: 'reviewing', scope: 'plan.md' },
  });
  assert.equal(blockedLabels(h).length, 0);
  startRootSession(h, 'sess-1');
  assert.equal(blockedLabels(h).length, 0, 'same-session re-announcement is a no-op for review');
  // Acknowledged execution survives the same reset untouched.
  h.fire('tool_execution_start', {
    toolCallId: 'c2',
    toolName: 'gentle_review_capture',
    args: { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true },
  });
  assert.match(blockedLabels(h)[0].label, /^review:/);
  startRootSession(h, 'sess-1');
  assert.equal(blockedLabels(h).length, 1, 'true execution survives the re-announcement');
  h.fire('tool_execution_end', { toolCallId: 'c1', toolName: 'gentle_review_capture' });
  h.fire('tool_execution_end', { toolCallId: 'c2', toolName: 'gentle_review_capture' });
  assert.deepEqual(blockedLabels(h)[1], { active: false });
});

test('one ending call keeps the remaining overlap review', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h, 'sess-1');
  const ackedOverlapA = { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true };
  const ackedOverlapB = { lineageId: 'lin-1', collectBindings: ['{}'], reviewerRunAcknowledged: true };
  h.fire('tool_execution_start', { toolCallId: 'c1', toolName: 'gentle_review_capture', args: ackedOverlapA });
  h.fire('tool_execution_start', { toolCallId: 'c2', toolName: 'gentle_review_capture_group', args: ackedOverlapB });
  const review = blockedLabels(h)[0].label;
  assert.match(review, /^review:/);
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'sess-1',
    snapshot: { state: 'checking', scope: 'plan.md' },
  });
  h.fire('tool_result', { toolName: 'gentle_review_capture', toolCallId: 'c1' });
  assert.equal(blockedLabels(h).length, 1, 'ending one span must not clear the other');
  assert.equal(blockedLabels(h)[0].label, review);
  h.fire('tool_result', { toolName: 'gentle_review_capture_group', toolCallId: 'c2' });
  assert.deepEqual(blockedLabels(h)[1], { active: false });
});

test('abort after reset leaves no review behind', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h, 'sess-1');
  h.fire('tool_execution_start', {
    toolCallId: 'c1',
    toolName: 'gentle_review_capture',
    args: { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true },
  });
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'sess-1',
    snapshot: { state: 'reviewing', scope: 'plan.md' },
  });
  assert.match(blockedLabels(h)[0].label, /^review:/);
  h.fire('session_tree', {});
  // Abort: end seam with no tool_result and suppressed completion.
  h.fire('tool_execution_end', {
    toolCallId: 'c1',
    toolName: 'gentle_review_capture',
    isError: true,
  });
  const labels = blockedLabels(h);
  assert.equal(labels.length, 2, 'aborted span after reset must fully clear');
  assert.deepEqual(labels[1], { active: false });
});

test('start resolution after reset leaves neither ask nor review', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h, 'sess-1');
  // Starts never speculate ask, even across a publisher reset.
  h.fire('tool_call', {
    toolName: 'gentle_review',
    toolCallId: 's1',
    input: { operation: 'start', input: { mode: 'ordinary' } },
  });
  h.fire('tool_execution_start', {
    toolCallId: 's1',
    toolName: 'gentle_review',
    args: { operation: 'start', input: { mode: 'ordinary' } },
  });
  assert.equal(blockedLabels(h).length, 0);
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'sess-1',
    snapshot: { state: 'checking', scope: 'plan.md' },
  });
  assert.equal(blockedLabels(h).length, 0, 'checking never lights review');
  h.fire('session_tree', {});
  h.fire('tool_result', { toolName: 'gentle_review', toolCallId: 's1' });
  h.fire('tool_execution_end', { toolCallId: 's1', toolName: 'gentle_review' });
  assert.equal(blockedLabels(h).length, 0, 'start end after reset leaves nothing behind');
});

// --- T2b judge mapping, oldest-first order, running-only count ----------
// Producer wire: jd-judge-a/jd-judge-b/jd-fix-agent map to a distinct
// `judge` slug (never rdd); roles CSV is oldest-first by immutable
// first-seen (progress reads never reorder); gentle_work_v1 counts actual
// running agents only (queued/waiting/pending never count); pending
// launches stay role-only hints with no double count.

async function startT2bWire(t2bPaneId) {
  const { sockPath, received, waitForFrom, close } = await startWireServer();
  const { factory, prevEnv } = await loadWireFactory(sockPath, t2bPaneId);
  return { sockPath, received, waitForFrom, close, factory, prevEnv };
}

function t2bSessionFile(paneId) {
  return `/tmp/gentle-t2b-${paneId}-session`;
}

function startT2bSession(h, sessionId, sessionFile) {
  h.fire(
    'session_start',
    {},
    {
      mode: 'tui',
      sessionManager: {
        getSessionId: () => sessionId,
        getSessionFile: () => sessionFile,
        getEntries: () => [],
      },
      isIdle: () => false,
    },
  );
}

function launchRunning(h, callId, taskId, agent) {
  h.fire('tool_call', { toolName: 'subagent_run', toolCallId: callId, input: { agent, label: `${taskId} work` } });
  h.fire('tool_result', {
    toolName: 'subagent_run',
    toolCallId: callId,
    details: { gentleAgents: { taskId, agent, status: 'running' } },
  });
}

test('T2b RED: judge agents map distinctly; oldest-first; progress never reorders', async () => {
  const wire = await startT2bWire('test-pane-t2b-judge');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('judge');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-t2b-judge', sessionFile);
    launchRunning(h, 'run-j1', 'j1', 'jd-judge-a');
    launchRunning(h, 'run-j2', 'j2', 'jd-fix-agent');
    launchRunning(h, 'run-w1', 'w1', 'gentle-ai-worker');
    const twoPlus = await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:3:`),
      5000,
      'three running delegates counted',
    );
    assert.equal(twoPlus.gentle_roles_v1, 'judge,worker', 'oldest-first: judge oldest, worker last');
    // Same-status progress on the oldest must not reorder.
    h.fire('tool_result', {
      toolName: 'subagent_status',
      toolCallId: 'status-j1',
      details: { gentleAgents: { taskId: 'j1', agent: 'jd-judge-a', status: 'running' } },
    });
    await new Promise((r) => setTimeout(r, 350));
    const before = wire.received.length;
    h.fire('agent_start', {});
    const stable = await wire.waitForFrom(
      before,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:3:`),
      5000,
      'count stable past a progress read',
    );
    assert.equal(stable.gentle_roles_v1, 'judge,worker', 'progress must not reorder oldest-first');
  } finally {
    process.env.HERDR_ENV = wire.prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = wire.prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = wire.prevEnv.HERDR_PANE_ID;
    await wire.close();
  }
});

test('T2b RED: queued/waiting/pending never count; mixed completion keeps the survivor role', async () => {
  const wire = await startT2bWire('test-pane-t2b-count');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('count');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-t2b-count', sessionFile);
    launchRunning(h, 'run-e1', 'e1', 'gentle-ai-explore');
    launchRunning(h, 'run-e2', 'e2', 'gentle-ai-explore');
    launchRunning(h, 'run-e3', 'e3', 'gentle-ai-explore');
    const three = await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:3:`),
      5000,
      'three explorers counted',
    );
    assert.equal(three.gentle_roles_v1, 'explorer');
    // Queued + waiting never count; the in-flight launch counts once (T5/S11:
    // the count is the union of running records and in-flight launches).
    h.fire('tool_result', {
      toolName: 'subagent_run',
      toolCallId: 'run-q1',
      details: { gentleAgents: { taskId: 'q1', agent: 'gentle-ai-worker', status: 'queued' } },
    });
    h.fire('tool_result', {
      toolName: 'subagent_run',
      toolCallId: 'run-wait1',
      details: { gentleAgents: { taskId: 'wait1', agent: 'gentle-ai-worker', status: 'waiting' } },
    });
    h.fire('tool_call', {
      toolName: 'subagent_run',
      toolCallId: 'pending-1',
      input: { agent: 'gentle-ai-worker', label: 'pending work' },
    });
    await new Promise((r) => setTimeout(r, 350));
    const before = wire.received.length;
    h.fire('agent_start', {});
    const counted = await wire.waitForFrom(
      before,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:4:`),
      5000,
      'queued/waiting never count while the in-flight launch counts once',
    );
    assert.equal(counted.gentle_roles_v1, 'explorer,worker', 'the pending hint merges its role, never a second entry');
    // Complete two explorers via background results; one explorer left: count 1, role only.
    h.fire('message_end', {
      message: {
        role: 'custom',
        customType: 'gentle-agents.result',
        details: { gentleAgents: { taskId: 'e1', agent: 'gentle-ai-explore', status: 'completed' } },
      },
    });
    h.fire('message_end', {
      message: {
        role: 'custom',
        customType: 'gentle-agents.result',
        details: { gentleAgents: { taskId: 'e2', agent: 'gentle-ai-explore', status: 'completed' } },
      },
    });
    // Cancel the queued worker and finish the pending hint via a failed launch result.
    h.fire('tool_call', { toolName: 'subagent_cancel', toolCallId: 'cancel-1', input: { task_id: 'q1' } });
    h.fire('tool_result', { toolName: 'subagent_run', toolCallId: 'pending-1', isError: true });
    const beforeSingle = wire.received.length;
    h.fire('agent_start', {});
    const single = await wire.waitForFrom(
      beforeSingle,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'single survivor counted once',
    );
    assert.equal(single.gentle_roles_v1, 'explorer', 'one explorer left (the consumer renders the bare role word)');
  } finally {
    process.env.HERDR_ENV = wire.prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = wire.prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = wire.prevEnv.HERDR_PANE_ID;
    await wire.close();
  }
});

test('T2b RED: session reset clears prior running roles (no stale counts)', async () => {
  const wire = await startT2bWire('test-pane-t2b-reset');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('reset');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-t2b-a', sessionFile);
    launchRunning(h, 'run-a1', 'a1', 'gentle-ai-worker');
    await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'first session counted',
    );
    startT2bSession(h, 'sess-t2b-b', sessionFile);
    const before = wire.received.length;
    h.fire('agent_start', {});
    const cleared = await wire.waitForFrom(
      before,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:0:`),
      5000,
      'new session starts at zero with no stale roles',
    );
    assert.equal(cleared.gentle_roles_v1, null);
  } finally {
    process.env.HERDR_ENV = wire.prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = wire.prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = wire.prevEnv.HERDR_PANE_ID;
    await wire.close();
  }
});

// --- Herdr byte ceiling: every published token value ≤ 512 UTF-8 bytes -----
// Herdr rejects the WHOLE `pane.report_metadata` beat when any single token
// value exceeds 512 BYTES. The producer bounded its CSV values in JS
// characters, so eight distinct 64-character Japanese labels (inside every
// documented character cap, ~1500 bytes on the wire) published
// `gentle_names_v1` far past the ceiling and Herdr dropped the entire beat —
// names, roles, work and every marker together — leaving the pane on
// its 60 s TTL.
const MAX_HERDR_TOKEN_BYTES = 512;

// 64 characters: two ASCII digits plus 62 CJK characters at 3 UTF-8 bytes
// each, distinct per delegate and inside every documented character cap.
function multibyteLabel(at) {
  return `${String(at).padStart(2, '0')}${'作業'.repeat(31)}`;
}

function launchLabeled(h, callId, taskId, agent, label) {
  h.fire('tool_call', { toolName: 'subagent_run', toolCallId: callId, input: { agent, label } });
  h.fire('tool_result', {
    toolName: 'subagent_run',
    toolCallId: callId,
    details: { gentleAgents: { taskId, agent, status: 'running' } },
  });
}

function overCapTokens(tokens) {
  return Object.entries(tokens)
    .filter(([, value]) => typeof value === 'string' && Buffer.byteLength(value, 'utf8') > MAX_HERDR_TOKEN_BYTES)
    .map(([name, value]) => ({ name, bytes: Buffer.byteLength(value, 'utf8') }));
}

// Use a throwaway agent home and enforce Herdr's byte ceiling on the wire.
async function startByteBoundWire(paneId, sessionId, name, wireOptions = {}) {
  const wire = await startWireServer(wireOptions);
  const { factory, prevEnv } = await loadWireFactory(wire.sockPath, paneId);
  const agentHome = fs.mkdtempSync(path.join(os.tmpdir(), `gentle-bytes-home-${name}-`));
  const prevHome = process.env.GENTLE_PI_AGENT_HOME;
  process.env.GENTLE_PI_AGENT_HOME = agentHome;
  const h = harness();
  factory(h.pi);
  const sessionFile = `/tmp/gentle-bytes-${name}-session`;
  const { createHash } = require('node:crypto');
  startT2bSession(h, sessionId, sessionFile);
  return {
    wire,
    h,
    prevEnv,
    prevHome,
    paneHash: createHash('sha256').update(sessionFile, 'utf8').digest('base64url'),
  };
}

async function stopByteBoundWire(state) {
  if (state.prevHome === undefined) delete process.env.GENTLE_PI_AGENT_HOME;
  else process.env.GENTLE_PI_AGENT_HOME = state.prevHome;
  process.env.HERDR_ENV = state.prevEnv.HERDR_ENV;
  process.env.HERDR_SOCKET_PATH = state.prevEnv.HERDR_SOCKET_PATH;
  process.env.HERDR_PANE_ID = state.prevEnv.HERDR_PANE_ID;
  await state.wire.close();
}

test('Herdr byte ceiling: a multibyte session publishes only values at or under 512 bytes', async () => {
  const state = await startByteBoundWire('test-pane-bytes', 'sess-bytes', 'multibyte');
  const { wire, h, paneHash } = state;
  try {
    for (let index = 1; index <= 8; index += 1) {
      launchLabeled(h, `run-m${index}`, `m${index}`, 'gentle-ai-worker', multibyteLabel(index));
    }
    const beat = await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:8:`),
      5000,
      'eight running multibyte delegates',
    );
    assert.deepEqual(overCapTokens(beat), [], 'every published token value must fit 512 UTF-8 bytes');
    // The byte bound must not cost the documented semantics: eight distinct
    // one role word and advisory names that are whole labels. The retired
    // disclosure token is explicitly cleared to remove stale pane metadata.
    assert.equal(beat.gentle_subs_v1, null);
    assert.equal(beat.gentle_roles_v1, 'worker');
    const labels = Array.from({ length: 8 }, (_, at) => multibyteLabel(at + 1));
    const names = beat.gentle_names_v1.split(',');
    assert.ok(names.length >= 1, 'advisory names survive the byte bound');
    for (const name of names) assert.ok(labels.includes(name), `whole label expected, saw ${name}`);
  } finally {
    await stopByteBoundWire(state);
  }
});

test('Herdr byte ceiling: the widest documented beat is accepted whole, never partially', async () => {
  const state = await startByteBoundWire('test-pane-bytes-wide', 'sess-bytes-wide', 'wide', {
    maxTokenBytes: MAX_HERDR_TOKEN_BYTES,
  });
  const { wire, h, paneHash } = state;
  try {
    h.fire('agent_start', {});
    for (let index = 1; index <= 8; index += 1) {
      launchLabeled(h, `run-w${index}`, `w${index}`, 'gentle-ai-worker', multibyteLabel(index));
    }
    h.fire('tool_execution_start', { toolCallId: 'ask-wide', toolName: 'ask_user_choice', args: {} });
    h.fire('tool_execution_start', {
      toolCallId: 'review-wide',
      toolName: 'gentle_review_capture',
      args: { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true },
    });
    const beat = await wire.waitForFrom(
      0,
      (p) =>
        p.gentle_ask_v1 !== null &&
        p.gentle_review_v1 !== null &&
        typeof p.gentle_work_v1 === 'string' &&
        p.gentle_work_v1.startsWith(`${paneHash}:8:`),
      5000,
      'the widest documented beat',
    );
    assert.deepEqual(
      wire.rejections.map((rejection) => rejection.names),
      [],
      'Herdr must accept the widest beat whole',
    );
    // Nothing is dropped with a sibling token: every documented value rides in
    // the one accepted report instead of being cleared by a rejected beat.
    for (const name of [
      'gentle_work_v1',
      'gentle_names_v1',
      'gentle_roles_v1',
      'gentle_ask_v1',
      'gentle_review_v1',
      'gentle_orchestrating_v1',
      'gentle_principal_v1',
    ]) {
      assert.ok(name in beat, `${name} must ride in the accepted beat`);
      assert.notEqual(beat[name], null, `${name} must not be cleared in the widest beat`);
    }
    assert.equal(beat.gentle_subs_v1, null);
    assert.deepEqual(overCapTokens(beat), [], 'the accepted beat stays inside the ceiling');
  } finally {
    await stopByteBoundWire(state);
  }
});

test('Herdr byte ceiling: an over-long astral label truncates on a character boundary', async () => {
  const state = await startByteBoundWire('test-pane-bytes-astral', 'sess-bytes-astral', 'astral');
  const { wire, h, paneHash } = state;
  try {
    // 80 astral characters: 160 UTF-16 units and 320 UTF-8 bytes. The 64-unit
    // label cap must cut on a character boundary — 32 whole characters — and
    // never leave a lone surrogate half on the wire.
    launchLabeled(h, 'run-a1', 'a1', 'gentle-ai-worker', '🛠'.repeat(80));
    const beat = await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'one running delegate with an astral label',
    );
    assert.equal(beat.gentle_names_v1, '🛠'.repeat(32));
    assert.deepEqual(overCapTokens(beat), []);
  } finally {
    await stopByteBoundWire(state);
  }
});

// --- T2b sound presence firstSeen refinement --------------------------------
// Uses the already-imported srcText module's named exports directly: a
// sound earlier same-binding createdAt corrects a late local firstSeen
// (backfills tasks that lack one); future or later timestamps never move
// it, and epochs/witness state are untouched (T1 preserved).
test('sound presence createdAt refines firstSeen; unsound timestamps never move it', async () => {
  const mod = await factoryPromise;
  const now = Date.now();
  const tasks = new Map([
    ['a', { agent: 'gentle-ai-worker', label: 'a', status: 'running', at: now - 1000, firstSeen: now - 1000, epoch: 0 }],
    ['b', { agent: 'gentle-ai-explore', label: 'b', status: 'running', at: now - 900, firstSeen: now - 900, epoch: 0 }],
    ['c', { agent: 'gentle-ai-verify', label: 'c', status: 'running', at: now - 800, epoch: 0 }],
  ]);
  const reconciler = mod.createPresenceReconciler();
  const snap1 = {
    sessionHash: 's',
    incarnation: 'i',
    generation: 1,
    heartbeat: now,
    tasks: [
      { id: 'a', agent: 'gentle-ai-worker', label: 'a', status: 'running', createdAt: now - 5000, startedAt: now - 5000 },
      { id: 'b', agent: 'gentle-ai-explore', label: 'b', status: 'running', createdAt: now - 4000, startedAt: now - 4000 },
      { id: 'c', agent: 'gentle-ai-verify', label: 'c', status: 'running', createdAt: now - 6000, startedAt: now - 6000 },
    ],
  };
  mod.reconcilePresenceTasks(tasks, reconciler, snap1, now);
  assert.equal(tasks.get('a').firstSeen, now - 5000, 'earlier sound timestamp corrects late sighting');
  assert.equal(tasks.get('b').firstSeen, now - 4000);
  assert.equal(tasks.get('c').firstSeen, now - 6000, 'missing firstSeen backfilled');
  const snap2 = {
    sessionHash: 's',
    incarnation: 'i',
    generation: 2,
    heartbeat: now,
    tasks: [
      { id: 'a', agent: 'gentle-ai-worker', label: 'a', status: 'running', createdAt: now + 999999, startedAt: now + 999999 },
      { id: 'b', agent: 'gentle-ai-explore', label: 'b', status: 'running', createdAt: now - 100, startedAt: now - 100 },
      { id: 'c', agent: 'gentle-ai-verify', label: 'c', status: 'running', createdAt: now - 6000, startedAt: now - 6000 },
    ],
  };
  const { applied } = mod.reconcilePresenceTasks(tasks, reconciler, snap2, now);
  assert.deepEqual(applied, [], 'active listings apply nothing');
  assert.equal(tasks.get('a').firstSeen, now - 5000, 'future timestamp unsound, ignored');
  assert.equal(tasks.get('b').firstSeen, now - 4000, 'later timestamp never moves firstSeen');
  assert.equal(tasks.get('c').firstSeen, now - 6000);
  for (const id of ['a', 'b', 'c']) assert.equal(tasks.get(id).epoch, 0, 'epochs untouched');
});

// --- T1 native-owner: permission waiting vs independent close ----------------
// A permission `waiting` request holds ask on its own leg; approving or
// denying that request clears only its leg (the questionnaire leg still
// holds ask); all legs closed clears to idle. Matches upstream
// emitPermissionRequest(requestId, waiting|approved|denied) exactly.
test('permission waiting holds ask; resolve clears only its leg', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fireEvent('pi-permission-system:permission-request', { requestId: 'p1', state: 'waiting' });
  let labels = blockedLabels(h);
  assert.equal(labels.length, 1);
  assert.match(labels[0].label, /^ask:/);
  const intent = labels[0].label;
  h.fireEvent('pi-permission-system:permission-request', { requestId: 'p1', state: 'waiting' });
  assert.equal(blockedLabels(h).length, 1, 'duplicate waiting must not re-emit');
  h.fireEvent('rpiv:ask-user:blocked', { active: true });
  assert.equal(blockedLabels(h).length, 1, 'second leg joins the same intent episode');
  h.fireEvent('pi-permission-system:permission-request', { requestId: 'p1', state: 'approved' });
  assert.equal(blockedLabels(h).length, 1, 'resolving one leg must not clear the other');
  h.fireEvent('pi-permission-system:permission-request', { requestId: 'p1', state: 'denied' });
  assert.equal(blockedLabels(h).length, 1, 'unknown request id resolves nothing');
  h.fireEvent('rpiv:ask-user:blocked', { active: false });
  labels = blockedLabels(h);
  assert.equal(labels.length, 2);
  assert.deepEqual(labels[1], { active: false });
  assert.equal(labels[0].label, intent, 'one intent across the whole episode');
});

// --- T1 native-owner: principal settle never clears running delegates ------
// The principal Pi session may go idle while background delegates run;
// that is NOT terminal: role, count, and marker survive the settle beat,
// and only settle+zero-count (no delegates, no pending) may read done.
test('T1: principal settle preserves running delegate role, count, and marker', async () => {
  const wire = await startT2bWire('test-pane-t1-settle');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('settle');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-t1-settle', sessionFile);
    launchRunning(h, 'run-s1', 's1', 'gentle-ai-worker');
    launchRunning(h, 'run-s2', 's2', 'jd-judge-a');
    await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'two running delegates counted',
    );
    // Principal goes idle with both delegates running: not terminal.
    // No agent_start follows: the next beat must still carry the delegates
    // on the settled principal alone.
    h.fire('agent_settled', {}, { isIdle: () => true });
    const before = wire.received.length;
    const survived = await wire.waitForFrom(
      before,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'settle preserves the running count',
    );
    assert.equal(survived.gentle_roles_v1, 'worker,judge', 'oldest-first roles survive settle');
    assert.equal(
      typeof survived.gentle_orchestrating_v1,
      'string',
      'delegate marker survives principal settle',
    );
  } finally {
    process.env.HERDR_ENV = wire.prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = wire.prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = wire.prevEnv.HERDR_PANE_ID;
    await wire.close();
  }
});

test('T1: queued delegate after settle emits count0 with a fresh marker (never false done)', async () => {
  const wire = await startT2bWire('test-pane-t1-queued');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('queued');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-t1-queued', sessionFile);
    launchRunning(h, 'run-q1', 'q1', 'gentle-ai-worker');
    await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'running delegate counted',
    );
    // Delegate drains to queued (still active cover, running-only count 0).
    h.fire('tool_result', {
      toolName: 'subagent_run',
      toolCallId: 'run-q1b',
      details: { gentleAgents: { taskId: 'q1', agent: 'gentle-ai-worker', status: 'queued' } },
    });
    await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:0:`),
      5000,
      'queued delegate drops the running count',
    );
    h.fire('agent_settled', {}, { isIdle: () => true });
    const before = wire.received.length;
    const settled = await wire.waitForFrom(
      before,
      (p) =>
        typeof p.gentle_work_v1 === 'string' &&
        p.gentle_work_v1.startsWith(`${paneHash}:0:`) &&
        typeof p.gentle_orchestrating_v1 === 'string',
      5000,
      'count0 with a fresh marker after settle (queued cover, vetoes done)',
    );
    assert.equal(settled.gentle_roles_v1, null, 'queued supplies no running role');
  } finally {
    process.env.HERDR_ENV = wire.prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = wire.prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = wire.prevEnv.HERDR_PANE_ID;
    await wire.close();
  }
});

// --- Principal-only activity marker (gentle_principal_v1) ---------------
// The row's working-vs-idle decision needs the principal's OWN activity: the
// native status aggregates delegate activity (`computeNativeState` returns
// working for any running delegate or pending launch), so it cannot say
// whether the principal itself works. This token carries only `agentActive`
// (the principal input of computeNativeState), session-bound and TTL-fresh
// like the other gentle_* markers, and clears on settle even while delegates
// keep running.

test('principal marker carries only the principal activity, never the delegate aggregate', async () => {
  const wire = await startT2bWire('test-pane-principal');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('principal');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    // The principal starts idle: a running delegate alone must never publish
    // a principal marker (that is the aggregate signal this token replaces).
    h.fire(
      'session_start',
      {},
      {
        mode: 'tui',
        sessionManager: {
          getSessionId: () => 'sess-principal',
          getSessionFile: () => sessionFile,
          getEntries: () => [],
        },
        isIdle: () => true,
      },
    );
    launchRunning(h, 'run-p1', 'p1', 'gentle-ai-explore');
    const idlePrincipal = await wire.waitForFrom(
      0,
      (p) =>
        typeof p.gentle_work_v1 === 'string' &&
        p.gentle_work_v1.startsWith(`${paneHash}:1:`) &&
        'gentle_principal_v1' in p,
      5000,
      'running delegate beat with the principal token published',
    );
    assert.equal(idlePrincipal.gentle_principal_v1, null, 'idle principal publishes no marker');
    assert.equal(idlePrincipal.gentle_roles_v1, 'explorer');
    assert.equal(typeof idlePrincipal.gentle_orchestrating_v1, 'string', 'orchestrating marker unchanged');

    // Principal starts working: the marker appears alongside the same delegate.
    const beforeActive = wire.received.length;
    h.fire('agent_start', {});
    const workingPrincipal = await wire.waitForFrom(
      beforeActive,
      (p) => typeof p.gentle_principal_v1 === 'string',
      5000,
      'principal marker while the principal works',
    );
    const [markerHash, rawExpiry] = workingPrincipal.gentle_principal_v1.split(':');
    assert.equal(markerHash, paneHash, 'marker is bound to the pane session hash');
    assert.equal(workingPrincipal.gentle_principal_v1.split(':').length, 2, 'marker carries no count');
    assert.ok(Number(rawExpiry) > Date.now(), 'marker expiry is in the future');
    assert.ok(Number(rawExpiry) <= Date.now() + 60000, 'marker expiry stays inside the TTL horizon');
    assert.equal(workingPrincipal.gentle_roles_v1, 'explorer', 'delegate role still published');

    // Principal settles with the delegate still running: the marker clears
    // while the delegate count, role, and orchestrating marker stay live.
    const beforeSettle = wire.received.length;
    h.fire('agent_settled', {}, { isIdle: () => true });
    const settledPrincipal = await wire.waitForFrom(
      beforeSettle,
      (p) => 'gentle_principal_v1' in p && p.gentle_principal_v1 === null,
      5000,
      'settle clears the principal marker',
    );
    assert.equal(settledPrincipal.gentle_roles_v1, 'explorer', 'delegate role survives the clear');
    assert.equal(
      typeof settledPrincipal.gentle_work_v1 === 'string' &&
        settledPrincipal.gentle_work_v1.startsWith(`${paneHash}:1:`),
      true,
      'delegate count survives the clear',
    );
  } finally {
    process.env.HERDR_ENV = wire.prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = wire.prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = wire.prevEnv.HERDR_PANE_ID;
    await wire.close();
  }
});

// --- T2 native owner: always-on single publisher (no opt-in flag) --------
// The extension ALWAYS owns pane.report_agent (working|blocked|idle); the
// native managed file is deleted and the user controls installs, so no
// flag gates publishing. Single-writer native transport reuses the session
// path-or-id binding with monotonic seq and a serial latest-wins coalesced
// queue. Never done/finished, never notify.

async function startNativeWire({ delayMethod = null, delayMs = 0 } = {}) {
  const net = require('node:net');
  const sockPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gentle-native-')), 'herdr.sock');
  const received = [];
  const conns = new Set();
  // A request whose answer is answered late: the startup binding answers after
  // `delayMs`, everything else answers at once. Used to measure that the host's
  // `session_start` does not wait for the binding's own bound.
  const delayFor = (method) => (delayMethod !== null && method === delayMethod ? delayMs : 0);
  const server = net.createServer((conn) => {
    conns.add(conn);
    conn.on('close', () => conns.delete(conn));
    let buf = '';
    conn.on('data', (chunk) => {
      buf += String(chunk);
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        if (!line) continue;
        let req;
        try {
          req = JSON.parse(line);
        } catch {
          continue;
        }
        if (req && typeof req.method === 'string') received.push(req);
        const wait = delayFor(req && req.method);
        const answer = () => {
          try {
            conn.write(`${JSON.stringify({ id: req && req.id, result: true })}\n`);
          } catch {}
        };
        if (wait > 0) setTimeout(answer, wait);
        else answer();
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(sockPath, resolve);
  });
  const waitFor = async (pred, timeoutMs, what) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const found = received.find(pred);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.fail(`timed out waiting for ${what}; saw ${received.length} requests`);
  };
  const close = async () => {
    for (const conn of conns) {
      try {
        conn.destroy();
      } catch {}
    }
    await new Promise((r) => server.close(r));
  };
  return { sockPath, received, waitFor, close };
}

async function loadNativeFactory(sockPath, paneId, _ownerValueIgnored) {
  // Always-on single publisher: the GENTLE_HERDR_NATIVE_OWNER opt-in flag is
  // removed, so the env gate is never set here regardless of the legacy
  // third argument (kept only to avoid touching every call site).
  const prevEnv = {
    HERDR_ENV: process.env.HERDR_ENV,
    HERDR_SOCKET_PATH: process.env.HERDR_SOCKET_PATH,
    HERDR_PANE_ID: process.env.HERDR_PANE_ID,
    GENTLE_HERDR_NATIVE_OWNER: process.env.GENTLE_HERDR_NATIVE_OWNER,
  };
  process.env.HERDR_ENV = '1';
  process.env.HERDR_SOCKET_PATH = sockPath;
  process.env.HERDR_PANE_ID = paneId;
  delete process.env.GENTLE_HERDR_NATIVE_OWNER;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gentle-native-mod-'));
  const modCopy = path.join(dir, 'gentle-herdr-state-native.mjs');
  fs.writeFileSync(modCopy, srcText);
  try {
    const { default: factory, ...named } = await import(pathToFileURL(modCopy).href);
    return { factory, named, prevEnv };
  } catch (error) {
    Object.assign(process.env, prevEnv);
    throw error;
  }
}

function restoreNativeEnv(prevEnv) {
  for (const key of ['HERDR_ENV', 'HERDR_SOCKET_PATH', 'HERDR_PANE_ID', 'GENTLE_HERDR_NATIVE_OWNER']) {
    if (prevEnv[key] === undefined) delete process.env[key];
    else process.env[key] = prevEnv[key];
  }
}

function nativeStates(received) {
  return received.filter((r) => r.method === 'pane.report_agent').map((r) => r.params);
}

// A report that missed its answer window is retried with a NEW id but the SAME
// `seq`, so a state transition is counted by seq: a slow host must not read as
// a second transition. A genuine duplicate publish mints a new seq and fails.
function nativeTransitionCount(received, state) {
  return new Set(nativeStates(received).filter((p) => p.state === state).map((p) => p.seq)).size;
}

test('T2: default path always publishes native states (no opt-in flag)', async () => {
  const wire = await startNativeWire();
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-default-off', undefined);
  try {
    const h = harness();
    factory(h.pi);
    const sessionFile = '/tmp/gentle-native-default-session';
    h.fire('session_start', {}, {
      mode: 'tui',
      sessionManager: { getSessionId: () => 'sess-native-off', getSessionFile: () => sessionFile, getEntries: () => [] },
      isIdle: () => false,
    });
    launchRunning(h, 'run-off1', 'off1', 'gentle-ai-worker');
    const first = await wire.waitFor((r) => r.method === 'pane.report_agent' && r.params.state === 'working', 5000, 'native working without any flag');
    assert.equal(first.params.pane_id, 'pane-default-off');
    assert.equal(first.params.agent_session_path, sessionFile, 'native reuses the session-path binding');
    assert.ok(first.params.seq > 1_000_000_000_000, `first native seq is clock-seeded, got ${first.params.seq}`);
    const metas = await wire.waitFor((r) => r.method === 'pane.report_metadata', 5000, 'metadata beats alongside native states');
    assert.ok(metas, 'metadata beats still flow alongside native states');
  } finally {
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('T2: native owner has no opt-in flag; principal-gated states hold', async () => {
  const mod = await factoryPromise;
  assert.equal(typeof mod.computeNativeState, 'function', 'computeNativeState must be exported');
  assert.equal(mod.isNativeOwnerEnabled, undefined, 'isNativeOwnerEnabled gate must be removed');
  const base = { agentActive: false, settled: true, activeCount: 0, pendingCount: 0, askActive: false, reviewActive: false, hasError: false };
  assert.equal(mod.computeNativeState({ ...base, hasError: true }), 'blocked');
  assert.equal(mod.computeNativeState({ ...base, hasError: true, reviewActive: true }), 'blocked');
  assert.equal(mod.computeNativeState({ ...base, agentActive: true, settled: false }), 'working');
  assert.equal(mod.computeNativeState({ ...base, activeCount: 2 }), 'working', 'running/queued delegates keep working');
  assert.equal(mod.computeNativeState({ ...base, pendingCount: 1 }), 'working', 'pending launches keep working');
  assert.equal(mod.computeNativeState({ ...base, askActive: true }), 'blocked', 'human-wait intervention emits blocked, never idle');
  assert.equal(mod.computeNativeState({ ...base, reviewActive: true }), 'working', 'review execution keeps working, never blocked/idle');
  assert.equal(mod.computeNativeState(base), 'idle', 'true empty settle is the only idle');
  assert.equal(mod.computeNativeState({ ...base, settled: false }), undefined, 'count0 alone without settle never idles');
});

// S4 of odd/tasks/sidebar-terminal-state.md narrows the `restore-done-idle.md`
// S4 sentence for the NATIVE state only: the display already waited on a live
// `bash_background` / `monitor` job while the native state reported `idle`, and
// Herdr presents that `idle` as finished (check circle + notification) beside a
// row still painted pink `gentle` (S2/S3/S5). The gate is the freshness-bounded,
// session-owned count, so a stale or foreign snapshot reaches it as 0 and the
// terminal state stays fail-OPEN (S4).
test('S4: the native state is held non-terminal while a live job still runs', async () => {
  const mod = await factoryPromise;
  const base = {
    agentActive: false,
    settled: true,
    activeCount: 0,
    pendingCount: 0,
    askActive: false,
    reviewActive: false,
    hasError: false,
  };
  assert.equal(
    mod.computeNativeState({ ...base, liveJobCount: 1 }),
    'working',
    'a settled principal with a live job never reports the terminal idle the host finishes on',
  );
  assert.equal(
    mod.computeNativeState({ ...base, liveJobCount: 2 }),
    'working',
    'any number of live jobs holds the same way',
  );
  assert.equal(
    mod.computeNativeState({ ...base, liveJobCount: 0 }),
    'idle',
    'zero live jobs (the stale/foreign snapshot case) is a true empty settle again',
  );
  assert.equal(mod.computeNativeState(base), 'idle', 'the absent input keeps the pre-existing default (fail open)');
  assert.equal(
    mod.computeNativeState({ ...base, liveJobCount: 1, settled: false }),
    'working',
    'a live job never becomes the settle proof itself',
  );
  assert.equal(
    mod.computeNativeState({ ...base, liveJobCount: 1, askActive: true }),
    'blocked',
    'a human-wait leg still wins over the live job',
  );
  assert.equal(
    mod.computeNativeState({ ...base, liveJobCount: 1, activeCount: 1 }),
    'working',
    'a live job beside a running delegate stays non-terminal',
  );
});

test('T2: opt-in settle with delegates stays working with seq + path binding', async () => {
  const wire = await startNativeWire();
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-native-working', '1');
  try {
    const h = harness();
    factory(h.pi);
    const sessionFile = '/tmp/gentle-native-working-session';
    h.fire('session_start', {}, {
      mode: 'tui',
      sessionManager: { getSessionId: () => 'sess-native-w', getSessionFile: () => sessionFile, getEntries: () => [] },
      isIdle: () => false,
    });
    launchRunning(h, 'run-nw1', 'nw1', 'gentle-ai-worker');
    const first = await wire.waitFor((r) => r.method === 'pane.report_agent' && r.params.state === 'working', 5000, 'native working');
    assert.equal(first.params.pane_id, 'pane-native-working');
    assert.equal(first.params.agent_session_path, sessionFile, 'native reuses the session-path binding');
    assert.ok(first.params.seq > 1_000_000_000_000, `first native seq is clock-seeded, got ${first.params.seq}`);
    h.fire('agent_settled', {}, { isIdle: () => true });
    await new Promise((r) => setTimeout(r, 600));
    const states = nativeStates(wire.received);
    assert.ok(states.length >= 1, 'working observed');
    assert.ok(states.every((p) => p.state === 'working'), 'settle with a running delegate must never emit idle');
    const seqs = states.map((p) => p.seq);
    assert.deepEqual([...seqs].sort((a, b) => a - b), seqs, 'seq stays monotonic');
  } finally {
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('T2: true empty settle emits idle once with monotonic seq', async () => {
  const wire = await startNativeWire();
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-native-idle', '1');
  try {
    const h = harness();
    factory(h.pi);
    const sessionFile = '/tmp/gentle-native-idle-session';
    h.fire('session_start', {}, {
      mode: 'tui',
      sessionManager: { getSessionId: () => 'sess-native-i', getSessionFile: () => sessionFile, getEntries: () => [] },
      isIdle: () => false,
    });
    await wire.waitFor((r) => r.method === 'pane.report_agent' && r.params.state === 'working', 5000, 'initial working');
    const before = nativeStates(wire.received).length;
    h.fire('agent_settled', {}, { isIdle: () => true });
    const idle = await wire.waitFor((r) => r.method === 'pane.report_agent' && r.params.state === 'idle', 5000, 'native idle on true empty settle');
    assert.ok(idle.params.seq > before, 'idle seq advances monotonically');
    const idles = nativeStates(wire.received).filter((p) => p.state === 'idle');
    assert.equal(idles.length, 1, 'idle emits exactly once');
    h.fire('agent_settled', {}, { isIdle: () => true });
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(nativeStates(wire.received).filter((p) => p.state === 'idle').length, 1, 'repeated settle must not re-emit idle');
  } finally {
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('T2: a run error stays sidebar-only; review execution never blocks; no finished toast', async () => {
  const wire = await startNativeWire();
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-native-blocked', '1');
  try {
    const h = harness();
    factory(h.pi);
    const sessionFile = '/tmp/gentle-native-blocked-session';
    h.fire('session_start', {}, {
      mode: 'tui',
      sessionManager: { getSessionId: () => 'sess-native-b', getSessionFile: () => sessionFile, getEntries: () => [] },
      isIdle: () => false,
    });
    h.fire('tool_call', { toolName: 'gentle_review_capture', toolCallId: 'c1', input: { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true } });
    h.fire('tool_execution_start', { toolCallId: 'c1', toolName: 'gentle_review_capture', args: { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true } });
    await wire.waitFor((r) => r.method === 'pane.report_agent' && r.params.state === 'working', 5000, 'review execution stays working');
    await new Promise((r) => setTimeout(r, 400));
    assert.ok(nativeStates(wire.received).every((p) => p.state === 'working'), 'review must never emit blocked');
    h.fire('tool_result', { toolName: 'gentle_review_capture', toolCallId: 'c1' });
    h.fire('tool_execution_end', { toolCallId: 'c1', toolName: 'gentle_review_capture' });
    // S-E1 pin: the removed trigger publishes nothing — no native state, no label.
    const statesBefore = nativeStates(wire.received).length;
    const labelsBefore = blockedLabels(h).length;
    h.fire('tool_result', { toolName: 'subagent_run', toolCallId: 'run-b1', isError: true });
    h.fire('message_end', {
      message: {
        role: 'custom',
        customType: 'gentle-agents.result',
        details: { gentleAgents: { taskId: 'pin-bg', agent: 'gentle-ai-worker', status: 'failed' } },
      },
    });
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(nativeStates(wire.received).length, statesBefore, 'a failed tool publishes no native state');
    assert.equal(blockedLabels(h).length, labelsBefore, 'a failed tool publishes no label');
    // The one real error: the run itself stopping on an error. It is
    // sidebar-only, so native `blocked` — the host NeedsAttention toast and
    // sound — is never claimed, and the pane stays on the silent `working`.
    h.fire('message_end', { message: { role: 'assistant', content: [], stopReason: 'error' } });
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(
      nativeTransitionCount(wire.received, 'blocked'),
      0,
      'an error never emits native blocked (no NeedsAttention toast or sound)',
    );
    assert.equal(nativeStates(wire.received).every((p) => p.state === 'working'), true, 'the pane stays on working');
    assert.equal(blockedLabels(h).at(-1).label, 'error:run-failed', 'the error surfaces as our own label');
    for (const r of wire.received) {
      assert.ok(!String(r.method).toLowerCase().includes('notif'), 'never emit a notification toast');
      if (r.method === 'pane.report_agent') assert.ok(['working', 'blocked', 'idle'].includes(r.params.state), `native state ${r.params.state} must stay in working|blocked|idle (never done/finished)`);
    }
  } finally {
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('T2: settle with only pending launches stays working (no idle)', async () => {
  const wire = await startNativeWire();
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-native-pending', '1');
  try {
    const h = harness();
    factory(h.pi);
    const sessionFile = '/tmp/gentle-native-pending-session';
    h.fire('session_start', {}, {
      mode: 'tui',
      sessionManager: { getSessionId: () => 'sess-native-p', getSessionFile: () => sessionFile, getEntries: () => [] },
      isIdle: () => false,
    });
    await wire.waitFor((r) => r.method === 'pane.report_agent' && r.params.state === 'working', 5000, 'initial working');
    // Launch stays in flight: tool_call observed, tool_result not yet back.
    h.fire('tool_call', { toolName: 'subagent_run', toolCallId: 'pend-1', input: { agent: 'gentle-ai-worker', label: 'pending work' } });
    await new Promise((r) => setTimeout(r, 400));
    assert.ok(nativeStates(wire.received).every((p) => p.state === 'working'), 'in-flight launch keeps working');
    // Principal settles with ONLY the pending launch outstanding: not terminal.
    h.fire('agent_settled', {}, { isIdle: () => true });
    await new Promise((r) => setTimeout(r, 600));
    assert.ok(nativeStates(wire.received).length >= 1, 'native states observed');
    assert.ok(nativeStates(wire.received).every((p) => p.state === 'working'), 'settle with a pending launch must never emit idle');
    // Launch resolves to a running delegate: still working via the task record.
    h.fire('tool_result', {
      toolName: 'subagent_run',
      toolCallId: 'pend-1',
      details: { gentleAgents: { taskId: 'p1', agent: 'gentle-ai-worker', status: 'running' } },
    });
    await new Promise((r) => setTimeout(r, 400));
    assert.ok(nativeStates(wire.received).every((p) => p.state === 'working'), 'resolved launch keeps working while its delegate runs');
    // Delegate completes, principal resumes, then settles truly empty: idle once.
    h.fire('message_end', {
      message: { role: 'custom', customType: 'gentle-agents.result', details: { gentleAgents: { taskId: 'p1', agent: 'gentle-ai-worker', status: 'completed' } } },
    });
    h.fire('agent_start', {});
    await new Promise((r) => setTimeout(r, 400));
    h.fire('agent_settled', {}, { isIdle: () => true });
    await wire.waitFor((r) => r.method === 'pane.report_agent' && r.params.state === 'idle', 5000, 'idle after the pending launch fully resolved');
    assert.equal(nativeStates(wire.received).filter((p) => p.state === 'idle').length, 1, 'idle emits exactly once');
    h.fire('agent_settled', {}, { isIdle: () => true });
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(nativeStates(wire.received).filter((p) => p.state === 'idle').length, 1, 'repeated settle must not re-emit idle');
    const seqs = nativeStates(wire.received).map((p) => p.seq);
    assert.deepEqual([...seqs].sort((a, b) => a - b), seqs, 'seq stays monotonic');
  } finally {
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

// --- T2: the pane must never freeze at native `working` -------------------
// A producer that never settles pins the row: `computeNativeState` returns
// undefined, so no native state is published and the host keeps the last
// `working`, while every beat republishes a fresh count-0 `gentle_work_v1`.
// The settle now comes from the host's own live truth (`ctx.isIdle()`), a
// quiet producer the host never confirms stops beating after a bounded
// budget, and the settle-time pending latch stops counting once the finish
// hold that raised it expires. The beat cadence is overridable
// (GENTLE_HERDR_BEAT_MS, same discipline as GENTLE_HERDR_DONE_HOLD_MS) so a
// test can watch several beats — and watch them stop — without waiting 15 s
// per period.

function setBeatEnv(beatMs, doneHoldMs) {
  const prev = { beat: process.env.GENTLE_HERDR_BEAT_MS, hold: process.env.GENTLE_HERDR_DONE_HOLD_MS };
  if (beatMs === undefined) delete process.env.GENTLE_HERDR_BEAT_MS;
  else process.env.GENTLE_HERDR_BEAT_MS = String(beatMs);
  if (doneHoldMs === undefined) delete process.env.GENTLE_HERDR_DONE_HOLD_MS;
  else process.env.GENTLE_HERDR_DONE_HOLD_MS = String(doneHoldMs);
  return prev;
}

function restoreBeatEnv(prev) {
  if (prev.beat === undefined) delete process.env.GENTLE_HERDR_BEAT_MS;
  else process.env.GENTLE_HERDR_BEAT_MS = prev.beat;
  if (prev.hold === undefined) delete process.env.GENTLE_HERDR_DONE_HOLD_MS;
  else process.env.GENTLE_HERDR_DONE_HOLD_MS = prev.hold;
}

// Metadata beats actually on the wire: the observable count-0 `gentle_work_v1`
// republish (the native report is asserted separately).
function metadataBeats(received) {
  return received.filter((r) => r.method === 'pane.report_metadata');
}

// Session context with a live-idle probe; `idle` omitted when the host offers
// no truth at all (no `isIdle` method), the T2 no-truth case.
function beatSessionCtx(sessionId, sessionFile, idle) {
  const ctx = {
    mode: 'tui',
    sessionManager: { getSessionId: () => sessionId, getSessionFile: () => sessionFile, getEntries: () => [] },
  };
  if (idle !== undefined) ctx.isIdle = idle;
  return ctx;
}

// The beat stopped: the published metadata count is stable across four beat
// periods. A loaded machine may still be draining one coalesced publish, so
// this polls instead of sampling a single window — a beat that never stops
// fails with the published count.
async function assertBeatStopped(wire, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  let last = metadataBeats(wire.received).length;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 400));
    const now = metadataBeats(wire.received).length;
    if (now === last) return;
    last = now;
  }
  assert.fail(`the beat never stopped: ${last} metadata beats published`);
}

test('T2: a settle the producer never saw is reconciled from host truth: native idle, beat stopped', async () => {
  const wire = await startNativeWire();
  const prevBeatEnv = setBeatEnv(100, 1000);
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-missed-settle', '1');
  try {
    const h = harness();
    factory(h.pi);
    // The producer is attached to a session that is already idle and no
    // `agent_settled` will ever reach it (the settle predates it, or the event
    // was missed): `settled` stays false while the host reports that no turn
    // is running. Pre-fix this state publishes no native state at all, so the
    // pane keeps the last `working`, and every beat refreshes a count-0 work
    // token — an idle session painted `gentle` (S2).
    const ctx = beatSessionCtx('sess-missed', '/tmp/gentle-missed-settle-session', () => true);
    h.fire('session_start', {}, ctx);
    const idle = await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'idle',
      5000,
      'native idle reconciled from the host truth',
    );
    assert.equal(nativeTransitionCount(wire.received, 'idle'), 1, 'idle publishes exactly once');
    assert.ok(idle.params.seq > 0, 'the reconciled idle carries a real seq');
    assert.equal(nativeStates(wire.received).at(-1).state, 'idle', 'the pane ends on idle, never back on working');
    // A settle recovered from host truth has no observed turn behind it, so it
    // must never mint a finish episode: no `done` token, no phone notification.
    assert.equal(
      wire.received.filter((r) => r.method === 'pane.report_metadata' && r.params.tokens?.gentle_done_v1).length,
      0,
      'a reconciled settle never mints a done token',
    );
    // The beat stops on its own: nothing is republished, so no fresh count-0
    // work token can keep the row painted.
    await new Promise((r) => setTimeout(r, 500));
    await assertBeatStopped(wire);
    assert.equal(nativeStates(wire.received).at(-1).state, 'idle', 'nothing repaints the pane after the stop');
  } finally {
    restoreBeatEnv(prevBeatEnv);
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('T2: a reconcile never mints a finish episode from non-turn activity', async () => {
  const wire = await startNativeWire();
  const prevBeatEnv = setBeatEnv(100, 1000);
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-reconcile-no-finish', '1');
  try {
    const h = harness();
    factory(h.pi);
    // An idle session where the only activity was an ask episode: that is not
    // a turn, so the settle recovered from host truth must not announce a
    // finish (the row goes straight to idle).
    h.fire('session_start', {}, beatSessionCtx('sess-no-finish', '/tmp/gentle-no-finish-session', () => true));
    h.fire('tool_execution_start', { toolCallId: 'ask-1', toolName: 'ask_user_question' });
    await new Promise((r) => setTimeout(r, 300));
    h.fire('tool_execution_end', { toolCallId: 'ask-1' });
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'idle',
      5000,
      'idle after the ask episode closes on an idle host',
    );
    assert.equal(
      wire.received.filter((r) => r.method === 'pane.report_metadata' && r.params.tokens?.gentle_done_v1).length,
      0,
      'non-turn activity never mints a done token',
    );
    await new Promise((r) => setTimeout(r, 500));
    await assertBeatStopped(wire);
  } finally {
    restoreBeatEnv(prevBeatEnv);
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('T2: no host truth and no observed turn stops the beat (no eternal count-0 work token)', async () => {
  const wire = await startNativeWire();
  const prevBeatEnv = setBeatEnv(100, undefined);
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-no-host-truth', '1');
  try {
    const h = harness();
    factory(h.pi);
    // The context carries no `isIdle`: there is no host truth to settle on, and
    // this producer never observed a turn (no `agent_start`). Nothing is
    // active, so the beat must stop instead of refreshing the count-0 work
    // token forever.
    h.fire('session_start', {}, beatSessionCtx('sess-no-truth', '/tmp/gentle-no-truth-session'));
    await new Promise((r) => setTimeout(r, 1000));
    await assertBeatStopped(wire);
    assert.equal(
      nativeTransitionCount(wire.received, 'idle'),
      0,
      'a native state the host never confirmed is never published',
    );
    assert.deepEqual(nativeStates(wire.received), [], 'no native state is inferred without truth');
  } finally {
    restoreBeatEnv(prevBeatEnv);
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('T2: a live turn on a truth-less host keeps beating past the quiet budget', async () => {
  const wire = await startNativeWire();
  const prevBeatEnv = setBeatEnv(100, undefined);
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-live-no-truth', '1');
  try {
    const h = harness();
    factory(h.pi);
    // The producer saw its own turn start (`agent_start`) and the host offers
    // no `isIdle` at all, so no settle can ever be confirmed here. That is
    // live work, not a quiet producer: the beat must keep publishing beats
    // instead of stopping after the budget and leaving the turn unpainted.
    h.fire('session_start', {}, beatSessionCtx('sess-live-no-truth', '/tmp/gentle-live-no-truth-session'));
    h.fire('agent_start', {});
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working',
      5000,
      'native working while the agent runs',
    );
    const before = metadataBeats(wire.received).length;
    // An ordinary tool edge schedules no publish of its own (only the ask,
    // review, launch, changes, and jobs edges do): the row is kept live by the
    // beat, never by re-arming.
    h.fire('tool_execution_start', { toolCallId: 'tool-live-1', toolName: 'read' });
    h.fire('tool_execution_end', { toolCallId: 'tool-live-1' });
    await new Promise((r) => setTimeout(r, 900));
    const beats = metadataBeats(wire.received).length - before;
    assert.ok(beats >= 5, `a live turn keeps beating past the three-beat budget (saw ${beats})`);
    assert.equal(nativeTransitionCount(wire.received, 'idle'), 0, 'a live turn never reads idle');
    assert.ok(nativeStates(wire.received).every((p) => p.state === 'working'), 'the pane stays on working');
  } finally {
    restoreBeatEnv(prevBeatEnv);
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('T2: the settle-time pending latch is bounded by the finish hold', async () => {
  const wire = await startNativeWire();
  const prevBeatEnv = setBeatEnv(100, 1000);
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-settled-pending', '1');
  try {
    const h = harness();
    factory(h.pi);
    let hostIdle = false;
    const ctx = beatSessionCtx('sess-settled-pending', '/tmp/gentle-settled-pending-session', () => hostIdle);
    h.fire('session_start', {}, ctx);
    h.fire('agent_start', {});
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working',
      5000,
      'native working while the agent runs',
    );
    // A launch is in flight when the principal settles, and its result never
    // arrives: the retained evidence keeps the pane on working for the
    // settle's finish hold, and no longer.
    h.fire('tool_call', { toolName: 'subagent_run', toolCallId: 'lost-1', input: { agent: 'gentle-ai-worker', label: 'lost launch' } });
    hostIdle = true;
    h.fire('agent_settled', {}, ctx);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(
      nativeStates(wire.received).every((p) => p.state === 'working'),
      true,
      'inside the hold the settle-time launch keeps working',
    );
    const idle = await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'idle',
      5000,
      'idle once the settle hold expires with the launch still lost',
    );
    assert.ok(idle.params.seq > 0);
    assert.equal(nativeTransitionCount(wire.received, 'idle'), 1, 'idle publishes exactly once');
    assert.equal(nativeStates(wire.received).at(-1).state, 'idle', 'the latch never pins the pane past its bound');
  } finally {
    restoreBeatEnv(prevBeatEnv);
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('T2 RED: a settle lost after agent_start is reconciled from host truth: idle, no done, beat stopped', async () => {
  const wire = await startNativeWire();
  const prevBeatEnv = setBeatEnv(100, 1000);
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-lost-settle', '1');
  try {
    const h = harness();
    factory(h.pi);
    // The host answers truthfully on every beat (nothing is processing) while
    // the producer's own turn evidence says the run is still going: the run's
    // `agent_settled` never arrives. Pre-fix the reconcile refuses to act while
    // `agentActive` is true, so the pane keeps the last native `working` and
    // every beat repaints the row. The working report below is itself proof of
    // the window: a one-beat reconcile would publish idle on the first
    // contradictory beat and never report working at all.
    h.fire('session_start', {}, beatSessionCtx('sess-lost', '/tmp/gentle-lost-settle-session', () => true));
    h.fire('agent_start', {});
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working',
      5000,
      'working while the local turn evidence stands',
    );
    const idle = await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'idle',
      5000,
      'idle once the lost-settle window closes',
    );
    assert.ok(idle.params.seq > 0, 'the recovered idle carries a real seq');
    assert.equal(nativeTransitionCount(wire.received, 'idle'), 1, 'idle publishes exactly once');
    assert.equal(nativeStates(wire.received).at(-1).state, 'idle', 'the pane ends on idle, never back on working');
    // A recovered settle is not a turn: no finish episode can be minted.
    assert.equal(
      wire.received.filter((r) => r.method === 'pane.report_metadata' && r.params.tokens?.gentle_done_v1).length,
      0,
      'a reconcile-recovered settle mints no done token',
    );
    await new Promise((r) => setTimeout(r, 500));
    await assertBeatStopped(wire);
    assert.equal(nativeStates(wire.received).at(-1).state, 'idle', 'nothing repaints the pane after the stop');
  } finally {
    restoreBeatEnv(prevBeatEnv);
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('T2: a host that answers busy keeps the lost run on working', async () => {
  const wire = await startNativeWire();
  const prevBeatEnv = setBeatEnv(100, 1000);
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-busy-lost', '1');
  try {
    const h = harness();
    factory(h.pi);
    // The host keeps answering `false`: it still considers the agent busy, so
    // whatever the producer believes about its own turn is never overridden.
    h.fire('session_start', {}, beatSessionCtx('sess-busy-lost', '/tmp/gentle-busy-lost-session', () => false));
    h.fire('agent_start', {});
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working',
      5000,
      'native working while the host says busy',
    );
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(nativeTransitionCount(wire.received, 'idle'), 0, 'a host that answers false is never overridden');
    assert.ok(nativeStates(wire.received).every((p) => p.state === 'working'), 'the pane stays on working');
    assert.ok(metadataBeats(wire.received).length >= 3, 'the beat keeps running while the host says busy');
  } finally {
    restoreBeatEnv(prevBeatEnv);
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('T2: activity inside the lost-settle window keeps the session working', async () => {
  const wire = await startNativeWire();
  const prevBeatEnv = setBeatEnv(100, undefined);
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-lost-settle-activity', '1');
  try {
    const h = harness();
    factory(h.pi);
    let hostIdle = false;
    h.fire('session_start', {}, beatSessionCtx('sess-window', '/tmp/gentle-lost-window-session', () => hostIdle));
    h.fire('agent_start', {});
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working',
      5000,
      'working while the host says busy',
    );
    // Drain any coalesced startup publish, so the next beat is the first
    // contradictory one and can be observed on its own.
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(nativeTransitionCount(wire.received, 'idle'), 0, 'a busy host never settles the run');
    // The host goes idle: the lost-settle window opens on the next beat.
    hostIdle = true;
    const before = metadataBeats(wire.received).length;
    const deadline = Date.now() + 5000;
    while (metadataBeats(wire.received).length === before && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.ok(metadataBeats(wire.received).length > before, 'the first contradictory beat published');
    assert.equal(nativeTransitionCount(wire.received, 'idle'), 0, 'one contradictory beat is not a settle');
    // A delegate starts now, between the first and the second contradictory
    // beat: the window restarts, so the session cannot be settled while that
    // live work stands.
    launchRunning(h, 'run-win1', 'win1', 'gentle-ai-worker');
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(nativeTransitionCount(wire.received, 'idle'), 0, 'activity inside the window keeps the turn alive');
    assert.ok(nativeStates(wire.received).every((p) => p.state === 'working'), 'the pane never reports idle');
    assert.equal(nativeStates(wire.received).at(-1).message, 'worker', 'the running role still reports');
    assert.ok(metadataBeats(wire.received).length >= before + 3, 'the beat keeps running for the live delegate');
  } finally {
    restoreBeatEnv(prevBeatEnv);
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('T2: an in-flight launch is a genuinely active turn and is never settled', async () => {
  const wire = await startNativeWire();
  const prevBeatEnv = setBeatEnv(100, undefined);
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-launch-in-flight', '1');
  try {
    const h = harness();
    factory(h.pi);
    h.fire('session_start', {}, beatSessionCtx('sess-in-flight', '/tmp/gentle-launch-in-flight-session', () => true));
    h.fire('agent_start', {});
    // A launch that has not reported back is work evidence, present from the
    // first beat on: the window never closes on it, however long the host
    // insists it is idle.
    h.fire('tool_call', {
      toolName: 'subagent_run',
      toolCallId: 'run-in-flight',
      input: { agent: 'gentle-ai-worker', label: 'in-flight work' },
    });
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working' && r.params.message === 'gentle',
      5000,
      'working from the in-flight launch',
    );
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(nativeTransitionCount(wire.received, 'idle'), 0, 'a launch in flight is never settled');
    assert.ok(nativeStates(wire.received).every((p) => p.state === 'working'), 'the pane stays on working');
    assert.equal(
      wire.received.filter((r) => r.method === 'pane.report_metadata' && r.params.tokens?.gentle_done_v1).length,
      0,
      'a live launch never mints a done token',
    );
  } finally {
    restoreBeatEnv(prevBeatEnv);
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('T2 PRESERVE: an active session keeps reporting working across beats', async () => {
  const wire = await startNativeWire();
  const prevBeatEnv = setBeatEnv(100, undefined);
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-still-active', '1');
  try {
    const h = harness();
    factory(h.pi);
    h.fire('session_start', {}, beatSessionCtx('sess-active', '/tmp/gentle-still-active-session', () => false));
    h.fire('agent_start', {});
    launchRunning(h, 'run-act1', 'act1', 'gentle-ai-worker');
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working' && r.params.message === 'worker',
      5000,
      'working with the running role',
    );
    await new Promise((r) => setTimeout(r, 500));
    assert.ok(metadataBeats(wire.received).length >= 2, 'the beat keeps running for real activity');
    assert.ok(nativeStates(wire.received).every((p) => p.state === 'working'), 'an active session stays working');
    assert.equal(nativeTransitionCount(wire.received, 'idle'), 0, 'an active session never reports idle');
  } finally {
    restoreBeatEnv(prevBeatEnv);
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('T2 PRESERVE: a run error stays on working, never blocked or idle', async () => {
  const wire = await startNativeWire();
  const prevBeatEnv = setBeatEnv(100, undefined);
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-error-working', '1');
  try {
    const h = harness();
    factory(h.pi);
    let hostIdle = false;
    const ctx = beatSessionCtx('sess-error', '/tmp/gentle-error-session', () => hostIdle);
    h.fire('session_start', {}, ctx);
    h.fire('agent_start', {});
    h.fire('message_end', { message: { role: 'assistant', content: [], stopReason: 'error' } });
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working',
      5000,
      'native working for a run error',
    );
    // The host reports the run is over while the error leg stands: native
    // stays on the silent working state (never blocked, never idle).
    hostIdle = true;
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(nativeTransitionCount(wire.received, 'blocked'), 0, 'an error never claims native blocked');
    assert.equal(nativeTransitionCount(wire.received, 'idle'), 0, 'an error leg never reports idle');
    assert.ok(nativeStates(wire.received).every((p) => p.state === 'working'), 'the pane stays on working');
    assert.equal(blockedLabels(h).at(-1).label, 'error:run-failed', 'the error stays sidebar-only');
  } finally {
    restoreBeatEnv(prevBeatEnv);
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

// --- N1 notification parity: specific working message + gated idle + wait-only blocked ---
// RED regressions: working carries the oldest running role in message (never
// bare generic working while a role is known); idle only on true-empty
// settle; blocked only for real error/wait with the label; review stays
// working-silent; working/role transitions never emit notification methods.

function n1NativeSession(h, sessionId, sessionFile) {
  h.fire(
    'session_start',
    {},
    {
      mode: 'tui',
      sessionManager: {
        getSessionId: () => sessionId,
        getSessionFile: () => sessionFile,
        getEntries: () => [],
      },
      isIdle: () => false,
    },
  );
}

function n1Complete(h, taskId, agent) {
  h.fire('message_end', {
    message: {
      role: 'custom',
      customType: 'gentle-agents.result',
      details: { gentleAgents: { taskId, agent, status: 'completed' } },
    },
  });
}

function n1NoNotify(received, what) {
  for (const r of received) {
    assert.ok(!String(r.method).toLowerCase().includes('notif'), `${what}: no notification method (saw ${r.method})`);
    if (r.method === 'pane.report_agent') {
      assert.ok(
        ['working', 'blocked', 'idle'].includes(r.params.state),
        `${what}: native state stays working|blocked|idle (never done/finished)`,
      );
    }
  }
}

test('N1 RED: working rotates the oldest running role through the message', async () => {
  const wire = await startNativeWire();
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-n1-roles', '1');
  try {
    const h = harness();
    factory(h.pi);
    n1NativeSession(h, 'sess-n1-roles', '/tmp/gentle-n1-roles-session');
    launchRunning(h, 'run-n1w', 'n1w', 'gentle-ai-worker');
    let seen = await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working' && r.params.message === 'worker',
      5000,
      'working carries worker while it runs oldest',
    );
    assert.equal(seen.params.message, 'worker');
    launchRunning(h, 'run-n1e', 'n1e', 'gentle-ai-explore');
    launchRunning(h, 'run-n1v', 'n1v', 'gentle-ai-verify');
    launchRunning(h, 'run-n1j', 'n1j', 'jd-judge-a');
    launchRunning(h, 'run-n1r', 'n1r', 'gentle-ai-review-helper');
    await new Promise((r) => setTimeout(r, 800));
    let last = nativeStates(wire.received).filter((p) => p.state === 'working').pop();
    assert.equal(last.message, 'worker', 'newer roles never outrank the oldest running role');
    n1Complete(h, 'n1w', 'gentle-ai-worker');
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working' && r.params.message === 'explorer',
      5000,
      'worker completion rotates the message to explorer',
    );
    n1Complete(h, 'n1e', 'gentle-ai-explore');
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working' && r.params.message === 'verify',
      5000,
      'explorer completion rotates the message to verify',
    );
    n1Complete(h, 'n1v', 'gentle-ai-verify');
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working' && r.params.message === 'judge',
      5000,
      'verify completion rotates the message to judge',
    );
    n1Complete(h, 'n1j', 'jd-judge-a');
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working' && r.params.message === 'rdd',
      5000,
      'judge completion rotates the message to rdd',
    );
    n1NoNotify(wire.received, 'role rotation');
  } finally {
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('N1 RED: principal working alone reports gentle, never bare working with a role known', async () => {
  const wire = await startNativeWire();
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-n1-gentle', '1');
  try {
    const h = harness();
    factory(h.pi);
    n1NativeSession(h, 'sess-n1-gentle', '/tmp/gentle-n1-gentle-session');
    const first = await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working',
      5000,
      'principal working alone',
    );
    assert.equal(first.params.message, 'gentle', 'zero-role working carries the gentle marker message');
    n1NoNotify(wire.received, 'gentle working');
  } finally {
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('N1 RED: real human-wait emits blocked once with the ask label', async () => {
  const wire = await startNativeWire();
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-n1-wait', '1');
  try {
    const h = harness();
    factory(h.pi);
    n1NativeSession(h, 'sess-n1-wait', '/tmp/gentle-n1-wait-session');
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working',
      5000,
      'initial working',
    );
    h.fireEvent('rpiv:ask-user:blocked', { active: true });
    const blocked = await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'blocked',
      5000,
      'human-wait emits blocked',
    );
    assert.match(blocked.params.message ?? '', /^ask:/, 'blocked carries the ask intent label');
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(nativeTransitionCount(wire.received, 'blocked'), 1, 'wait blocked emits once');
    h.fireEvent('rpiv:ask-user:blocked', { active: false });
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working',
      5000,
      'wait resolve returns to working',
    );
    n1NoNotify(wire.received, 'wait blocked');
  } finally {
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('N1 RED: a run error raises our label once and never native blocked', async () => {
  const wire = await startNativeWire();
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-n1-error', '1');
  try {
    const h = harness();
    factory(h.pi);
    n1NativeSession(h, 'sess-n1-error', '/tmp/gentle-n1-error-session');
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working',
      5000,
      'initial working',
    );
    // S-E1 pin: the removed trigger publishes nothing at all.
    const statesBefore = nativeStates(wire.received).length;
    const labelsBefore = blockedLabels(h).length;
    h.fire('tool_result', { toolName: 'subagent_run', toolCallId: 'run-n1e1', isError: true });
    h.fire('tool_result', {
      toolName: 'subagent_run',
      toolCallId: 'run-n1e2',
      details: { gentleAgents: { taskId: 'pin-n1', agent: 'gentle-ai-worker', status: 'failed' } },
    });
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(nativeStates(wire.received).length, statesBefore, 'a failed tool or task publishes no native state');
    assert.equal(blockedLabels(h).length, labelsBefore, 'a failed tool or task publishes no label');
    // The one real error state: the run itself stopped on an error.
    h.fire('message_end', { message: { role: 'assistant', content: [], stopReason: 'error' } });
    const raised = blockedLabels(h).filter((payload) => payload.active === true);
    assert.equal(raised.length, 1, 'one error label for one episode');
    assert.equal(raised[0].label, 'error:run-failed');
    // Repeated error beats never re-report the episode.
    h.fire('message_end', { message: { role: 'assistant', content: [], stopReason: 'error' } });
    assert.equal(blockedLabels(h).filter((payload) => payload.active === true).length, 1, 'no duplicate label');
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(
      nativeTransitionCount(wire.received, 'blocked'),
      0,
      'an error never reports native blocked: no NeedsAttention toast, no sound',
    );
    assert.ok(
      nativeStates(wire.received).every((p) => p.state === 'working'),
      'while the error label stands the pane reports working, the only silent native state',
    );
    n1NoNotify(wire.received, 'run error');
  } finally {
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

// The native queue dedupes by state+message, but the report actually on the
// wire used to drop out of that comparison for the whole round trip: the drain
// loop clears its pending slot before sending, and `nativeLastOk` only advances
// once the host answers. A beat landing inside that window re-queued the very
// report being sent, which then shipped again under a fresh seq and read as a
// second blocked transition (the CI flake behind 2 blocked seqs for one error).
// The wire answers `pane.report_agent` 400 ms late, so one full publish cycle
// lands deterministically inside the in-flight window instead of racing.
test('N1: a publish during an in-flight state send never re-emits that transition', async () => {
  const wire = await startNativeWire({ delayMethod: 'pane.report_agent', delayMs: 400 });
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-n1-inflight', '1');
  try {
    const h = harness();
    factory(h.pi);
    n1NativeSession(h, 'sess-n1-inflight', '/tmp/gentle-n1-inflight-session');
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working',
      5000,
      'initial working',
    );
    await new Promise((r) => setTimeout(r, 700));
    // Native `blocked` is the human-wait leg only (an error is sidebar-only):
    // one ask episode is the logical transition under test.
    h.fireEvent('rpiv:ask-user:blocked', { active: true });
    const blocked = await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'blocked',
      5000,
      'blocked on the wire',
    );
    assert.match(blocked.params.message ?? '', /^ask:/, 'blocked carries the ask label');
    // Same desired report (still `blocked` + the same label) published while
    // that send is unanswered: the wire schedule puts the beat mid-round-trip.
    h.fireEvent('gentle-pi:session-change', { sessionId: 'sess-n1-inflight' });
    await new Promise((r) => setTimeout(r, 2500));
    const reports = nativeStates(wire.received).map((p) => `${p.seq}|${p.state}|${p.message ?? '-'}`);
    assert.equal(
      nativeTransitionCount(wire.received, 'blocked'),
      1,
      `one logical blocked transition ships exactly one seq: ${JSON.stringify(reports)}`,
    );
    n1NoNotify(wire.received, 'in-flight republish');
    // S-E1 pin: a failed tool inside the open episode still publishes nothing.
    const statesBefore = nativeStates(wire.received).length;
    const labelsBefore = blockedLabels(h).length;
    h.fire('tool_result', { toolName: 'subagent_run', toolCallId: 'run-n1i1', isError: true });
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(nativeStates(wire.received).length, statesBefore, 'a failed tool publishes no native state');
    assert.equal(blockedLabels(h).length, labelsBefore, 'a failed tool publishes no label');
  } finally {
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

// The emit-once dedupe must stay a dedupe, never a suppressor: a real return to
// working followed by a new intervention is a second logical transition and
// keeps its own report and seq.
test('N1: a second genuine blocked transition still emits after a return to working', async () => {
  const wire = await startNativeWire();
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-n1-again', '1');
  try {
    const h = harness();
    factory(h.pi);
    n1NativeSession(h, 'sess-n1-again', '/tmp/gentle-n1-again-session');
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working',
      5000,
      'initial working',
    );
    // Native `blocked` is the human-wait leg (an error is sidebar-only), so two
    // ask episodes across a return to working are the two transitions.
    h.fireEvent('rpiv:ask-user:blocked', { active: true });
    const first = await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'blocked',
      5000,
      'first blocked',
    );
    assert.match(first.params.message ?? '', /^ask:/, 'first blocked carries the ask label');
    // The intervention is answered: the pane returns to working, and the next
    // episode is a new logical transition.
    h.fireEvent('rpiv:ask-user:blocked', { active: false });
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working' && r.params.seq > first.params.seq,
      5000,
      'working after the ask is answered',
    );
    h.fireEvent('rpiv:ask-user:blocked', { active: true });
    const second = await wire.waitFor(
      (r) =>
        r.method === 'pane.report_agent' &&
        r.params.state === 'blocked' &&
        r.params.seq > first.params.seq,
      5000,
      'second blocked after a real return to working',
    );
    assert.match(second.params.message ?? '', /^ask:/, 'second blocked carries the ask label');
    assert.equal(nativeTransitionCount(wire.received, 'blocked'), 2, 'working->blocked->working->blocked emits twice');
    n1NoNotify(wire.received, 'second blocked');
    // S-E1 pin: the removed trigger publishes nothing, not even inside an
    // open intervention episode.
    const statesBefore = nativeStates(wire.received).length;
    const labelsBefore = blockedLabels(h).length;
    h.fire('tool_result', { toolName: 'subagent_run', toolCallId: 'run-n1a1', isError: true });
    h.fire('message_end', {
      message: {
        role: 'custom',
        customType: 'gentle-agents.result',
        details: { gentleAgents: { taskId: 'pin-again', agent: 'gentle-ai-worker', status: 'failed' } },
      },
    });
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(nativeStates(wire.received).length, statesBefore, 'a failed tool publishes no native state');
    assert.equal(blockedLabels(h).length, labelsBefore, 'a failed tool publishes no label');
  } finally {
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('N1 RED: review execution stays working-silent, never blocked', async () => {
  const wire = await startNativeWire();
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-n1-review', '1');
  try {
    const h = harness();
    factory(h.pi);
    n1NativeSession(h, 'sess-n1-review', '/tmp/gentle-n1-review-session');
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working',
      5000,
      'initial working',
    );
    h.fire('tool_call', { toolName: 'gentle_review_capture', toolCallId: 'n1c1', input: { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true } });
    h.fire('tool_execution_start', { toolCallId: 'n1c1', toolName: 'gentle_review_capture', args: { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true } });
    await new Promise((r) => setTimeout(r, 700));
    const states = nativeStates(wire.received);
    assert.ok(states.length >= 1, 'native states observed during review');
    assert.ok(states.every((p) => p.state === 'working'), 'review execution never emits blocked');
    assert.ok(
      states.every((p) => typeof p.message !== 'string' || !p.message.startsWith('review:')),
      'review execution never carries a review label',
    );
    h.fire('tool_result', { toolName: 'gentle_review_capture', toolCallId: 'n1c1' });
    h.fire('tool_execution_end', { toolCallId: 'n1c1', toolName: 'gentle_review_capture' });
    await new Promise((r) => setTimeout(r, 500));
    assert.ok(nativeStates(wire.received).every((p) => p.state === 'working'), 'review resolve stays working');
    n1NoNotify(wire.received, 'review execution');
  } finally {
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('N1 RED: working transitions emit zero notification calls', async () => {
  const wire = await startNativeWire();
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-n1-nonotify', '1');
  try {
    const h = harness();
    factory(h.pi);
    n1NativeSession(h, 'sess-n1-nonotify', '/tmp/gentle-n1-nonotify-session');
    launchRunning(h, 'run-nn1', 'nn1', 'gentle-ai-worker');
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working' && r.params.message === 'worker',
      5000,
      'working with a role',
    );
    launchRunning(h, 'run-nn2', 'nn2', 'gentle-ai-explore');
    await new Promise((r) => setTimeout(r, 600));
    n1Complete(h, 'nn1', 'gentle-ai-worker');
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working' && r.params.message === 'explorer',
      5000,
      'role switch to explorer',
    );
    n1Complete(h, 'nn2', 'gentle-ai-explore');
    h.fire('agent_start', {});
    await new Promise((r) => setTimeout(r, 600));
    const notifs = wire.received.filter((r) => String(r.method).toLowerCase().includes('notif'));
    assert.equal(notifs.length, 0, 'working/count/role transitions must never call a notification method');
    for (const r of wire.received) {
      if (r.method === 'pane.report_agent') {
        assert.ok(['working', 'blocked', 'idle'].includes(r.params.state), 'state-only, never done/finished');
      }
    }
  } finally {
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('N1 pending-only launch reports gentle, never bare working or a hint', async () => {
  const wire = await startNativeWire();
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-n1-pendingmsg', '1');
  try {
    const h = harness();
    factory(h.pi);
    n1NativeSession(h, 'sess-n1-pendingmsg', '/tmp/gentle-n1-pendingmsg-session');
    launchRunning(h, 'run-np1', 'np1', 'gentle-ai-worker');
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working' && r.params.message === 'worker',
      5000,
      'working with a running role',
    );
    const before = Math.max(0, ...nativeStates(wire.received).map((p) => p.seq));
    // A second launch stays in flight (no TaskStore record yet) while the
    // running delegate completes: pending-only activity must read gentle.
    h.fire('tool_call', {
      toolName: 'subagent_run',
      toolCallId: 'pend-np2',
      input: { agent: 'gentle-ai-explore', label: 'pending explore' },
    });
    n1Complete(h, 'np1', 'gentle-ai-worker');
    const pend = await wire.waitFor(
      (r) =>
        r.method === 'pane.report_agent' &&
        r.params.state === 'working' &&
        r.params.message === 'gentle' &&
        r.params.seq > before,
      5000,
      'pending-only working carries gentle',
    );
    assert.equal(pend.params.message, 'gentle');
    for (const p of nativeStates(wire.received)) {
      if (p.state === 'working') {
        assert.notEqual(p.message, 'working', 'visible generic activity is never bare working');
      }
    }
    n1NoNotify(wire.received, 'pending-only gentle');
  } finally {
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('sanitizeAgentSlug passes unknown names through slug rules with a 32-char bound', async () => {
  const mod = await factoryPromise;
  assert.equal(typeof mod.sanitizeAgentSlug, 'function', 'sanitizeAgentSlug must be exported');
  assert.equal(mod.sanitizeAgentSlug('my-custom-scout'), 'my-custom-scout');
  assert.equal(mod.sanitizeAgentSlug('My_Custom.Scout 2'), 'my_custom-scout-2');
  assert.equal(mod.sanitizeAgentSlug('a'.repeat(40)), 'a'.repeat(32), 'overlong names truncate to 32');
  assert.equal(mod.sanitizeAgentSlug('!!!'), undefined, 'unsalvageable names yield undefined');
  assert.equal(mod.sanitizeAgentSlug(''), undefined);
  assert.equal(mod.sanitizeAgentSlug(undefined), undefined);
});

test('N1 unknown delegation reports its sanitized name, never a generic word', async () => {
  const wire = await startNativeWire();
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-n1-unknown', '1');
  try {
    const h = harness();
    factory(h.pi);
    n1NativeSession(h, 'sess-n1-unknown', '/tmp/gentle-n1-unknown-session');
    launchRunning(h, 'run-nu1', 'nu1', 'my-custom-scout');
    const seen = await wire.waitFor(
      (r) =>
        r.method === 'pane.report_agent' &&
        r.params.state === 'working' &&
        r.params.message === 'my-custom-scout',
      5000,
      'unknown delegation carries its sanitized name',
    );
    assert.equal(seen.params.message, 'my-custom-scout');
    // An overlong unknown name truncates to the 32-char slug bound.
    launchRunning(h, 'run-nu2', 'nu2', `${'b'.repeat(40)}-tail`);
    n1Complete(h, 'nu1', 'my-custom-scout');
    const trunc = await wire.waitFor(
      (r) =>
        r.method === 'pane.report_agent' &&
        r.params.state === 'working' &&
        r.params.message === 'b'.repeat(32),
      5000,
      'overlong unknown name truncates to 32 chars',
    );
    assert.equal(trunc.params.message, 'b'.repeat(32));
    n1NoNotify(wire.received, 'unknown passthrough');
  } finally {
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

// --- Interleaving: principal activity never erases live delegate evidence ---
// Live report: the user messages the principal while a delegation is
// active; the display flips to gentle and stays stuck on gentle after the
// principal finishes, even though the worker delegation still runs.
// Expected: while the principal works with live delegates the display
// follows oldest-running precedence (delegation role+count survives); when
// the principal finishes and delegates remain active the display reverts to
// the delegation role+count.

test('INTERLEAVE RED: principal start with a running worker keeps worker role+count', async () => {
  const wire = await startT2bWire('test-pane-interleave-1');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('interleave-1');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-interleave-1', sessionFile);
    launchRunning(h, 'run-i1', 'i1', 'gentle-ai-worker');
    await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'worker counted before the principal starts',
    );
    // The user messages the principal: the principal starts working and a
    // racy status poll reads the still-running worker as queued. That read
    // must never erase the live running evidence.
    h.fire('agent_start', {});
    h.fire('tool_result', {
      toolName: 'subagent_status',
      toolCallId: 'status-i1',
      details: { gentleAgents: { taskId: 'i1', agent: 'gentle-ai-worker', status: 'queued' } },
    });
    const before = wire.received.length;
    h.fire('agent_start', {});
    const survived = await wire.waitForFrom(
      before,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'worker count survives a racy queued poll during principal work',
    );
    assert.equal(survived.gentle_roles_v1, 'worker', 'delegation role survives principal activity');
  } finally {
    process.env.HERDR_ENV = wire.prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = wire.prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = wire.prevEnv.HERDR_PANE_ID;
    await wire.close();
  }
});

test('INTERLEAVE RED: principal settle with a running worker reverts to worker+count', async () => {
  const wire = await startT2bWire('test-pane-interleave-2');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('interleave-2');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-interleave-2', sessionFile);
    launchRunning(h, 'run-i2', 'i2', 'gentle-ai-worker');
    await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'worker counted before the principal starts',
    );
    h.fire('agent_start', {});
    // A racy queued poll lands mid-turn: live running evidence survives it.
    h.fire('tool_result', {
      toolName: 'subagent_status',
      toolCallId: 'status-i2',
      details: { gentleAgents: { taskId: 'i2', agent: 'gentle-ai-worker', status: 'queued' } },
    });
    await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'worker counted while the principal works',
    );
    // The principal finishes while the worker delegation still runs: the
    // display must revert to the delegation role+count, never stick gentle.
    const before = wire.received.length;
    h.fire('agent_settled', {}, { isIdle: () => true });
    const reverted = await wire.waitForFrom(
      before,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'worker count returns after the principal settles',
    );
    assert.equal(reverted.gentle_roles_v1, 'worker', 'principal settle reverts to the live delegation role');
  } finally {
    process.env.HERDR_ENV = wire.prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = wire.prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = wire.prevEnv.HERDR_PANE_ID;
    await wire.close();
  }
});

test('INTERLEAVE RED: multi-delegate count preserved across principal interleave+settle', async () => {
  const wire = await startT2bWire('test-pane-interleave-3');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('interleave-3');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-interleave-3', sessionFile);
    launchRunning(h, 'run-i3a', 'i3a', 'gentle-ai-worker');
    launchRunning(h, 'run-i3b', 'i3b', 'gentle-ai-explore');
    await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'both delegates counted',
    );
    // A racy queued poll for the oldest must not drop it from the count.
    h.fire('agent_start', {});
    h.fire('tool_result', {
      toolName: 'subagent_status',
      toolCallId: 'status-i3a',
      details: { gentleAgents: { taskId: 'i3a', agent: 'gentle-ai-worker', status: 'queued' } },
    });
    const before = wire.received.length;
    h.fire('agent_settled', {}, { isIdle: () => true });
    const kept = await wire.waitForFrom(
      before,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'multi-delegate count preserved across principal settle',
    );
    assert.equal(kept.gentle_roles_v1, 'worker,explorer', 'oldest-first roles preserved across principal settle');
  } finally {
    process.env.HERDR_ENV = wire.prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = wire.prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = wire.prevEnv.HERDR_PANE_ID;
    await wire.close();
  }
});

test('INTERLEAVE: poll-reported completion still applies and re-resolves oldest-first', async () => {
  const wire = await startT2bWire('test-pane-interleave-4');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('interleave-4');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-interleave-4', sessionFile);
    launchRunning(h, 'run-i4a', 'i4a', 'gentle-ai-worker');
    launchRunning(h, 'run-i4b', 'i4b', 'gentle-ai-explore');
    await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'both delegates counted',
    );
    // A poll-reported FINAL is completion truth (not a racy read): it
    // applies, and the survivor re-resolves oldest-first.
    h.fire('agent_start', {});
    h.fire('tool_result', {
      toolName: 'subagent_status',
      toolCallId: 'status-i4a',
      details: { gentleAgents: { taskId: 'i4a', agent: 'gentle-ai-worker', status: 'completed' } },
    });
    const before = wire.received.length;
    h.fire('agent_settled', {}, { isIdle: () => true });
    const reverted = await wire.waitForFrom(
      before,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'survivor count after poll-reported completion',
    );
    assert.equal(reverted.gentle_roles_v1, 'explorer', 'completion re-resolves to the oldest survivor');
  } finally {
    process.env.HERDR_ENV = wire.prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = wire.prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = wire.prevEnv.HERDR_PANE_ID;
    await wire.close();
  }
});

// --- Background-mode delegates (message_end lifecycle) --------------------
// Live evidence: Pi shows `Agents 1 active: gentle-ai-worker` while the
// sidebar for that same session reads gentle (expected worker). Background
// launches run through `subagent_run` with `mode: background`, but their
// TaskStore lifecycle announces over the `message_end` custom channel
// (`gentle-agents.result`) rather than `tool_result` details: a background
// START arrives with an ACTIVE status (running|queued) and must enter the
// running tasks map exactly like a task-mode record (counted,
// oldest-first, settle-safe, cleared by its FINAL). Pre-fix only FINAL
// statuses were accepted there, so background delegates never entered the
// map and the display stuck on gentle while Pi showed them active.

function bgStart(h, taskId, agent, status = 'running') {
  h.fire('message_end', {
    message: {
      role: 'custom',
      customType: 'gentle-agents.result',
      details: { gentleAgents: { taskId, agent, status } },
    },
  });
}

function bgComplete(h, taskId, agent) {
  bgStart(h, taskId, agent, 'completed');
}

test('BG RED: background start via message_end running enters count+roles', async () => {
  const wire = await startT2bWire('test-pane-bg-1');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('bg-1');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-bg-1', sessionFile);
    // No tool_call/tool_result: the background delegate announces itself
    // over message_end (e.g. launched before extension load).
    bgStart(h, 'bg1', 'gentle-ai-worker');
    const before = wire.received.length;
    h.fire('agent_start', {});
    const entered = await wire.waitForFrom(
      before,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'background delegate counted with its role',
    );
    assert.equal(entered.gentle_roles_v1, 'worker');
  } finally {
    process.env.HERDR_ENV = wire.prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = wire.prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = wire.prevEnv.HERDR_PANE_ID;
    await wire.close();
  }
});

test('BG RED: background delegate survives principal settle, reverts to worker', async () => {
  const wire = await startT2bWire('test-pane-bg-2');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('bg-2');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-bg-2', sessionFile);
    bgStart(h, 'bg2', 'gentle-ai-worker');
    await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'background delegate counted before the principal starts',
    );
    // The user messages the principal while the background delegate runs,
    // then the principal finishes: the display must revert to worker,
    // never stick on gentle.
    h.fire('agent_start', {});
    const before = wire.received.length;
    h.fire('agent_settled', {}, { isIdle: () => true });
    const reverted = await wire.waitForFrom(
      before,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'background worker count returns after the principal settles',
    );
    assert.equal(reverted.gentle_roles_v1, 'worker');
  } finally {
    process.env.HERDR_ENV = wire.prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = wire.prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = wire.prevEnv.HERDR_PANE_ID;
    await wire.close();
  }
});

test('BG RED: mixed task-mode + background oldest-first preserved across settle', async () => {
  const wire = await startT2bWire('test-pane-bg-3');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('bg-3');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-bg-3', sessionFile);
    launchRunning(h, 'run-bg3', 'bg3task', 'gentle-ai-worker');
    bgStart(h, 'bg3', 'gentle-ai-explore');
    await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'task-mode plus background delegates counted together',
    );
    h.fire('agent_start', {});
    const before = wire.received.length;
    h.fire('agent_settled', {}, { isIdle: () => true });
    const kept = await wire.waitForFrom(
      before,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'mixed count preserved across principal settle',
    );
    assert.equal(kept.gentle_roles_v1, 'worker,explorer', 'oldest-first across both delegate paths');
  } finally {
    process.env.HERDR_ENV = wire.prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = wire.prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = wire.prevEnv.HERDR_PANE_ID;
    await wire.close();
  }
});

test('BG: background completion clears via message_end final', async () => {
  const wire = await startT2bWire('test-pane-bg-4');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('bg-4');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-bg-4', sessionFile);
    bgStart(h, 'bg4', 'gentle-ai-worker');
    await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'background delegate counted',
    );
    bgComplete(h, 'bg4', 'gentle-ai-worker');
    const before = wire.received.length;
    h.fire('agent_start', {});
    const cleared = await wire.waitForFrom(
      before,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:0:`),
      5000,
      'background completion clears the count',
    );
    assert.equal(cleared.gentle_roles_v1, null);
  } finally {
    process.env.HERDR_ENV = wire.prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = wire.prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = wire.prevEnv.HERDR_PANE_ID;
    await wire.close();
  }
});

// --- LIVE incident: post-restart static sidebar + invisible background delegate ---
// Live facts: (1) a fresh post-restart session publishes fresh gentle_*
// metadata beats yet the Herdr agent list shows NO agent_session binding
// for it; (2) a RUNNING background gentle-ai-verify delegate is invisible
// (count 0, no roles). Both reproduce on the wire below.

test('LIVE-1 RED: session binding publishes pane.report_agent_session on session_start', async () => {
  const wire = await startNativeWire();
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-live-session', '1');
  try {
    const h = harness();
    factory(h.pi);
    const sessionFile = '/tmp/gentle-live-session-binding';
    h.fire('session_start', { reason: 'tui-restart' }, {
      mode: 'tui',
      sessionManager: { getSessionId: () => 'sess-live-1', getSessionFile: () => sessionFile, getEntries: () => [] },
      isIdle: () => false,
    });
    const bound = await wire.waitFor(
      (r) => r.method === 'pane.report_agent_session' && r.params.agent_session_path === sessionFile,
      4000,
      'session_start must publish the agent_session binding (live: binding absent)',
    );
    assert.equal(bound.params.pane_id, 'pane-live-session');
    assert.equal(bound.params.agent, 'pi');
  } finally {
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

// Startup latency: the binding used to be AWAITED by `session_start`, and the
// host awaits every handler it is handed, so the binding's own 500/1500 ms
// bound sat on the path to the first prompt. It is still INITIATED there (the
// pane must be attributable from the first frame) and the beats behind it
// still wait for it, so the only thing that changed is what the host waits on.
// The wire answers the binding 300 ms late: the awaited startup phase must not
// cover that wait, and the beats must still arrive after the binding.
test('startup binding is off the awaited session path but still precedes the state beats', async () => {
  const wire = await startNativeWire({ delayMethod: 'pane.report_agent_session', delayMs: 300 });
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-startup-binding', '1');
  try {
    const h = harness();
    factory(h.pi);
    const sessionFile = '/tmp/gentle-startup-binding';
    const ctx = {
      mode: 'tui',
      sessionManager: { getSessionId: () => 'sess-startup-binding', getSessionFile: () => sessionFile, getEntries: () => [] },
      isIdle: () => false,
    };
    const startedAt = Date.now();
    for (const handler of h.handlers.get('session_start') ?? []) await handler({ reason: 'startup' }, ctx);
    const startupPhaseMs = Date.now() - startedAt;
    assert.ok(
      startupPhaseMs < 150,
      `session_start waited ${startupPhaseMs} ms on a 300 ms binding answer; the host awaits every handler`,
    );

    // Work queued immediately after startup still lands after the binding: the
    // native beat leg awaits it before sending.
    h.fire('agent_start', {}, ctx);
    h.fire('tool_execution_start', { toolCallId: 'startup-order-t1' });
    const bound = await wire.waitFor(
      (r) => r.method === 'pane.report_agent_session' && r.params.agent_session_path === sessionFile,
      4000,
      'the startup binding is still published',
    );
    assert.equal(bound.params.pane_id, 'pane-startup-binding');
    await wire.waitFor((r) => r.method === 'pane.report_agent', 4000, 'a state beat behind the binding');
    const methods = wire.received.map((r) => r.method);
    const bindingAt = methods.indexOf('pane.report_agent_session');
    const firstBeatAt = methods.indexOf('pane.report_agent');
    assert.ok(bindingAt >= 0 && firstBeatAt > bindingAt,
      `the pane binding still arrives before the first state beat it describes: ${JSON.stringify(methods)}`);
  } finally {
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('LIVE-1 RED: agent_start re-publishes the session binding', async () => {
  const wire = await startNativeWire();
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-live-session-2', '1');
  try {
    const h = harness();
    factory(h.pi);
    const sessionFile = '/tmp/gentle-live-session-binding-2';
    h.fire('session_start', {}, {
      mode: 'tui',
      sessionManager: { getSessionId: () => 'sess-live-2', getSessionFile: () => sessionFile, getEntries: () => [] },
      isIdle: () => false,
    });
    await wire.waitFor(
      (r) => r.method === 'pane.report_agent_session' && r.params.agent_session_path === sessionFile,
      4000,
      'session_start binding',
    );
    const before = wire.received.filter((r) => r.method === 'pane.report_agent_session').length;
    h.fire('agent_start', {});
    const start = Date.now();
    while (Date.now() - start < 4000) {
      if (wire.received.filter((r) => r.method === 'pane.report_agent_session').length > before) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(
      wire.received.filter((r) => r.method === 'pane.report_agent_session').length > before,
      'agent_start must re-publish the agent_session binding',
    );
  } finally {
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

// Herdr keeps ONE sequence watermark per source across both
// pane.report_agent_session and pane.report_agent: any report whose seq is not
// strictly greater than the last accepted one is silently ignored by the pane
// state. Session bindings and state reports share the single counter and are
// serialized in arrival order, so a binding can never starve the working /
// blocked / idle transition that drives the native notifications.
test('native session and state reports share one strictly increasing seq per source', async () => {
  const wire = await startNativeWire();
  const { factory, prevEnv } = await loadNativeFactory(wire.sockPath, 'pane-shared-seq', '1');
  try {
    const h = harness();
    factory(h.pi);
    const sessionFile = '/tmp/gentle-shared-seq-session';
    let idle = false;
    const ctx = {
      mode: 'tui',
      sessionManager: { getSessionId: () => 'sess-shared-seq', getSessionFile: () => sessionFile, getEntries: () => [] },
      isIdle: () => idle,
    };
    h.fire('session_start', {}, ctx);
    await wire.waitFor((r) => r.method === 'pane.report_agent_session', 4000, 'session_start binding');
    h.fire('agent_start', {}, ctx);
    await wire.waitFor((r) => r.method === 'pane.report_agent' && r.params.state === 'working', 4000, 'working report');
    idle = true;
    h.fire('agent_settled', {}, ctx);
    await wire.waitFor((r) => r.method === 'pane.report_agent' && r.params.state === 'idle', 4000, 'idle report');

    const native = wire.received.filter(
      (r) => (r.method === 'pane.report_agent' || r.method === 'pane.report_agent_session') && r.params.source === 'herdr:pi',
    );
    assert.ok(native.length >= 4, `expected binding + state reports, saw ${native.length}`);
    const seqs = native.map((r) => r.params.seq);
    for (let i = 1; i < seqs.length; i += 1) {
      assert.ok(
        seqs[i] > seqs[i - 1],
        `seq must strictly increase in arrival order: ${JSON.stringify(native.map((r) => [r.method, r.params.state, r.params.seq]))}`,
      );
    }
  } finally {
    restoreNativeEnv(prevEnv);
    await wire.close();
  }
});

test('LIVE-2 RED: background launch ack (queued, mode background) counts as running verify', async () => {
  const wire = await startT2bWire('test-pane-live-bg');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('live-bg');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-live-bg', sessionFile);
    // Live background shape: subagent_run returns immediately with the
    // runner-admitted QUEUED status plus mode background (runner.run admits
    // QUEUED synchronously; the pump to RUNNING emits no tool_result and
    // no message_end ACTIVE — completion is the next signal). The delegate
    // runs upstream while the producer only ever sees this ack.
    h.fire('tool_call', {
      toolName: 'subagent_run',
      toolCallId: 'run-live-bg1',
      input: { agent: 'gentle-ai-verify', label: 'live verify work', mode: 'background' },
    });
    h.fire('tool_result', {
      toolName: 'subagent_run',
      toolCallId: 'run-live-bg1',
      details: { gentleAgents: { taskId: 'live-bg1', agent: 'gentle-ai-verify', status: 'queued', mode: 'background' } },
    });
    const before = wire.received.length;
    h.fire('agent_start', {});
    const counted = await wire.waitForFrom(
      before,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      4000,
      'background verify delegate counted (live: count 0, no roles)',
    );
    assert.equal(counted.gentle_roles_v1, 'verify');
  } finally {
    process.env.HERDR_ENV = wire.prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = wire.prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = wire.prevEnv.HERDR_PANE_ID;
    await wire.close();
  }
});

test('LIVE-2 guard: task-mode queued stays uncounted (T2b preserved)', async () => {
  const wire = await startT2bWire('test-pane-live-bg-guard');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('live-bg-guard');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-live-bg-guard', sessionFile);
    // No mode (task-mode shape): queued must never count and never supply
    // a role — the T2b running-only contract is unchanged.
    h.fire('tool_result', {
      toolName: 'subagent_run',
      toolCallId: 'run-guard-q1',
      details: { gentleAgents: { taskId: 'guard-q1', agent: 'gentle-ai-worker', status: 'queued' } },
    });
    const before = wire.received.length;
    h.fire('agent_start', {});
    const zero = await wire.waitForFrom(
      before,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:0:`),
      4000,
      'task-mode queued stays at count 0',
    );
    assert.equal(zero.gentle_roles_v1, null);
  } finally {
    process.env.HERDR_ENV = wire.prevEnv.HERDR_ENV;
    process.env.HERDR_SOCKET_PATH = wire.prevEnv.HERDR_SOCKET_PATH;
    process.env.HERDR_PANE_ID = wire.prevEnv.HERDR_PANE_ID;
    await wire.close();
  }
});

test('LIVE-3: settled idle is never dropped by an in-flight metadata beat', async () => {
  // Deterministic race pin: the metadata reply is held so the first beat
  // is provably in flight when the true-empty settle lands. Pre-fix the
  // settle publish hits `publishInFlight` and is dropped with no recovery
  // (publishQueued is only set via schedulePublish), so the pane sticks
  // at working forever. The session binding (LIVE-1) is in play: binding
  // first, then working, then settle-while-held, then idle must arrive.
  const net = require('node:net');
  const sockPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gentle-live-settle-')), 'herdr.sock');
  const received = [];
  const heldReplies = [];
  let holdMetadata = true;
  const conns = new Set();
  const server = net.createServer((conn) => {
    conns.add(conn);
    conn.on('close', () => conns.delete(conn));
    let buf = '';
    conn.on('data', (chunk) => {
      buf += String(chunk);
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        if (!line) continue;
        let req;
        try {
          req = JSON.parse(line);
        } catch {
          continue;
        }
        if (req && typeof req.method === 'string') received.push(req);
        const reply = () => {
          try {
            conn.write(`${JSON.stringify({ id: req && req.id, result: true })}\n`);
          } catch {}
        };
        if (holdMetadata && req && req.method === 'pane.report_metadata') heldReplies.push(reply);
        else reply();
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(sockPath, resolve);
  });
  const waitFor = async (pred, timeoutMs, what) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const found = received.find(pred);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.fail(`timed out waiting for ${what}; saw ${received.length} requests`);
  };
  const { factory, prevEnv } = await loadNativeFactory(sockPath, 'pane-live-settle', '1');
  try {
    const h = harness();
    factory(h.pi);
    const sessionFile = '/tmp/gentle-live-settle-session';
    h.fire('session_start', {}, {
      mode: 'tui',
      sessionManager: { getSessionId: () => 'sess-live-settle', getSessionFile: () => sessionFile, getEntries: () => [] },
      isIdle: () => false,
    });
    await waitFor((r) => r.method === 'pane.report_agent_session', 4000, 'session binding before settle');
    await waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'working',
      4000,
      'initial working (beat now held in flight)',
    );
    // The metadata beat is held in flight: settle now.
    h.fire('agent_settled', {}, { isIdle: () => true });
    await new Promise((r) => setTimeout(r, 150));
    holdMetadata = false;
    for (const reply of heldReplies.splice(0)) reply();
    const idle = await waitFor(
      (r) => r.method === 'pane.report_agent' && r.params.state === 'idle',
      4000,
      'idle after working settle (must not be dropped by the in-flight beat)',
    );
    assert.ok(idle.params.seq >= 1);
    h.fire('agent_settled', {}, { isIdle: () => true });
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(
      received.filter((r) => r.method === 'pane.report_agent' && r.params.state === 'idle').length,
      1,
      'idle emits exactly once',
    );
  } finally {
    restoreNativeEnv(prevEnv);
    for (const conn of conns) {
      try {
        conn.destroy();
      } catch {}
    }
    await new Promise((r) => server.close(r));
  }
});

// --- L2: real prompts vs review preparation -------------------------------
// Causal finding: consentPending marked every eligible gentle_review
// start/select-intended-untracked as ask before any outcome/UI, so a
// pre-granted (auto-approved) session read blocked with no actual prompt.
// Review over-fired the same way: proposal tool_call, inspect/status/ack/
// scope tools, forecast-only captures, and stray sidebar/event hints all
// held review. Revised contract: review holds only for acknowledged
// gentle_review_capture/group EXECUTION (execution start with
// `reviewerRunAcknowledged: true`, never proposal, never correctionLines,
// never forecast-only); no sidebar/hook signal is observed and unknown
// legacy shapes stay dark; gentle_review
// (any operation) and gentle_review_scope never enter ask or review.

const L2_ACKED_CAPTURE = { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true };
const L2_ACKED_GROUP = { lineageId: 'lin-1', collectBindings: ['{}'], reviewerRunAcknowledged: true };

test('L2: eligible no-prompt start never enters ask (incl. auto-granted resolve)', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fire('tool_call', {
    toolName: 'gentle_review',
    toolCallId: 's1',
    input: { operation: 'start', input: { mode: 'ordinary' } },
  });
  h.fire('tool_call', {
    toolName: 'gentle_review',
    toolCallId: 's2',
    input: { operation: 'select-intended-untracked' },
  });
  h.fire('tool_execution_start', {
    toolCallId: 's1',
    toolName: 'gentle_review',
    args: { operation: 'start', input: { mode: 'ordinary' } },
  });
  h.fire('tool_execution_start', {
    toolCallId: 's2',
    toolName: 'gentle_review',
    args: { operation: 'select-intended-untracked' },
  });
  assert.equal(blockedLabels(h).length, 0, 'eligible starts must never speculate ask before a real prompt');
  // Auto-granted: the calls resolve with no UI ever opening — still no ask.
  h.fire('tool_result', { toolName: 'gentle_review', toolCallId: 's1' });
  h.fire('tool_execution_end', { toolCallId: 's1', toolName: 'gentle_review' });
  h.fire('tool_result', { toolName: 'gentle_review', toolCallId: 's2' });
  h.fire('tool_execution_end', { toolCallId: 's2', toolName: 'gentle_review' });
  assert.equal(blockedLabels(h).length, 0, 'auto-granted resolve must not leave ask behind');
});

test('L2: forecast-only capture/group never enters review', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  // Proposal first (never opens), then execution without acknowledgement
  // (forecast-only: no reviewer run authorized, no proven legacy route).
  h.fire('tool_call', { toolName: 'gentle_review_capture', toolCallId: 'c1', input: {} });
  h.fire('tool_execution_start', { toolCallId: 'c1', toolName: 'gentle_review_capture', args: {} });
  h.fire('tool_call', { toolName: 'gentle_review_capture_group', toolCallId: 'g1', input: {} });
  h.fire('tool_execution_start', { toolCallId: 'g1', toolName: 'gentle_review_capture_group', args: {} });
  assert.equal(blockedLabels(h).length, 0, 'forecast-only calls must not hold review');
  h.fire('tool_result', { toolName: 'gentle_review_capture', toolCallId: 'c1' });
  h.fire('tool_execution_end', { toolCallId: 'c1', toolName: 'gentle_review_capture' });
  h.fire('tool_result', { toolName: 'gentle_review_capture_group', toolCallId: 'g1' });
  h.fire('tool_execution_end', { toolCallId: 'g1', toolName: 'gentle_review_capture_group' });
  assert.equal(blockedLabels(h).length, 0);
});

test('L2: inspect/status/ack/assess/scope never enter review', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  const cases = [
    ['gentle_review', 'r-inspect', { operation: 'inspect' }],
    ['gentle_review', 'r-status', { operation: 'status' }],
    ['gentle_review', 'r-ack', { operation: 'acknowledge-approved' }],
    ['gentle_review', 'r-assess', { operation: 'assess' }],
    ['gentle_review', 'r-start', { operation: 'start', input: { mode: 'ordinary' } }],
    ['gentle_review_scope', 'r-scope', {}],
  ];
  for (const [toolName, toolCallId, input] of cases) {
    h.fire('tool_call', { toolName, toolCallId, input });
    h.fire('tool_execution_start', { toolCallId, toolName, args: input });
  }
  assert.equal(blockedLabels(h).length, 0, 'non-capture review tools must never hold review');
  for (const [toolName, toolCallId] of cases) {
    h.fire('tool_result', { toolName, toolCallId });
    h.fire('tool_execution_end', { toolCallId, toolName });
  }
  assert.equal(blockedLabels(h).length, 0);
});

test('L2: acknowledged capture holds review from execution start, not proposal, until end', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fire('tool_call', { toolName: 'gentle_review_capture', toolCallId: 'c1', input: L2_ACKED_CAPTURE });
  assert.equal(blockedLabels(h).length, 0, 'proposal alone must not open review');
  h.fire('tool_execution_start', { toolCallId: 'c1', toolName: 'gentle_review_capture', args: L2_ACKED_CAPTURE });
  let labels = blockedLabels(h);
  assert.equal(labels.length, 1);
  assert.match(labels[0].label, /^review:/);
  h.fire('tool_execution_end', { toolCallId: 'c1', toolName: 'gentle_review_capture' });
  labels = blockedLabels(h);
  assert.equal(labels.length, 2, 'execution end releases immediately — zero grace');
  assert.deepEqual(labels[1], { active: false });
});

test('L2: overlapping acked captures clear per id; error end releases immediately', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fire('tool_execution_start', { toolCallId: 'c1', toolName: 'gentle_review_capture', args: L2_ACKED_CAPTURE });
  h.fire('tool_execution_start', { toolCallId: 'g1', toolName: 'gentle_review_capture_group', args: L2_ACKED_GROUP });
  const labels = blockedLabels(h);
  assert.equal(labels.length, 1);
  const review = labels[0].label;
  assert.match(review, /^review:/);
  h.fire('tool_execution_end', { toolCallId: 'c1', toolName: 'gentle_review_capture', isError: true });
  assert.equal(blockedLabels(h).length, 1, 'error end of one span keeps the surviving overlap');
  assert.equal(blockedLabels(h)[0].label, review, 'episode id stays stable across overlap');
  h.fire('tool_result', { toolName: 'gentle_review_capture_group', toolCallId: 'g1' });
  const cleared = blockedLabels(h);
  assert.equal(cleared.length, 2);
  assert.deepEqual(cleared[1], { active: false });
});

test('L2: stray sidebar reviewing/checking never sticks review alone', async () => {
  const { default: factory } = await factoryPromise;
  for (const state of ['reviewing', 'checking', 'consent', 'forecast', 'in_review', 'approved', 'correction']) {
    const h = harness();
    factory(h.pi);
    startRootSession(h, 'sess-1');
    h.fireEvent('gentle-ai:review-sidebar', {
      sessionId: 'sess-1',
      snapshot: { state, scope: 'plan.md' },
    });
    assert.equal(blockedLabels(h).length, 0, `${state} without executing evidence must not hold review`);
  }
});

test('L2: legacy unacked execution never reviews; later acked execution still lights', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h, 'sess-1');
  // Unknown legacy shapes stay dark with any sidebar hint (documented
  // conservative limitation) — and the dark path must not wedge the leg.
  h.fire('tool_execution_start', { toolCallId: 'c1', toolName: 'gentle_review_capture', args: {} });
  assert.equal(blockedLabels(h).length, 0);
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'sess-1',
    snapshot: { state: 'reviewing', scope: 'plan.md' },
  });
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'sess-1',
    snapshot: { state: 'checking', scope: 'plan.md' },
  });
  assert.equal(blockedLabels(h).length, 0, 'no hint proves a legacy reviewer route');
  h.fire('tool_execution_end', { toolCallId: 'c1', toolName: 'gentle_review_capture' });
  assert.equal(blockedLabels(h).length, 0);
  // A genuine acknowledged execution afterwards still lights and releases.
  h.fire('tool_execution_start', {
    toolCallId: 'c2',
    toolName: 'gentle_review_capture',
    args: { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true },
  });
  assert.match(blockedLabels(h)[0].label, /^review:/);
  h.fire('tool_execution_end', { toolCallId: 'c2', toolName: 'gentle_review_capture' });
  assert.deepEqual(blockedLabels(h)[1], { active: false });
});

test('L2: real UI prompt outranks live review and releases back to it', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  h.fire('tool_execution_start', { toolCallId: 'c1', toolName: 'gentle_review_capture', args: L2_ACKED_CAPTURE });
  assert.match(blockedLabels(h)[0].label, /^review:/);
  h.fire('tool_execution_start', { toolCallId: 't1', toolName: 'bash', args: {} });
  h.fire('ui_prompt_start', { reason: 'ui_prompt', kind: 'select' });
  let labels = blockedLabels(h);
  assert.equal(labels.length, 2);
  assert.match(labels[1].label, /^ask:/, 'real prompt takes priority during review execution');
  h.fire('ui_prompt_end', {});
  labels = blockedLabels(h);
  assert.equal(labels.length, 3);
  assert.match(labels[2].label, /^review:/, 'prompt close releases back to the live execution');
  h.fire('tool_execution_end', { toolCallId: 'c1', toolName: 'gentle_review_capture' });
  h.fire('tool_execution_end', { toolCallId: 't1', toolName: 'bash' });
  labels = blockedLabels(h);
  assert.deepEqual(labels[labels.length - 1], { active: false }, 'overlap cleanup must not stick blocked');
});

// --- L2 correction: acked-only review, execution-gated structured ask ----
// Independent findings: correctionLines is native planning
// (captureCorrectionPlan), not a reviewer run; sidebar `reviewing` fires at
// any bound capture entry BEFORE the forecast branch, so it cannot prove
// legacy execution; the reserved hook has no producer; structured ask
// opened on tool_call proposal and never closed on execution end. Revised
// contract: review = executing capture/group with reviewerRunAcknowledged
// === true only; structured ask opens on tool execution and closes on end
// or result.

test('L2c: correctionLines capture execution never reviews', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  // Native correction-plan shape: planning, not a reviewer run.
  h.fire('tool_execution_start', {
    toolCallId: 'c1',
    toolName: 'gentle_review_capture',
    args: { lineageId: 'lin-1', collectBinding: '{}', correctionLines: 12 },
  });
  assert.equal(blockedLabels(h).length, 0, 'correctionLines is planning, never reviewer execution');
  h.fire('tool_execution_end', { toolCallId: 'c1', toolName: 'gentle_review_capture' });
  assert.equal(blockedLabels(h).length, 0);
  // Both keys together is rejected upstream without executing: never review.
  h.fire('tool_execution_start', {
    toolCallId: 'c2',
    toolName: 'gentle_review_capture',
    args: { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true, correctionLines: 12 },
  });
  assert.equal(blockedLabels(h).length, 0, 'invalid upstream combination never executes');
  h.fire('tool_execution_end', { toolCallId: 'c2', toolName: 'gentle_review_capture' });
  assert.equal(blockedLabels(h).length, 0);
});

test('L2c: unacked execution with reviewing then forecast never reviews', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h, 'sess-1');
  // Actual upstream order: execute entry publishes `reviewing` for any bound
  // capture BEFORE the forecast branch runs — so the hint cannot prove a
  // legacy reviewer run. Unknown legacy shapes stay dark (documented).
  h.fire('tool_execution_start', { toolCallId: 'c1', toolName: 'gentle_review_capture', args: {} });
  assert.equal(blockedLabels(h).length, 0);
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'sess-1',
    snapshot: { state: 'reviewing', scope: 'plan.md' },
  });
  assert.equal(blockedLabels(h).length, 0, 'entry reviewing must not light forecast review');
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'sess-1',
    snapshot: { state: 'forecast', scope: 'plan.md' },
  });
  assert.equal(blockedLabels(h).length, 0);
  h.fire('tool_execution_end', { toolCallId: 'c1', toolName: 'gentle_review_capture' });
  assert.equal(blockedLabels(h).length, 0);
});

test('L2c: standalone reserved hook never reviews', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  // No producer emits this hook; an independent OR would activate review
  // from nothing. It must be fully inert on its own.
  h.fireEvent('gentle-pi:review:blocked', { active: true, reviewId: 'hook1' });
  assert.equal(blockedLabels(h).length, 0, 'producer-less hook must never hold review');
  h.fireEvent('gentle-pi:review:blocked', { active: true, reviewId: 'hook1' });
  h.fireEvent('gentle-pi:review:blocked', { active: false });
  assert.equal(blockedLabels(h).length, 0);
});

test('L2c: hook/sidebar noise never disturbs acked execution release', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h, 'sess-1');
  const acked = { lineageId: 'lin-1', collectBinding: '{}', reviewerRunAcknowledged: true };
  h.fire('tool_execution_start', { toolCallId: 'c1', toolName: 'gentle_review_capture', args: acked });
  assert.match(blockedLabels(h)[0].label, /^review:/);
  h.fireEvent('gentle-pi:review:blocked', { active: true, reviewId: 'hook1' });
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'sess-1',
    snapshot: { state: 'reviewing', scope: 'plan.md' },
  });
  h.fireEvent('gentle-ai:review-sidebar', {
    sessionId: 'sess-1',
    snapshot: { state: 'forecast', scope: 'plan.md' },
  });
  h.fireEvent('gentle-pi:review:blocked', { active: false });
  assert.equal(blockedLabels(h).length, 1, 'noise must not churn or steal the episode');
  h.fire('tool_execution_end', { toolCallId: 'c1', toolName: 'gentle_review_capture' });
  const labels = blockedLabels(h);
  assert.equal(labels.length, 2);
  assert.deepEqual(labels[1], { active: false });
});

test('L2c: proposed structured ask without execution stays nonblocked', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  // Proposal (beforeToolCall) alone is not execution: no prompt is open.
  h.fire('tool_call', { toolName: 'ask_user_question', toolCallId: 'q1', input: {} });
  h.fire('tool_call', { toolName: 'ask_user_choice', toolCallId: 'q2', input: {} });
  assert.equal(blockedLabels(h).length, 0, 'proposal without execution must not block');
  h.fire('tool_result', { toolName: 'ask_user_question', toolCallId: 'q1' });
  h.fire('tool_result', { toolName: 'ask_user_choice', toolCallId: 'q2' });
  assert.equal(blockedLabels(h).length, 0);
});

test('L2c: aborted executed ask clears on execution end without tool_result', async () => {
  const { default: factory } = await factoryPromise;
  const h = harness();
  factory(h.pi);
  startRootSession(h);
  // Genuine execution opens ask; an abort/error end with no tool_result
  // must release it immediately (no latch, no timers).
  h.fire('tool_execution_start', { toolCallId: 'q1', toolName: 'ask_user_choice', args: {} });
  let labels = blockedLabels(h);
  assert.equal(labels.length, 1);
  assert.match(labels[0].label, /^ask:/);
  h.fire('tool_execution_end', { toolCallId: 'q1', toolName: 'ask_user_choice', isError: true });
  labels = blockedLabels(h);
  assert.equal(labels.length, 2);
  assert.deepEqual(labels[1], { active: false });
  // Symmetric close: result without a prior end also releases.
  h.fire('tool_execution_start', { toolCallId: 'q2', toolName: 'ask_user_question', args: {} });
  assert.match(blockedLabels(h)[2].label, /^ask:/);
  h.fire('tool_result', { toolName: 'ask_user_question', toolCallId: 'q2' });
  labels = blockedLabels(h);
  assert.equal(labels.length, 4);
  assert.deepEqual(labels[3], { active: false });
});

// --- Blocking pending marker: gentle_pending_v1 ---------------------------
// A task-mode `subagent_run`/`subagent_continue` call blocks the principal's
// own turn, so `agentActive` stays true for the whole call and the principal
// marker would paint generic `gentle` while the child runs. The producer
// publishes one dedicated marker for the in-flight blocking call
// (`<hash>:<role>:<expiry>`, refreshed on every beat) and clears it the beat
// the call settles, the agent settles, or the session resets
// (odd/tasks/pending-role-display.md S2, S4).

async function stopWire(wire) {
  process.env.HERDR_ENV = wire.prevEnv.HERDR_ENV;
  process.env.HERDR_SOCKET_PATH = wire.prevEnv.HERDR_SOCKET_PATH;
  process.env.HERDR_PANE_ID = wire.prevEnv.HERDR_PANE_ID;
  await wire.close();
}

function pendingExpiry(tokens) {
  const value = tokens.gentle_pending_v1;
  assert.equal(typeof value, 'string', 'a pending marker must be published');
  const parts = value.split(':');
  assert.equal(parts.length, 3, 'pending marker is <hash>:<role>:<expiry>');
  return Number(parts[2]);
}

test('blocking launch publishes its role marker, keeps it fresh per beat, and clears it on the result', async () => {
  const wire = await startT2bWire('test-pane-pending-role');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('pending-role');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-pending-role', sessionFile);
    h.fire('tool_call', {
      toolName: 'subagent_run',
      toolCallId: 'run-block-1',
      input: { agent: 'gentle-ai-worker', label: 'blocking work' },
    });
    const launched = await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_pending_v1 === 'string' && p.gentle_pending_v1.startsWith(`${paneHash}:worker:`),
      5000,
      'the blocking launch pending marker',
    );
    const firstExpiry = pendingExpiry(launched);
    assert.ok(firstExpiry > Date.now(), 'the marker carries a future absolute expiry');
    assert.ok(firstExpiry <= Date.now() + 60000, 'the marker expiry stays inside the producer TTL');
    // The pending hint still carries the role CSV as before (unchanged leg).
    assert.equal(launched.gentle_roles_v1, 'worker');
    // A later beat while the call is still in flight refreshes the marker
    // instead of letting it age out: the same role with a newer expiry.
    const beforeRepublish = wire.received.length;
    h.fire('agent_start', {});
    const refreshed = await wire.waitForFrom(
      beforeRepublish,
      (p) =>
        typeof p.gentle_pending_v1 === 'string' &&
        p.gentle_pending_v1.startsWith(`${paneHash}:worker:`) &&
        Number(p.gentle_pending_v1.split(':')[2]) > firstExpiry,
      5000,
      'a refreshed pending marker on a later beat',
    );
    assert.equal(refreshed.gentle_roles_v1, 'worker');
    // The launch resolves: no task record (no gentleAgents details), so the
    // marker must clear on that beat instead of lingering to its TTL.
    const beforeResult = wire.received.length;
    h.fire('tool_result', { toolName: 'subagent_run', toolCallId: 'run-block-1', isError: true });
    const cleared = await wire.waitForFrom(
      beforeResult,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_pending_v1 === null,
      5000,
      'the pending marker cleared when the call settled',
    );
    assert.equal(cleared.gentle_pending_v1, null);
  } finally {
    await stopWire(wire);
  }
});

test('agent settle and session reset clear the blocking pending marker', async () => {
  const wire = await startT2bWire('test-pane-pending-clear');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('pending-clear');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-pending-clear', sessionFile);
    h.fire('tool_call', {
      toolName: 'subagent_continue',
      toolCallId: 'run-block-2',
      input: { agent: 'jd-judge-a', task_id: 't1' },
    });
    await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_pending_v1 === 'string' && p.gentle_pending_v1.startsWith(`${paneHash}:judge:`),
      5000,
      'the blocking judge marker',
    );
    const beforeSettle = wire.received.length;
    h.fire('agent_settled', {}, { isIdle: () => true });
    const settled = await wire.waitForFrom(
      beforeSettle,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_pending_v1 === null,
      5000,
      'the pending marker cleared on agent settle',
    );
    assert.equal(settled.gentle_pending_v1, null);
    // Session reset: a fresh blocking call in the next session, then a new
    // session id drops it with the rest of the session state.
    h.fire('tool_call', {
      toolName: 'subagent_run',
      toolCallId: 'run-block-3',
      input: { agent: 'gentle-ai-verify', label: 'blocking verify' },
    });
    await wire.waitForFrom(
      beforeSettle,
      (p) => typeof p.gentle_pending_v1 === 'string' && p.gentle_pending_v1.startsWith(`${paneHash}:verify:`),
      5000,
      'the blocking verify marker',
    );
    const beforeReset = wire.received.length;
    startT2bSession(h, 'sess-pending-clear-b', sessionFile);
    h.fire('agent_start', {});
    const reset = await wire.waitForFrom(
      beforeReset,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_pending_v1 === null,
      5000,
      'the pending marker cleared on session reset',
    );
    assert.equal(reset.gentle_pending_v1, null);
  } finally {
    await stopWire(wire);
  }
});

test('a background launch ack and an unrecognized agent leave no lingering marker', async () => {
  const wire = await startT2bWire('test-pane-pending-background');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('pending-background');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-pending-background', sessionFile);
    h.fire('tool_call', {
      toolName: 'subagent_run',
      toolCallId: 'run-bg-1',
      input: { agent: 'gentle-ai-verify', label: 'live verify work', mode: 'background' },
    });
    h.fire('tool_result', {
      toolName: 'subagent_run',
      toolCallId: 'run-bg-1',
      details: { gentleAgents: { taskId: 'bg1', agent: 'gentle-ai-verify', status: 'queued', mode: 'background' } },
    });
    const counted = await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'the background delegate counted as running',
    );
    // The ack resolved the call, so the principal's own display is untouched:
    // the role CSV carries the delegate, the pending marker is gone.
    assert.equal(counted.gentle_pending_v1, null);
    assert.equal(counted.gentle_roles_v1, 'verify');
    const beforeLater = wire.received.length;
    h.fire('agent_start', {});
    const later = await wire.waitForFrom(
      beforeLater,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'a later beat with the background delegate still running',
    );
    assert.equal(later.gentle_pending_v1, null, 'a running background delegate never leaves a pending marker');
    // An unrecognized agent (the banned bare `working` word) publishes nothing.
    const beforeUnknown = wire.received.length;
    h.fire('tool_call', {
      toolName: 'subagent_run',
      toolCallId: 'run-unknown-1',
      input: { agent: 'working', label: 'unknown delegation' },
    });
    const unknown = await wire.waitForFrom(
      beforeUnknown,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'a beat after an unrecognized launch (the running record plus the in-flight call)',
    );
    assert.equal(unknown.gentle_pending_v1, null);
    assert.equal(unknown.gentle_roles_v1, 'verify', 'the unrecognized agent adds no role');
  } finally {
    await stopWire(wire);
  }
});

// S1/S2/S3: a resume call (`subagent_continue`) carries no `agent` — only
// `task_id`, `prompt`, `label`, `mode`. Falling back to a literal `subagent`
// placeholder made that word a publishable role: `sanitizeAgentSlug` keeps it
// and only `working` was banned, so the sidebar rendered `subagent` verbatim.
// The child's agent lives on the tracked task record for the resumed task id;
// with neither source there is no role evidence at all.
function assertNoSubagentSentinel(tokens) {
  for (const [name, value] of Object.entries(tokens)) {
    if (typeof value !== 'string') continue;
    assert.ok(!value.includes('subagent'), `${name} must never carry the subagent sentinel: ${value}`);
  }
}

test('a resume launch resolves its role from the tracked task record', async () => {
  const wire = await startT2bWire('test-pane-pending-resume');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('pending-resume');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-pending-resume', sessionFile);
    // The original launch records the child's agent under the task id the
    // resume names. A queued record supplies no role of its own, so the role
    // below can only come from the pending hint.
    h.fire('tool_call', {
      toolName: 'subagent_run',
      toolCallId: 'run-resume-1',
      input: { agent: 'gentle-ai-worker', label: 'resume target' },
    });
    h.fire('tool_result', {
      toolName: 'subagent_run',
      toolCallId: 'run-resume-1',
      details: { gentleAgents: { taskId: 'rs1', agent: 'gentle-ai-worker', status: 'queued' } },
    });
    await new Promise((r) => setTimeout(r, 350));
    const beforeResume = wire.received.length;
    h.fire('tool_call', {
      toolName: 'subagent_continue',
      toolCallId: 'resume-1',
      input: { task_id: 'rs1', prompt: 'keep going', label: 'resume work' },
    });
    h.fire('agent_start', {});
    const resumed = await wire.waitForFrom(
      beforeResume,
      (p) => typeof p.gentle_pending_v1 === 'string' && p.gentle_pending_v1.startsWith(`${paneHash}:worker:`),
      5000,
      'the resume pending marker carries the record agent role',
    );
    assert.ok(
      typeof resumed.gentle_work_v1 === 'string' && resumed.gentle_work_v1.startsWith(`${paneHash}:1:`),
      'the queued record never counts as running; the in-flight resume does (T5/S11)',
    );
    assert.equal(resumed.gentle_roles_v1, 'worker', 'the resume hint merges the record role');
    assert.equal(resumed.gentle_names_v1, null, 'the pending hint is role-only, never a name');
    assertNoSubagentSentinel(resumed);
  } finally {
    await stopWire(wire);
  }
});

test('a resume launch with no record and no agent publishes no role hint', async () => {
  const wire = await startT2bWire('test-pane-pending-unresolvable');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('pending-unresolvable');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-pending-unresolvable', sessionFile);
    const beforeResume = wire.received.length;
    h.fire('tool_call', {
      toolName: 'subagent_continue',
      toolCallId: 'resume-2',
      input: { task_id: 'missing-1', prompt: 'keep going', label: 'resume work' },
    });
    h.fire('agent_start', {});
    const beat = await wire.waitForFrom(
      beforeResume,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'a beat after an unresolvable resume (the in-flight call still counts, T5/S11)',
    );
    assert.equal(beat.gentle_pending_v1, null, 'no agent means no pending role');
    assert.equal(beat.gentle_roles_v1, null, 'no role in the merged slice either');
    assert.equal(beat.gentle_names_v1, null);
    assert.equal(
      typeof beat.gentle_orchestrating_v1,
      'string',
      'the in-flight launch still covers the row (blocking/orchestrating coverage is unchanged)',
    );
    assertNoSubagentSentinel(beat);
  } finally {
    await stopWire(wire);
  }
});

test('the subagent sentinel is never published as a role word', async () => {
  const wire = await startT2bWire('test-pane-pending-sentinel');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('pending-sentinel');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-pending-sentinel', sessionFile);
    const beforeSentinel = wire.received.length;
    // An explicit `subagent` agent is banned exactly like the bare `working`
    // word: no role, no name.
    h.fire('tool_call', {
      toolName: 'subagent_run',
      toolCallId: 'run-sentinel-1',
      input: { agent: 'subagent', label: 'placeholder' },
    });
    h.fire('agent_start', {});
    const beat = await wire.waitForFrom(
      beforeSentinel,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'a beat after a sentinel-agent launch (the in-flight call counts, T5/S11)',
    );
    assert.equal(beat.gentle_pending_v1, null);
    assert.equal(beat.gentle_roles_v1, null);
    assert.equal(beat.gentle_names_v1, null);
    assertNoSubagentSentinel(beat);
  } finally {
    await stopWire(wire);
  }
});

test('an agent named gentle is never published as a role word', async () => {
  const wire = await startT2bWire('test-pane-pending-gentle');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('pending-gentle');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-pending-gentle', sessionFile);
    // S1/S5: `gentle` is the pink generic's own word. An agent literally named
    // `gentle` sanitizes to a valid passthrough slug, so it used to publish as
    // a role word and the reducer painted the amber cell with it.
    const beforePending = wire.received.length;
    h.fire('tool_call', {
      toolName: 'subagent_run',
      toolCallId: 'run-gentle-1',
      input: { agent: 'gentle', label: 'principal work' },
    });
    h.fire('agent_start', {});
    const pendingBeat = await wire.waitForFrom(
      beforePending,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'a beat after a gentle-agent launch (the in-flight call counts, T5/S11)',
    );
    assert.equal(pendingBeat.gentle_pending_v1, null, 'the reserved word is never a pending role');
    assert.equal(pendingBeat.gentle_roles_v1, null, 'the reserved word is never a pending role entry');
    // Resolve the launch so the count below is the running record alone.
    h.fire('tool_result', { toolName: 'subagent_run', toolCallId: 'run-gentle-1', isError: true });

    const beforeRunning = wire.received.length;
    launchRunning(h, 'run-gentle-2', 'gnt1', 'gentle');
    const running = await wire.waitForFrom(
      beforeRunning,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'work count 1 while the gentle-agent delegate runs',
    );
    assert.equal(running.gentle_roles_v1, null, 'a running gentle agent resolves to no role');
    assert.equal(running.gentle_pending_v1, null);
  } finally {
    await stopWire(wire);
  }
});

test('a resume launch with an explicit agent maps exactly as before', async () => {
  const wire = await startT2bWire('test-pane-pending-resume-explicit');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('pending-resume-explicit');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-pending-resume-explicit', sessionFile);
    // The tracked record says worker; the explicit agent wins.
    h.fire('tool_call', {
      toolName: 'subagent_run',
      toolCallId: 'run-resume-x1',
      input: { agent: 'gentle-ai-worker', label: 'resume target' },
    });
    h.fire('tool_result', {
      toolName: 'subagent_run',
      toolCallId: 'run-resume-x1',
      details: { gentleAgents: { taskId: 'rx1', agent: 'gentle-ai-worker', status: 'queued' } },
    });
    await new Promise((r) => setTimeout(r, 350));
    const beforeResume = wire.received.length;
    h.fire('tool_call', {
      toolName: 'subagent_continue',
      toolCallId: 'resume-x1',
      input: { agent: 'gentle-ai-explore', task_id: 'rx1', prompt: 'keep going' },
    });
    h.fire('agent_start', {});
    const resumed = await wire.waitForFrom(
      beforeResume,
      (p) => typeof p.gentle_pending_v1 === 'string' && p.gentle_pending_v1.startsWith(`${paneHash}:explorer:`),
      5000,
      'the explicit agent still decides the resume role',
    );
    assert.equal(resumed.gentle_roles_v1, 'explorer');
  } finally {
    await stopWire(wire);
  }
});

// --- no invented task identity -------------------------------------------
// The launch-correlation placeholder `subagent` is banned as a ROLE word
// (`agentToRole`), and it must never become a NAME either: a task record
// carries an agent only when an observation or a previous record supplies
// one. Two hazards share this path — the write sites used to invent the
// literal `subagent` as the record's agent, and `namesCsv` handed both an
// absent label and an absent agent to `sanitizeLabel`, which stringifies
// whatever fallback it receives and therefore published `undefined`. A
// record with no identity contributes no name and no role, but its active
// status still counts.
function assertNoPlaceholderNames(tokens) {
  for (const [name, value] of Object.entries(tokens)) {
    if (typeof value !== 'string') continue;
    assert.ok(
      !value.includes('subagent'),
      `${name} must never carry the subagent placeholder: ${value}`,
    );
    assert.ok(
      !value.includes('undefined'),
      `${name} must never carry a stringified undefined: ${value}`,
    );
  }
}

test('a launch outcome with no agent counts but publishes no name', async () => {
  const wire = await startT2bWire('test-pane-no-agent-task');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('no-agent-task');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-no-agent-task', sessionFile);
    // taskId + status only, and no preceding tool_call that could carry an
    // agent: neither the observation nor a previous record has an identity.
    h.fire('tool_result', {
      toolName: 'subagent_run',
      toolCallId: 'run-na-1',
      details: { gentleAgents: { taskId: 'na1', status: 'running' } },
    });
    h.fire('agent_start', {});
    const beat = await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'a running record without an agent still counts',
    );
    assert.equal(beat.gentle_names_v1, null, 'no identity means no name, never a placeholder');
    assert.equal(beat.gentle_roles_v1, null, 'no agent contributes no role');
    assert.equal(beat.gentle_pending_v1, null);
    assertNoPlaceholderNames(beat);
  } finally {
    await stopWire(wire);
  }
});

test('a launch outcome whose pending call had no agent or label publishes no name', async () => {
  const wire = await startT2bWire('test-pane-no-identity-task');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('no-identity-task');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-no-identity-task', sessionFile);
    // The in-flight launch carries neither an agent nor a label, so the
    // resolved record has no identity at all — the case where an absent
    // fallback used to reach the wire as the string `undefined`.
    h.fire('tool_call', {
      toolName: 'subagent_run',
      toolCallId: 'run-ni-1',
      input: { prompt: 'keep going' },
    });
    h.fire('tool_result', {
      toolName: 'subagent_run',
      toolCallId: 'run-ni-1',
      details: { gentleAgents: { taskId: 'ni1', status: 'running' } },
    });
    h.fire('agent_start', {});
    const beat = await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'a running record with no identity still counts',
    );
    assert.equal(beat.gentle_names_v1, null, 'no entry may reach the names token');
    assert.equal(beat.gentle_roles_v1, null);
    assert.equal(beat.gentle_pending_v1, null);
    assertNoPlaceholderNames(beat);
  } finally {
    await stopWire(wire);
  }
});

test('a background lifecycle message with no agent counts but publishes no name', async () => {
  const wire = await startT2bWire('test-pane-bg-no-agent');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('bg-no-agent');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-bg-no-agent', sessionFile);
    // The background record path takes the same decision: an ACTIVE status
    // without an agent enters the map with no identity instead of inventing
    // the launch-correlation placeholder.
    h.fire('message_end', {
      message: {
        role: 'custom',
        customType: 'gentle-agents.result',
        details: { gentleAgents: { taskId: 'bna1', status: 'running' } },
      },
    });
    h.fire('agent_start', {});
    const beat = await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'a background record without an agent still counts',
    );
    assert.equal(beat.gentle_names_v1, null, 'no identity means no name, never a placeholder');
    assert.equal(beat.gentle_roles_v1, null, 'no agent contributes no role');
    assertNoPlaceholderNames(beat);
  } finally {
    await stopWire(wire);
  }
});

test('a tracked record with a label but no agent still publishes the label', async () => {
  const wire = await startT2bWire('test-pane-label-only');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('label-only');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-label-only', sessionFile);
    // Label first: a label survives with no agent at all, exactly as before.
    h.fire('tool_call', {
      toolName: 'subagent_run',
      toolCallId: 'run-lo-1',
      input: { label: 'label only work' },
    });
    h.fire('tool_result', {
      toolName: 'subagent_run',
      toolCallId: 'run-lo-1',
      details: { gentleAgents: { taskId: 'lo1', status: 'running' } },
    });
    h.fire('agent_start', {});
    const beat = await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'a labeled running record',
    );
    assert.equal(beat.gentle_names_v1, 'label only work');
    assert.equal(beat.gentle_roles_v1, null);
    assertNoPlaceholderNames(beat);
  } finally {
    await stopWire(wire);
  }
});

test('a tracked record with an agent but no label still publishes the agent', async () => {
  const wire = await startT2bWire('test-pane-agent-only');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('agent-only');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-agent-only', sessionFile);
    // Agent fallback: with no label the agent name is the published name and
    // its role slug the published role, exactly as before.
    h.fire('tool_result', {
      toolName: 'subagent_run',
      toolCallId: 'run-ao-1',
      details: { gentleAgents: { taskId: 'ao1', agent: 'gentle-ai-worker', status: 'running' } },
    });
    h.fire('agent_start', {});
    const beat = await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'an agent-only running record',
    );
    assert.equal(beat.gentle_names_v1, 'gentle-ai-worker');
    assert.equal(beat.gentle_roles_v1, 'worker');
    assertNoPlaceholderNames(beat);
  } finally {
    await stopWire(wire);
  }
});

test('an observation without an agent keeps the previous record agent', async () => {
  const wire = await startT2bWire('test-pane-agent-precedence');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('agent-precedence');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-agent-precedence', sessionFile);
    launchRunning(h, 'run-ap-1', 'ap1', 'gentle-ai-worker');
    await new Promise((r) => setTimeout(r, 350));
    const beforeReads = wire.received.length;
    // A same-status progress read that omits the agent keeps the recorded one.
    h.fire('tool_result', {
      toolName: 'subagent_status',
      toolCallId: 'status-ap-1',
      details: { gentleAgents: { taskId: 'ap1', status: 'running' } },
    });
    // A stale non-final read is distrusted with its status AND its missing
    // agent: the live record keeps both.
    h.fire('tool_result', {
      toolName: 'subagent_status',
      toolCallId: 'status-ap-2',
      details: { gentleAgents: { taskId: 'ap1', status: 'queued' } },
    });
    h.fire('agent_start', {});
    const stable = await wire.waitForFrom(
      beforeReads,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'the live record survives agent-less reads',
    );
    assert.equal(stable.gentle_roles_v1, 'worker', 'the recorded agent still supplies the role');
    assert.equal(stable.gentle_names_v1, 'ap1 work', 'the recorded label still supplies the name');
    assertNoPlaceholderNames(stable);
  } finally {
    await stopWire(wire);
  }
});

// --- T5/S11: the `(n)` count is the in-flight union ---------------------
// S11 (odd/tasks/sidebar-terminal-state.md), user report verbatim: "ahí
// ejecuto 2 subagentes pero no sale \"explorer (2)\" sino que solo explorer".
// The count used to be `runningSubs()` alone, while a task-mode (synchronous)
// `subagent_run` creates no TaskStore record until it returns its tool_result,
// so two live delegates counted zero. Live evidence from `herdr pane list`
// (pane `wHE:p1`, two synchronous launches through codemode):
// `gentle_roles_v1: explorer`, `gentle_pending_v1: <ref>:explorer:<ts>`,
// `gentle_work_v1: <ref>:0:<ts>`. The count is now the UNION of the running
// records the presence snapshot confirms and the distinct in-flight
// `subagent_run`/`subagent_continue` calls the store does not list yet,
// deduplicated so one delegate is counted once. It decrements on a launch
// result, on cancellation and on a settle, and it never weakens the S4
// terminal gate (the pending-call leg is unchanged).

// A synchronous (task-mode) launch: tool_call observed, tool_result not back.
function launchInFlight(h, callId, agent, label = `${callId} work`) {
  h.fire('tool_call', {
    toolName: 'subagent_run',
    toolCallId: callId,
    input: { agent, label },
  });
}

// Every count the pane published, oldest first.
function countValues(received, paneHash) {
  return received
    .map((tokens) => tokens.gentle_work_v1)
    .filter((value) => typeof value === 'string' && value.startsWith(`${paneHash}:`))
    .map((value) => Number(value.split(':')[1]));
}

function pendingRoleOf(tokens) {
  const value = tokens.gentle_pending_v1;
  assert.equal(typeof value, 'string', 'a blocking launch marker must be published');
  return value.split(':')[1];
}

test('T5/S11: two in-flight synchronous launches of one role count twice', async () => {
  const wire = await startT2bWire('test-pane-t5-two-inflight');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('t5-two-inflight');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-t5-two-inflight', sessionFile);
    launchInFlight(h, 't5-a1', 'gentle-ai-explore');
    launchInFlight(h, 't5-a2', 'gentle-ai-explore');
    h.fire('agent_start', {});
    const beat = await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'two in-flight explorers counted (the reported defect: this beat read 0)',
    );
    assert.equal(beat.gentle_roles_v1, 'explorer', 'one role word for two delegates of that role');
    assert.equal(pendingRoleOf(beat), 'explorer', 'the oldest in-flight role still drives the marker');
    assert.equal(beat.gentle_names_v1, null, 'an in-flight launch still publishes no name (record-only)');
    assert.deepEqual(
      countValues(wire.received, paneHash).filter((count) => count > 3),
      [],
      'two launches never count more than twice',
    );
  } finally {
    await stopWire(wire);
  }
});

test('T5/S11: the count deduplicates an in-flight resume of a listed run', async () => {
  const wire = await startT2bWire('test-pane-t5-dedupe');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('t5-dedupe');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-t5-dedupe', sessionFile);
    // One background delegate the store lists running, one synchronous launch
    // still in flight, and a resume of the listed run. The resume is the SAME
    // delegate as the running record, so two live delegates must read 2.
    launchRunning(h, 't5-bg1', 'bg1', 'gentle-ai-verify');
    launchInFlight(h, 't5-sync1', 'gentle-ai-explore');
    h.fire('tool_call', {
      toolName: 'subagent_continue',
      toolCallId: 't5-resume-bg1',
      input: { task_id: 'bg1', prompt: 'keep going' },
    });
    h.fire('agent_start', {});
    const beat = await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'the union of one running record and one in-flight launch',
    );
    assert.equal(beat.gentle_roles_v1, 'verify,explorer', 'both delegates carry a role, oldest first');
    assert.equal(beat.gentle_names_v1, 'bg1 work', 'names stay record-only');
    assert.equal(pendingRoleOf(beat), 'explorer');
    assert.deepEqual(
      countValues(wire.received, paneHash).filter((count) => count > 2),
      [],
      'a resume of a listed run is never a third delegate',
    );
  } finally {
    await stopWire(wire);
  }
});

test('T5/S11: a launch result decrements the in-flight count', async () => {
  const wire = await startT2bWire('test-pane-t5-result');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('t5-result');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-t5-result', sessionFile);
    launchInFlight(h, 't5-r1', 'gentle-ai-explore');
    launchInFlight(h, 't5-r2', 'gentle-ai-explore');
    h.fire('agent_start', {});
    await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'two in-flight explorers counted',
    );
    const from = wire.received.length;
    // The failed launch carries no task record: its own resolution is the only
    // evidence that it stopped executing, and it must decrement the count.
    h.fire('tool_result', {
      toolName: 'subagent_run',
      toolCallId: 't5-r1',
      isError: true,
    });
    const beat = await wire.waitForFrom(
      from,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'the resolved launch decrements the count',
    );
    assert.equal(beat.gentle_roles_v1, 'explorer', 'the survivor still supplies the role');
    assert.equal(pendingRoleOf(beat), 'explorer', 'and the survivor still drives the marker');
  } finally {
    await stopWire(wire);
  }
});

test('T5/S11: a settle clears the in-flight count contribution', async () => {
  const wire = await startT2bWire('test-pane-t5-settle');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('t5-settle');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-t5-settle', sessionFile);
    launchInFlight(h, 't5-s1', 'gentle-ai-explore');
    launchInFlight(h, 't5-s2', 'gentle-ai-explore');
    h.fire('agent_start', {});
    await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'two in-flight explorers counted',
    );
    const from = wire.received.length;
    h.fire('agent_settled', {}, { isIdle: () => true });
    const beat = await wire.waitForFrom(
      from,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:0:`),
      5000,
      'the settle drops the in-flight count',
    );
    assert.equal(beat.gentle_roles_v1, null, 'no role survives the settle');
    assert.equal(beat.gentle_pending_v1, null, 'no blocking marker survives the settle');
    assert.equal(
      typeof beat.gentle_orchestrating_v1,
      'string',
      'the settle-time hold still gates the terminal state (S4 untouched)',
    );
  } finally {
    await stopWire(wire);
  }
});

test('T5/S11: a cancelled launch is not counted', async () => {
  const wire = await startT2bWire('test-pane-t5-cancel');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('t5-cancel');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-t5-cancel', sessionFile);
    launchInFlight(h, 't5-c1', 'gentle-ai-explore');
    h.fire('tool_call', {
      toolName: 'subagent_continue',
      toolCallId: 't5-c2',
      input: { agent: 'gentle-ai-verify', task_id: 't5-cancel-me', prompt: 'keep going' },
    });
    h.fire('agent_start', {});
    await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'two in-flight launches counted before the cancel',
    );
    const from = wire.received.length;
    // Cancelling the task the resume names ends that delegate; its call is no
    // longer in flight for the count, while its pending evidence keeps gating
    // the terminal state (S4 is never weakened).
    h.fire('tool_call', {
      toolName: 'subagent_cancel',
      toolCallId: 't5-cancel',
      input: { task_id: 't5-cancel-me' },
    });
    const beat = await wire.waitForFrom(
      from,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'the cancelled launch stops counting',
    );
    assert.equal(beat.gentle_roles_v1, 'explorer', 'only the surviving delegate carries a role');
    assert.equal(pendingRoleOf(beat), 'explorer');
    assert.equal(
      typeof beat.gentle_orchestrating_v1,
      'string',
      'the pending-call leg still holds the row non-terminal',
    );
  } finally {
    await stopWire(wire);
  }
});

test('T5/S11: a background delegate counts exactly as before', async () => {
  const wire = await startT2bWire('test-pane-t5-background');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('t5-background');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 'sess-t5-background', sessionFile);
    launchRunning(h, 't5-bo1', 'bo1', 'gentle-ai-worker');
    launchRunning(h, 't5-bo2', 'bo2', 'gentle-ai-explore');
    const beat = await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'two background delegates counted from their records',
    );
    assert.equal(beat.gentle_roles_v1, 'worker,explorer');
    assert.equal(beat.gentle_names_v1, 'bo1 work,bo2 work');
    assert.equal(beat.gentle_pending_v1, null, 'a resolved background launch leaves no marker');
    const from = wire.received.length;
    h.fire('message_end', {
      message: {
        role: 'custom',
        customType: 'gentle-agents.result',
        details: { gentleAgents: { taskId: 'bo1', agent: 'gentle-ai-worker', status: 'completed' } },
      },
    });
    const after = await wire.waitForFrom(
      from,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:1:`),
      5000,
      'background completion still decrements the count',
    );
    assert.equal(after.gentle_roles_v1, 'explorer');
  } finally {
    await stopWire(wire);
  }
});

// --- T5b/S11b: an announced record and its own launch are one delegate ---
// S11b (odd/tasks/sidebar-terminal-state.md): a background launch is acked
// synchronously while its START may announce the record on the lifecycle
// channel BEFORE that ack lands, and the announcement carries no call id —
// only the agent. The plain union then reported ONE delegate as
// `explorer (2)`. Rule: per agent the count is
// `max(running records, unbound in-flight launches)`, summed across agents; an
// announced RUNNING record consumes one unbound in-flight launch of the same
// agent (oldest first), and never a launch of another agent. Names stay
// record-only, the oldest-role resolution and the suffix shape are unchanged,
// and the S4 terminal gate still reads the pending-call leg.

test('S11: a background START overlapping its launch counts once', async () => {
  const wire = await startT2bWire('s11-start-overlap');
  try {
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('s11-start-overlap');
    startT2bSession(h, 's11-start-overlap', sessionFile);
    h.fire('tool_call', {
      toolName: 'subagent_run',
      toolCallId: 'launch',
      input: { agent: 'gentle-ai-explore', mode: 'background' },
    });
    h.fire('message_end', {
      message: {
        role: 'custom',
        customType: 'gentle-agents.result',
        details: {
          gentleAgents: { taskId: 'background-1', agent: 'gentle-ai-explore', status: 'running' },
        },
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    const beat = wire.received.at(-1);
    assert.equal(beat.gentle_work_v1.split(':')[1], '1');
  } finally {
    await stopWire(wire);
  }
});

test('S11b: per agent the count is max(records, unbound launches)', async () => {
  const wire = await startT2bWire('s11b-max');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('s11b-max');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 's11b-max', sessionFile);
    // Two DISTINCT launches of one agent, both in flight: two delegates.
    launchInFlight(h, 's11b-launch-1', 'gentle-ai-explore');
    launchInFlight(h, 's11b-launch-2', 'gentle-ai-explore');
    await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'two in-flight launches of one agent',
    );
    // One announced RUNNING record of that agent: it consumes ONE launch, so
    // the count stays 2 (the union used to report 3).
    const beforeFirstRecord = wire.received.length;
    h.fire('message_end', {
      message: {
        role: 'custom',
        customType: 'gentle-agents.result',
        details: {
          gentleAgents: { taskId: 's11b-bg-1', agent: 'gentle-ai-explore', status: 'running' },
        },
      },
    });
    const oneRecord = await wire.waitForFrom(
      beforeFirstRecord,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'one record beside two launches is two delegates, never three',
    );
    assert.equal(oneRecord.gentle_roles_v1, 'explorer', 'role words are unchanged');
    // A second announced record of the same agent: two records and two
    // launches are still two delegates.
    const beforeSecondRecord = wire.received.length;
    h.fire('message_end', {
      message: {
        role: 'custom',
        customType: 'gentle-agents.result',
        details: {
          gentleAgents: { taskId: 's11b-bg-2', agent: 'gentle-ai-explore', status: 'running' },
        },
      },
    });
    const twoRecords = await wire.waitForFrom(
      beforeSecondRecord,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'two records beside two launches are two delegates, never four',
    );
    assert.equal(twoRecords.gentle_roles_v1, 'explorer');
    assert.deepEqual(
      countValues(wire.received, paneHash).filter((count) => count > 2),
      [],
      'the overlapping evidence never inflates the count past two delegates',
    );
  } finally {
    await stopWire(wire);
  }
});

test('S11b: an announced record only consumes a launch of its own agent', async () => {
  const wire = await startT2bWire('s11b-cross-agent');
  try {
    const { createHash } = require('node:crypto');
    const h = harness();
    wire.factory(h.pi);
    const sessionFile = t2bSessionFile('s11b-cross-agent');
    const paneHash = createHash('sha256').update(sessionFile, 'utf8').digest('base64url');
    startT2bSession(h, 's11b-cross-agent', sessionFile);
    launchInFlight(h, 's11b-cross-explore', 'gentle-ai-explore');
    launchInFlight(h, 's11b-cross-worker', 'gentle-ai-worker');
    await wire.waitForFrom(
      0,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'two in-flight launches of different agents',
    );
    // The announced record belongs to the worker launch: the explorer launch is
    // untouched, so both delegates are still counted (two agents, never three).
    const beforeRecord = wire.received.length;
    h.fire('message_end', {
      message: {
        role: 'custom',
        customType: 'gentle-agents.result',
        details: {
          gentleAgents: { taskId: 's11b-bg-worker', agent: 'gentle-ai-worker', status: 'running' },
        },
      },
    });
    const beat = await wire.waitForFrom(
      beforeRecord,
      (p) => typeof p.gentle_work_v1 === 'string' && p.gentle_work_v1.startsWith(`${paneHash}:2:`),
      5000,
      'a record for one agent consumes nothing of another agent',
    );
    assert.equal(
      beat.gentle_roles_v1,
      'explorer,worker',
      'oldest-role resolution is unchanged (launches first, then the record)',
    );
    assert.equal(beat.gentle_names_v1, 'gentle-ai-worker', 'names stay record-only');
    assert.deepEqual(
      countValues(wire.received, paneHash).filter((count) => count > 2),
      [],
      'cross-agent evidence never inflates the count',
    );
  } finally {
    await stopWire(wire);
  }
});
