import type { ProviderId } from '../types';

export interface ProviderDef {
  id: ProviderId;
  name: string;
  baseUrl: string;
  requiresKey: boolean;
  models: string[];
  hint: string;
  docsUrl: string;
}

export const PROVIDERS: ProviderDef[] = [
  {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    requiresKey: true,
    models: [
      'nvidia/nemotron-3.5-super-vl-120b-a12b',
      'nvidia/llama-3.3-nemotron-super-49b-v1',
      'meta/llama-3.1-70b-instruct',
      'meta/llama-3.1-8b-instruct',
      'meta/llama-3.2-11b-vision-instruct',
    ],
    hint: 'Generate a key at build.nvidia.com. Vision models accept photos.',
    docsUrl: 'https://docs.nvidia.com/nim/',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    requiresKey: true,
    models: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini'],
    hint: 'Any OpenAI-compatible model id works.',
    docsUrl: 'https://platform.openai.com/docs/api-reference',
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    requiresKey: true,
    models: ['claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest', 'claude-3-opus-latest'],
    hint: 'Uses the OpenAI-compatible endpoint exposed by Anthropic.',
    docsUrl: 'https://docs.anthropic.com/en/api/openai-sdk',
  },
  {
    id: 'google',
    name: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    requiresKey: true,
    models: ['gemini-2.0-flash', 'gemini-1.5-pro', 'gemini-1.5-flash'],
    hint: 'Uses the Gemini OpenAI-compatible endpoint.',
    docsUrl: 'https://ai.google.dev/gemini-api/docs/openai',
  },
  {
    id: 'ollama',
    name: 'Local (Ollama)',
    baseUrl: 'http://localhost:11434/v1',
    requiresKey: false,
    models: ['llama3.1:8b', 'mistral:7b', 'qwen2.5:7b', 'llava:13b'],
    hint: 'Run Ollama on your computer. On a physical phone use the computer LAN address instead of localhost.',
    docsUrl: 'https://ollama.com',
  },
  {
    id: 'custom',
    name: 'Custom endpoint',
    baseUrl: '',
    requiresKey: false,
    models: [],
    hint: 'Any OpenAI-compatible /chat/completions endpoint.',
    docsUrl: '',
  },
];

export function providerById(id: ProviderId): ProviderDef {
  return PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0];
}

/** Loose check for photo-capable models; used only to warn before sending a photo. */
export function likelyVisionModel(model: string): boolean {
  const name = (model || '').toLowerCase();
  if (!name) return false;
  return /(vision|(^|[-_/])vl([-_/]|$)|llava|gpt-4o|gpt-4\.1|gpt-5|gemini|claude-3|claude-4|claude-sonnet|claude-opus|pixtral|internvl|qwen.*vl)/.test(
    name,
  );
}

export const DEFAULT_PROVIDER: ProviderId = 'nvidia';
export const DEFAULT_BASE_URL = providerById(DEFAULT_PROVIDER).baseUrl;
export const DEFAULT_MODEL = providerById(DEFAULT_PROVIDER).models[0];
