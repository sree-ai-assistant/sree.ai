# Features & Page Map

## Application Pages

```mermaid
graph TD
    subgraph "Public Application Pages"
        Login["/login — Login"]
        Signup["/signup — Signup"]
        Pricing["/pricing — Pricing"]
        ForgotPW["/forgot-password — Password Reset"]
    end

    subgraph "Public Legal Suite"
        Terms["/terms — Terms of Service"]
        Privacy["/privacy — Privacy Policy"]
        Security["/security — Security & BYOK"]
        Refund["/refund-policy — Refund Policy"]
        AUP["/acceptable-use — Acceptable Use"]
        Cookies["/cookies — Cookie Policy"]
        Legal["/legal — Legal Center Hub"]
    end

    subgraph "Hybrid Pages (Auth Optional / Guest Trial)"
        Chat["/chat/:id? — AI Chat"]
        Dashboard["/dashboard — Studio & Metrics Dashboard"]
        Voice["/voice — Voice Assistant Redirect"]
        FeatureReq["/feature-request — Feedback & Bug Tracker"]
    end

    subgraph "Protected Pages (Auth Required)"
        Image["/image/:id? — Image Generation"]
        Video["/video/:id? — Video Generation"]
        Settings["/settings — User Settings"]
        Onboarding["/onboarding — Onboarding Wizard"]
    end

    Login -->|"Auth Success"| Chat
    Signup -->|"Auth Success"| Onboarding
    Onboarding -->|"Complete"| Chat
```

---

## Page Details

### 1. Chat (`/chat/:id?`)

| Aspect | Detail |
|--------|--------|
| **Auth** | Hybrid — works for anonymous + authenticated users |
| **Route Guard** | `HybridOnboardingGuard` |
| **Middleware** | `flexAuth → abuseDetection → queuePriority → featureGate('basicChat') → rateLimit('chat')` |
| **Features** | Multi-model AI chat, SSE streaming, Perplexity-style collapsible reasoning drawer for `<think>` thinking streams with duration clocks and step trace, model-aware thinking level selector (Minimal, Low, Medium, High adapted per model architecture), universal document export (PowerPoint PPTX, Word DOCX, PDF, Markdown), interactive Slide Deck Previewer & Slideshow mode, file upload (max 10 attachments per prompt) with per-file cancellation and drag-and-scroll attachment strip, interactive table utilities (Copy, CSV export, XLSX export, expand modal), code highlighting with sticky headers, resilient user message wrapping (`word-break: break-word`, `overflow-wrap: anywhere`), markdown rendering, conversation history, model selector with responsive viewports, sequenced thinking model notifications (30s initial notification followed by `"🔊 I Will Notify You, Once Done !!!"` 30s alert), 2nd-response anonymous bottom CTA banner (`.anonBanner`), and 5th-response 24-hour recurring high-intent auth modal (`AnonAuthModal`) |
| **Models** | 106 models in `ai_models` (96 active; 97 free / 8 starter / 1 pro) from NVIDIA NIM (78), Google Gemini (23), and Groq (5) — featuring flagships: **Gemini 3.8 Flash**, **DeepSeek V4 Pro**, **DeepSeek V4 Flash**, **Qwen4-35B-A3B**, **Nemotron 3.5 Super VL 120B A12B**, **Inkling 2 Mini/Small**, **z-ai/glm-5.3**, **Moonshot Kimi K3**, **Gemini 3.5 Flash Lite**, **Gemma 4**, and **LLaMA 3.3** |
| **Attachments** | Documents (PDF, DOCX, XLSX, CSV, TXT), Images (PNG, JPG, GIF), Audio (WebM, MP3, WAV), Video (MP4, WebM) — max 10 files per prompt enforced in UI & client validation; individual upload abort controller for instant cancellation |
| **Upload Agreement** | Mandatory policy modal (`UploadAgreementModal`) detailing external AI model inference transmission and Indian IT Act Sec 79 compliance |
| **Storage & Deduplication** | Cloudflare R2 object storage with SHA-256 cryptographic deduplication (`file_uploads` table), automated reference-counting triggers on messages, 24h health checks, 7-day orphan garbage collection, and automated 30-minute background server cleanup (`TempCleanupService`) for stale transient upload files |
| **Guest Conversions** | Dual-tier conversion funnel for unregistered visitors: (1) Subtle bottom banner after 2nd completed response with session storage suppression; (2) Centered high-intent Google/GitHub/Email modal after 5th completed response with strict 24-hour localStorage cooldown and route state email prefill |
| **Multimodal** | Native Google Gemini multimodal ingestion (inlineData for PDF/audio/video <=20MB, Google File API for videos >20MB) with smart default prompts for audio/video, client-side pre-extracted DOCX/XLSX bypass, and vision frame extraction fallback (FFmpeg capped at 3 frames for Groq/NVIDIA) |
| **Video Recall** | References to previously uploaded videos are automatically re-processed |
| **Store** | `chat.store.ts` (conversations, messages, active model, streaming state) |

