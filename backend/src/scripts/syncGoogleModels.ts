import axios from 'axios';
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import ws from 'ws';

// ─── Constants ───────────────────────────────────────────────────────

export const GEMINI_MODELS_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
export const DEFAULT_REQUEST_TIMEOUT_MS = 60 * 1000;
export const DEFAULT_MAX_INSERTS_PER_RUN = 50;
export const DEFAULT_MAX_OUTPUT_TOKENS_CAP = 65536; // Safe per-request output reservation cap for Google models
export const MAX_OUTPUT_CONTEXT_RATIO = 0.25; // Never reserve more than 25% of inputTokenLimit
export const DEFAULT_GOOGLE_CHAT_MAX_IMAGES = 10;

// Known Google model IDs still returned by v1beta/models that are unavailable to new users / deprecated
const DEPRECATED_OR_UNAVAILABLE_IDS = new Map<string, string>([
  ['gemini-4-argon', 'Unavailable to new users (API returns 404; replaced by gemini-4-carbon)'],
]);

// Known alias mappings where a non-matching slug duplicates a canonical model ID
const EXPLICIT_ALIAS_TARGETS = new Map<string, string>([
  ['nano-banana-pro-preview', 'gemini-3-pro-image'],
  ['gemini-helium', 'gemini-4-helium'],
]);

// ─── Types ───────────────────────────────────────────────────────────

export interface GoogleRawModel {
  name?: string;
  version?: string;
  displayName?: string;
  description?: string;
  inputTokenLimit?: number;
  outputTokenLimit?: number;
  supportedGenerationMethods?: string[];
  thinking?: boolean;
  temperature?: number;
  maxTemperature?: number;
  topP?: number;
  topK?: number;
}

export type AddBucket = 'chat' | 'image_gen' | 'video_gen';

export type SkipCategory =
  | 'embedding'
  | 'live_realtime'
  | 'audio_tts_stt'
  | 'music_gen'
  | 'specialized_agent'
  | 'duplicate_alias'
  | 'deprecated_unavailable'
  | 'unsupported_method'
  | 'incomplete_metadata'
  | 'circuit_breaker';

export interface GoogleAiModelInsertRow {
  model_id: string;
  name: string;
  provider: 'google';
  tier_required: 'free' | 'starter';
  is_vision: boolean;
  description: string;
  max_tokens: number;
  context_window: number;
  in_maintenance: false;
  is_fast: boolean;
  img_no_can_process: number | null;
  is_new: true;
  is_image: boolean;
  is_video: boolean;
}

export interface AddedGoogleModelDetail extends GoogleAiModelInsertRow {
  bucket: AddBucket;
  raw_input_limit: number;
  raw_output_limit: number;
  thinking: boolean;
  methods: string[];
}

export interface SkippedGoogleModelRecord {
  model_id: string;
  display_name: string;
  category: SkipCategory;
  reason: string;
  methods: string[];
}

export interface GoogleSyncReport {
  provider: 'google';
  run_at: string;
  trigger_source: 'github_actions' | 'manual' | 'local';
  dry_run: boolean;
  status: 'success' | 'partial' | 'failed';
  total_google_models: number;
  existing_db_models: number;
  already_in_db_ids: string[];
  missing_candidates: number;
  added_models: AddedGoogleModelDetail[];
  skipped_models: SkippedGoogleModelRecord[];
  duration_ms: number;
  error_message: string | null;
}

// ─── Pure Helpers ────────────────────────────────────────────────────

