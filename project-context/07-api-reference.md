# Backend API Reference

## Base URL

```
/api
```

## Route Registration (`routes/index.ts`)

```typescript
router.use('/health',            healthRoutes);
router.use('/user',              userRoutes);
router.use('/ai',                aiRoutes);
router.use('/models',            modelsRoutes);
router.use('/payment',           paymentRoutes);
router.use('/feature-requests',  featureRequestRoutes);
router.use('/config',            configRoutes);
router.use('/admin',             adminRoutes);
router.use('/stt', (req, res, next) => {
  req.url = '/stt' + req.url;
  aiRoutes(req, res, next);
});
```

---

## Health Routes

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `GET` | `/api/health` | None | Server health check, returns `{ status: "ok" }` |

---

## AI Routes (`/api/ai`)

### Chat & Streaming

| Method | Endpoint | Auth | Middleware | Description |
|--------|----------|------|-----------|-------------|
| `POST` | `/ai/chat` | Flex | abuseDetect, queuePriority, featureGate(basicChat), rateLimit(chat) | Streaming chat completion via SSE. Supports text, multimodal (images, audio, video, documents) |
| `GET` | `/ai/usage` | Flex | — | Get comprehensive usage status (all tool limits + counts) |

**POST `/ai/chat` — Request Body:**
```json
{
  "messages": [{"role": "user", "content": "Hello"}],
  "model": "deepseek-ai/deepseek-v3.2",
  "attachments": [{"type": "document", "url": "...", "name": "file.pdf"}],
  "messageId": "uuid",
  "conversationId": "uuid",
  "mode": "voice",            // optional, skips chat credit charge
  "reasoning_level": "high"   // optional: "low" | "medium" | "high" — controls AI thinking effort
}
```

**SSE Response Events:**
```
data: {"status": "Processing documents..."}    // Progress
data: {"content": "Hello! "}                    // Token chunk
data: {"error": "AI generation failed", "code": "MODEL_MAINTENANCE_410", "statusCode": 410} // Structured error
data: [DONE]                                    // Stream complete
```

### Image Generation

| Method | Endpoint | Auth | Middleware | Description |
|--------|----------|------|-----------|-------------|
| `POST` | `/ai/image` | Flex | abuseDetect, queuePriority, featureGate(imageGeneration), rateLimit(image) | Generate image from prompt |
| `GET` | `/ai/images` | Flex | — | Get user's image gallery |
| `DELETE` | `/ai/image/:id` | Flex | — | Delete image from gallery |
| `GET` | `/ai/download` | Auth | rateLimit(download) | Download image from URL (SSRF protected: restricts to allowed storage hosts, blocks loopback, RFC1918 private subnets, and cloud metadata 169.254.169.254) |
| `POST` | `/ai/track-download` | Flex | rateLimit(download) | Track document (pptx, docx, pdf, md) and image download quotas for anonymous/auth users |

**POST `/ai/image` — Request Body:**
```json
{
  "prompt": "A sunset over mountains",
  "model": "black-forest-labs/flux-1-dev",
  "negative_prompt": "blurry, low quality",
  "seed": 42,
  "steps": 30,
  "width": 1024,
  "height": 1024,
  "cfg_scale": 7.5,
  "image": "base64...",     // For Kontext/img2img
  "mode": "edit",            // For Kontext
  "image_size": "square"     // For Google models
}
```

### Video Generation

| Method | Endpoint | Auth | Middleware | Description |
|--------|----------|------|-----------|-------------|
| `POST` | `/ai/video` | Auth (Starter+) | starterPlan, videoModelValidation, abuseDetect, queuePriority, featureGate(videoGeneration), rateLimit(video) | Generate video from prompt |
| `GET` | `/ai/videos` | Flex | — | Get user's video gallery |
| `DELETE` | `/ai/video/:id` | Flex | — | Delete video from gallery |

**POST `/ai/video` — Request Body:**
```json
{
  "prompt": "A cat playing piano",
  "model": "gemini-omni-1.2-flash", // Legacy veo-3.1-* accepted by middleware but shut down Oct 22, 2026
  "resolution": "720p",
  "aspectRatio": "16:9",
  "durationSeconds": 5,
  "fileUrl": "https://...",     // Reference image URL
  "fileUrls": ["url1", "url2"], // Batch (up to 5)
  "lastFrameUrl": "https://..." // Last frame reference
}
```

### Voice & Speech