### 1.1 Real-Time Voice Assistant & Gemini Live Overlay

| Aspect | Detail |
|--------|--------|
| **Protocol** | Full-duplex bidirectional streaming via WebSocket (`/api/live/voice/ws`) with Web Audio API PCM Worklet (`pcmWorklet.js`) |
| **Models** | Priority Google Gemini Live models (`gemini-3.8-live`, `gemini-3.1-flash-live-preview`, `gemini-2.5-flash-native-audio-preview-12-2025`) |
| **Voice Personas** | 30+ Google AI Studio voice options (*Aoede*, *Puck*, *Zephyr*, *Fenrir*, *Despina*, etc.) with live preview audio samples and user preference persistence in `profiles.live_voice` |
| **Cascading Fallback** | 6-tier fallback cascade: NVIDIA Parakeet TDT 0.6B ASR primary (with 16kHz mono audio conversion) $\rightarrow$ Groq Whisper Large V3 $\rightarrow$ Deepgram Nova-2 STT $\rightarrow$ Chat LLM $\rightarrow$ TTS |
| **Session Guardrails** | Tier-based session duration limits (Free, Starter, Pro) with real-time countdown popups and high-traffic notices |
| **Audio Feedback & Visualizer** | Wake-up tune (`Voice-mode-wakeup-tune.mp3`), background tab chat completion chime (`chat-inactive-completion-notifier.mp3`), organic Canvas particle ring with thinking mode, waking-up transitions, and stream disconnect auto-recovery |
| **Quick Launch & Error Recovery** | Conditional voice mode button on empty chat input with interactive tooltip; automatic bug report pre-fill on `FeatureRequestPage` upon model or voice stream failure |

### 1.2 Universal Document Export & Slide Deck Generator

| Aspect | Detail |
|--------|--------|
| **Supported Formats** | PowerPoint (`.pptx`), Word (`.docx`), PDF (`.pdf`), Markdown (`.md`) |
| **Execution Architecture** | 100% client-side conversion via `pptxgenjs`, `docx`, and `jspdf` running in browser volatile memory with 0 cloud conversion API leaks |
| **Presentation Themes** | 5 built-in themes: Corporate Blue, Minimal Dark/Light, Creative Amber, Cyberpunk Neon, Tech Emerald (`presentationThemes.ts`), with native markdown directive support (`<!-- theme: ... -->`) |
| **Slide Layout Engine** | Title, two-column, cards, quotes, timeline, stats, centered diagrams, adaptive code block scaling (`calculateAdaptiveCodeLayout`), and 1:1 visual parity between web carousel and exported `.pptx` |
| **SlideDeckPreview & Slideshow** | Interactive in-app previewer with slide-by-slide navigation cards, full-screen slideshow presentation mode with keyboard arrows, color theme selector, and 1-click PPTX download |
| **Outro & Slide Decoupling** | Strict boundary enforcement via `isPostPresentationBoundary` and `isConversationalSection`: conversational AI outro prose, delivery summaries, and download instructions are isolated into `bottomText` outside of the presentation, guaranteeing 0 conversational text enters the PowerPoint file |
| **Media & Logo Placeholders** | Universal recognition of `[LOGO PLACEHOLDER]`, `[IMAGE PLACEHOLDER]`, `[YOUR IMAGE HERE]`, photos, and screenshots; compiled into high-contrast `#1a1a1a` solid dark cards (8:3 ratio) allowing users to right-click **"Change Picture" → "This Device..."** in PowerPoint/Keynote |
| **Clean Slide Enforcement** | Outline-driven logo gating: when user requests "no images" or "clean slides", Slide 1 and content slides strictly omit logos and placeholders, ignoring prior session image URLs |
| **Voice-Triggered Presentations** | Integrated with Gemini Live WebSocket: real-time tool calling (`generate_presentation`) generates complete multi-slide presentations dynamically from voice conversations |
| **Watermark & Tier Rules** | Free & anonymous downloads feature subtle Sree AI badge watermark; Starter and Pro tier subscribers receive clean, unbranded slide decks |
| **Quota & Rate Limiting** | Tracked via `POST /api/ai/track-download` with atomic usage accounting under `rateLimitMiddleware('download')` |

