import type { Agent, CapabilityPreset, ProviderId, ReasoningMode, Settings } from '../types';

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

export interface VerifierProfile {
  criteriaMaxTokens: number;
  criteriaTimeoutMs: number;
  evalMaxTokens: number;
  evalTimeoutMs: number;
  repairMaxTokens: number;
  repairTimeoutMs: number;
  maxRepairs: number;
  totalBudgetMs: number;
}

export interface CapabilityPresetConfig {
  id: Exclude<CapabilityPreset, 'custom'>;
  label: string;
  description: string;
  reasoningMode: ReasoningMode;
  maxTokens: number;
  historyBudgetTokens: number;
  maxToolRounds: number;
  verifier: VerifierProfile;
}

export const CAPABILITY_PRESETS: Record<Exclude<CapabilityPreset, 'custom'>, CapabilityPresetConfig> = {
  fast: {
    id: 'fast',
    label: 'Fast',
    description: 'Reasoning off, 8k output, 9k history, 32 rounds, quick checks',
    reasoningMode: 'off',
    maxTokens: 8192,
    historyBudgetTokens: 9000,
    maxToolRounds: 32,
    verifier: {
      criteriaMaxTokens: 450,
      criteriaTimeoutMs: 15_000,
      evalMaxTokens: 450,
      evalTimeoutMs: 15_000,
      repairMaxTokens: 4096,
      repairTimeoutMs: 20_000,
      maxRepairs: 2,
      totalBudgetMs: 60_000,
    },
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    description: 'Auto reasoning, 16k output, 24k history, 48 rounds, 30s checks',
    reasoningMode: 'auto',
    maxTokens: 16384,
    historyBudgetTokens: 24000,
    maxToolRounds: 48,
    verifier: {
      criteriaMaxTokens: 900,
      criteriaTimeoutMs: 30_000,
      evalMaxTokens: 900,
      evalTimeoutMs: 30_000,
      repairMaxTokens: 8192,
      repairTimeoutMs: 45_000,
      maxRepairs: 2,
      totalBudgetMs: 120_000,
    },
  },
  deep: {
    id: 'deep',
    label: 'Deep',
    description: 'High reasoning, 32k output, 48k history, 64 rounds, 45s checks',
    reasoningMode: 'high',
    maxTokens: 32768,
    historyBudgetTokens: 48000,
    maxToolRounds: 64,
    verifier: {
      criteriaMaxTokens: 1200,
      criteriaTimeoutMs: 45_000,
      evalMaxTokens: 1200,
      evalTimeoutMs: 45_000,
      repairMaxTokens: 8192,
      repairTimeoutMs: 60_000,
      maxRepairs: 3,
      totalBudgetMs: 160_000,
    },
  },
};

export const VALID_REASONING_MODES: readonly ReasoningMode[] = ['off', 'auto', 'low', 'medium', 'high'];

export function normalizeCapabilitySettings(settings: Partial<Settings>): Pick<
  Settings,
  'reasoningMode' | 'capabilityPreset' | 'historyBudgetTokens' | 'maxToolRounds' | 'contextWindowOverride' | 'utilityModel'
> {
  const reasoningMode: ReasoningMode = VALID_REASONING_MODES.includes(settings.reasoningMode as ReasoningMode)
    ? (settings.reasoningMode as ReasoningMode)
    : 'auto';
  const presetRaw = settings.capabilityPreset;
  const capabilityPreset: CapabilityPreset =
    presetRaw === 'fast' || presetRaw === 'balanced' || presetRaw === 'deep' || presetRaw === 'custom'
      ? presetRaw
      : 'balanced';
  const rawHistory = Number(settings.historyBudgetTokens);
  const historyBudgetTokens =
    Number.isFinite(rawHistory) && rawHistory >= 4000
      ? Math.min(64000, Math.round(rawHistory))
      : CAPABILITY_PRESETS.balanced.historyBudgetTokens;
  const rawRounds = Number(settings.maxToolRounds);
  const maxToolRounds =
    Number.isFinite(rawRounds) && rawRounds >= 4
      ? Math.min(128, Math.round(rawRounds))
      : CAPABILITY_PRESETS.balanced.maxToolRounds;
  const rawWindow = Number(settings.contextWindowOverride);
  const contextWindowOverride =
    Number.isFinite(rawWindow) && rawWindow >= 4000
      ? Math.min(2_000_000, Math.round(rawWindow))
      : 0;
  const utilityModel = typeof settings.utilityModel === 'string' ? settings.utilityModel.trim() : '';
  return {
    reasoningMode,
    capabilityPreset,
    historyBudgetTokens,
    maxToolRounds,
    contextWindowOverride,
    utilityModel,
  };
}

