import { describe, expect, it } from 'vitest';
import {
  buildAiModelRow,
  classifyChatCandidate,
  cleanDescription,
  DEFAULT_NVIDIA_VISION_IMG_LIMIT,
  extractContextFromText,
  extractDescriptionFromModelCard,
  extractMaxImagesFromError,
  extractMaxImagesFromText,
  extractMaxTokensFromError,
  formatDisplayName,
  formatMarkdownSummary,
  redactSecrets,
  resolveModelMetadata,
  type ExternalRegistries,
  type NgcEndpoint,
} from '../scripts/syncNvidiaModels';

function makeEmptyRegistries(): ExternalRegistries {
  return {
    ngcEndpoints: [],
    ngcByNormSlug: new Map(),
    modelsDevNvidiaByNorm: new Map(),
    modelsDevOtherByNorm: new Map(),
    openRouterByNorm: new Map(),
    liteLlm: {},
    liteLlmNormKeys: new Map(),
  };
}

describe('syncNvidiaModels pure helpers', () => {
  it('redacts secrets, Bearer tokens, Supabase keys, and NVIDIA account IDs', () => {
    const out = redactSecrets(
      "Authorization: Bearer nvapi-abcdefghijklmnopqrstuvwxyz123456 sb_secret_test1234567890 Not found for account 'ABC123xyz' with eyJhbGciOiJIUzI1NiJ9.abcdefghijkl.mnopqrstuvwx"
    );
    expect(out).not.toContain('abcdefghijklmnopqrstuvwxyz');
    expect(out).not.toContain('test1234567890');
    expect(out).not.toContain('ABC123xyz');
    expect(out).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(out).toContain('[REDACTED]');
    expect(out).toContain("account '[REDACTED]'");
    expect(out).toContain('[JWT_REDACTED]');
  });

  it('classifies non-chat models via supported_endpoints', () => {
    const res = classifyChatCandidate(
      {
        id: 'nvidia/nemotron-3.5-decision-8b',
        supported_endpoints: ['/v1/decisions', '/v1/systemone'],
      },
      undefined
    );
    expect(res.isChat).toBe(false);
    expect(res.reason).toContain('supported_endpoints');
  });

  it('allows specialized chat/VLM models like ising-calibration to proceed to live probe', () => {
    const ngc: NgcEndpoint = {
      name: 'ising-calibration-1.5-31b',
      labels: [
        { key: 'general', values: ['Quantum Computing', 'chat', 'Calibration', 'Vision Language Model'] },
      ],
    };
    const res = classifyChatCandidate({ id: 'nvidia/ising-calibration-1.5-31b' }, ngc);
    expect(res.isChat).toBe(true);
    expect(res.reason).toBe('ngc_chat_label');
  });

  it('still excludes true non-chat safety/embedding models even if labeled chat', () => {
    const ngc: NgcEndpoint = {
      name: 'some-guard-model',
      labels: [{ key: 'general', values: ['chat', 'LLM safety', 'content moderation'] }],
    };
    const res = classifyChatCandidate({ id: 'nvidia/some-guard-model' }, ngc);
    expect(res.isChat).toBe(false);
    expect(res.reason).toBe('ngc_excluded_label:llm safety');
  });

  it('keeps omni chat model that has both chat and OCR labels', () => {
    const ngc: NgcEndpoint = {
      name: 'nemotron-3-nano-omni-30b-a3b-reasoning',
      labels: [{ key: 'general', values: ['chat', 'Omni', 'VLM', 'OCR'] }],
    };
    const res = classifyChatCandidate(
      { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning' },
      ngc
    );
    expect(res.isChat).toBe(true);
    expect(res.reason).toBe('ngc_chat_label');
  });

  it('falls back to keyword exclusion when NGC metadata is missing', () => {
    expect(classifyChatCandidate({ id: 'nvidia/embed-qa-4' }, undefined).isChat).toBe(false);
    expect(classifyChatCandidate({ id: 'bigcode/starcoder2-15b' }, undefined).isChat).toBe(false);
    expect(classifyChatCandidate({ id: 'google/gemma-3-12b-it' }, undefined).isChat).toBe(true);
  });

  it('prioritizes NVIDIA /v1/models and models.dev:nvidia over other providers', () => {
    const registries = makeEmptyRegistries();
    registries.ngcByNormSlug.set('qwen435ba3b', {
      displayName: 'Qwen4 35B A3B',
      description: 'Vision-language model by Alibaba Qwen Team.',
    });
    registries.modelsDevOtherByNorm.set('qwen435ba3b', {
      provider: 'munito-eu',
      id: 'qwen/qwen4-35b-a3b',
      limit: { context: 65536, output: 8192 },
      modalities: { input: ['text'], output: ['text'] },
    });
    registries.openRouterByNorm.set('qwen435ba3b', {
      id: 'qwen/qwen4-35b-a3b',
      context_length: 1048576,
      top_provider: { max_completion_tokens: 65536 },
      architecture: { input_modalities: ['text', 'image', 'video'], output_modalities: ['text'] },
    });

    const meta = resolveModelMetadata(
      {
        id: 'qwen/qwen4-35b-a3b',
        context_window: 1048576,
        model_type: 'vlm',
      },
      registries
    );

    expect(meta.name).toBe('Qwen4 35B A3B');
    expect(meta.contextWindow).toBe(1048576);
    expect(meta.maxTokens).toBe(65536);
    expect(meta.isVisionHint).toBe(true);
    expect(meta.sources['context_window']).toBe('nvidia_v1_models');
    expect(meta.sources['is_vision_hint']).toBe('nvidia_v1_models');
  });

  it('ignores raw slug NGC displayName and lets NGC/OpenRouter multimodal labels beat stale text-only models.dev entries', () => {
    const registries = makeEmptyRegistries();
    registries.ngcByNormSlug.set('inkling2mini', {
      displayName: 'inkling-2-mini',
      description: 'Inkling 2 Mini accepts text and image inputs.',
      labels: [{ key: 'general', values: ['chat', 'image-text-to-text'] }],
    });
    registries.modelsDevNvidiaByNorm.set('inkling2mini', {
      provider: 'nvidia',
      id: 'thinkingmachines/inkling-2-mini',
      name: 'Inkling 2 Mini',
      limit: { context: 1048576, output: 65536 },
      modalities: { input: ['text'], output: ['text'] },
    });
    const meta = resolveModelMetadata({ id: 'thinkingmachines/inkling-2-mini' }, registries);
    expect(meta.name).toBe('Inkling 2 Mini');
    expect(meta.isVisionHint).toBe(true);
    expect(meta.sources['is_vision_hint']).toBe('ngc_labels');
  });

  it('ignores max_output values equal to context_window and prefers OpenRouter distinct limit', () => {
    const registries = makeEmptyRegistries();
    registries.modelsDevNvidiaByNorm.set('qwen435ba3b', {
      provider: 'nvidia',
      id: 'qwen/qwen4-35b-a3b',
      limit: { context: 1048576, output: 1048576 },
    });
    registries.openRouterByNorm.set('qwen435ba3b', {
      id: 'qwen/qwen4-35b-a3b',
      context_length: 1048576,
      top_provider: { max_completion_tokens: 65536 },
    });
    const meta = resolveModelMetadata({ id: 'qwen/qwen4-35b-a3b', context_window: 1048576 }, registries);
    expect(meta.maxTokens).toBe(65536);
    expect(meta.sources['max_tokens']).toBe('openrouter');
  });

  it('extracts context window, descriptions, max_tokens error, and image limits', () => {
    expect(extractContextFromText('Supports context length up to 256k tokens.')).toBe(262144);
    expect(extractContextFromText('Context Length** | Up to 1M')).toBe(1048576);
    expect(extractContextFromText('Context window: 131,072 tokens')).toBe(131072);
    expect(extractMaxTokensFromError('Validation: Max tokens must not exceed 1048576, got 99999999')).toBe(
      1048576
    );
    expect(extractMaxImagesFromText('Supports up to 8 input images per turn.')).toBe(8);
    expect(extractMaxImagesFromError('At most 2 images are allowed in a single prompt.')).toBe(2);
    expect(
      extractDescriptionFromModelCard(
        '# Model Overview\n\n### Description:\nNVIDIA test multimodal model for chat and reasoning tasks.\n\n### License:'
      )
    ).toBe('NVIDIA test multimodal model for chat and reasoning tasks.');
    expect(cleanDescription('**Hello** [world](https://example.com) model description text.')).toBe(
      'Hello world model description text.'
    );
    expect(formatDisplayName('moonshotai/kimi-k3.1-pro')).toBe('Kimi K3.1 Pro');
  });

  it('builds free-tier NEW ai_models row with vision default 1 and refuses incomplete rows', () => {
    const incomplete = buildAiModelRow({
      modelId: 'foo/bar',
      metadata: {
        name: 'Foo Bar',
        description: null,
        contextWindow: null,
        maxTokens: 4096,
        isVisionHint: false,
        imgLimitHint: null,
        sources: {},
      },
      chatProbe: { ok: true, status: 200, latencyMs: 500 },
      isVision: false,
      imgLimit: null,
    });
    expect('missing' in incomplete).toBe(true);
    if ('missing' in incomplete) {
      expect(incomplete.missing).toEqual(['description', 'context_window']);
    }

    const built = buildAiModelRow({
      modelId: 'org/vlm-test',
      metadata: {
        name: 'VLM Test',
        description: 'Multimodal test model that understands text and images.',
        contextWindow: 131072,
        maxTokens: 200000, // deliberately larger than context window to verify clamping
        isVisionHint: true,
        imgLimitHint: null,
        sources: {},
      },
      chatProbe: { ok: true, status: 200, latencyMs: 1200 },
      isVision: true,
      imgLimit: null,
    });
    expect('row' in built).toBe(true);
    if ('row' in built) {
      expect(built.row.provider).toBe('nvidia');
      expect(built.row.tier_required).toBe('free');
      expect(built.row.is_new).toBe(true);
      expect(built.row.in_maintenance).toBe(false);
      expect(built.row.is_image).toBe(false);
      expect(built.row.is_video).toBe(false);
      expect(built.row.is_fast).toBe(true);
      expect(built.row.img_no_can_process).toBe(DEFAULT_NVIDIA_VISION_IMG_LIMIT);
      expect(built.row.max_tokens).toBe(32768);
    }

    const smallCtx = buildAiModelRow({
      modelId: 'org/small-ctx',
      metadata: {
        name: 'Small Ctx',
        description: 'Compact model with an 8K context window.',
        contextWindow: 8192,
        maxTokens: 4096,
        isVisionHint: false,
        imgLimitHint: null,
        sources: {},
      },
      chatProbe: { ok: true, status: 200, latencyMs: 400 },
      isVision: false,
      imgLimit: null,
    });
    expect('row' in smallCtx).toBe(true);
    if ('row' in smallCtx) {
      // Capped to 25% of 8192 so 75% stays reserved for prompts/history
      expect(smallCtx.row.max_tokens).toBe(2048);
    }
  });

  it('formats markdown summary table cleanly for GitHub Actions', () => {
    const md = formatMarkdownSummary({
      run_at: '2026-12-31T00:00:00.000Z',
      trigger_source: 'manual',
      dry_run: true,
      status: 'partial',
      total_provider_models: 33,
      existing_db_models: 102,
      missing_candidates: 2,
      added_models: [
        {
          model_id: 'org/chat-1',
          name: 'Chat 1',
          provider: 'nvidia',
          tier_required: 'free',
          is_vision: false,
          description: 'Fast chat model.',
          max_tokens: 4096,
          context_window: 131072,
          in_maintenance: false,
          is_fast: true,
          img_no_can_process: 0,
          is_new: true,
          is_image: false,
          is_video: false,
        },
      ],
      skipped_models: [
        { model_id: 'org/embed-1', category: 'non_chat', reason: 'bad|value<script>\nline2' },
      ],
      duration_ms: 4200,
      error_message: null,
    });
    expect(md).toContain('DRY RUN');
    expect(md).toContain('`org/chat-1`');
    expect(md).toContain('`org/embed-1`');
    expect(md).not.toContain('<script>');
    expect(md).not.toContain('bad|value');
  });
});
