import assert from 'node:assert/strict';
import { browserStore, resetBrowserStore } from '../src/services/browser/browserStore';
import { groupToolSteps, toolGroupLines } from '../src/lib/toolLog';

async function main() {
  resetBrowserStore();

  // 1. Shared store takeover & handoff resume
  let resumedCount = 0;
  browserStore.setResumeHandler(() => {
    resumedCount += 1;
  });
  browserStore.applyResult({ url: 'https://example.com', generation: 1, note: 'Navigated' }, 'https://example.com');
  assert.equal(browserStore.getSnapshot().session.url, 'https://example.com/');
  assert.equal(browserStore.getSnapshot().owner, 'agent');

  browserStore.takeOver(true);
  assert.equal(browserStore.getSnapshot().owner, 'user');
  assert.equal(browserStore.getSnapshot().pendingHandoff, true);

  browserStore.resumeAgent();
  assert.equal(browserStore.getSnapshot().owner, 'agent');
  assert.equal(browserStore.getSnapshot().pendingHandoff, false);
  assert.equal(resumedCount, 1);

  // 2. Browser steps collapsed in toolLog while terminal/other steps stay intact
  const groups = groupToolSteps([
    { name: 'browser_open', label: 'Opened https://example.com', ok: true },
    { name: 'browser_snapshot', label: 'Snapshot captured', ok: true },
    { name: 'browser_click', label: 'Clicked e1', ok: true },
    { name: 'terminal_run', label: 'Ran id', ok: true },
  ]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].name, 'browser');
  assert.equal(groups[0].label, 'Using the Browser');
  assert.equal(groups[0].count, 1);
  assert.equal(groups[1].name, 'terminal_run');
  const lines = toolGroupLines(groups);
  assert.deepEqual(lines, ['· Using the Browser', '· Ran id']);

  resetBrowserStore();
  console.log('browser-integration-check: ok');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