export function verifierProfileFor(settings: Settings): VerifierProfile {
  const preset = settings.capabilityPreset;
  if (preset === 'fast' || preset === 'balanced' || preset === 'deep') {
    return CAPABILITY_PRESETS[preset].verifier;
  }
  const mode = settings.reasoningMode ?? 'auto';
  if (mode === 'high') return CAPABILITY_PRESETS.deep.verifier;
  if (mode === 'off' && settings.maxTokens <= 8192) return CAPABILITY_PRESETS.fast.verifier;
  return CAPABILITY_PRESETS.balanced.verifier;
}

/** Models that reject sampling parameters and use the newer token field. */
const OPENAI_REASONING = /^(o\d|gpt-5|gpt-6)/i;

/** Known conservative context windows for NVIDIA NIM catalog models. */
function nvidiaContextWindow(id: string): number | undefined {
  if (/nemotron/i.test(id)) return 131_072;
  if (/llama-3\.[123]/i.test(id)) return 131_072;
  if (/deepseek|qwq|qwen/i.test(id)) return 65_536;
  return undefined;
}

/** The model a given agent actually uses for a request. */
export function effectiveModelFor(settings: Settings, agent: Agent): string {
  return settings.agentModels[agent.id] || agent.model || settings.model;
}

/**
 * In-memory cache of provider/endpoint/model tuples that returned 400/422
 * when sent reasoning parameters. Prevents repeating failing requests.
 */
const unsupportedReasoningEndpoints = new Set<string>();

export function endpointReasoningKey(provider: ProviderId, baseUrl: string | undefined, model: string): string {
  return `${provider}|${(baseUrl ?? '').trim().toLowerCase()}|${model.trim().toLowerCase()}`;
}

export function isReasoningEndpointUnsupported(provider: ProviderId, baseUrl: string | undefined, model: string): boolean {
  return unsupportedReasoningEndpoints.has(endpointReasoningKey(provider, baseUrl, model));
}

export function markReasoningEndpointUnsupported(provider: ProviderId, baseUrl: string | undefined, model: string): void {
  unsupportedReasoningEndpoints.add(endpointReasoningKey(provider, baseUrl, model));
}

export function clearUnsupportedReasoningCache(): void {
  unsupportedReasoningEndpoints.clear();
}

export interface ReasoningParamResult {
  fields: Record<string, unknown>;
  active: boolean;
  effectiveMode: ReasoningMode;
}

/**
 * Maps `reasoningMode` onto provider-specific OpenAI-compatible request fields.
 * Never emits reasoning params on plain non-reasoning models or endpoints that
 * previously rejected them.
 */
export function buildReasoningParams(params: {
  provider: ProviderId;
  model: string;
  baseUrl?: string;
  mode?: ReasoningMode;
  profile?: ModelProfile;
  disableReasoningFields?: boolean;
}): ReasoningParamResult {
  const mode: ReasoningMode = params.mode ?? 'auto';
  const profile = params.profile ?? modelProfileFor(params.provider, params.model);
  if (
    params.disableReasoningFields ||
    isReasoningEndpointUnsupported(params.provider, params.baseUrl, params.model)
  ) {
    return { fields: {}, active: false, effectiveMode: 'off' };
  }

  const id = params.model.trim().toLowerCase();
  if (!profile.supportsReasoning) {
    return { fields: {}, active: false, effectiveMode: 'off' };
  }

  switch (params.provider) {
    case 'openai': {
      if (!OPENAI_REASONING.test(id)) return { fields: {}, active: false, effectiveMode: 'off' };
      if (mode === 'off') return { fields: {}, active: false, effectiveMode: 'off' };
      const effort = mode === 'auto' ? 'medium' : mode;
      return { fields: { reasoning_effort: effort }, active: true, effectiveMode: effort };
    }
    case 'nvidia': {
      // Nemotron NIMs accept chat_template_kwargs.enable_thinking; other NIM
      // reasoning models (e.g. deepseek-r1, qwq) accept reasoning_effort.
      if (/nemotron/i.test(id)) {
        if (mode === 'off') {
          return {
            fields: { chat_template_kwargs: { enable_thinking: false } },
            active: false,
            effectiveMode: 'off',
          };
        }
        const effectiveMode = mode === 'auto' ? 'medium' : mode;
        return {
          fields: { chat_template_kwargs: { enable_thinking: true } },
          active: true,
          effectiveMode,
        };
      }
      if (mode === 'off') return { fields: {}, active: false, effectiveMode: 'off' };
      const effort = mode === 'auto' ? 'medium' : mode;
      return { fields: { reasoning_effort: effort }, active: true, effectiveMode: effort };
    }
    case 'google':
    case 'anthropic': {
      if (mode === 'off') return { fields: {}, active: false, effectiveMode: 'off' };
      if (mode === 'auto') {
        return { fields: { reasoning_effort: 'medium' }, active: true, effectiveMode: 'medium' };
      }
      return { fields: { reasoning_effort: mode }, active: true, effectiveMode: mode };
    }
    case 'ollama':
    case 'custom':
    default: {
      if (mode === 'off') return { fields: {}, active: false, effectiveMode: 'off' };
      const effort = mode === 'auto' ? 'medium' : mode;
      return { fields: { reasoning_effort: effort }, active: true, effectiveMode: effort };
    }
  }
}

