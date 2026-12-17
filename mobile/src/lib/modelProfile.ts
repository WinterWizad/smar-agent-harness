import type { Agent, ProviderId, Settings } from '../types';

/**
 * What a given provider/model combination accepts on the OpenAI-compatible
 * /chat/completions surface. Keyed by provider + model id with a conservative
 * fallback, so custom model ids keep working.
 */
export interface ModelProfile {
  /** Which output-limit field the API accepts. */
  tokenField: 'max_tokens' | 'max_completion_tokens';
  /** Whether temperature/top_p are accepted (reasoning models often fix them). */
  supportsSampling: boolean;
  /** The model is known to emit reasoning fields (diagnostic; capture is unconditional). */
  supportsReasoning: boolean;
  /** Context window in tokens, when known. */
  contextWindow?: number;
  /** Output ceiling in tokens, when known. */
  maxOutput?: number;
  /** The endpoint accepts stream_options.include_usage for streamed token counts. */
  supportsUsageStreamOptions?: boolean;
}

/** Models that reject sampling parameters and use the newer token field. */
const OPENAI_REASONING = /^(o\d|gpt-5|gpt-6)/i;

/** The model a given agent actually uses for a request. */
export function effectiveModelFor(settings: Settings, agent: Agent): string {
  return settings.agentModels[agent.id] || agent.model || settings.model;
}

/**
 * One-line, key-free description of the request a model will receive:
 * provider, endpoint host, model, token field, output limit and reasoning
 * mode. Shown in Settings so a comparison is never ambiguous.
 */
export function requestProfileLine(settings: Settings): string {
  const profile = modelProfileFor(settings.provider, settings.model);
  let host = 'no endpoint';
  const raw = settings.baseUrl.trim();
  if (raw) {
    try {
      const url = new URL(raw);
      // Host only: never userinfo, path or query (they can carry secrets).
      host = url.host;
    } catch {
      host = raw.replace(/^https?:\/\//, '').split('/')[0] || 'no endpoint';
    }
  }
  return [
    `${settings.provider} · ${host}`,
    settings.model || 'no model',
    profile.tokenField,
    `output ${settings.maxTokens}`,
    profile.supportsReasoning ? 'reasoning' : 'standard',
    profile.supportsSampling ? 'sampling set' : 'sampling fixed',
  ].join(' · ');
}

export function modelProfileFor(provider: ProviderId, model: string): ModelProfile {
  const id = model.trim().toLowerCase();
  switch (provider) {
    case 'openai': {
      const reasoning = OPENAI_REASONING.test(id);
      return {
        tokenField: 'max_completion_tokens',
        supportsSampling: !reasoning,
        supportsReasoning: reasoning,
        contextWindow: reasoning ? 400_000 : 128_000,
        maxOutput: reasoning ? 128_000 : 16_384,
        supportsUsageStreamOptions: true,
      };
    }
    case 'nvidia':
      return {
        tokenField: 'max_tokens',
        supportsSampling: true,
        supportsReasoning: /reason|think|nemotron|deepseek-r|qwq/.test(id),
        maxOutput: 32_768,
      };
    case 'anthropic':
      return { tokenField: 'max_tokens', supportsSampling: true, supportsReasoning: /thinking|opus|sonnet/.test(id), contextWindow: 200_000, maxOutput: 32_768 };
    case 'google':
      return { tokenField: 'max_tokens', supportsSampling: true, supportsReasoning: /thinking|2\.5/.test(id), contextWindow: 1_000_000, maxOutput: 32_768 };
    case 'ollama':
      return { tokenField: 'max_tokens', supportsSampling: true, supportsReasoning: /reason|think|deepseek-r|qwq/.test(id) };
    case 'custom':
    default: {
      // An arbitrary OpenAI-compatible endpoint. Sampling is the 400 risk for
      // reasoning models; the token field is only switched for ids that
      // clearly require the newer one.
      const reasoning = /reason|think|deepseek-r|qwq|o\d|gpt-5/.test(id);
      return {
        tokenField: /^(o\d|gpt-5|gpt-6)/i.test(id) ? 'max_completion_tokens' : 'max_tokens',
        supportsSampling: !reasoning,
        supportsReasoning: reasoning,
      };
    }
  }
}
