/**
 * Protocol core checks: state-machine shape, error taxonomy, limits, version
 * negotiation, and drift between docs/TERMINAL-PROTOCOL.md and protocol.ts.
 *
 * Run with: npm run terminal:check  (from mobile/)
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  APPROVAL_MACHINE,
  BROWSER_ACTION_MACHINE,
  ERROR_CODES,
  ERROR_RETRY,
  GUEST_FRAME_TYPES,
  IMPORT_BATCH_MACHINE,
  LIMITS,
  PACK_INSTALL_MACHINE,
  PROTOCOL_VERSION,
  PROVISIONING_MACHINE,
  SESSION_MACHINE,
  SUPPORTED_ABI,
  TURN_LEASE_MACHINE,
  assertTransition,
  canTransition,
  describeMachine,
  isProtocolCompatible,
  isTerminal,
  reachableStates,
  type Machine,
} from '../src/services/terminal/protocol';

let checks = 0;
function check(name: string, fn: () => void): void {
  fn();
  checks += 1;
  console.log(`ok - ${name}`);
}

function checkMachine<S extends string>(name: string, machine: Machine<S>, terminal: readonly S[]): void {
  check(`${name}: every state is reachable from ${machine.initial}`, () => {
    const reached = reachableStates(machine);
    for (const state of machine.states) {
      assert.ok(reached.has(state), `${name}: state ${state} is unreachable from ${machine.initial}`);
    }
  });
  check(`${name}: terminal states are exactly [${terminal.join(', ')}]`, () => {
    for (const state of terminal) {
      assert.ok(isTerminal(machine, state), `${name}: ${state} must be terminal`);
    }
    for (const state of machine.states) {
      if (!terminal.includes(state)) assert.ok(!isTerminal(machine, state), `${name}: ${state} should not be terminal`);
    }
  });
  check(`${name}: transitions stay inside the declared states`, () => {
    for (const state of machine.states) {
      for (const next of machine.table[state]) {
        assert.ok(machine.states.includes(next), `${name}: ${state} -> ${next} leaves the state list`);
        assert.notEqual(next, state, `${name}: self transition ${state}`);
      }
    }
  });
}

// --- Machines --------------------------------------------------------------

checkMachine('session', SESSION_MACHINE, ['closed']);
checkMachine('turn_lease', TURN_LEASE_MACHINE, ['completed', 'cancelled', 'expired']);
checkMachine('provisioning', PROVISIONING_MACHINE, []);
checkMachine('pack_install', PACK_INSTALL_MACHINE, ['removed']);
checkMachine('import_batch', IMPORT_BATCH_MACHINE, ['source_cleaned']);
checkMachine('approval', APPROVAL_MACHINE, ['denied', 'expired', 'invalidated']);
checkMachine('browser_action', BROWSER_ACTION_MACHINE, [
  'done',
  'timeout',
  'cancelled',
  'stale',
  'user_taken_over',
]);

check('session: happy path and detach/reattach', () => {
  assert.ok(canTransition(SESSION_MACHINE, 'starting', 'running'));
  assert.ok(canTransition(SESSION_MACHINE, 'running', 'detached'));
  assert.ok(canTransition(SESSION_MACHINE, 'detached', 'running'));
  assert.ok(canTransition(SESSION_MACHINE, 'detached', 'exited'));
  assert.equal(canTransition(SESSION_MACHINE, 'closed', 'running'), false);
  assert.equal(canTransition(SESSION_MACHINE, 'starting', 'exited'), false);
  assert.throws(() => assertTransition(SESSION_MACHINE, 'exited', 'running'), /illegal transition/);
});

check('turn_lease: expiry is a terminal outcome, not a reset', () => {
  assert.ok(canTransition(TURN_LEASE_MACHINE, 'active', 'expired'));
  assert.equal(canTransition(TURN_LEASE_MACHINE, 'expired', 'active'), false);
});

check('provisioning: no shortcut to ready', () => {
  assert.ok(canTransition(PROVISIONING_MACHINE, 'downloading', 'verifying'));
  assert.equal(canTransition(PROVISIONING_MACHINE, 'downloading', 'activating'), false);
  assert.equal(canTransition(PROVISIONING_MACHINE, 'idle', 'ready'), false);
  assert.ok(canTransition(PROVISIONING_MACHINE, 'ready', 'downloading'));
});

check('pack_install: broken packs only repair or remove', () => {
  assert.ok(canTransition(PACK_INSTALL_MACHINE, 'broken', 'registering'));
  assert.ok(canTransition(PACK_INSTALL_MACHINE, 'broken', 'removing'));
  assert.equal(canTransition(PACK_INSTALL_MACHINE, 'installed', 'downloading'), false);
  assert.equal(canTransition(PACK_INSTALL_MACHINE, 'removed', 'planned'), false);
});

check('import_batch: an applied import can never fail back', () => {
  assert.ok(canTransition(IMPORT_BATCH_MACHINE, 'verified', 'applied'));
  assert.equal(canTransition(IMPORT_BATCH_MACHINE, 'applied', 'failed'), false);
  assert.ok(canTransition(IMPORT_BATCH_MACHINE, 'failed', 'reserved'));
});

check('approval: decisions are single-shot and approvals lapse', () => {
  assert.ok(canTransition(APPROVAL_MACHINE, 'pending', 'approved'));
  assert.ok(canTransition(APPROVAL_MACHINE, 'approved', 'expired'));
  assert.equal(canTransition(APPROVAL_MACHINE, 'approved', 'denied'), false);
});

check('browser_action: takeover fences an executing action', () => {
  assert.ok(canTransition(BROWSER_ACTION_MACHINE, 'executing', 'user_taken_over'));
  assert.equal(canTransition(BROWSER_ACTION_MACHINE, 'queued', 'done'), false);
});

// --- Errors ----------------------------------------------------------------

check('error codes are unique and each has a retry class', () => {
  assert.equal(new Set(ERROR_CODES).size, ERROR_CODES.length);
  const classes = new Set(['never', 'transient', 'idempotent']);
  for (const code of ERROR_CODES) {
    assert.ok(classes.has(ERROR_RETRY[code]), `${code} has no retry class`);
  }
  assert.equal(ERROR_RETRY.OK, 'never');
  assert.equal(ERROR_RETRY.BUSY, 'transient');
  assert.equal(ERROR_RETRY.TIMEOUT, 'idempotent');
  assert.equal(ERROR_RETRY.PERMISSION_DENIED, 'never');
  assert.equal(ERROR_RETRY.QUOTA_EXCEEDED, 'never');
});

// --- Limits ----------------------------------------------------------------

check('limits are positive integers with consistent caps', () => {
  for (const [name, value] of Object.entries(LIMITS)) {
    assert.ok(Number.isInteger(value) && value > 0, `${name} must be a positive integer`);
  }
  assert.ok(LIMITS.turnLeaseExpiryMs > LIMITS.turnLeaseHeartbeatMs);
  assert.ok(LIMITS.bridgeTotalBytes >= LIMITS.batchMaxBytes);
  assert.ok(LIMITS.storageSoftBudgetBytes > LIMITS.deviceFreeReserveBytes);
  assert.ok(LIMITS.maxGuestProcesses >= LIMITS.maxSessions);
  assert.ok(LIMITS.rendererRingBufferBytes < LIMITS.sessionLogMaxBytes);
  assert.ok(LIMITS.terminalWaitMaxMs < LIMITS.aidlShortRequestTimeoutMs * 3);
});

// --- Version ---------------------------------------------------------------

check('protocol compatibility is N or N-1, never future', () => {
  assert.equal(SUPPORTED_ABI, 'arm64-v8a');
  assert.ok(isProtocolCompatible(PROTOCOL_VERSION));
  assert.ok(isProtocolCompatible(Math.max(1, PROTOCOL_VERSION - 1)));
  assert.equal(isProtocolCompatible(PROTOCOL_VERSION + 1), false);
  assert.equal(isProtocolCompatible(0), false);
  assert.equal(isProtocolCompatible(1.5), false);
});

check('guest frame vocabulary is unique and complete', () => {
  assert.equal(new Set(GUEST_FRAME_TYPES).size, GUEST_FRAME_TYPES.length);
  for (const frame of ['spawn', 'input', 'resize', 'signal', 'close', 'output', 'exit', 'state', 'heartbeat', 'ack'] as const) {
    assert.ok(GUEST_FRAME_TYPES.includes(frame), `missing frame ${frame}`);
  }
});

// --- Doc parity ------------------------------------------------------------

function findDoc(): string {
  const candidates = [
    path.resolve(process.cwd(), '../docs/TERMINAL-PROTOCOL.md'),
    path.resolve(process.cwd(), 'docs/TERMINAL-PROTOCOL.md'),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  assert.ok(found, `TERMINAL-PROTOCOL.md not found in: ${candidates.join(', ')}`);
  return found as string;
}

check('protocol doc machine blocks match protocol.ts', () => {
  const doc = readFileSync(findDoc(), 'utf8');
  const pattern = /<!-- machine:([a-z_]+) -->\s*```text\r?\n([\s\S]*?)```\s*<!-- \/machine:\1 -->/g;
  const found = new Map<string, string[]>();
  for (const match of doc.matchAll(pattern)) {
    const name = match[1];
    assert.ok(!found.has(name), `duplicate machine block ${name}`);
    found.set(
      name,
      match[2]
        .split(/\r?\n/)
        .map((line) => line.trimEnd())
        .filter((line) => line.length > 0),
    );
  }
  const expected: Array<[string, string[]]> = [
    ['session', describeMachine(SESSION_MACHINE)],
    ['turn_lease', describeMachine(TURN_LEASE_MACHINE)],
    ['provisioning', describeMachine(PROVISIONING_MACHINE)],
    ['pack_install', describeMachine(PACK_INSTALL_MACHINE)],
    ['import_batch', describeMachine(IMPORT_BATCH_MACHINE)],
    ['approval', describeMachine(APPROVAL_MACHINE)],
    ['browser_action', describeMachine(BROWSER_ACTION_MACHINE)],
  ];
  for (const [name, lines] of expected) {
    assert.ok(found.has(name), `doc is missing the ${name} machine block`);
    assert.deepEqual(found.get(name), lines, `${name}: doc block drifted from protocol.ts`);
  }
  assert.equal(found.size, expected.length, `doc has unexpected machine blocks: ${[...found.keys()].join(', ')}`);
});

check('nativeClient.read: adapts raw engine chunks/next to output/cursor', async () => {
  const { NativeTerminalClient } = await import('../src/services/terminal/nativeClient');
  const client = new NativeTerminalClient({
    call: async (_method: string, paramsJson: string) => {
      const req = JSON.parse(paramsJson);
      return JSON.stringify({
        operationId: req.operationId,
        ok: true,
        result: {
          sessionId: 's1',
          chunks: [
            { seq: 1, stream: 'stdout', text: 'uid=0(root)\n' },
            { seq: 2, stream: 'stdout', text: 'root@localhost:~# ' },
          ],
          next: 3,
          status: 'running',
          control: 'agent',
        },
      });
    },
  } as any);
  const res = await client.read({ session_id: 's1', cursor: 1 });
  assert.equal(res.output, 'uid=0(root)\nroot@localhost:~# ');
  assert.equal(res.cursor, 3);
  assert.equal(res.status, 'running');
});

check('nativeClient.forAgent: forwards agentId, newline, start defaults, close.closed, and filters list', async () => {
  const { NativeTerminalClient } = await import('../src/services/terminal/nativeClient');
  const seen: Array<{ method: string; params: Record<string, unknown> }> = [];
  const base = new NativeTerminalClient({
    call: async (method: string, paramsJson: string | null) => {
      const req = paramsJson ? JSON.parse(paramsJson) : { operationId: 'local', params: {} };
      seen.push({ method, params: req.params ?? {} });
      if (method === 'session.start') {
        return JSON.stringify({
          operationId: req.operationId,
          ok: true,
          result: { sessionId: 's2', cursor: 1, status: 'running' },
        });
      }
      if (method === 'session.input') {
        return JSON.stringify({
          operationId: req.operationId,
          ok: true,
          result: { sessionId: 's2', cursor: 2, status: 'running' },
        });
      }
      if (method === 'session.list') {
        return JSON.stringify({
          operationId: 'local',
          ok: true,
          result: [
            { sessionId: 's1', owner: { kind: 'user' }, mode: 'interactive', status: 'running', control: 'user', cwd: '/home/smar' },
            { sessionId: 's2', owner: { kind: 'agent', agentId: 'builder' }, mode: 'command', status: 'running', control: 'agent', cwd: '/home/smar' },
            { sessionId: 's3', owner: { kind: 'agent', agentId: 'other' }, mode: 'command', status: 'exited', control: 'agent', cwd: '/home/smar' },
          ],
        });
      }
      if (method === 'session.close') {
        return JSON.stringify({
          operationId: req.operationId,
          ok: true,
          result: { sessionId: 's2', cursor: 2, status: 'closed' },
        });
      }
      if (method === 'session.wait') {
        return JSON.stringify({
          operationId: req.operationId,
          ok: true,
          result: { sessionId: 's2', status: 'exited', exitCode: 0, timedOut: false },
        });
      }
      if (method === 'session.read') {
        return JSON.stringify({
          operationId: req.operationId,
          ok: true,
          result: { sessionId: 's2', output: 'Linux\n', cursor: 2, status: 'exited', control: 'agent', exitCode: 0 },
        });
      }
      throw new Error(`unexpected method ${method}`);
    },
  } as any);

  const scoped = base.forAgent('builder');
  const started = await scoped.start({ command: 'uname -a', mode: 'command' });
  assert.equal(started.mode, 'command');
  assert.equal(started.output, '');
  assert.equal(seen[0].params.agentId, 'builder');

  const waitedRead = await scoped.read({ session_id: 's2', cursor: 1, wait_ms: 3000 });
  assert.equal(seen[1].method, 'session.wait');
  assert.equal(seen[1].params.agentId, 'builder');
  assert.equal(seen[1].params.timeout_ms, 3000);
  assert.equal(seen[1].params.cursor, 1);
  assert.equal(seen[2].method, 'session.read');
  assert.equal(waitedRead.output, 'Linux\n');

  await scoped.input({ session_id: 's2', text: 'echo hi', newline: true });
  assert.equal(seen[3].params.agentId, 'builder');
  assert.equal(seen[3].params.text, 'echo hi\n');

  const listed = await scoped.list();
  assert.deepEqual(
    listed.sessions.map((s) => s.sessionId),
    ['s2'],
  );

  const closed = await scoped.close({ session_id: 's2' });
  assert.equal(closed.closed, true);
  assert.equal(seen[5].params.agentId, 'builder');
});

console.log(`\nterminal protocol: ${checks} checks passed`);
