import axios, { type AxiosInstance } from 'axios';
import dotenv from 'dotenv';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import ws from 'ws';

// ─── Constants ───────────────────────────────────────────────────────

export const NVIDIA_BASE_URL = 'https://integrate.api.nvidia.com/v1';
export const NGC_ENDPOINTS_URL = 'https://api.ngc.nvidia.com/v2/search/catalog/resources/ENDPOINT';
export const NGC_MODEL_CARD_BASE = 'https://api.ngc.nvidia.com/v2/models/nim';
export const MODELS_DEV_URL = 'https://models.dev/api.json';
export const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';
export const LITELLM_PRICES_URL =
  'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';

export const DEFAULT_CHAT_PROBE_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_CAPABILITY_PROBE_TIMEOUT_MS = 2 * 60 * 1000; // 2 minutes
export const DEFAULT_REGISTRY_TIMEOUT_MS = 60 * 1000; // 60 seconds
export const DEFAULT_PROBE_CONCURRENCY = 5;
export const DEFAULT_MAX_INSERTS_PER_RUN = 25;
export const DEFAULT_MAX_TOKENS = 4096;
export const DEFAULT_MAX_OUTPUT_TOKENS_CAP = 32768; // Safe output reservation cap (leaves context for prompts/history)
export const MAX_OUTPUT_CONTEXT_RATIO = 0.25; // Never reserve more than 25% of context_window for output
export const DEFAULT_NVIDIA_VISION_IMG_LIMIT = 1;
export const FAST_LATENCY_THRESHOLD_MS = 2000;

// Tiny 1x1 red PNG used for lightweight multimodal support probing
const PNG_1X1_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

// ─── Types ───────────────────────────────────────────────────────────

export interface NvidiaV1Model {
  id: string;
  object?: string;
  created?: number;
  owned_by?: string;
  context_window?: number;
  model_type?: string;
  supports_structured_output?: boolean;
  supports_thinking?: boolean;
  supports_tools?: boolean;
  supported_endpoints?: string[];
}

export interface NgcLabel {
  key?: string;
  values?: string[];
  unresolvedValues?: string[];
}

export interface NgcEndpoint {
  orgName?: string;
  name?: string;
  displayName?: string;
  description?: string;
  labels?: NgcLabel[];
  dateCreated?: string;
}

export interface ModelsDevEntry {
  provider: string;
  id: string;
  name?: string;
  description?: string;
  limit?: { context?: number; output?: number };
  modalities?: { input?: string[]; output?: string[] };
}

export interface OpenRouterModel {
  id: string;
  name?: string;
  description?: string;
  context_length?: number;
  top_provider?: { max_completion_tokens?: number | null };
  architecture?: { input_modalities?: string[]; output_modalities?: string[] };
}

export interface LiteLlmEntry {
  max_input_tokens?: number;
  max_tokens?: number;
  max_output_tokens?: number;
  supports_vision?: boolean;
  mode?: string;
}

export interface ExternalRegistries {
  ngcEndpoints: NgcEndpoint[];
  ngcByNormSlug: Map<string, NgcEndpoint>;
  modelsDevNvidiaByNorm: Map<string, ModelsDevEntry>;
  modelsDevOtherByNorm: Map<string, ModelsDevEntry>;
  openRouterByNorm: Map<string, OpenRouterModel>;
  liteLlm: Record<string, LiteLlmEntry>;
  liteLlmNormKeys: Map<string, string>;
}

export interface ResolvedMetadata {
  name: string;
  description: string | null;
  contextWindow: number | null;
  maxTokens: number | null;
  isVisionHint: boolean | null;
  imgLimitHint: number | null;
  sources: Record<string, string>;
}

export interface ChatProbeResult {
  ok: boolean;
  status: number | string;
  latencyMs: number;
  errorSnippet?: string;
}

export interface AiModelInsertRow {
  model_id: string;
  name: string;
  provider: 'nvidia';
  tier_required: 'free';
  is_vision: boolean;
  description: string;
  max_tokens: number;
  context_window: number;
  in_maintenance: false;
  is_fast: boolean;
  img_no_can_process: number;
  is_new: true;
  is_image: false;
  is_video: false;
}

export interface SkippedModelRecord {
  model_id: string;
  category: 'non_chat' | 'failed_probe' | 'incomplete_metadata' | 'circuit_breaker';
  reason: string;
  status?: number | string;
  latency_ms?: number;
}

export interface SyncReport {
  run_at: string;
  trigger_source: 'github_actions' | 'manual' | 'local';
  dry_run: boolean;
  status: 'success' | 'partial' | 'failed';
  total_provider_models: number;
  existing_db_models: number;
  missing_candidates: number;
  added_models: AiModelInsertRow[];
  skipped_models: SkippedModelRecord[];
  duration_ms: number;
  error_message: string | null;
}

// ─── Pure Helper Functions ───────────────────────────────────────────

