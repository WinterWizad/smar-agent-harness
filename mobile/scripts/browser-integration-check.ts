import assert from 'node:assert/strict';
import { browserStore, resetBrowserStore } from '../src/services/browser/browserStore';
import { SNAPSHOT_SCRIPT } from '../src/services/browser/snapshotScript';
import { buildClickScript, buildTypeScript } from '../src/services/browser/pageActions';
import { compileSnapshot } from '../src/services/browser/snapshot';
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

  // 3. Snapshot script <-> snapshot parser ref round-trip + element resolution
  const makeEl = (tag: string, props: Record<string, any>) => {
    const attrs: Record<string, string> = {};
    return {
      tagName: tag.toUpperCase(),
      ...props,
      getBoundingClientRect: () => ({ width: 100, height: 20 }),
      getAttribute: (k: string) => attrs[k] ?? props[k] ?? null,
      setAttribute: (k: string, v: string) => { attrs[k] = v; },
      _attrs: attrs,
    };
  };
  const els = [
    makeEl('a', { innerText: 'Docs', href: 'https://example.com/docs' }),
    makeEl('button', { innerText: 'Submit', disabled: false }),
    makeEl('input', { placeholder: 'Search', name: 'q', type: 'text', value: '' }),
  ];
  const fakeDoc = {
    title: 'Test Page',
    body: { innerText: 'Hello' },
    querySelectorAll: () => els,
    querySelector: (sel: string) => {
      const m = sel.match(/\[data-smar-ref="?([^"\]]+)"?\]/);
      if (!m) return null;
      return els.find((e) => e._attrs['data-smar-ref'] === m[1]) ?? null;
    },
  };
  const fakeWin = { location: { href: 'https://example.com/' } };
  const rawSnap = new Function('window', 'document', SNAPSHOT_SCRIPT)(fakeWin, fakeDoc);
  const compiled = compileSnapshot(rawSnap);
  assert.equal(compiled.counts.links, 1);
  assert.equal(compiled.counts.buttons, 1);
  assert.equal(compiled.counts.inputs, 1);
  const refs = [rawSnap.links[0].ref, rawSnap.buttons[0].ref, rawSnap.inputs[0].ref];
  for (let i = 0; i < refs.length; i++) {
    assert.match(refs[i], /^e\d+:\d+$/);
    assert.ok(compiled.text.includes(`ref=${refs[i]}`), `compiled snapshot missing ref=${refs[i]}`);
    assert.equal(fakeDoc.querySelector(`[data-smar-ref=${JSON.stringify(refs[i])}]`), els[i]);
  }

  // 4. Injected click/type scripts find refs containing ':' (quoted-attribute
  // selector bug regression). Run the real generated click script.
  let clicked = 0;
  els[0].click = () => {
    clicked += 1;
  };
  const runClick = new Function('document', buildClickScript(refs[0]));
  runClick(fakeDoc);
  assert.equal(clicked, 1);
  const typeScript = buildTypeScript(refs[2], 'hello', true);
  assert.ok(typeScript.includes('data-smar-ref'));
  assert.ok(typeScript.includes('dispatchEvent'));
  assert.ok(!typeScript.includes('data-smar-ref='), 'type script must not use unquoted ref selectors');
  const clickScript = buildClickScript(refs[1]);
  assert.ok(clickScript.includes('el.click()'));
  assert.ok(!/querySelector\(/.test(clickScript), 'click must scan refs instead of unsafe CSS selectors');

  resetBrowserStore();
  console.log('browser-integration-check: ok');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