### 1.3 Self-Healing AI Model Error Observer System

| Aspect | Detail |
|--------|--------|
| **Core Architecture** | Hybrid in-memory zero-latency tracking + asynchronous Supabase persistence (`model_error_counters` table) |
| **Monitored Status Codes** | 404 (Model Not Found), 410 (Model Gone/Maintenance), 500 (Internal Error), 502 (Bad Gateway), 503 (Service Overloaded) |
| **Maintenance Threshold** | **5 consecutive errors** of the same status code auto-flags the model as `in_maintenance = true` in `ai_models` |
| **Noise Filtering** | Ignores key-level (401, 403, 429) and client-level (400, 413) errors, which are isolated and handled by `apiKeyPool.service.ts` |
| **Lifecycle & Auto-Reset** | Un-flagged counters auto-reset every 12 hours via `reset_stale_error_counters` RPC; flagged models require admin clearance |
| **Diagnostics Endpoint** | `GET /api/models/observer-status` provides real-time in-memory counts and active database maintenance logs |

### 1.4 Automated Weekly Model Sync (NVIDIA + Google)

| Aspect | Detail |
|--------|--------|
| **Workflows** | `.github/workflows/sync-nvidia-models.yml` (Sundays `03:00 UTC` / `08:30 IST`) and `.github/workflows/sync-google-models.yml` (Tuesdays `03:00 UTC` / `08:30 IST`); both support manual `workflow_dispatch` with `dry_run` defaulting to `true` |
| **CLI Scripts** | `npm run sync:nvidia -w backend` (`syncNvidiaModels.ts`) and `npm run sync:google -w backend` (`syncGoogleModels.ts`) |
| **Insert-Only Safety** | Compares provider catalog against `ai_models` and inserts only missing models (`ON CONFLICT (model_id) DO NOTHING`); never mutates or deletes existing entries |
| **NVIDIA Rules** | Probes missing chat candidates live (15-min timeout, concurrency 5); caps reserved `max_tokens` to safe output limits; inserts as `free`, `is_new = true` |
| **Google Rules** | Filters `/v1beta/models` catalog metadata with no generation probes; excludes aliases/embeddings/audio-only/robotics models; chat (`img_no_can_process = 10`) & image (`nano-banana` / `gemini-*-image`) insert as `free`, video (`gemini-omni-*`) as `starter`, all `is_new = true` |
| **Audit Logging** | Writes structured run summaries to `public.model_sync_logs` (`provider`, `total_provider_models`, `service_role` only) and GitHub Actions Job Summary with secret redaction |

### 2. Image Generation (`/image/:id?`)

| Aspect | Detail |
|--------|--------|
| **Auth** | Required (authMiddleware) |
| **Middleware** | `flexAuth → abuseDetection → queuePriority → featureGate('imageGeneration') → rateLimit('image')` |
| **Features** | Text-to-image generation, image-to-image editing (Kontext), prompt input, negative prompt, seed control, resolution presets, gallery history, lightbox preview, download |
| **Default Model** | Prioritizes **FLUX.2 klein** (`flux-2-klein-4b` / `FLUX.2-klein`) as default high-speed studio model |
| **State Persistence** | Complete generator state (selected model, prompt, aspect ratio, steps, seed) persists in `localStorage` across page reloads |
| **Models** | NVIDIA: FLUX.2 klein, FLUX.1 dev/schnell/kontext, SDXL, SD 3.5 Large. Google: Gemini Image / Nano Banana models (`gemini-*-image`, `nano-banana-*`) |
| **Image Storage** | Generated images → Base64 → R2 upload → `user_images` table |
| **Store** | `image.store.ts` (gallery, active image, generation params, localStorage sync) |

### 3. Video Generation (`/video/:id?`)

| Aspect | Detail |
|--------|--------|
| **Auth** | Required (Starter+ plan) |
| **Middleware** | `auth → starterPlan → videoModelValidation → abuseDetection → queuePriority → featureGate('videoGeneration') → rateLimit('video')` |
| **Features** | Text-to-video generation, image-to-video (reference file upload), configurable resolution (720p/1080p), aspect ratio, duration (5-8s), video gallery, playback, download |
| **Models** | Google Gemini Omni Flash (`gemini-omni-*` via Interactions API; Starter+ / Pro tier). Legacy `veo-3.1-*` models were shut down on October 22, 2026 |
| **Video Storage** | Generated buffer → R2 upload → `user_videos` table |
| **Batch Generation** | Up to 5 reference files processed in parallel |
| **Store** | `video.store.ts` (gallery, active video, generation params) |