export function redactSecrets(input: string): string {
  return input
    .replace(/nvapi-[A-Za-z0-9_-]{8,}/g, 'nvapi-[REDACTED]')
    .replace(/sb_secret_[A-Za-z0-9_-]{8,}/g, 'sb_secret_[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[JWT_REDACTED]')
    .replace(/account\s+'[^']+'/gi, "account '[REDACTED]'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

export function normalizeSlug(value: string): string {
  return value.toLowerCase().replace(/:free$/i, '').replace(/[^a-z0-9]/g, '');
}

export function formatDisplayName(modelId: string): string {
  const raw = modelId.includes('/') ? (modelId.split('/').pop() ?? modelId) : modelId;
  return raw
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => {
      if (/^\d+(?:\.\d+)?[bBmM]$/.test(part)) return part.toUpperCase();
      if (/^(vl|ai|llm|moe|it|v\d+(?:\.\d+)?|a\d+[bBmM]|e\d+[bBmM])$/i.test(part)) {
        return part.toUpperCase();
      }
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(' ');
}

export function cleanDescription(raw: string | null | undefined, maxLen = 300): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#*_`>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length < 15) return null;
  if (cleaned.length <= maxLen) return cleaned;

  const sliced = cleaned.slice(0, maxLen - 3);
  const lastSpace = sliced.lastIndexOf(' ');
  const cut = lastSpace > maxLen * 0.6 ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.replace(/[.,;:\s]+$/, '')}...`;
}

export function extractContextFromText(text: string | null | undefined): number | null {
  if (!text) return null;
  const patterns = [
    /context\s*(?:length|window|size)(?:\s*\*+\s*)?(?:\s*\|\s*|\s*[:=-]?\s*)[^.\n|]{0,35}?\b(\d+(?:\.\d+)?)\s*([kKmM])\b/i,
    /context\s*(?:length|window|size)(?:\s*\*+\s*)?(?:\s*\|\s*|\s*[:=-]?\s*)[^.\n|]{0,35}?\b(\d{1,3}(?:,\d{3})+|\d{4,7})\s*(?:tokens?)?\b/i,
    /\bup\s+to\s+(\d+(?:\.\d+)?)\s*([kKmM])\s*(?:token)?\s*context/i,
  ];
  for (const re of patterns) {
    const match = text.match(re);
    if (!match?.[1]) continue;
    const rawNum = Number.parseFloat(match[1].replace(/,/g, ''));
    if (!Number.isFinite(rawNum)) continue;
    const unit = match[2]?.toLowerCase();
    let value = rawNum;
    if (unit === 'k') value = rawNum >= 128 && rawNum % 128 === 0 ? rawNum * 1024 : rawNum * 1000;
    else if (unit === 'm') value = rawNum === 1 ? 1_048_576 : Math.round(rawNum * 1_000_000);
    const rounded = Math.round(value);
    if (rounded >= 1024 && rounded <= 10_000_000) return rounded;
  }
  return null;
}

export function extractDescriptionFromModelCard(markdown: string | null | undefined): string | null {
  if (!markdown) return null;
  const match = markdown.match(/###?\s*Description:?\s*\n+([\s\S]{20,600}?)(?:\n#|\n\*\*|\n\n|$)/i);
  if (match?.[1]) {
    return cleanDescription(match[1]);
  }
  return null;
}

export function extractMaxImagesFromText(text: string | null | undefined): number | null {
  if (!text) return null;
  const patterns = [
    /(?:up\s+to|maximum\s+(?:of\s+)?|max(?:imum)?\s*[:=]?\s*|supports?\s+up\s+to\s+)(\d{1,2})\s+(?:input\s+)?images?\b/i,
    /\b(\d{1,2})\s+images?\s+(?:per\s+(?:request|prompt|message)|max(?:imum)?)\b/i,
  ];
  for (const re of patterns) {
    const match = text.match(re);
    if (!match?.[1]) continue;
    const n = Number.parseInt(match[1], 10);
    if (Number.isInteger(n) && n >= 1 && n <= 50) return n;
  }
  return null;
}

export function extractMaxTokensFromError(message: string): number | null {
  const match = message.match(/max(?:_|\s+)tokens?\s+(?:must\s+not\s+exceed|cannot\s+exceed|limit\s+is|<=?)\s*(\d{3,8})/i);
  if (!match?.[1]) return null;
  const n = Number.parseInt(match[1], 10);
  return Number.isInteger(n) && n >= 256 && n <= 10_000_000 ? n : null;
}

export function extractMaxImagesFromError(message: string): number | null {
  const patterns = [
    /(?:at\s+most|maximum(?:\s+of)?|max(?:imum)?\s*(?:is|of)?|no\s+more\s+than|limit\s+of|exceeds?\s+(?:the\s+)?(?:limit|maximum)\s+of)\s+(\d{1,2})\s+images?\b/i,
    /only\s+(\d{1,2})\s+images?\s+(?:are\s+|is\s+)?(?:allowed|supported)/i,
  ];
  for (const re of patterns) {
    const match = message.match(re);
    if (!match?.[1]) continue;
    const n = Number.parseInt(match[1], 10);
    if (Number.isInteger(n) && n >= 1 && n <= 50) return n;
  }
  return null;
}

// Labels that unconditionally indicate a non-general-chat specialized model
const HARD_EXCLUDE_NGC_LABELS = new Set([
  'text-to-embedding',
  'retrieval augmented generation',
  'entity extraction',
  'pii detection',
  'text translation',
  'neural machine translation',
  'classification',
  'routing',
  'scoring',
  'llm safety',
  'content moderation',
  'nemo guardrails',
  'dialogue safety',
  'multilingual guard model',
  'multilingual content safety',
  'text-to-image',
  'image generation',
  'video generation',
  'speech recognition',
  'text-to-speech',
  'automatic speech recognition',
]);

const POSITIVE_CHAT_NGC_LABELS = new Set([
  'chat',
  'conversational',
  'large language models',
  'text-to-text',
  'image-text-to-text',
  'vision language model',
  'vlm',
]);

const NON_CHAT_ID_REGEX =
  /(embed|rerank|nvclip|starcoder|guard|safety|shield|pii|gliner|translate|nmt|parakeet|whisper|canary|tts|asr|detector|cosmos|decider|decision|parse|ocr|flux|stable-diffusion|boltz|diffdock|evo2|protein|trellis|lipsync|studiovoice)/i;

export function getNgcGeneralLabels(ngcEntry: NgcEndpoint | undefined): string[] {
  if (!ngcEntry?.labels) return [];
  const out: string[] = [];
  for (const group of ngcEntry.labels) {
    if (group.key?.toLowerCase() === 'general' && Array.isArray(group.values)) {
      for (const v of group.values) {
        if (typeof v === 'string' && v.trim()) out.push(v.trim().toLowerCase());
      }
    }
  }
  return out;
}

export function classifyChatCandidate(
  model: NvidiaV1Model,
  ngcEntry: NgcEndpoint | undefined
): { isChat: boolean; reason: string } {
  // Layer 1: explicit supported_endpoints from NVIDIA /v1/models
  if (Array.isArray(model.supported_endpoints) && model.supported_endpoints.length > 0) {
    const hasChatEndpoint = model.supported_endpoints.some((ep) =>
      ep.toLowerCase().includes('/chat/completions')
    );
    if (!hasChatEndpoint) {
      return {
        isChat: false,
        reason: `supported_endpoints=[${model.supported_endpoints.join(', ')}]`,
      };
    }
  }

  // Layer 2: NGC catalog general labels
  const ngcLabels = getNgcGeneralLabels(ngcEntry);
  if (ngcLabels.length > 0) {
    const hardHit = ngcLabels.find((lbl) => HARD_EXCLUDE_NGC_LABELS.has(lbl));
    if (hardHit) {
      return { isChat: false, reason: `ngc_excluded_label:${hardHit}` };
    }

    const hasPositive = ngcLabels.some((lbl) => POSITIVE_CHAT_NGC_LABELS.has(lbl));
    if (hasPositive) {
      return { isChat: true, reason: 'ngc_chat_label' };
    }

    if (ngcLabels.includes('ocr') || ngcLabels.includes('document parsing')) {
      return { isChat: false, reason: 'ngc_ocr_only' };
    }
  }

  // Layer 3: model_type from /v1/models
  const modelType = model.model_type?.toLowerCase();
  if (modelType === 'llm' || modelType === 'vlm' || modelType === 'chat') {
    return { isChat: true, reason: `model_type:${modelType}` };
  }
  if (modelType && !['llm', 'vlm', 'chat'].includes(modelType)) {
    return { isChat: false, reason: `model_type:${modelType}` };
  }

  // Layer 4: ID keyword fallback when NGC metadata is missing/ambiguous
  if (NON_CHAT_ID_REGEX.test(model.id)) {
    return { isChat: false, reason: 'id_keyword_non_chat' };
  }

  return { isChat: true, reason: 'candidate_for_live_probe' };
}

export function findLiteLlmEntry(
  modelId: string,
  registries: ExternalRegistries
): { key: string; entry: LiteLlmEntry } | null {
  const candidates = [`nvidia_nim/${modelId}`, modelId];
  for (const key of candidates) {
    const entry = registries.liteLlm[key];
    if (entry) return { key, entry };
  }
  const slug = modelId.includes('/') ? (modelId.split('/').pop() ?? modelId) : modelId;
  const fallbackKey = registries.liteLlmNormKeys.get(normalizeSlug(slug));
  if (fallbackKey) {
    const entry = registries.liteLlm[fallbackKey];
    if (entry) return { key: fallbackKey, entry };
  }
  return null;
}

export function resolveModelMetadata(
  model: NvidiaV1Model,
  registries: ExternalRegistries,
  ngcModelCardMarkdown?: string | null
): ResolvedMetadata {
  const slug = model.id.includes('/') ? (model.id.split('/').pop() ?? model.id) : model.id;
  const norm = normalizeSlug(slug);
  const ngc = registries.ngcByNormSlug.get(norm);
  const mdNvidia = registries.modelsDevNvidiaByNorm.get(norm);
  const mdOther = registries.modelsDevOtherByNorm.get(norm);
  const openRouter = registries.openRouterByNorm.get(norm);
  const liteLlmMatch = findLiteLlmEntry(model.id, registries);
  const ngcLabels = getNgcGeneralLabels(ngc);
  const sources: Record<string, string> = {};

  // name: NGC displayName (only if human-friendly, not a raw slug) -> models.dev (nvidia) -> OpenRouter -> models.dev (other) -> slug
  const ngcDisplay = ngc?.displayName?.trim();
  const isRawSlugName =
    !ngcDisplay ||
    ngcDisplay.includes('/') ||
    (ngcDisplay === ngcDisplay.toLowerCase() && ngcDisplay.includes('-'));
  let name = formatDisplayName(model.id);
  sources['name'] = 'slug_fallback';
  if (ngcDisplay && !isRawSlugName) {
    name = ngcDisplay;
    sources['name'] = 'ngc';
  } else if (mdNvidia?.name) {
    name = mdNvidia.name.trim();
    sources['name'] = 'models.dev:nvidia';
  } else if (openRouter?.name) {
    name = openRouter.name.replace(/^[^:]+:\s*/, '').trim();
    sources['name'] = 'openrouter';
  } else if (mdOther?.name) {
    name = mdOther.name.trim();
    sources['name'] = `models.dev:${mdOther.provider}`;
  }

  // description: NGC description -> models.dev -> OpenRouter -> NGC model card
  let description: string | null = null;
  const ngcDesc = cleanDescription(ngc?.description);
  const mdNvidiaDesc = cleanDescription(mdNvidia?.description);
  const orDesc = cleanDescription(openRouter?.description);
  const mdOtherDesc = cleanDescription(mdOther?.description);
  const cardDesc = extractDescriptionFromModelCard(ngcModelCardMarkdown);
  if (ngcDesc) {
    description = ngcDesc;
    sources['description'] = 'ngc';
  } else if (mdNvidiaDesc) {
    description = mdNvidiaDesc;
    sources['description'] = 'models.dev:nvidia';
  } else if (orDesc) {
    description = orDesc;
    sources['description'] = 'openrouter';
  } else if (mdOtherDesc) {
    description = mdOtherDesc;
    sources['description'] = `models.dev:${mdOther?.provider ?? 'other'}`;
  } else if (cardDesc) {
    description = cardDesc;
    sources['description'] = 'ngc_model_card';
  }

  // context_window waterfall
  let contextWindow: number | null = null;
  const cardCtx = extractContextFromText(ngcModelCardMarkdown);
  const llCtx = liteLlmMatch?.entry.max_input_tokens ?? liteLlmMatch?.entry.max_tokens ?? null;
  if (typeof model.context_window === 'number' && model.context_window > 0) {
    contextWindow = model.context_window;
    sources['context_window'] = 'nvidia_v1_models';
  } else if (typeof mdNvidia?.limit?.context === 'number' && mdNvidia.limit.context > 0) {
    contextWindow = mdNvidia.limit.context;
    sources['context_window'] = 'models.dev:nvidia';
  } else if (typeof openRouter?.context_length === 'number' && openRouter.context_length > 0) {
    contextWindow = openRouter.context_length;
    sources['context_window'] = 'openrouter';
  } else if (typeof mdOther?.limit?.context === 'number' && mdOther.limit.context > 0) {
    contextWindow = mdOther.limit.context;
    sources['context_window'] = `models.dev:${mdOther.provider}`;
  } else if (typeof llCtx === 'number' && llCtx > 0) {
    contextWindow = llCtx;
    sources['context_window'] = `litellm:${liteLlmMatch?.key ?? 'unknown'}`;
  } else if (cardCtx) {
    contextWindow = cardCtx;
    sources['context_window'] = 'ngc_model_card';
  }

  // max_tokens waterfall: ignore bogus values >= contextWindow (some registries echo the full context window)
  // and prefer OpenRouter's distinct max_completion_tokens over LiteLLM's often-echoed max_output_tokens.
  const outCandidates: Array<{ value: unknown; source: string }> = [
    { value: mdNvidia?.limit?.output, source: 'models.dev:nvidia' },
    { value: openRouter?.top_provider?.max_completion_tokens, source: 'openrouter' },
    { value: liteLlmMatch?.entry.max_output_tokens, source: `litellm:${liteLlmMatch?.key ?? 'unknown'}` },
    { value: mdOther?.limit?.output, source: `models.dev:${mdOther?.provider ?? 'other'}` },
  ];
  let maxTokens: number = DEFAULT_MAX_TOKENS;
  sources['max_tokens'] = 'default';
  for (const cand of outCandidates) {
    if (typeof cand.value !== 'number' || cand.value <= 0) continue;
    if (contextWindow && cand.value >= contextWindow) continue;
    maxTokens = cand.value;
    sources['max_tokens'] = cand.source;
    break;
  }

  // is_vision metadata hint (live 1x1 PNG probe overrides when definitive).
  // Any authoritative positive signal marks vision=true so stale text-only entries (like models.dev
  // missing image modality on inkling-2-mini) cannot shadow NGC/OpenRouter multimodal labels.
  let isVisionHint: boolean | null = null;
  const hasVlmNgcLabel = ngcLabels.some((lbl) =>
    ['vlm', 'image-to-text', 'image-text-to-text', 'vision language model', 'omni'].includes(lbl)
  );
  if (model.model_type?.toLowerCase() === 'vlm') {
    isVisionHint = true;
    sources['is_vision_hint'] = 'nvidia_v1_models';
  } else if (hasVlmNgcLabel) {
    isVisionHint = true;
    sources['is_vision_hint'] = 'ngc_labels';
  } else if (mdNvidia?.modalities?.input?.includes('image')) {
    isVisionHint = true;
    sources['is_vision_hint'] = 'models.dev:nvidia';
  } else if (openRouter?.architecture?.input_modalities?.includes('image')) {
    isVisionHint = true;
    sources['is_vision_hint'] = 'openrouter';
  } else if (liteLlmMatch?.entry.supports_vision === true) {
    isVisionHint = true;
    sources['is_vision_hint'] = 'litellm';
  } else if (mdOther?.modalities?.input?.includes('image')) {
    isVisionHint = true;
    sources['is_vision_hint'] = `models.dev:${mdOther.provider}`;
  } else if (mdNvidia?.modalities?.input || openRouter?.architecture?.input_modalities) {
    isVisionHint = false;
    sources['is_vision_hint'] = mdNvidia?.modalities?.input ? 'models.dev:nvidia' : 'openrouter';
  }

  const imgLimitHint = extractMaxImagesFromText(ngcModelCardMarkdown);
  if (imgLimitHint) sources['img_no_can_process'] = 'ngc_model_card';

  return {
    name,
    description,
    contextWindow,
    maxTokens,
    isVisionHint,
    imgLimitHint,
    sources,
  };
}

export function buildAiModelRow(params: {
  modelId: string;
  metadata: ResolvedMetadata;
  chatProbe: ChatProbeResult;
  isVision: boolean;
  imgLimit: number | null;
}): { row: AiModelInsertRow } | { missing: string[] } {
  const { modelId, metadata, chatProbe, isVision, imgLimit } = params;
  const missing: string[] = [];

  if (!metadata.name || metadata.name.trim().length === 0) missing.push('name');
  if (!metadata.description || metadata.description.trim().length === 0) missing.push('description');
  if (!metadata.contextWindow || metadata.contextWindow <= 0) missing.push('context_window');
  if (!metadata.maxTokens || metadata.maxTokens <= 0) missing.push('max_tokens');

  if (missing.length > 0) return { missing };

  const contextWindow = metadata.contextWindow as number;
  // ai.service.ts sends ai_models.max_tokens as the per-request output reservation, so cap it safely
  // (never reserve the entire context window — always keep >= 75% for prompts and conversation history).
  const ratioCap = Math.max(Math.min(1024, contextWindow), Math.floor(contextWindow * MAX_OUTPUT_CONTEXT_RATIO));
  const maxTokens = Math.min(metadata.maxTokens as number, DEFAULT_MAX_OUTPUT_TOKENS_CAP, ratioCap);

  return {
    row: {
      model_id: modelId,
      name: metadata.name.trim(),
      provider: 'nvidia',
      tier_required: 'free',
      is_vision: isVision,
      description: (metadata.description as string).trim(),
      max_tokens: maxTokens,
      context_window: contextWindow,
      in_maintenance: false,
      is_fast: chatProbe.latencyMs < FAST_LATENCY_THRESHOLD_MS,
      img_no_can_process: isVision ? (imgLimit ?? DEFAULT_NVIDIA_VISION_IMG_LIMIT) : 0,
      is_new: true,
      is_image: false,
      is_video: false,
    },
  };
}

export async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const runWorker = async () => {
    while (true) {
      const current = nextIndex++;
      if (current >= items.length) break;
      results[current] = await worker(items[current] as T, current);
    }
  };

  const workers = Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, () =>
    runWorker()
  );
  await Promise.all(workers);
  return results;
}

// ─── HTTP Client & External Registry Loaders ─────────────────────────

function createHttpClient(): AxiosInstance {
  // Disable keepAlive so intermediaries don't silently drop idle sockets during long 15-min cold starts
  return axios.create({
    httpAgent: new http.Agent({ keepAlive: false }),
    httpsAgent: new https.Agent({ keepAlive: false }),
    validateStatus: () => true, // handle HTTP errors explicitly without throwing
  });
}

async function fetchExternalRegistries(httpClient: AxiosInstance): Promise<ExternalRegistries> {
  const ngcByNormSlug = new Map<string, NgcEndpoint>();
  const modelsDevNvidiaByNorm = new Map<string, ModelsDevEntry>();
  const modelsDevOtherByNorm = new Map<string, ModelsDevEntry>();
  const openRouterByNorm = new Map<string, OpenRouterModel>();
  const liteLlmNormKeys = new Map<string, string>();
  let ngcEndpoints: NgcEndpoint[] = [];
  let liteLlm: Record<string, LiteLlmEntry> = {};

  const ngcQuery = encodeURIComponent(
    JSON.stringify({
      query: '',
      filters: [{ field: 'resourceType', value: 'ENDPOINT' }],
      page: 0,
      pageSize: 200,
    })
  );

  const [ngcRes, mdRes, orRes, llRes] = await Promise.allSettled([
    httpClient.get(`${NGC_ENDPOINTS_URL}?q=${ngcQuery}`, { timeout: DEFAULT_REGISTRY_TIMEOUT_MS }),
    httpClient.get(MODELS_DEV_URL, { timeout: DEFAULT_REGISTRY_TIMEOUT_MS }),
    httpClient.get(OPENROUTER_MODELS_URL, { timeout: DEFAULT_REGISTRY_TIMEOUT_MS }),
    httpClient.get(LITELLM_PRICES_URL, { timeout: DEFAULT_REGISTRY_TIMEOUT_MS }),
  ]);

  if (ngcRes.status === 'fulfilled' && ngcRes.value.status === 200) {
    const groups = Array.isArray(ngcRes.value.data?.results) ? ngcRes.value.data.results : [];
    const epGroup = groups.find((g: any) => g.groupValue === 'ENDPOINT');
    ngcEndpoints = (Array.isArray(epGroup?.resources) ? epGroup.resources : []).filter(
      (e: NgcEndpoint) => e.orgName === 'qc69jvmznzxy'
    );
    for (const ep of ngcEndpoints) {
      if (ep.name) ngcByNormSlug.set(normalizeSlug(ep.name), ep);
      if (ep.displayName) ngcByNormSlug.set(normalizeSlug(ep.displayName), ep);
    }
    console.log(`[Sync] Loaded ${ngcEndpoints.length} NGC public endpoints`);
  } else {
    console.warn('[Sync] Warning: failed to load NGC ENDPOINT catalog');
  }

  if (mdRes.status === 'fulfilled' && mdRes.value.status === 200 && mdRes.value.data) {
    const allProviders = mdRes.value.data as Record<string, { models?: Record<string, any> }>;
    for (const [provider, payload] of Object.entries(allProviders)) {
      const models = payload?.models;
      if (!models || typeof models !== 'object') continue;
      for (const [key, value] of Object.entries(models)) {
        const id = typeof value?.id === 'string' ? value.id : key;
        const slug = id.includes('/') ? (id.split('/').pop() ?? id) : id;
        const norm = normalizeSlug(slug);
        const entry: ModelsDevEntry = {
          provider,
          id,
          name: value?.name,
          description: value?.description,
          limit: value?.limit,
          modalities: value?.modalities,
        };
        if (provider === 'nvidia') {
          modelsDevNvidiaByNorm.set(norm, entry);
        } else if (!modelsDevOtherByNorm.has(norm)) {
          modelsDevOtherByNorm.set(norm, entry);
        }
      }
    }
    console.log(
      `[Sync] Loaded models.dev (${modelsDevNvidiaByNorm.size} nvidia, ${modelsDevOtherByNorm.size} other fallback slugs)`
    );
  } else {
    console.warn('[Sync] Warning: failed to load models.dev catalog');
  }

  if (orRes.status === 'fulfilled' && orRes.value.status === 200) {
    const list: OpenRouterModel[] = Array.isArray(orRes.value.data?.data) ? orRes.value.data.data : [];
    for (const item of list) {
      if (!item?.id) continue;
      const slug = item.id.includes('/') ? (item.id.split('/').pop() ?? item.id) : item.id;
      const norm = normalizeSlug(slug);
      if (!openRouterByNorm.has(norm)) {
        openRouterByNorm.set(norm, item);
      }
    }
    console.log(`[Sync] Loaded ${openRouterByNorm.size} OpenRouter model entries`);
  } else {
    console.warn('[Sync] Warning: failed to load OpenRouter catalog');
  }

  if (llRes.status === 'fulfilled' && llRes.value.status === 200 && llRes.value.data) {
    liteLlm = llRes.value.data as Record<string, LiteLlmEntry>;
    for (const key of Object.keys(liteLlm)) {
      const slug = key.includes('/') ? (key.split('/').pop() ?? key) : key;
      const norm = normalizeSlug(slug);
      if (key.startsWith('nvidia_nim/') || !liteLlmNormKeys.has(norm)) {
        liteLlmNormKeys.set(norm, key);
      }
    }
    console.log(`[Sync] Loaded ${Object.keys(liteLlm).length} LiteLLM entries`);
  } else {
    console.warn('[Sync] Warning: failed to load LiteLLM catalog');
  }

  return {
    ngcEndpoints,
    ngcByNormSlug,
    modelsDevNvidiaByNorm,
    modelsDevOtherByNorm,
    openRouterByNorm,
    liteLlm,
    liteLlmNormKeys,
  };
}

async function fetchNgcModelCard(
  httpClient: AxiosInstance,
  modelId: string
): Promise<string | null> {
  try {
    const res = await httpClient.get(`${NGC_MODEL_CARD_BASE}/${modelId}`, {
      timeout: 15_000,
    });
    if (res.status === 200 && typeof res.data?.model?.description === 'string') {
      return res.data.model.description;
    }
  } catch {
    // Non-fatal — third-party models often return 404 here
  }
  return null;
}

// ─── Live Capability Probes ──────────────────────────────────────────

async function postChatProbe(
  httpClient: AxiosInstance,
  apiKey: string,
  payload: Record<string, unknown>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<{ status: number; rawBody: string }> {
  const res = await httpClient.post(`${NVIDIA_BASE_URL}/chat/completions`, payload, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    timeout: timeoutMs,
    maxContentLength: 1024 * 1024,
    ...(signal ? { signal } : {}),
  });
  const rawBody = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '');
  return { status: res.status, rawBody };
}

async function probeChatCompletion(
  httpClient: AxiosInstance,
  apiKey: string,
  modelId: string,
  timeoutMs: number
): Promise<ChatProbeResult> {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const { status, rawBody } = await postChatProbe(
      httpClient,
      apiKey,
      { model: modelId, messages: [{ role: 'user', content: 'Hi' }], max_tokens: 1, stream: false },
      timeoutMs,
      controller.signal
    );
    const latencyMs = Date.now() - start;
    if (status === 200) return { ok: true, status: 200, latencyMs };
    return { ok: false, status, latencyMs, errorSnippet: redactSecrets(rawBody) || `HTTP ${status}` };
  } catch (err: any) {
    const latencyMs = Date.now() - start;
    const isTimeout = err?.code === 'ECONNABORTED' || err?.name === 'CanceledError' || err?.name === 'AbortError';
    return {
      ok: false,
      status: isTimeout ? 'TIMEOUT' : 'ERROR',
      latencyMs,
      errorSnippet: redactSecrets(isTimeout ? `Timed out after ${timeoutMs}ms` : String(err?.message ?? err)),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function probeVisionSupport(
  httpClient: AxiosInstance,
  apiKey: string,
  modelId: string,
  timeoutMs: number
): Promise<boolean | null> {
  try {
    const { status, rawBody } = await postChatProbe(
      httpClient,
      apiKey,
      {
        model: modelId,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'One word color?' },
              { type: 'image_url', image_url: { url: PNG_1X1_DATA_URL } },
            ],
          },
        ],
        max_tokens: 8,
        stream: false,
      },
      timeoutMs
    );
    if (status === 200) return true;
    const lower = rawBody.toLowerCase();
    if (
      status === 400 &&
      (lower.includes('multimodal processing is not enabled') ||
        lower.includes('does not support image') ||
        lower.includes('image_url is not supported') ||
        lower.includes('vision is not supported') ||
        lower.includes('expected a string'))
    ) {
      return false;
    }
    // 503 content safety screening or other transient errors -> inconclusive, fall back to metadata
    return null;
  } catch {
    return null;
  }
}

async function probeContextWindowHint(
  httpClient: AxiosInstance,
  apiKey: string,
  modelId: string,
  timeoutMs: number
): Promise<number | null> {
  try {
    const { status, rawBody } = await postChatProbe(
      httpClient,
      apiKey,
      { model: modelId, messages: [{ role: 'user', content: 'Hi' }], max_tokens: 99_999_999, stream: false },
      Math.min(timeoutMs, 30_000)
    );
    if (status === 400) return extractMaxTokensFromError(rawBody);
  } catch {
    // Non-fatal fallback
  }
  return null;
}

async function probeMaxImagesLimit(
  httpClient: AxiosInstance,
  apiKey: string,
  modelId: string,
  timeoutMs: number
): Promise<number | null> {
  try {
    const content: unknown[] = [
      { type: 'text', text: 'Count images.' },
      ...Array.from({ length: 5 }, () => ({ type: 'image_url', image_url: { url: PNG_1X1_DATA_URL } })),
    ];
    const { status, rawBody } = await postChatProbe(
      httpClient,
      apiKey,
      { model: modelId, messages: [{ role: 'user', content }], max_tokens: 8, stream: false },
      Math.min(timeoutMs, 60_000)
    );
    if (status === 200) return 5;
    if (status === 400) return extractMaxImagesFromError(rawBody);
  } catch {
    // Fall back to default 1
  }
  return null;
}

// ─── GitHub Summary Writer ───────────────────────────────────────────

function sanitizeMdCell(value: string, maxLen = 140): string {
  return value.replace(/[\r\n|`<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function formatMarkdownSummary(report: SyncReport): string {
  const lines: string[] = [];
  lines.push(`## NVIDIA Model Auto-Sync (${report.dry_run ? 'DRY RUN' : 'LIVE'})`);
  lines.push('');
  lines.push(`- **Status:** \`${report.status}\``);
  lines.push(`- **Trigger:** \`${report.trigger_source}\``);
  lines.push(`- **Duration:** ${(report.duration_ms / 1000).toFixed(1)}s`);
  lines.push(
    `- **Counts:** ${report.total_provider_models} live NVIDIA | ${report.existing_db_models} already in DB | ${report.missing_candidates} missing candidates | **${report.added_models.length} ${report.dry_run ? 'would add' : 'added'}** | ${report.skipped_models.length} skipped`
  );

  if (report.error_message) {
    lines.push('');
    lines.push(`> **Error:** ${sanitizeMdCell(report.error_message, 280)}`);
  }

  if (report.added_models.length > 0) {
    lines.push('');
    lines.push(`### ${report.dry_run ? 'Would Add (Free Tier, New)' : 'Added (Free Tier, New)'}`);
    lines.push('| Model ID | Name | Context | Max Tokens | Vision | Max Imgs | Fast |');
    lines.push('| :--- | :--- | ---: | ---: | :---: | ---: | :---: |');
    for (const m of report.added_models) {
      lines.push(
        `| \`${sanitizeMdCell(m.model_id, 100)}\` | ${sanitizeMdCell(m.name, 80)} | ${m.context_window} | ${m.max_tokens} | ${m.is_vision ? 'Yes' : 'No'} | ${m.img_no_can_process} | ${m.is_fast ? 'Yes' : 'No'} |`
      );
    }
  }

  if (report.skipped_models.length > 0) {
    lines.push('');
    lines.push('### Skipped Models');
    lines.push('| Model ID | Category | Status | Reason |');
    lines.push('| :--- | :--- | :---: | :--- |');
    for (const s of report.skipped_models) {
      lines.push(
        `| \`${sanitizeMdCell(s.model_id, 100)}\` | \`${s.category}\` | ${s.status ?? '-'} | ${sanitizeMdCell(s.reason, 140)} |`
      );
    }
  }

  lines.push('');
  return lines.join('\n');
}

function appendGitHubStepSummary(markdown: string): void {
  const summaryPath = process.env['GITHUB_STEP_SUMMARY'];
  if (!summaryPath) return;
  try {
    fs.appendFileSync(summaryPath, `${markdown}\n`, 'utf8');
  } catch (err: any) {
    console.warn('[Sync] Failed to write GITHUB_STEP_SUMMARY:', redactSecrets(String(err?.message ?? err)));
  }
}

// ─── Main Orchestrator ───────────────────────────────────────────────

function parsePositiveInt(envVal: string | undefined, fallback: number): number {
  if (!envVal) return fallback;
  const n = Number.parseInt(envVal, 10);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export async function runSync(): Promise<SyncReport> {
  const startTime = Date.now();
  const runAt = new Date().toISOString();

  const dryRun = process.env['DRY_RUN'] === 'true';
  const skipLogWrite = process.env['SKIP_LOG_WRITE'] === 'true';
  const rawTrigger = process.env['TRIGGER_SOURCE'];
  const triggerSource: SyncReport['trigger_source'] =
    rawTrigger === 'github_actions' || rawTrigger === 'manual' || rawTrigger === 'local'
      ? rawTrigger
      : process.env['GITHUB_ACTIONS'] === 'true'
        ? 'github_actions'
        : 'local';

  const chatProbeTimeoutMs = parsePositiveInt(
    process.env['CHAT_PROBE_TIMEOUT_MS'],
    DEFAULT_CHAT_PROBE_TIMEOUT_MS
  );
  const capabilityProbeTimeoutMs = parsePositiveInt(
    process.env['CAPABILITY_PROBE_TIMEOUT_MS'],
    DEFAULT_CAPABILITY_PROBE_TIMEOUT_MS
  );
  const probeConcurrency = parsePositiveInt(
    process.env['PROBE_CONCURRENCY'],
    DEFAULT_PROBE_CONCURRENCY
  );
  const maxInsertsPerRun = parsePositiveInt(
    process.env['MAX_INSERTS_PER_RUN'],
    DEFAULT_MAX_INSERTS_PER_RUN
  );

  const report: SyncReport = {
    run_at: runAt,
    trigger_source: triggerSource,
    dry_run: dryRun,
    status: 'success',
    total_provider_models: 0,
    existing_db_models: 0,
    missing_candidates: 0,
    added_models: [],
    skipped_models: [],
    duration_ms: 0,
    error_message: null,
  };

  const apiKey = process.env['NVIDIA_API_KEY']?.trim();
  const supabaseUrl = process.env['SUPABASE_URL']?.trim();
  const supabaseServiceKey = process.env['SUPABASE_SERVICE_ROLE_KEY']?.trim();

  if (!apiKey || !supabaseUrl || !supabaseServiceKey) {
    report.status = 'failed';
    report.error_message = 'Missing required env vars: NVIDIA_API_KEY, SUPABASE_URL, or SUPABASE_SERVICE_ROLE_KEY';
    report.duration_ms = Date.now() - startTime;
    return report;
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    realtime: { transport: ws as any },
  });
  const httpClient = createHttpClient();

  try {
    console.log(
      `[Sync] Starting NVIDIA model sync | dry_run=${dryRun} | trigger=${triggerSource} | chat_timeout=${chatProbeTimeoutMs / 1000}s | concurrency=${probeConcurrency}`
    );

    // Step 1: Fetch active models from NVIDIA /v1/models
    const v1Res = await httpClient.get(`${NVIDIA_BASE_URL}/models`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      timeout: DEFAULT_REGISTRY_TIMEOUT_MS,
    });
    if (v1Res.status !== 200 || !Array.isArray(v1Res.data?.data)) {
      throw new Error(`NVIDIA /v1/models returned HTTP ${v1Res.status}`);
    }
    const nvidiaModels: NvidiaV1Model[] = v1Res.data.data;
    report.total_provider_models = nvidiaModels.length;

    // Step 2: Fetch existing model_id set from Supabase (insert-only diff)
    const { data: existingRows, error: fetchErr } = await supabase
      .from('ai_models')
      .select('model_id');
    if (fetchErr) throw new Error(`Supabase ai_models read failed: ${fetchErr.message}`);

    const existingIds = new Set((existingRows ?? []).map((r: { model_id: string }) => r.model_id));
    report.existing_db_models = existingIds.size;

    const missingModels = nvidiaModels.filter((m) => m?.id && !existingIds.has(m.id));
    report.missing_candidates = missingModels.length;
    console.log(
      `[Sync] NVIDIA live=${nvidiaModels.length} | DB existing=${existingIds.size} | Missing candidates=${missingModels.length}`
    );

    if (missingModels.length === 0) {
      report.status = 'success';
      report.duration_ms = Date.now() - startTime;
      return report;
    }

    // Step 3: Load external metadata registries once per run
    const registries = await fetchExternalRegistries(httpClient);

    // Step 4: Filter to chat/VLM candidates only
    const chatCandidates: NvidiaV1Model[] = [];
    for (const model of missingModels) {
      const slug = model.id.includes('/') ? (model.id.split('/').pop() ?? model.id) : model.id;
      const ngc = registries.ngcByNormSlug.get(normalizeSlug(slug));
      const check = classifyChatCandidate(model, ngc);
      if (!check.isChat) {
        report.skipped_models.push({
          model_id: model.id,
          category: 'non_chat',
          reason: check.reason,
        });
      } else {
        chatCandidates.push(model);
      }
    }
    console.log(
      `[Sync] Chat candidates after filtering: ${chatCandidates.length} (skipped non-chat: ${report.skipped_models.length})`
    );

    // Step 5: Probe & enrich each chat candidate in parallel
    const probeOutcomes = await runWithConcurrency(chatCandidates, probeConcurrency, async (model) => {
      console.log(`[Sync] Probing ${model.id} (timeout ${chatProbeTimeoutMs / 1000}s)...`);
      const chatProbe = await probeChatCompletion(httpClient, apiKey, model.id, chatProbeTimeoutMs);
      if (!chatProbe.ok) {
        return {
          kind: 'failed_probe' as const,
          skipped: {
            model_id: model.id,
            category: 'failed_probe' as const,
            status: chatProbe.status,
            latency_ms: chatProbe.latencyMs,
            reason: chatProbe.errorSnippet ?? `HTTP ${chatProbe.status}`,
          },
        };
      }

      // Fetch NGC model card only if metadata might be incomplete or vision image count is needed
      const cardMarkdown = await fetchNgcModelCard(httpClient, model.id);
      const metadata = resolveModelMetadata(model, registries, cardMarkdown);

      // If context_window is still missing, try oversized max_tokens validation probe
      if (!metadata.contextWindow) {
        const hintedCtx = await probeContextWindowHint(httpClient, apiKey, model.id, capabilityProbeTimeoutMs);
        if (hintedCtx) {
          metadata.contextWindow = hintedCtx;
          metadata.sources['context_window'] = 'max_tokens_probe';
        }
      }

      // Live vision probe (falls back to metadata if inconclusive like 503 safety screener)
      const visionProbe = await probeVisionSupport(httpClient, apiKey, model.id, capabilityProbeTimeoutMs);
      const isVision = visionProbe ?? metadata.isVisionHint ?? false;

      // Determine img_no_can_process (default 1 for NVIDIA vision models, 0 for text-only)
      let imgLimit: number | null = null;
      if (isVision) {
        if (metadata.imgLimitHint) {
          imgLimit = metadata.imgLimitHint;
        } else if (visionProbe === true) {
          imgLimit = await probeMaxImagesLimit(httpClient, apiKey, model.id, capabilityProbeTimeoutMs);
        }
        if (!imgLimit) imgLimit = DEFAULT_NVIDIA_VISION_IMG_LIMIT;
      }

      const built = buildAiModelRow({ modelId: model.id, metadata, chatProbe, isVision, imgLimit });
      if ('missing' in built) {
        return {
          kind: 'incomplete_metadata' as const,
          skipped: {
            model_id: model.id,
            category: 'incomplete_metadata' as const,
            status: 200,
            latency_ms: chatProbe.latencyMs,
            reason: `Missing required fields: ${built.missing.join(', ')}`,
          },
        };
      }

      console.log(
        `[Sync] Verified ${model.id} (${chatProbe.latencyMs}ms) | ctx=${built.row.context_window} | max=${built.row.max_tokens} | vision=${built.row.is_vision} | imgs=${built.row.img_no_can_process}`
      );
      return { kind: 'ready' as const, row: built.row };
    });

    const readyRows: AiModelInsertRow[] = [];
    for (const outcome of probeOutcomes) {
      if (outcome.kind === 'ready') {
        readyRows.push(outcome.row);
      } else {
        report.skipped_models.push(outcome.skipped);
      }
    }

    // Circuit breaker: cap maximum inserts per single weekly run
    let rowsToInsert = readyRows;
    if (readyRows.length > maxInsertsPerRun) {
      console.warn(
        `[Sync] Circuit breaker triggered: ${readyRows.length} ready exceeds cap ${maxInsertsPerRun}`
      );
      rowsToInsert = readyRows.slice(0, maxInsertsPerRun);
      for (const overflow of readyRows.slice(maxInsertsPerRun)) {
        report.skipped_models.push({
          model_id: overflow.model_id,
          category: 'circuit_breaker',
          reason: `Exceeded MAX_INSERTS_PER_RUN=${maxInsertsPerRun}; will retry next run`,
        });
      }
    }

    // Step 6: Atomic insert-only write to Supabase (never updates/deletes existing rows)
    if (rowsToInsert.length > 0 && !dryRun) {
      const { data: inserted, error: insertErr } = await supabase
        .from('ai_models')
        .upsert(rowsToInsert, { onConflict: 'model_id', ignoreDuplicates: true })
        .select('model_id');

      if (insertErr) {
        throw new Error(`Supabase ai_models insert failed: ${insertErr.message}`);
      }
      const insertedSet = new Set((inserted ?? []).map((r: { model_id: string }) => r.model_id));
      report.added_models = rowsToInsert.filter((r) => insertedSet.has(r.model_id));
    } else {
      report.added_models = rowsToInsert;
    }

    const hadFailures = report.skipped_models.some(
      (s) => s.category === 'failed_probe' || s.category === 'incomplete_metadata' || s.category === 'circuit_breaker'
    );
    report.status = hadFailures ? 'partial' : 'success';
  } catch (err: any) {
    report.status = 'failed';
    report.error_message = redactSecrets(String(err?.message ?? err));
    console.error(`[Sync] Fatal error: ${report.error_message}`);
  } finally {
    report.duration_ms = Date.now() - startTime;

    // Write 1 audit row to public.model_sync_logs
    if (!skipLogWrite) {
      try {
        const logPayload = {
          run_at: report.run_at,
          trigger_source: report.trigger_source,
          dry_run: report.dry_run,
          status: report.status,
          total_provider_models: report.total_provider_models,
          existing_db_models: report.existing_db_models,
          missing_candidates: report.missing_candidates,
          added_count: report.added_models.length,
          skipped_non_chat_count: report.skipped_models.filter((s) => s.category === 'non_chat').length,
          skipped_failed_probe_count: report.skipped_models.filter((s) => s.category === 'failed_probe').length,
          skipped_incomplete_count: report.skipped_models.filter((s) => s.category === 'incomplete_metadata').length,
          duration_ms: report.duration_ms,
          added_models: report.added_models,
          skipped_models: report.skipped_models,
          error_message: report.error_message,
        };
        const { error: logErr } = await supabase.from('model_sync_logs').insert(logPayload);
        if (logErr) {
          console.error('[Sync] Failed to write model_sync_logs:', redactSecrets(logErr.message));
        } else {
          console.log('[Sync] Logged run summary to public.model_sync_logs');
        }
      } catch (logCatch: any) {
        console.error('[Sync] Unexpected error writing model_sync_logs:', redactSecrets(String(logCatch?.message ?? logCatch)));
      }
    }

    const md = formatMarkdownSummary(report);
    console.log('\n' + md);
    appendGitHubStepSummary(md);
  }

  return report;
}

if (require.main === module) {
  dotenv.config({ path: path.resolve(__dirname, '../../.env') });
  runSync()
    .then((report) => {
      process.exit(report.status === 'failed' ? 1 : 0);
    })
    .catch((err) => {
      console.error('[Sync] Unhandled failure:', redactSecrets(String(err?.message ?? err)));
      process.exit(1);
    });
}