export function redactSecrets(input: string): string {
  return input
    .replace(/AIza[A-Za-z0-9_-]{16,}/g, 'AIza[REDACTED]')
    .replace(/sb_secret_[A-Za-z0-9_-]{8,}/g, 'sb_secret_[REDACTED]')
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[JWT_REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

export function sanitizeMdCell(value: string, maxLen = 160): string {
  return value.replace(/[\r\n|`<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function stripModelPrefix(name: string | undefined): string {
  return (name ?? '').trim().replace(/^models\//, '');
}

export function cleanDescription(raw: string | null | undefined, maxLen = 300): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (cleaned.length < 5) return null;
  if (cleaned.length <= maxLen) return cleaned;
  const sliced = cleaned.slice(0, maxLen - 3);
  const lastSpace = sliced.lastIndexOf(' ');
  const cut = lastSpace > maxLen * 0.6 ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.replace(/[.,;:\s]+$/, '')}...`;
}

export function computeSafeMaxTokens(inputLimit: number, outputLimit: number): number {
  const rawOut = outputLimit > 0 ? outputLimit : 4096;
  const ratioCap = Math.max(Math.min(1024, inputLimit), Math.floor(inputLimit * MAX_OUTPUT_CONTEXT_RATIO));
  return Math.min(rawOut, DEFAULT_MAX_OUTPUT_TOKENS_CAP, ratioCap);
}

export type ClassificationResult =
  | { kind: 'add'; bucket: AddBucket }
  | { kind: 'skip'; category: SkipCategory; reason: string };

export function classifyGoogleModel(
  raw: GoogleRawModel,
  allCatalogIds: Set<string>,
  existingDbIds: Set<string>
): ClassificationResult {
  const id = stripModelPrefix(raw.name);
  const lower = id.toLowerCase();
  const methods = (raw.supportedGenerationMethods ?? []).map((m) => m.trim());

  // 1. Known deprecated or unavailable model IDs
  const depReason = DEPRECATED_OR_UNAVAILABLE_IDS.get(lower);
  if (depReason) {
    return { kind: 'skip', category: 'deprecated_unavailable', reason: depReason };
  }

  // 2. Hard non-chat API method families (check BEFORE alias checks for clarity in reports)
  if (methods.includes('embedContent') || lower.includes('embedding')) {
    return { kind: 'skip', category: 'embedding', reason: `Embedding model (methods: ${methods.join(', ') || 'none'})` };
  }
  if (
    methods.includes('bidiGenerateContent') ||
    methods.length === 0 ||
    lower.includes('native-audio') ||
    /-live(?:-|$)/.test(lower) ||
    lower === 'genie-4'
  ) {
    return {
      kind: 'skip',
      category: 'live_realtime',
      reason: methods.length === 0
        ? 'No standard generateContent method (realtime/world model)'
        : `Live/bidirectional streaming model (methods: ${methods.join(', ')})`,
    };
  }
  if (/-tts(?:-|$)/.test(lower) || lower.includes('transcribe')) {
    return {
      kind: 'skip',
      category: 'audio_tts_stt',
      reason: lower.includes('tts') ? 'Text-to-Speech (TTS) audio model' : 'Speech-to-Text (transcription) model',
    };
  }
  if (lower.startsWith('lyria-')) {
    return { kind: 'skip', category: 'music_gen', reason: 'Lyria music generation model' };
  }
  if (
    lower.includes('robotics') ||
    lower.includes('computer-use') ||
    lower.startsWith('antigravity-') ||
    lower.startsWith('deep-research-') ||
    lower.includes('decision') ||
    lower === 'aqa' ||
    methods.includes('createDecision') ||
    methods.includes('generateAnswer')
  ) {
    return {
      kind: 'skip',
      category: 'specialized_agent',
      reason: `Specialized/agent/decision model (methods: ${methods.join(', ')})`,
    };
  }

  // 3. Require generateContent for all insertable Gemini/Gemma chat, image, and Omni video models
  if (!methods.includes('generateContent')) {
    return {
      kind: 'skip',
      category: 'unsupported_method',
      reason: `Missing generateContent method (methods: ${methods.join(', ') || 'none'})`,
    };
  }

  // 4. Duplicate aliases, rolling -latest pointers, -customtools, and -preview clones with stable siblings
  if (lower.endsWith('-latest')) {
    return { kind: 'skip', category: 'duplicate_alias', reason: 'Rolling -latest alias (skipped to avoid shifting targets)' };
  }
  if (lower.endsWith('-customtools')) {
    return { kind: 'skip', category: 'duplicate_alias', reason: 'Custom-tools variant of existing base model' };
  }
  const explicitTarget = EXPLICIT_ALIAS_TARGETS.get(lower);
  if (explicitTarget && (allCatalogIds.has(explicitTarget) || existingDbIds.has(explicitTarget))) {
    return { kind: 'skip', category: 'duplicate_alias', reason: `Alias/preview of canonical model ${explicitTarget}` };
  }
  if (lower.endsWith('-preview')) {
    const stableId = id.slice(0, -'-preview'.length);
    if (allCatalogIds.has(stableId) || existingDbIds.has(stableId)) {
      return { kind: 'skip', category: 'duplicate_alias', reason: `Preview clone of stable model ${stableId}` };
    }
  }

  // 5. Bucket into video_gen (starter), image_gen (free), or chat (free)
  if (lower.startsWith('gemini-omni-')) {
    return { kind: 'add', bucket: 'video_gen' };
  }
  if (/-image(?:-|$)/.test(lower) || lower.includes('nano-banana')) {
    return { kind: 'add', bucket: 'image_gen' };
  }
  if (lower.startsWith('gemini-') || lower.startsWith('gemma-')) {
    return { kind: 'add', bucket: 'chat' };
  }

  return {
    kind: 'skip',
    category: 'unsupported_method',
    reason: `Unrecognized Google model family (${id})`,
  };
}

export function buildGoogleModelRow(
  raw: GoogleRawModel,
  bucket: AddBucket
): { detail: AddedGoogleModelDetail } | { missing: string[] } {
  const id = stripModelPrefix(raw.name);
  const lower = id.toLowerCase();
  const displayName = raw.displayName?.trim() || id;
  const description = cleanDescription(raw.description);
  const rawInput = typeof raw.inputTokenLimit === 'number' ? raw.inputTokenLimit : 0;
  const rawOutput = typeof raw.outputTokenLimit === 'number' ? raw.outputTokenLimit : 0;
  const methods = (raw.supportedGenerationMethods ?? []).map((m) => m.trim());
  const thinking = Boolean(raw.thinking);

  const missing: string[] = [];
  if (!id) missing.push('model_id');
  if (!displayName) missing.push('name');
  if (!description) missing.push('description');
  if (bucket === 'chat' && rawInput <= 0) missing.push('inputTokenLimit');
  if (missing.length > 0) return { missing };

  if (bucket === 'video_gen') {
    const isFast = /(fast|lite|flash)/i.test(lower);
    return {
      detail: {
        model_id: id,
        name: displayName,
        provider: 'google',
        tier_required: 'starter',
        is_vision: false,
        description: description as string,
        max_tokens: 0,
        context_window: 0,
        in_maintenance: false,
        is_fast: isFast,
        img_no_can_process: null,
        is_new: true,
        is_image: false,
        is_video: true,
        bucket,
        raw_input_limit: rawInput,
        raw_output_limit: rawOutput,
        thinking,
        methods,
      },
    };
  }

  if (bucket === 'image_gen') {
    const isFast = /(flash|lite|2\.1)/i.test(lower) && !/\bpro\b/i.test(lower);
    return {
      detail: {
        model_id: id,
        name: displayName,
        provider: 'google',
        tier_required: 'free',
        is_vision: false,
        description: description as string,
        max_tokens: 0,
        context_window: 0,
        in_maintenance: false,
        is_fast: isFast,
        img_no_can_process: null,
        is_new: true,
        is_image: true,
        is_video: false,
        bucket,
        raw_input_limit: rawInput,
        raw_output_limit: rawOutput,
        thinking,
        methods,
      },
    };
  }

  // Chat / Multimodal model (free tier)
  const maxTokens = computeSafeMaxTokens(rawInput, rawOutput);
  const isFast = /(flash|lite|gemma|hydrogen)/i.test(lower) && !/\bpro\b/i.test(lower);
  return {
    detail: {
      model_id: id,
      name: displayName,
      provider: 'google',
      tier_required: 'free',
      is_vision: true,
      description: description as string,
      max_tokens: maxTokens,
      context_window: rawInput,
      in_maintenance: false,
      is_fast: isFast,
      img_no_can_process: DEFAULT_GOOGLE_CHAT_MAX_IMAGES,
      is_new: true,
      is_image: false,
      is_video: false,
      bucket,
      raw_input_limit: rawInput,
      raw_output_limit: rawOutput,
      thinking,
      methods,
    },
  };
}

function stripDetailFields(d: AddedGoogleModelDetail): GoogleAiModelInsertRow {
  return {
    model_id: d.model_id,
    name: d.name,
    provider: d.provider,
    tier_required: d.tier_required,
    is_vision: d.is_vision,
    description: d.description,
    max_tokens: d.max_tokens,
    context_window: d.context_window,
    in_maintenance: d.in_maintenance,
    is_fast: d.is_fast,
    img_no_can_process: d.img_no_can_process,
    is_new: d.is_new,
    is_image: d.is_image,
    is_video: d.is_video,
  };
}

// ─── Segregated Markdown Report ──────────────────────────────────────

const SKIP_SECTION_ORDER: Array<{ category: SkipCategory; title: string }> = [
  { category: 'duplicate_alias', title: 'Skipped — Duplicate Aliases / Previews / Custom-Tools' },
  { category: 'deprecated_unavailable', title: 'Skipped — Deprecated / Unavailable Models' },
  { category: 'embedding', title: 'Excluded — Embedding Models' },
  { category: 'live_realtime', title: 'Excluded — Live / Realtime / Audio Stream & World Models' },
  { category: 'audio_tts_stt', title: 'Excluded — Audio TTS & Speech-to-Text (Transcribe)' },
  { category: 'music_gen', title: 'Excluded — Music Generation (Lyria)' },
  { category: 'specialized_agent', title: 'Excluded — Specialized / Agent / Robotics / Decision / AQA' },
  { category: 'unsupported_method', title: 'Excluded — Unsupported Methods / Unrecognized Family' },
  { category: 'incomplete_metadata', title: 'Skipped — Incomplete Metadata' },
  { category: 'circuit_breaker', title: 'Skipped — Circuit Breaker Overflow (Retry Next Week)' },
];

export function formatDetailedMarkdownReport(report: GoogleSyncReport): string {
  const addedChat = report.added_models.filter((m) => m.bucket === 'chat');
  const addedImage = report.added_models.filter((m) => m.bucket === 'image_gen');
  const addedVideo = report.added_models.filter((m) => m.bucket === 'video_gen');
  const actionVerb = report.dry_run ? 'Would Add' : 'Added';

  const lines: string[] = [];
  lines.push(`## Google Model Auto-Sync (${report.dry_run ? 'DRY RUN — Preview Only' : 'LIVE — Insert Only'})`);
  lines.push('');
  lines.push('### Run Summary');
  lines.push('| Metric | Value |');
  lines.push('| :--- | :--- |');
  lines.push(`| Status | \`${report.status}\` |`);
  lines.push(`| Provider | \`google\` |`);
  lines.push(`| Trigger | \`${report.trigger_source}\` |`);
  lines.push(`| Mode | \`${report.dry_run ? 'dry_run (no DB writes to ai_models)' : 'live (insert-only, no updates/deletes)'}\` |`);
  lines.push(`| Run At (UTC) | \`${report.run_at}\` |`);
  lines.push(`| Duration | ${(report.duration_ms / 1000).toFixed(2)}s |`);
  lines.push(`| Total Google Models Fetched (\`v1beta/models\`) | **${report.total_google_models}** |`);
  lines.push(`| Already in Supabase \`ai_models\` | **${report.existing_db_models}** |`);
  lines.push(`| New Candidates Evaluated | **${report.missing_candidates}** |`);
  lines.push(`| ${actionVerb} — Chat / Multimodal (\`free\`, \`is_new=true\`) | **${addedChat.length}** |`);
  lines.push(`| ${actionVerb} — Image Generation (\`free\`, \`is_new=true\`) | **${addedImage.length}** |`);
  lines.push(`| ${actionVerb} — Video Generation (\`starter\`, \`is_new=true\`) | **${addedVideo.length}** |`);
  lines.push(`| **Total ${actionVerb}** | **${report.added_models.length}** |`);
  lines.push(`| Total Skipped / Excluded | **${report.skipped_models.length}** |`);

  if (report.error_message) {
    lines.push('');
    lines.push(`> **Error:** ${sanitizeMdCell(report.error_message, 280)}`);
  }

  // Segregated Added Tables
  lines.push('');
  lines.push(`### ${actionVerb} — Chat / Multimodal Models (\`tier_required = free\`, ${addedChat.length})`);
  if (addedChat.length === 0) {
    lines.push('_None._');
  } else {
    lines.push('| Model ID | Name | Context | Max Tokens (API → Saved) | Thinking | Vision | Max Imgs | Fast | Description |');
    lines.push('| :--- | :--- | ---: | :--- | :---: | :---: | ---: | :---: | :--- |');
    for (const m of addedChat) {
      lines.push(
        `| \`${sanitizeMdCell(m.model_id, 60)}\` | ${sanitizeMdCell(m.name, 50)} | ${m.context_window} | ${m.raw_output_limit} → **${m.max_tokens}** | ${m.thinking ? 'Yes' : 'No'} | ${m.is_vision ? 'Yes' : 'No'} | ${m.img_no_can_process ?? '-'} | ${m.is_fast ? 'Yes' : 'No'} | ${sanitizeMdCell(m.description, 120)} |`
      );
    }
  }

  lines.push('');
  lines.push(`### ${actionVerb} — Image Generation Models (\`tier_required = free\`, ${addedImage.length})`);
  if (addedImage.length === 0) {
    lines.push('_None._');
  } else {
    lines.push('| Model ID | Name | API In / Out Limits | Fast | Description |');
    lines.push('| :--- | :--- | :--- | :---: | :--- |');
    for (const m of addedImage) {
      lines.push(
        `| \`${sanitizeMdCell(m.model_id, 60)}\` | ${sanitizeMdCell(m.name, 50)} | ${m.raw_input_limit} / ${m.raw_output_limit} | ${m.is_fast ? 'Yes' : 'No'} | ${sanitizeMdCell(m.description, 140)} |`
      );
    }
  }

  lines.push('');
  lines.push(`### ${actionVerb} — Video Generation Models (\`tier_required = starter\`, ${addedVideo.length})`);
  if (addedVideo.length === 0) {
    lines.push('_None._');
  } else {
    lines.push('| Model ID | Name | API In / Out Limits | Fast | Description |');
    lines.push('| :--- | :--- | :--- | :---: | :--- |');
    for (const m of addedVideo) {
      lines.push(
        `| \`${sanitizeMdCell(m.model_id, 60)}\` | ${sanitizeMdCell(m.name, 50)} | ${m.raw_input_limit} / ${m.raw_output_limit} | ${m.is_fast ? 'Yes' : 'No'} | ${sanitizeMdCell(m.description, 140)} |`
      );
    }
  }

  // Segregated Skip Breakdown Counts Table
  lines.push('');
  lines.push('### Skip / Exclusion Breakdown');
  lines.push('| Category | Count |');
  lines.push('| :--- | ---: |');
  for (const sec of SKIP_SECTION_ORDER) {
    const cnt = report.skipped_models.filter((s) => s.category === sec.category).length;
    if (cnt > 0) lines.push(`| ${sec.title} | ${cnt} |`);
  }
  if (report.skipped_models.length === 0) {
    lines.push('| _None_ | 0 |');
  }

  // Individual Segregated Skip Tables
  for (const sec of SKIP_SECTION_ORDER) {
    const items = report.skipped_models.filter((s) => s.category === sec.category);
    if (items.length === 0) continue;
    lines.push('');
    lines.push(`### ${sec.title} (${items.length})`);
    lines.push('| Model ID | Display Name | Methods | Reason |');
    lines.push('| :--- | :--- | :--- | :--- |');
    for (const s of items) {
      const methStr = s.methods.length > 0 ? s.methods.join(', ') : 'none';
      lines.push(
        `| \`${sanitizeMdCell(s.model_id, 60)}\` | ${sanitizeMdCell(s.display_name, 50)} | ${sanitizeMdCell(methStr, 60)} | ${sanitizeMdCell(s.reason, 160)} |`
      );
    }
  }

  // Collapsible list of models already in DB
  if (report.already_in_db_ids.length > 0) {
    lines.push('');
    lines.push(`<details><summary>Already in DB — Untouched (${report.already_in_db_ids.length})</summary>`);
    lines.push('');
    for (const id of [...report.already_in_db_ids].sort()) {
      lines.push(`- \`${sanitizeMdCell(id, 80)}\``);
    }
    lines.push('');
    lines.push('</details>');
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
    console.warn('[GoogleSync] Failed to write GITHUB_STEP_SUMMARY:', redactSecrets(String(err?.message ?? err)));
  }
}

// ─── Main Orchestrator ───────────────────────────────────────────────

function parsePositiveInt(envVal: string | undefined, fallback: number): number {
  if (!envVal) return fallback;
  const n = Number.parseInt(envVal, 10);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

async function fetchAllGoogleModels(apiKey: string): Promise<GoogleRawModel[]> {
  const all: GoogleRawModel[] = [];
  let pageToken = '';
  let pages = 0;

  do {
    const params: Record<string, string> = { pageSize: '1000' };
    if (pageToken) params['pageToken'] = pageToken;

    const res = await axios.get(GEMINI_MODELS_URL, {
      params,
      headers: {
        'x-goog-api-key': apiKey,
        Accept: 'application/json',
      },
      timeout: DEFAULT_REQUEST_TIMEOUT_MS,
      maxContentLength: 20 * 1024 * 1024,
      validateStatus: () => true,
    });

    if (res.status !== 200 || !Array.isArray(res.data?.models)) {
      const bodySnippet = redactSecrets(
        typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '')
      );
      throw new Error(`Google v1beta/models returned HTTP ${res.status}: ${bodySnippet || 'empty body'}`);
    }

    all.push(...(res.data.models as GoogleRawModel[]));
    pageToken = typeof res.data?.nextPageToken === 'string' ? res.data.nextPageToken : '';
    pages++;
  } while (pageToken && pages < 20);

  return all;
}

export async function runGoogleSync(): Promise<GoogleSyncReport> {
  const startTime = Date.now();
  const runAt = new Date().toISOString();

  const dryRun = process.env['DRY_RUN'] === 'true';
  const skipLogWrite = process.env['SKIP_LOG_WRITE'] === 'true';
  const rawTrigger = process.env['TRIGGER_SOURCE'];
  const triggerSource: GoogleSyncReport['trigger_source'] =
    rawTrigger === 'github_actions' || rawTrigger === 'manual' || rawTrigger === 'local'
      ? rawTrigger
      : process.env['GITHUB_ACTIONS'] === 'true'
        ? 'github_actions'
        : 'local';
  const maxInsertsPerRun = parsePositiveInt(
    process.env['MAX_INSERTS_PER_RUN'],
    DEFAULT_MAX_INSERTS_PER_RUN
  );

  const report: GoogleSyncReport = {
    provider: 'google',
    run_at: runAt,
    trigger_source: triggerSource,
    dry_run: dryRun,
    status: 'success',
    total_google_models: 0,
    existing_db_models: 0,
    already_in_db_ids: [],
    missing_candidates: 0,
    added_models: [],
    skipped_models: [],
    duration_ms: 0,
    error_message: null,
  };

  // Support multi-key pool format (take first key if comma-separated)
  const rawGoogleKey = process.env['GOOGLE_API_KEY']?.trim() ?? '';
  const apiKey = rawGoogleKey.split(',')[0]?.trim() ?? '';
  const supabaseUrl = process.env['SUPABASE_URL']?.trim();
  const supabaseServiceKey = process.env['SUPABASE_SERVICE_ROLE_KEY']?.trim();

  if (!apiKey || !supabaseUrl || !supabaseServiceKey) {
    report.status = 'failed';
    report.error_message = 'Missing required env vars: GOOGLE_API_KEY, SUPABASE_URL, or SUPABASE_SERVICE_ROLE_KEY';
    report.duration_ms = Date.now() - startTime;
    return report;
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    realtime: { transport: ws as any },
  });

  try {
    console.log(
      `[GoogleSync] Starting Google model sync (catalog filter only, no generation probes) | dry_run=${dryRun} | trigger=${triggerSource}`
    );

    // Step 1: Fetch full paginated catalog from Gemini v1beta/models
    const catalog = await fetchAllGoogleModels(apiKey);
    report.total_google_models = catalog.length;
    const allCatalogIds = new Set(catalog.map((m) => stripModelPrefix(m.name)).filter(Boolean));

    // Step 2: Fetch existing model_id set from Supabase (strictly insert-only)
    const { data: existingRows, error: fetchErr } = await supabase
      .from('ai_models')
      .select('model_id');
    if (fetchErr) throw new Error(`Supabase ai_models read failed: ${fetchErr.message}`);

    const existingIds = new Set((existingRows ?? []).map((r: { model_id: string }) => r.model_id));
    report.existing_db_models = existingIds.size;

    const alreadyMatched: string[] = [];
    const missingModels: GoogleRawModel[] = [];
    for (const model of catalog) {
      const id = stripModelPrefix(model.name);
      if (!id) continue;
      if (existingIds.has(id)) {
        alreadyMatched.push(id);
      } else {
        missingModels.push(model);
      }
    }
    report.already_in_db_ids = alreadyMatched;
    report.missing_candidates = missingModels.length;

    console.log(
      `[GoogleSync] Google live=${catalog.length} | DB matched=${alreadyMatched.length} (total DB=${existingIds.size}) | Missing candidates=${missingModels.length}`
    );

    // Step 3: Filter, deduplicate, and map metadata (no live generation probes)
    const readyDetails: AddedGoogleModelDetail[] = [];
    for (const raw of missingModels) {
      const id = stripModelPrefix(raw.name);
      const displayName = raw.displayName?.trim() || id;
      const methods = (raw.supportedGenerationMethods ?? []).map((m) => m.trim());
      const verdict = classifyGoogleModel(raw, allCatalogIds, existingIds);

      if (verdict.kind === 'skip') {
        report.skipped_models.push({
          model_id: id,
          display_name: displayName,
          category: verdict.category,
          reason: verdict.reason,
          methods,
        });
        continue;
      }

      const built = buildGoogleModelRow(raw, verdict.bucket);
      if ('missing' in built) {
        report.skipped_models.push({
          model_id: id,
          display_name: displayName,
          category: 'incomplete_metadata',
          reason: `Missing required fields: ${built.missing.join(', ')}`,
          methods,
        });
        continue;
      }

      readyDetails.push(built.detail);
    }

    // Circuit breaker cap
    let toInsert = readyDetails;
    if (readyDetails.length > maxInsertsPerRun) {
      console.warn(
        `[GoogleSync] Circuit breaker triggered: ${readyDetails.length} ready exceeds cap ${maxInsertsPerRun}`
      );
      toInsert = readyDetails.slice(0, maxInsertsPerRun);
      for (const overflow of readyDetails.slice(maxInsertsPerRun)) {
        report.skipped_models.push({
          model_id: overflow.model_id,
          display_name: overflow.name,
          category: 'circuit_breaker',
          reason: `Exceeded MAX_INSERTS_PER_RUN=${maxInsertsPerRun}; will retry next run`,
          methods: overflow.methods,
        });
      }
    }

    // Step 4: Atomic insert-only write to Supabase (never updates/deletes existing rows)
    if (toInsert.length > 0 && !dryRun) {
      const dbRows = toInsert.map(stripDetailFields);
      const { data: inserted, error: insertErr } = await supabase
        .from('ai_models')
        .upsert(dbRows, { onConflict: 'model_id', ignoreDuplicates: true })
        .select('model_id');
      if (insertErr) {
        throw new Error(`Supabase ai_models insert failed: ${insertErr.message}`);
      }
      const insertedSet = new Set((inserted ?? []).map((r: { model_id: string }) => r.model_id));
      report.added_models = toInsert.filter((d) => insertedSet.has(d.model_id));
    } else {
      report.added_models = toInsert;
    }

    const hadWarnings = report.skipped_models.some(
      (s) => s.category === 'incomplete_metadata' || s.category === 'circuit_breaker'
    );
    report.status = hadWarnings ? 'partial' : 'success';
  } catch (err: any) {
    report.status = 'failed';
    report.error_message = redactSecrets(String(err?.message ?? err));
    console.error(`[GoogleSync] Fatal error: ${report.error_message}`);
  } finally {
    report.duration_ms = Date.now() - startTime;

    if (!skipLogWrite) {
      try {
        const nonChatCount = report.skipped_models.filter((s) =>
          ['embedding', 'live_realtime', 'audio_tts_stt', 'music_gen', 'specialized_agent', 'duplicate_alias', 'deprecated_unavailable', 'unsupported_method'].includes(s.category)
        ).length;
        const incompleteCount = report.skipped_models.filter(
          (s) => s.category === 'incomplete_metadata'
        ).length;

        const { error: logErr } = await supabase.from('model_sync_logs').insert({
          provider: 'google',
          run_at: report.run_at,
          trigger_source: report.trigger_source,
          dry_run: report.dry_run,
          status: report.status,
          total_provider_models: report.total_google_models, // total fetched for this provider run
          existing_db_models: report.existing_db_models,
          missing_candidates: report.missing_candidates,
          added_count: report.added_models.length,
          skipped_non_chat_count: nonChatCount,
          skipped_failed_probe_count: 0, // Google sync filters catalog only (no live generation probes)
          skipped_incomplete_count: incompleteCount,
          duration_ms: report.duration_ms,
          added_models: report.added_models,
          skipped_models: report.skipped_models,
          error_message: report.error_message,
        });
        if (logErr) {
          console.error('[GoogleSync] Failed to write model_sync_logs:', redactSecrets(logErr.message));
        } else {
          console.log('[GoogleSync] Logged run summary to public.model_sync_logs (provider=google)');
        }
      } catch (logCatch: any) {
        console.error('[GoogleSync] Unexpected error writing model_sync_logs:', redactSecrets(String(logCatch?.message ?? logCatch)));
      }
    }

    const md = formatDetailedMarkdownReport(report);
    console.log('\n' + md);
    appendGitHubStepSummary(md);
  }

  return report;
}

if (require.main === module) {
  dotenv.config({ path: path.resolve(__dirname, '../../.env') });
  runGoogleSync()
    .then((report) => {
      process.exit(report.status === 'failed' ? 1 : 0);
    })
    .catch((err) => {
      console.error('[GoogleSync] Unhandled failure:', redactSecrets(String(err?.message ?? err)));
      process.exit(1);
    });
}