| Method | Endpoint | Auth | Middleware | Description |
|--------|----------|------|-----------|-------------|
| `POST` | `/ai/voice` | Flex | abuseDetect, queuePriority, featureGate(voiceToText), rateLimit(voice), upload | Transcribe audio (Deepgram) |
| `POST` | `/ai/stt` | Flex | abuseDetect, queuePriority, featureGate(voiceToText), rateLimit(stt), upload | Dictate mode STT (NVIDIA Parakeet TDT 0.6B primary with 16kHz mono audio conversion → Groq Whisper Large V3 → Deepgram Nova-2 cascade) |
| `POST` | `/ai/tts` | Flex | abuseDetect, queuePriority, rateLimit(voice) | Text-to-speech (Deepgram, returns audio stream) |
| `POST` | `/ai/voice-complete` | Flex | — | Charge voice credits after full voice flow |
| `WSS` | `/api/live/voice/ws` | Flex | auth token / anonId validation, rateLimit | Bidirectional full-duplex WebSocket live audio streaming with Gemini Live API, model fallback cascade, and 30+ voice personas |

### File Upload

| Method | Endpoint | Auth | Middleware | Description |
|--------|----------|------|-----------|-------------|
| `POST` | `/ai/upload` | Flex | abuseDetect, queuePriority, featureGate(fileUpload), rateLimit(file_upload), uploadAgreement, upload, uploadSizeValidator | Upload file to R2 |

### API Key Management (via AI routes)

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `GET` | `/ai/list-api-keys` | Auth | List user's API keys |
| `POST` | `/ai/save-api-key` | Auth | Save a new API key |
| `PATCH` | `/ai/toggle-api-key` | Auth | Toggle key in_use status |
| `DELETE` | `/ai/delete-api-key/:id` | Auth | Delete an API key |

---

## User Routes (`/api/user`)

### Profile

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `GET` | `/user/profile` | Auth | Get full user profile |
| `PATCH` | `/user/profile` | Auth | Update profile fields (display_name, nickname, occupation, custom_instructions, more_about_you) |
| `POST` | `/user/profile/agree-upload` | Auth | Record file upload policy agreement |

### Avatar

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `POST` | `/user/avatar` | Auth | Upload avatar (5MB max, stored in Supabase Storage) |
| `DELETE` | `/user/avatar` | Auth | Remove avatar |

### Security

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `POST` | `/user/change-password` | Auth | Change password (min 8 chars, requires uppercase, lowercase, and digit; max 128 chars) |

### API Keys (via User routes)

| Method | Endpoint | Auth | Rate Limit | Description |
|--------|----------|------|------------|-------------|
| `POST` | `/user/settings/keys/validate` | Auth | 5/min, 10/h, 15/d | Validate provider key + pre-check duplicate registration |
| `POST` | `/user/settings/keys` | Auth | 5/min, 10/h, 15/d | Save API key (blind indexed, returns 409 if duplicate) |
| `GET` | `/user/settings/keys` | Auth | — | List user API keys (masked preview) |
| `PATCH` | `/user/settings/keys/:id/toggle` | Auth | — | Toggle active key state (`in_use`) |
| `DELETE` | `/user/settings/keys/:id` | Auth | — | Permanently delete API key and cipher |

### Sessions

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `GET` | `/user/sessions` | Auth | List active sessions |
| `POST` | `/user/sessions/sync` | Auth | Upsert current session (device_id, os, browser, ip) |
| `DELETE` | `/user/sessions/revoke-others` | Auth | Revoke all other sessions |
| `GET` | `/user/devices` | Auth | List trusted devices |
| `DELETE` | `/user/devices/:deviceId` | Auth | Remove trusted device |

### Account

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `DELETE` | `/user/account` | Auth | Delete account (cascading: cancel sub, delete data, delete auth user) |
| `POST` | `/user/migrate` | Auth | Migrate anonymous data to authenticated account |
| `POST` | `/user/subscription/upgrade` | Auth (Dev Only) | Direct tier switch gated strictly to non-production environments (`NODE_ENV !== 'production'`) |

---

## Payment Routes (`/api/payment`)

| Method | Endpoint | Auth | Rate Limit | Description |
|--------|----------|------|-----------|-------------|
| `POST` | `/payment/create-subscription` | Auth | 5/min | Create Razorpay subscription for checkout |
| `POST` | `/payment/verify` | Auth | 5/min | Verify payment signature and activate plan |
| `POST` | `/payment/webhook` | None | 30/min | Razorpay webhook handler (signature verified) |
| `GET` | `/payment/status` | Auth | — | Get subscription status + upcoming plan |
| `POST` | `/payment/cancel` | Auth | 3/min | Cancel subscription at cycle end |
| `POST` | `/payment/schedule-change` | Auth | 5/min | Schedule plan change for next billing cycle |
| `POST` | `/payment/activate-now` | Auth | 3/min | Create immediate subscription (skip deferred wait) |
| `POST` | `/payment/cancel-upcoming` | Auth | 3/min | Cancel a scheduled plan change |
| `GET` | `/payment/history` | Auth | — | Get payment history |
| `POST` | `/payment/sync-plans` | Auth | — | Sync Razorpay plans (admin utility) |

---

