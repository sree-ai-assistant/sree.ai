import { describe, expect, it } from 'vitest';
import {
  buildGoogleModelRow,
  classifyGoogleModel,
  computeSafeMaxTokens,
  DEFAULT_GOOGLE_CHAT_MAX_IMAGES,
  formatDetailedMarkdownReport,
  redactSecrets,
  stripModelPrefix,
} from '../scripts/syncGoogleModels';

describe('syncGoogleModels pure helpers', () => {
  it('redacts Google API keys, query keys, Supabase secrets, Bearer tokens, and JWTs', () => {
    const out = redactSecrets(
      'https://example.com?key=AIzaSySecretKeyValue1234567890&foo=1 Authorization: Bearer secretToken123456 sb_secret_abc123456789 eyJhbGciOiJIUzI1NiJ9.abcdefghijkl.mnopqrstuvwx'
    );
    expect(out).not.toContain('AIzaSySecretKeyValue1234567890');
    expect(out).not.toContain('secretToken123456');
    expect(out).not.toContain('abc123456789');
    expect(out).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(out).toContain('key=[REDACTED]');
    expect(out).toContain('Bearer [REDACTED]');
    expect(out).toContain('[JWT_REDACTED]');
  });

  it('strips models/ prefix and caps reserved max_tokens safely', () => {
    expect(stripModelPrefix('models/gemini-4-neon')).toBe('gemini-4-neon');
    expect(computeSafeMaxTokens(1_048_576, 65_536)).toBe(65_536);
    expect(computeSafeMaxTokens(1_048_576, 131_072)).toBe(65_536);
    expect(computeSafeMaxTokens(262_144, 32_768)).toBe(32_768);
    expect(computeSafeMaxTokens(8_192, 8_192)).toBe(2_048);
  });

  it('classifies every Google model family accurately into add/skip buckets', () => {
    const allIds = new Set([
      'gemini-4-carbon',
      'gemini-4-argon',
      'gemini-4-helium',
      'gemini-helium',
      'gemini-3-pro-image',
      'gemini-3-pro-image-preview',
      'nano-banana-pro-preview',
      'gemini-nano-banana-3',
      'gemini-omni-1.2-flash',
      'gemma-4-31b-it',
    ]);
    const existingIds = new Set(['gemini-3.1-flash-lite']);

    expect(
      classifyGoogleModel({ name: 'models/gemini-4-carbon', supportedGenerationMethods: ['generateContent'] }, allIds, existingIds)
    ).toEqual({ kind: 'add', bucket: 'chat' });

    expect(
      classifyGoogleModel({ name: 'models/gemma-4-31b-it', supportedGenerationMethods: ['generateContent'] }, allIds, existingIds)
    ).toEqual({ kind: 'add', bucket: 'chat' });

    expect(
      classifyGoogleModel({ name: 'models/gemini-nano-banana-3', supportedGenerationMethods: ['generateContent'] }, allIds, existingIds)
    ).toEqual({ kind: 'add', bucket: 'image_gen' });

    expect(
      classifyGoogleModel({ name: 'models/gemini-omni-1.2-flash', supportedGenerationMethods: ['generateContent'] }, allIds, existingIds)
    ).toEqual({ kind: 'add', bucket: 'video_gen' });

    expect(
      classifyGoogleModel({ name: 'models/gemini-4-argon', supportedGenerationMethods: ['generateContent'] }, allIds, existingIds)
    ).toMatchObject({ kind: 'skip', category: 'deprecated_unavailable' });

    expect(
      classifyGoogleModel({ name: 'models/gemini-3-pro-image-preview', supportedGenerationMethods: ['generateContent'] }, allIds, existingIds)
    ).toMatchObject({ kind: 'skip', category: 'duplicate_alias' });

    expect(
      classifyGoogleModel({ name: 'models/nano-banana-pro-preview', supportedGenerationMethods: ['generateContent'] }, allIds, existingIds)
    ).toMatchObject({ kind: 'skip', category: 'duplicate_alias' });

    expect(
      classifyGoogleModel({ name: 'models/gemini-helium', supportedGenerationMethods: ['generateContent'] }, allIds, existingIds)
    ).toMatchObject({ kind: 'skip', category: 'duplicate_alias' });

    expect(
      classifyGoogleModel({ name: 'models/gemini-3.1-flash-lite-preview', supportedGenerationMethods: ['generateContent'] }, allIds, existingIds)
    ).toMatchObject({ kind: 'skip', category: 'duplicate_alias' });

    expect(
      classifyGoogleModel({ name: 'models/gemini-pro-latest', supportedGenerationMethods: ['generateContent'] }, allIds, existingIds)
    ).toMatchObject({ kind: 'skip', category: 'duplicate_alias' });

    expect(
      classifyGoogleModel({ name: 'models/gemini-3.1-pro-preview-customtools', supportedGenerationMethods: ['generateContent'] }, allIds, existingIds)
    ).toMatchObject({ kind: 'skip', category: 'duplicate_alias' });

    expect(
      classifyGoogleModel({ name: 'models/gemini-3.8-flash-tts', supportedGenerationMethods: ['generateContent'] }, allIds, existingIds)
    ).toMatchObject({ kind: 'skip', category: 'audio_tts_stt' });

    expect(
      classifyGoogleModel({ name: 'models/gemini-transcribe-1', supportedGenerationMethods: ['generateContent'] }, allIds, existingIds)
    ).toMatchObject({ kind: 'skip', category: 'audio_tts_stt' });

    expect(
      classifyGoogleModel({ name: 'models/lyria-4', supportedGenerationMethods: ['generateContent'] }, allIds, existingIds)
    ).toMatchObject({ kind: 'skip', category: 'music_gen' });

    expect(
      classifyGoogleModel({ name: 'models/gemini-robotics-er-2-preview', supportedGenerationMethods: ['generateContent'] }, allIds, existingIds)
    ).toMatchObject({ kind: 'skip', category: 'specialized_agent' });

    expect(
      classifyGoogleModel({ name: 'models/antigravity-preview-latest', supportedGenerationMethods: ['generateContent'] }, allIds, existingIds)
    ).toMatchObject({ kind: 'skip', category: 'specialized_agent' });

    expect(
      classifyGoogleModel({ name: 'models/gemini-embedding-2', supportedGenerationMethods: ['embedContent'] }, allIds, existingIds)
    ).toMatchObject({ kind: 'skip', category: 'embedding' });

    expect(
      classifyGoogleModel({ name: 'models/gemini-3.8-live', supportedGenerationMethods: ['bidiGenerateContent'] }, allIds, existingIds)
    ).toMatchObject({ kind: 'skip', category: 'live_realtime' });

    expect(
      classifyGoogleModel({ name: 'models/genie-4', supportedGenerationMethods: [] }, allIds, existingIds)
    ).toMatchObject({ kind: 'skip', category: 'live_realtime' });
  });

  it('builds chat=free, image=free, and video=starter rows with expected flags', () => {
    const chat = buildGoogleModelRow(
      {
        name: 'models/gemini-4-hydrogen',
        displayName: 'Gemini 4 Hydrogen',
        description: 'Fast frontier reasoning model.',
        inputTokenLimit: 1_048_576,
        outputTokenLimit: 65_536,
        thinking: true,
        supportedGenerationMethods: ['generateContent'],
      },
      'chat'
    );
    expect('detail' in chat).toBe(true);
    if ('detail' in chat) {
      expect(chat.detail.tier_required).toBe('free');
      expect(chat.detail.is_vision).toBe(true);
      expect(chat.detail.is_image).toBe(false);
      expect(chat.detail.is_video).toBe(false);
      expect(chat.detail.is_new).toBe(true);
      expect(chat.detail.is_fast).toBe(true);
      expect(chat.detail.max_tokens).toBe(65_536);
      expect(chat.detail.img_no_can_process).toBe(DEFAULT_GOOGLE_CHAT_MAX_IMAGES);
    }

    const gemma = buildGoogleModelRow(
      {
        name: 'models/gemma-4-31b-it',
        displayName: 'Gemma 4 31B IT',
        description: 'Open multimodal Gemma model.',
        inputTokenLimit: 262_144,
        outputTokenLimit: 32_768,
        supportedGenerationMethods: ['generateContent'],
      },
      'chat'
    );
    expect('detail' in gemma && gemma.detail.img_no_can_process).toBe(DEFAULT_GOOGLE_CHAT_MAX_IMAGES);

    const img = buildGoogleModelRow(
      {
        name: 'models/gemini-nano-banana-3',
        displayName: 'Nano Banana 3',
        description: 'Native image generation model.',
        inputTokenLimit: 131_072,
        outputTokenLimit: 65_536,
        supportedGenerationMethods: ['generateContent'],
      },
      'image_gen'
    );
    expect('detail' in img).toBe(true);
    if ('detail' in img) {
      expect(img.detail.tier_required).toBe('free');
      expect(img.detail.is_image).toBe(true);
      expect(img.detail.is_vision).toBe(false);
      expect(img.detail.context_window).toBe(0);
      expect(img.detail.max_tokens).toBe(0);
      expect(img.detail.img_no_can_process).toBeNull();
    }

    const vid = buildGoogleModelRow(
      {
        name: 'models/gemini-omni-1.2-flash',
        displayName: 'Gemini Omni 1.2 Flash',
        description: 'Fast video generation model.',
        inputTokenLimit: 131_072,
        outputTokenLimit: 65_536,
        supportedGenerationMethods: ['generateContent'],
      },
      'video_gen'
    );
    expect('detail' in vid).toBe(true);
    if ('detail' in vid) {
      expect(vid.detail.tier_required).toBe('starter');
      expect(vid.detail.is_video).toBe(true);
      expect(vid.detail.is_image).toBe(false);
      expect(vid.detail.context_window).toBe(0);
      expect(vid.detail.max_tokens).toBe(0);
      expect(vid.detail.img_no_can_process).toBeNull();
    }
  });

  it('renders segregated markdown tables and sanitizes untrusted cells', () => {
    const md = formatDetailedMarkdownReport({
      provider: 'google',
      run_at: '2027-01-01T00:00:00.000Z',
      trigger_source: 'manual',
      dry_run: true,
      status: 'success',
      total_google_models: 3,
      existing_db_models: 106,
      already_in_db_ids: ['gemini-2.5-flash'],
      missing_candidates: 2,
      added_models: [
        {
          model_id: 'gemini-omni-1.2-flash',
          name: 'Gemini Omni 1.2 Flash',
          provider: 'google',
          tier_required: 'starter',
          is_vision: false,
          description: 'Video gen|model<script>',
          max_tokens: 0,
          context_window: 0,
          in_maintenance: false,
          is_fast: true,
          img_no_can_process: null,
          is_new: true,
          is_image: false,
          is_video: true,
          bucket: 'video_gen',
          raw_input_limit: 131072,
          raw_output_limit: 65536,
          thinking: true,
          methods: ['generateContent'],
        },
      ],
      skipped_models: [
        {
          model_id: 'gemini-embedding-2',
          display_name: 'Gemini Embedding 2',
          category: 'embedding',
          reason: 'Embedding model',
          methods: ['embedContent'],
        },
      ],
      duration_ms: 950,
      error_message: null,
    });
    expect(md).toContain('Chat / Multimodal Models');
    expect(md).toContain('Image Generation Models');
    expect(md).toContain('Video Generation Models (`tier_required = starter`, 1)');
    expect(md).toContain('Excluded — Embedding Models (1)');
    expect(md).toContain('<details><summary>Already in DB — Untouched (1)</summary>');
    expect(md).not.toContain('<script>');
    expect(md).not.toContain('gen|model');
  });
});
