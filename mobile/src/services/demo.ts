import type { Message } from '../types';

/**
 * Offline responder. Used only when no provider is configured, so the app is
 * fully explorable before a key is added. It is always labelled as demo in the
 * UI and never pretends to be a live model.
 */
export function demoReply(agentId: string, text: string, history: Message[]): string {
  const value = text.toLowerCase();
  const attach = history[history.length - 1]?.attachments?.length
    ? ' I can see the attachment you sent; connect a vision-capable model in Settings to have it actually analysed.'
    : '';

  if (agentId === 'builder') {
    if (/casual|shorter|brief/.test(value)) {
      return 'I will loosen the tone: shorter answers, less polish, same memory rules. Tap Edit plan to review the change.';
    }
    if (/memory|remember/.test(value)) {
      return 'Memory rule noted: the helper reads only the files you approve and writes only when you say so.';
    }
    return 'Tell me what the helper should do and how it should sound. I will turn that into a draft plan you can edit before approving, with its own folder in the workspace.';
  }
  if (/friday|outfit|wear/.test(value)) {
    return `Mild day — 28°C and bright after noon. Keep it light: ecru tee, olive overshirt worn open, straight-leg chino. I would hold the brown derby.${attach}`;
  }
  if (/saved|workspace|remember/.test(value)) {
    return 'Your workspace holds fashion/style-profile.md, fashion/measurements.md and fashion/wardrobe.md. I wrote the last one a few days ago, so the indexes may have drifted.';
  }
  if (/photo|look|check/.test(value)) {
    return 'Attach the photo and I will read it against your measurements and palette — and say plainly if it does not work.';
  }
  return `Noted. I have that in your workspace now, so it holds the next time you ask.${attach}`;
}

export function demoSpecReply(description: string): string {
  return `Here is a draft for: “${description.trim()}”. Edit anything that reads wrong, then approve it and I will create the agent with its own folder and workspace files.`;
}