### 4. Dashboard (`/dashboard`)

| Aspect | Detail |
|--------|--------|
| **Auth** | Hybrid (`HybridOnboardingGuard` allows anonymous guest usage overview) |
| **Overhaul Features** | Complete responsive redesign with 2-tier mobile quick actions (Chat, Voice, Image, Video), compact status bar, studio feature cards, glassmorphism micro-tool badges, and smart prompt truncation |
| **Metrics Overview** | Usage overview (chat, voice, image, video credits used/remaining), daily/monthly counters, plan tier info, upgrade prompts |
| **Data Source** | `GET /api/ai/usage` → comprehensive usage status from `usage_tracking` table |

### 5. Settings (`/settings`)

| Aspect | Detail |
|--------|--------|
| **Auth** | Required |
| **Tabs** | Profile, API Keys, Sessions, Billing |
| **Profile** | Display name, nickname, occupation, custom instructions, avatar upload/remove, password change |
| **API Keys** | BYOK management: add/toggle/delete keys for NVIDIA, Google, Deepgram, Groq with provider validation |
| **Sessions** | View active sessions, trusted devices, revoke other sessions, delete trusted devices |
| **Billing** | Current plan, subscription status, upcoming plan changes, cancel/change/activate-now, payment history |
| **Account** | Delete account (cascading cleanup) |

### 6. Pricing (`/pricing`)

| Aspect | Detail |
|--------|--------|
| **Auth** | Public |
| **Features** | Plan comparison table, monthly/annual toggle, upgrade buttons, Razorpay checkout integration |
| **Plans** | Free, Starter ($8/₹399), Pro ($29/₹899) |

### 7. Onboarding (`/onboarding`)

| Aspect | Detail |
|--------|--------|
| **Auth** | Required (pre-onboarding gate) |
| **Steps** | 0: Welcome → 1: Nickname → 2: Occupation → 3: Custom Instructions → 4: Complete |
| **Store** | `onboarding.store.ts` |
| **Completion** | Sets `onboarding_completed = true`, redirects to `/chat` |

### 8. Feature Request (`/feature-request`)

| Aspect | Detail |
|--------|--------|
| **Auth** | Hybrid |
| **Features** | Submit feature requests & bug reports, category-aware dynamic form, screenshot upload, view own requests, public roadmap, status tracking |
| **Categories** | 10 categories: New AI Model, Performance, UI/UX, Chat, Image & Video Gen, Voice & Audio, Speed & Latency, Integration / API, Mobile App, Other Vision. Plus **Bug / Glitch** (triggers special form fields) |
| **Bug Report Mode** | When category `bug_report` is selected: hides "Real-World Use Case", shows "Steps to Reproduce" textarea and "Attach a Screenshot (Optional)" dropzone |
| **Screenshot Upload** | Drag-and-drop / file picker → `POST /api/feature-requests/upload-screenshot` → Cloudflare R2 bucket `feature-request` → public URL `https://frss.sreeai.qzz.io/<file>`. Accepted: PNG, JPG, WebP, GIF, AVIF up to 10 MB |
| **Screenshot Rate Limit** | In-memory sliding window: 1 upload per 5 min, 10 per hour, 10 per day (keyed on user ID / anon ID / IP) |
| **Storage** | Bug report data (`steps_to_reproduce`, `screenshot_url`) stored in `client_metadata` JSONB column. Extracted at query time by `getUserRequests()` and `getPublicRoadmap()` |
| **Webhook** | Submissions forwarded to n8n webhook with `request_type: "BugReport"` or `"FeatureRequest"` and event `bug_report_submitted` or `feature_request_submitted` |
| **Status Tracking** | Raised → In Progress → Resolved → Rejected |
| **R2 Bucket** | `feature-request` with custom domain `frss.sreeai.qzz.io` |

### 9. Login (`/login`) & Signup (`/signup`)

| Aspect | Detail |
|--------|--------|
| **Auth** | Public |
| **Methods** | Email/password, Google OAuth |
| **Post-Login** | Redirect to `/chat` (if onboarded) or `/onboarding` (if not) |
| **Post-Signup** | Trigger anonymous→auth data migration, redirect to onboarding |

### 10. Forgot Password (`/forgot-password`)

| Aspect | Detail |
|--------|--------|
| **Auth** | Public |
| **Flow** | Email → Supabase reset link → Password update |

