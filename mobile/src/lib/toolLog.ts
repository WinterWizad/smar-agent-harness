import type { ToolStep } from '../services/tools';

export interface ToolGroup {
  /** Tool name the entries were grouped by. */
  name: string;
  /** Most recent label, shown as the group's headline. */
  label: string;
  /** All labels in order, for the expanded view. */
  labels: string[];
  /** True only when every call in the group succeeded. */
  ok: boolean;
  count: number;
}

/**
 * Collapse a turn's tool steps into one entry per tool, keeping first-seen
 * order. A turn that calls the same tool ten times reads as one line with a
 * count instead of ten near-identical lines.
 */
export function groupToolSteps(steps: ToolStep[]): ToolGroup[] {
  const groups = new Map<string, ToolGroup>();
  for (const step of steps) {
    if (step.name.startsWith('browser_')) {
      const existing = groups.get('browser');
      if (existing) {
        existing.ok = existing.ok && step.ok;
      } else {
        groups.set('browser', {
          name: 'browser',
          label: 'Using the Browser',
          labels: [],
          ok: step.ok,
          count: 1,
        });
      }
      continue;
    }
    const existing = groups.get(step.name);
    if (existing) {
      existing.count += 1;
      existing.label = step.label;
      existing.ok = existing.ok && step.ok;
      existing.labels.push(step.label);
    } else {
      groups.set(step.name, {
        name: step.name,
        label: step.label,
        labels: [step.label],
        ok: step.ok,
        count: 1,
      });
    }
  }
  return [...groups.values()];
}

/** One summary line per group, e.g. `· Read plan.md ×3`. */
export function toolGroupLines(groups: ToolGroup[]): string[] {
  return groups.map(
    (group) => `${group.ok ? '\u00b7' : '\u00d7'} ${group.label}${group.count > 1 ? ` \u00d7${group.count}` : ''}`,
  );
}