## Models Routes (`/api/models`)

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `GET` | `/models` | Flex | Get all AI models (returns all models, frontend shows locked/premium accordingly) |
| `GET` | `/models/observer-status` | Flex | Get AI Model Error Observer diagnostics (in-memory error counts, active threshold of 5, and persistent `model_error_counters`) |

---

## Feature Request Routes (`/api/feature-requests`)

| Method | Endpoint | Auth | Middleware | Description |
|--------|----------|------|-----------|-------------|
| `POST` | `/feature-requests` | Flex | featureRequestRateLimiter | Submit a new feature request or bug report |
| `POST` | `/feature-requests/upload-screenshot` | Flex | multer (10MB, image/*), featureRequestScreenshotRateLimiter | Upload bug report screenshot to R2 `feature-request` bucket |
| `GET` | `/feature-requests/my` | Flex | — | Get current user's feature requests |
| `GET` | `/feature-requests/public` | None | — | Get public roadmap (limit param, default 50) |
| `PATCH` | `/feature-requests/:ticketId/status` | Header Secret | — | Update request status (n8n/admin; verified via `X-Webhook-Secret` header using `crypto.timingSafeEqual`) |

**POST `/feature-requests` — Request Body:**
```json
{
  "title": "Bug: Chat stream cuts off",
  "category": "bug_report",
  "categoryLabel": "Bug / Glitch",
  "priority": "high_impact",
  "description": "The chat stream stops mid-sentence...",
  "stepsToReproduce": "1. Open chat\n2. Send a long prompt\n3. Observe stream cutoff",
  "screenshotUrl": "https://frss.sreeai.qzz.io/1234567890-abc.png",
  "referenceUrl": "https://github.com/...",
  "useCase": null
}
```

**POST `/feature-requests/upload-screenshot` — Request:**
- Content-Type: `multipart/form-data`
- Field: `screenshot` (single file, max 10 MB)
- Accepted MIME types: `image/png`, `image/jpeg`, `image/webp`, `image/gif`, `image/avif`
- Rate limits: 1 upload per 5 min, 10 per hour, 10 per day

**Response:**
```json
{
  "success": true,
  "url": "https://frss.sreeai.qzz.io/1725000000000-abc123def456.png"
}
```

---

## Live Voice & Interactive Presentation WebSocket (`/api/live`)

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `WSS` | `/api/live/voice` | JWT (query `token` / header) | Full-duplex bidirectional audio streaming via Google Gemini Live API with Web Audio API PCM Worklets. Supports real-time tool calling (`generate_presentation`) for instant voice-triggered PowerPoint generation. |

**WebSocket Connection Flow:**
1. Client initiates WebSocket handshake with JWT auth token: `wss://app.sreeai.qzz.io/api/live/voice?token=<supabase_jwt>`.
2. Server validates authentication, resolves user tier, and enforces tiered session duration guardrails.
3. Server establishes upstream connection to Gemini Live API with model fallback cascade (`gemini-3.8-live` → `gemini-3.1-flash-live-preview` → `gemini-2.5-flash-native-audio-preview-12-2025`).
4. Real-time audio chunks (PCM 16-bit 24kHz) stream bidirectionally.
5. If user requests a presentation during conversation, Gemini Live executes the `generate_presentation` tool call. The backend validates and sanitizes arguments via `formatPresentationMarkdownFromTool`, transmits the presentation markdown down the WebSocket, and the frontend instantly renders the interactive slide deck preview and enables `.pptx` download.
6. On disconnect, server calculates elapsed duration and applies atomic credit accounting under `calculateLiveCredits`.

---

## Config Routes (`/api/config`)

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `GET` | `/config/public` | None | Get whitelisted public config flags (e.g., `video_byok_only_banner`) |

---

## Admin Maintenance Routes (`/api/admin`)

> Internal infrastructure and maintenance endpoints. Protected by `x-admin-secret` header verified using `crypto.timingSafeEqual` against `ADMIN_SECRET` environment variable to eliminate timing side-channels.

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `POST` | `/admin/r2/health-check` | `x-admin-secret` | Scans `file_uploads` table and validates presence in Cloudflare R2 via `HeadObjectCommand`. Optional `dryRun` (default `true`) and `limit`. |
| `POST` | `/admin/r2/garbage-collect` | `x-admin-secret` | Finds orphaned R2 files with `ref_count = 0` older than `daysOld` (default 30) and deletes them from both R2 storage and the database. |
| `GET` | `/admin/r2/status` | `x-admin-secret` | Returns summary metrics: total uploaded records, active references, and orphaned files awaiting GC. |

---

## Standard Response Format

All endpoints return:

```json
{
  "success": true,
  "data": { ... },
  "message": "Optional message"
}
```

Error responses:

```json
{
  "success": false,
  "message": "Error description",
  "code": "ERROR_CODE"  // Optional: RATE_LIMIT_EXCEEDED, MODEL_LOCKED, PREMIUM_MODEL_RESTRICTED, etc.
}
```