/**
 * Computes completion token budget, leaving headroom when reasoning is active
 * on small explicit budgets so hidden thinking does not starve visible output.
 */
export function effectiveCompletionMaxTokens(
  requestedMaxTokens: number,
  profile: ModelProfile,
  reasoningActive: boolean,
): number {
  let target = Math.max(1, Math.round(requestedMaxTokens));
  if (reasoningActive && target < 12288) {
    target = Math.min(16384, target + Math.min(target, 4096));
  }
  return profile.maxOutput ? Math.min(target, profile.maxOutput) : target;
}

/**
 * One-line, key-free description of the request a model will receive:
 * provider, endpoint host, model, token field, output limit and reasoning
 * mode. Shown in Settings so a comparison is never ambiguous.
 */
export function requestProfileLine(settings: Settings): string {
  const profile = modelProfileFor(settings.provider, settings.model, settings.contextWindowOverride);
  const requestedMode = settings.reasoningMode ?? 'auto';
  const reasoningPlan = buildReasoningParams({
    provider: settings.provider,
    model: settings.model,
    baseUrl: settings.baseUrl,
    mode: requestedMode,
    profile,
  });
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
  const reasoningLabel = isReasoningEndpointUnsupported(settings.provider, settings.baseUrl, settings.model)
    ? `reasoning: off (fallback)`
    : !profile.supportsReasoning
      ? `reasoning: off (${requestedMode} ignored)`
      : `reasoning: ${requestedMode === 'auto' ? `auto→${reasoningPlan.effectiveMode}` : reasoningPlan.effectiveMode}`;
  return [
    `${settings.provider} · ${host}`,
    settings.model || 'no model',
    profile.tokenField,
    `output ${settings.maxTokens}`,
    reasoningLabel,
    profile.supportsSampling ? 'sampling set' : 'sampling fixed',
  ].join(' · ');
}

export function modelProfileFor(
  provider: ProviderId,
  model: string,
  contextWindowOverride?: number,
): ModelProfile {
  const id = model.trim().toLowerCase();
  const override =
    typeof contextWindowOverride === 'number' && Number.isFinite(contextWindowOverride) && contextWindowOverride >= 4000
      ? Math.round(contextWindowOverride)
      : undefined;
  let base: ModelProfile;
  switch (provider) {
    case 'openai': {
      const reasoning = OPENAI_REASONING.test(id);
      base = {
        tokenField: 'max_completion_tokens',
        supportsSampling: !reasoning,
        supportsReasoning: reasoning,
        contextWindow: reasoning ? 400_000 : 128_000,
        maxOutput: reasoning ? 128_000 : 16_384,
        supportsUsageStreamOptions: true,
      };
      break;
    }
    case 'nvidia':
      base = {
        tokenField: 'max_tokens',
        supportsSampling: true,
        supportsReasoning: /reason|think|nemotron|deepseek-r|qwq/.test(id),
        contextWindow: nvidiaContextWindow(id),
        maxOutput: 32_768,
      };
      break;
    case 'anthropic':
      base = {
        tokenField: 'max_tokens',
        supportsSampling: true,
        supportsReasoning: /thinking|opus|sonnet|claude-3-7|claude-4/.test(id),
        contextWindow: 200_000,
        maxOutput: 32_768,
      };
      break;
    case 'google':
      base = {
        tokenField: 'max_tokens',
        supportsSampling: true,
        supportsReasoning: /thinking|2\.5|gemini-3/.test(id),
        contextWindow: 1_000_000,
        maxOutput: 32_768,
      };
      break;
    case 'ollama':
      base = {
        tokenField: 'max_tokens',
        supportsSampling: true,
        supportsReasoning: /reason|think|deepseek-r|qwq/.test(id),
      };
      break;
    case 'custom':
    default: {
      // An arbitrary OpenAI-compatible endpoint. Sampling is the 400 risk for
      // reasoning models; the token field is only switched for ids that
      // clearly require the newer one.
      const reasoning = /reason|think|deepseek-r|qwq|o\d|gpt-5/.test(id);
      base = {
        tokenField: /^(o\d|gpt-5|gpt-6)/i.test(id) ? 'max_completion_tokens' : 'max_tokens',
        supportsSampling: !reasoning,
        supportsReasoning: reasoning,
      };
      break;
    }
  }
  return override ? { ...base, contextWindow: override } : base;
}
