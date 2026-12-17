// Temporary benchmark probe: the same difficult tasks through SMAR's harness.
import fs from 'node:fs';
import path from 'node:path';
import { createSeedState } from '../src/data/seed';
import { createToolRunner } from '../src/services/tools';
import { streamReply } from '../src/services/llm';

export const TASKS: Array<{ id: string; agent: string; prompt: string }> = [
  {
    id: 'general',
    agent: 'builder',
    prompt:
      'Your user runs a small household in Kathmandu with a monthly income of Rs 85,000. Fixed costs: rent 25,000, school fees 12,000, loan EMI 9,000. Last month variable: groceries 14,500, transport 4,200, utilities 3,800, eating out 6,900. They want to save Rs 15,000 this month AND fund a Rs 8,000 repair. Is that possible without touching savings? Show the arithmetic, name the two largest levers, and give one concrete cut plan. If it is not possible, say so plainly and give the closest honest plan.',
  },
  {
    id: 'fashion',
    agent: 'fashion',
    prompt:
      'I own: an olive unstructured overshirt, navy straight chinos, white tee, oat knit, black derbies, brown loafers, grey blazer. I am 5 ft 6, athletic build, warm skin tone, muted-neutral palette, budget Rs 4,000 per item. I have a cousin\'s daytime wedding in May (30C) and a business-casual dinner the same week. Build two outfits from what I own, tell me anything missing I should buy within budget, and flag anything that would NOT work and why.',
  },
  {
    id: 'fitness',
    agent: 'fitness',
    prompt:
      'I train 3 days a week in a hotel gym (dumbbells up to 20 kg, treadmill, no barbell), have a mild knee pain going down stairs, and want to lose fat while keeping strength. Build a 4-week plan: each week\'s 3 sessions with sets/reps, what to do when the knee hurts, and how to progressively overload. Also estimate roughly how many calories I should eat at 78 kg, 175 cm, 32 years, lightly active - show the formula and round it.',
  },
  {
    id: 'trip',
    agent: 'trip',
    prompt:
      'Plan 5 days in Japan (arrive Osaka Kansai 8:30 pm on Day 1, leave from Tokyo on Day 5 evening) for one vegetarian traveller on Rs 150,000 excluding flights. Give a day-by-day plan with one rainy-day swap per day, a rough budget split, and the one booking that must be made in advance. Flag any day that is unrealistic and fix it.',
  },
];

async function main() {
  const outFile = process.argv[2];
  const model = process.env.BENCH_MODEL ?? 'minimaxai/minimax-m3.1-flash';
  const state = createSeedState();
  state.settings.provider = 'nvidia';
  state.settings.model = model;
  state.settings.baseUrl = 'https://integrate.api.nvidia.com/v1';
  const results: Array<{ id: string; prompt: string; reply: string; ms: number; error?: string }> = [];
  for (const task of TASKS) {
    const agent = state.agents.find((item) => item.id === task.agent)!;
    const runner = createToolRunner({
      state,
      agent,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
    });
    const started = Date.now();
    try {
      const reply = await streamReply({
        state,
        keys: { nvidia: process.env.NVIDIA_API_KEY ?? '' },
        agent,
        history: [{ id: `u-${task.id}`, from: 'me', kind: 'text', text: task.prompt, at: Date.now(), sessionId: `bench-${task.id}` }],
        tools: runner,
        onDelta: () => {},
      });
      results.push({ id: task.id, prompt: task.prompt, reply, ms: Date.now() - started });
    } catch (error) {
      results.push({ id: task.id, prompt: task.prompt, reply: '', ms: Date.now() - started, error: (error as Error)?.message });
    }
    console.log(`smar ${task.id} done in ${results.at(-1)!.ms}ms${results.at(-1)!.error ? ` (${results.at(-1)!.error})` : ''}`);
  }
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify({ model, results }, null, 2));
  console.log('written:', outFile);
}

void main();