### 11. Legal & Statutory Compliance Suite (`/terms`, `/privacy`, etc.)

| Aspect | Detail |
|--------|--------|
| **Auth** | Public (accessible to guest visitors, logged-in users, and search crawlers) |
| **Architecture** | Wrapped in unified `LegalLayout` with animated top drawer triggered on Sree AI brand logo click, responsive breadcrumbs, and next/prev doc cards |
| **Routes** | `/terms` (Terms of Service), `/privacy` (Privacy Policy), `/security` (Security & BYOK Policy), `/refund-policy` (Refund & Cancellation Policy), `/acceptable-use` (Acceptable Use Policy), `/cookies` (Cookie Policy), `/legal` & `/legal-center` (Legal Hub) |
| **Statutory Standards** | Compliant with the Indian **DPDP Act 2023**, **IT Act 2000 (Section 79 Intermediary Safe Harbor)**, **GDPR**, and **CCPA/CPRA** |

### 12. SEO & AEO (Answer Engine Optimization) Engine

| File / Component | Purpose | Details |
|------------------|---------|---------|
| **`/robots.txt`** | Crawler Access Rules | Allows standard search crawlers (`Googlebot`, `Bingbot`, etc.) and explicitly welcomes AI answer engines (`GPTBot`, `PerplexityBot`, `ClaudeBot`, `Applebot`) while disallowing private routes (`/api/`, `/settings`, `/onboarding`) |
| **`/sitemap.xml`** | Search Index Mapping | 15 dynamic canonical URLs covering public AI modalities, pricing, community feature requests, and the complete statutory legal suite |
| **`/llms.txt`** | AI Agent Concise Spec | Markdown specification providing LLM agents (ChatGPT Search, Perplexity, Claude Web) with core architecture, models, pricing tiers, and legal links |
| **`/llms-full.txt`** | Comprehensive LLM Context | Exhaustive architectural breakdown, quota rules, and policy text in a single agent-readable context file |
| **Schema.org / JSON-LD** | Rich Snippets | Embedded in `index.html` as `SoftwareApplication` and `Organization` entities with feature list, operating system, and pricing offers |

---

## Core AI Features

### Voice Mode (Full Duplex)

```mermaid
sequenceDiagram
    participant User
    participant FE as Frontend
    participant STT as POST /api/ai/stt
    participant Chat as POST /api/ai/chat
    participant TTS as POST /api/ai/tts
    participant Complete as POST /api/ai/voice-complete

    User->>FE: Press & hold microphone
    FE->>FE: Record audio (MediaRecorder)
    User->>FE: Release microphone
    FE->>STT: Upload audio file
    Note over STT: Cascade: Groq BYOK → Groq App → Deepgram BYOK → Deepgram App
    STT-->>FE: Transcribed text
    FE->>Chat: Send transcript as chat message (mode: "voice")
    Note over Chat: Skips chat credit charge (voice credits charged later)
    Chat-->>FE: AI response text (SSE stream)
    FE->>TTS: Convert AI response to speech
    TTS-->>FE: Audio stream (piped)
    FE->>FE: Play audio to user
    FE->>Complete: POST /voice-complete {durationSeconds, apiCallsCount}
    Note over Complete: Credit cost: <5 calls=1, 5-10=3, 11-18=5, 18+=10
```

### STT Provider Cascade

```
1. Groq BYOK (whisper-large-v3)
2. Groq BYOK (whisper-large-v3-turbo)  ← fallback
3. Groq App Key (whisper-large-v3)
4. Groq App Key (whisper-large-v3-turbo) ← fallback
5. Deepgram BYOK
6. Deepgram App Key                      ← final fallback
```

### File Upload & Processing

| File Type | Frontend Extraction | Backend Extraction | Max Size |
|-----------|--------------------|--------------------|----------|
| PDF | `pdfjs-dist` | `pdf-parse` | 10-250MB (by tier) |
| DOCX | `mammoth` | `mammoth` | 10-250MB |
| XLSX/CSV | `xlsx` | `xlsx` | 10-250MB |
| TXT/Code | Direct read | Direct read | 10-250MB |
| Images | Display inline | Vision content parts | 10-250MB |
| Audio | — | Deepgram transcription | 10-250MB |
| Video | — | FFmpeg frame extraction → R2 → vision | 10-250MB |

### Token Management (`TokenManager`)

- `compressMessages()` — Compresses chat history to fit context window
- `truncateDocumentText(text, limit)` — Truncates document context to 100K chars
- Uses `tiktoken` for accurate token counting
