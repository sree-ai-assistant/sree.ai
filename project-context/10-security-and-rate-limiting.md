# Security & Rate Limiting Architecture

## Security Overview

```mermaid
graph TB
    subgraph "Edge Security"
        Helmet["Helmet (Security Headers)"]
        CORS["CORS (Dynamic Origins)"]
    end

    subgraph "Identity Layer"
        AuthMW["Auth Middleware (JWT)"]
        FlexAuth["Flex Auth (Auth + Anonymous)"]
        AnonIdentity["Anonymous Identity (Fingerprint)"]
    end

    subgraph "Rate Limiting"
        RateLimitMW["rateLimitMiddleware(tool)"]
        UsageService["usage.service.ts"]
        AtomicRPC["increment_multi_usage (RPC)"]
        PaymentRL["paymentRateLimit (in-memory)"]
        FeatureRL["featureRequestRateLimiter"]
    end

    subgraph "Abuse Detection"
        AbuseDetect["abuseDetectionMiddleware"]
        DatacenterIP["Datacenter IP Detection"]
        StrictMode["Strict Mode (reduced limits)"]
    end

    subgraph "Encryption"
        APIKeyEncrypt["AES Encryption (crypto-js)"]
        WebhookSig["HMAC-SHA256 (Razorpay)"]
        IPHash["SHA-256 (IP Hashing)"]
        FingerprintHash["SHA-256 (Fingerprint)"]
    end

    subgraph "API Key Pool"
        KeyPool["Multi-Key Rotation"]
        HealthTrack["Health Tracking"]
    end

    Helmet --> CORS
    CORS --> AuthMW
    CORS --> FlexAuth
    FlexAuth --> AnonIdentity
    AuthMW --> AbuseDetect
    FlexAuth --> AbuseDetect
    AbuseDetect --> RateLimitMW
    RateLimitMW --> UsageService
    UsageService --> AtomicRPC
```

---

## Middleware Security Chain

Every request passes through this pipeline:

```
Request
  → Helmet (CSP, XSS, clickjacking, HSTS headers)
  → CORS (dynamic allowlist from CORS_ORIGINS env)
  → Morgan (request logging)
  → Cookie Parser
  → JSON Body Parser (50MB limit, rawBody preserved for webhook verification)
  → Route-specific middleware:
      → authMiddleware / flexAuthMiddleware (JWT verification + tier resolution)
      → anonymousIdentity (fingerprint-based identity)
      → abuseDetectionMiddleware (datacenter IP detection)
      → rateLimitMiddleware (atomic usage tracking)
      → featureGateMiddleware (tier-based feature access)
      → uploadSizeValidator (file size by tier)
      → uploadAgreementMiddleware (policy consent check)
      → queuePriorityMiddleware (tier-based queue priority)
  → Route Handler
  → Error Handler (centralized, PostHog error capture)
```

---

## Rate Limiting Engine

### How It Works

The rate limiting system uses **atomic database operations** to prevent race conditions across concurrent requests.

```mermaid
sequenceDiagram
    participant MW as rateLimitMiddleware
    participant Usage as usage.service.ts
    participant DB as Supabase RPC

    MW->>Usage: checkAndIncrementUsage(identity, tool, isByok)
    Usage->>DB: RPC increment_multi_usage(user_id, tool, amount)
    Note over DB: ATOMIC: Check limits + increment + auto-reset periods
    DB-->>Usage: {allowed, minute_count, daily_count, monthly_count}
    alt Within limits
        Usage-->>MW: allowed = true
        MW->>MW: Continue to route handler
    else Limit exceeded
        Usage-->>MW: allowed = false, reason, resetsIn
        MW-->>MW: Return 429 with usage details
    end
```

### Per-Tier Limits (from `plans.ts`)

| Tool | Anonymous | Free | Starter | Pro |
|------|-----------|------|---------|-----|
| **Chat** (per minute) | 1 | 3 | 10 | 20 |
| **Chat** (daily) | 3 | 25 | 200 | Unlimited* |
| **Chat** (monthly) | 90 | 750 | 6,000 | Unlimited* |
| **Voice** (daily) | 0 | 5 | 50 | 200 |
| **Voice** (monthly) | 0 | 150 | 1,500 | 6,000 |
| **Image** (daily) | 0 | 3 | 30 | 100 |
| **Image** (monthly) | 0 | 90 | 900 | 3,000 |
| **Video** (daily) | 0 | 0 | 5 | 25 |
| **Video** (monthly) | 0 | 0 | 150 | 750 |
| **TTS** (daily) | 0 | 5 | 30 | 100 |
| **Download** (hourly) | 5 | 10 | 30 | 100 |
| **Download** (daily) | 10 | 50 | 150 | 500 |
| **Voice Session Duration** | 3 min | 5 min | 15 min | Extended |
| **File Upload** (per minute) | 0 | 3 | 5 | 10 |
| **File Size** | 0MB | 10MB | 50MB | 250MB |

> *Pro "unlimited" = `999,999` in code (effectively unlimited). Anonymous users encountering download limits are presented with the interactive `DownloadLimitModal` encouraging registration.

### Auto-Reset Periods

| Period | Reset Logic |
|--------|------------|
| **Per-minute** | Resets when `now - last_minute_reset > 60 seconds` |
| **Daily** | Resets when `now - last_daily_reset > 24 hours` |
| **Monthly** | Resets when `now - last_monthly_reset > 30 days` |

Resets happen **atomically inside the RPC call** — no cron jobs needed.

### BYOK Quota Multiplier

When a user uses their own API key (BYOK), usage is charged at **0.2x** the normal rate:
- 1 normal request = 1 credit
- 1 BYOK request = 0.2 credits

This effectively gives BYOK users **5x the quota**.

### 429 Response Format

```json
{
  "success": false,
  "code": "RATE_LIMIT_EXCEEDED",
  "reason": "daily",
  "tool": "chat",
  "limit": 25,
  "current": 25,
  "resetsIn": 43200,
  "message": "Daily chat limit reached. Resets in 12h.",
  "upgradeUrl": "/pricing"
}
```

---

## Abuse Detection

### `abuseDetectionMiddleware`

Detects potentially abusive requests from datacenter/proxy IPs:

```mermaid
graph TD
    A["Incoming Request"] --> B["Extract Client IP"]
    B --> C{"IP in datacenter CIDR ranges?"}
    C -->|"Yes"| D["Flag as datacenter IP"]
    D --> E["Set strict mode (reduced limits)"]
    E --> F["Log abuse flag to DB"]
    C -->|"No"| G["Normal processing"]
    F --> G
```

### Datacenter Detection

Uses `ip-address` and `ip-cidr` libraries to check against known datacenter IP ranges:
- AWS IP ranges
- GCP IP ranges
- Azure IP ranges
- DigitalOcean, Linode, Vultr, etc.

### Strict Mode Effects

When datacenter IP is detected:
- Rate limits reduced (stricter per-minute caps)
- Request flagged in `abuse_flags` table
- Additional logging for monitoring

---

## API Key Security

### User API Keys (BYOK)

```mermaid
graph LR
    A["User enters API key"] --> B["Frontend sends to backend"]
    B --> C["Rate Limit (5/min, 10/h, 15/d)"]
    C --> D["Blind Index HMAC-SHA256 (key_hash)"]
    D --> E["Duplicate Check (O(1) Indexed Query + LRU Cache)"]
    E --> F["AES-256-GCM Encrypt (Node native crypto)"]
    F --> G["Store encrypted_key, iv, key_hash in api_keys table"]
    G --> H["On use: Ephemeral Decrypt in memory → API Call"]
```

- **Encryption:** AES-256-GCM authenticated encryption via Node.js native `crypto` with `ENCRYPTION_KEY` env var
- **Randomized IV:** 16-byte cryptographically secure random Initialization Vector per encryption
- **Storage:** Only encrypted ciphertext and IV stored in database (`api_keys` table)
- **Duplicate Prevention:** Hybrid approach using HMAC-SHA256 blind indexing (`key_hash`) + in-memory LRU cache (1,000 entries) preventing duplicate submissions per user account without plaintext decryption
- **Submission Rate Limits:** Strictly enforced via `apiKeyRateLimit.ts` sliding window limiter:
  - 5 requests per 1 minute (burst protection)
  - 10 requests per 1 hour
  - 15 requests per 24 hours (daily cap)
- **Decryption:** Ephemeral in-memory decryption at request time in `ApiKeyService`
- **Provider Validation:** Keys are validated against upstream provider APIs before saving (`ProviderValidationService`)
- **Toggle:** Users can enable/disable keys without deleting (`in_use`)
- **Multi-provider:** Supports NVIDIA, Google, Deepgram, Groq keys

### Platform API Key Pool (`apiKeyPool.service.ts`)

Multi-key rotation system for platform-provided API keys:

```mermaid
stateDiagram-v2
    [*] --> Healthy: Key added
    Healthy --> Cooldown: 429 (Rate Limited) or 5xx
    Healthy --> Dead: 401/403 (Auth Failure)
    Cooldown --> Healthy: Cooldown timer expires (10-60s)
    Dead --> [*]: Never recovers
```

| State | Behavior | Recovery |
|-------|----------|----------|
| `healthy` | Used in round-robin rotation | — |
| `cooldown` | Skipped for 10-60 seconds | Auto-recovers to `healthy` |
| `dead` | Permanently removed from pool | None (requires manual fix) |

**Rotation Logic:**
1. Pick next healthy key (round-robin)
2. Attempt API call
3. On success → keep key healthy
4. On 429/5xx → mark key as `cooldown`, try next healthy key
5. On 401/403 → mark key as `dead`, try next healthy key
6. Retry up to `poolSize` times

### Key Pool Environment Variables

```
NVIDIA_API_KEY=key1,key2,key3     # Comma-separated pool
GOOGLE_API_KEY=key1,key2           # Comma-separated pool
GROQ_API_KEY=key1,key2             # Comma-separated pool
DEEPGRAM_API_KEY=key1              # Single key
```

---

## Payment Security

### Razorpay Signature Verification

```typescript
// Payment verification (client-side checkout → verify)
function verifyPaymentSignature(paymentId, subscriptionId, signature) {
  const body = paymentId + '|' + subscriptionId;
  const expected = crypto
    .createHmac('sha256', RAZORPAY_KEY_SECRET)
    .update(body)
    .digest('hex');
  return expected === signature;
}

// Webhook verification (server-to-server)
function verifyWebhookSignature(body, signature) {
  const expected = crypto
    .createHmac('sha256', RAZORPAY_WEBHOOK_SECRET)
    .update(body)
    .digest('hex');
  return expected === signature;
}
```

### Payment Rate Limits

In-memory sliding window limiter on payment endpoints:

| Endpoint | Max Requests | Window |
|----------|-------------|--------|
| `/create-subscription` | 5 | 60s |
| `/verify` | 5 | 60s |
| `/webhook` | 30 | 60s |
| `/cancel` | 3 | 60s |
| `/schedule-change` | 5 | 60s |
| `/activate-now` | 3 | 60s |
| `/cancel-upcoming` | 3 | 60s |

Cleanup runs every 2 minutes to remove expired entries.

### Feature Request Screenshot Rate Limits

In-memory sliding window limiter on screenshot uploads (`featureRequestScreenshotRateLimiter` in `middleware/featureRequestRateLimit.ts`):

| Rule | Limit | Window | Description |
|------|-------|--------|-------------|
| **Cooldown** | 1 upload | 5 minutes | Prevents rapid-fire screenshot uploads |
| **Hourly Cap** | 10 uploads | 60 minutes | Hourly abuse prevention |
| **Daily Cap** | 10 uploads | 24 hours | Daily abuse prevention |

**Identity Resolution (key):** `user.id` → `anon_id` (from header) → client IP (fallback)

**429 Response:**
```json
{
  "success": false,
  "code": "SCREENSHOT_RATE_LIMIT",
  "message": "Screenshot upload cooldown. Please wait 4m 30s before uploading again.",
  "retryAfterSeconds": 270
}
```

### API Key Submission & Validation Rate Limits

In-memory sliding window rate limiters protect external AI provider APIs and the database from credential stuffing and automated key-probing attacks (`apiKeyRateLimit.ts`):

| Endpoint | Cooldown / Burst | Hourly Cap | Daily Cap | Target Identity |
|----------|-----------------|------------|-----------|-----------------|
| `/api/settings/keys/validate` | 15 req / min | 60 req / hr | 150 req / 24h | `user.id` or client IP |
| `/api/settings/keys` (Save) | 10 req / min | 30 req / hr | 80 req / 24h | `user.id` or client IP |

Expired sliding window timestamps are pruned every 10 minutes via background garbage collection.

---

## Data Privacy & Encryption

### BYOK Cryptographic Blind Indexing & AES-256-GCM Storage

User-submitted AI provider keys are protected through a two-layer cryptographic scheme:
1. **At-Rest Encryption**: Encrypted with AES-256-GCM using `ENCRYPTION_SECRET`, generating an initialization vector (`iv`), ciphertext, and authentication tag (`auth_tag`).
2. **Cryptographic Blind Indexing (`key_hash`)**: An HMAC-SHA256 hash is computed over the normalized raw key using `ENCRYPTION_SECRET`. This allows constant-time $O(1)$ duplicate key detection and cross-account key collision prevention via database index `idx_api_keys_user_key_hash` without decrypting stored ciphertext.

### Server Disk Defense & Temporary Upload Cleanup (`TempCleanupService`)

To prevent server disk space exhaustion from unlinked, aborted, or transient upload artifacts:
- **Startup Delay**: Cron initializes 5 seconds after server startup.
- **Hourly Execution**: Scans the `uploads/` directory and subdirectories (`frames`, `avatars`, `screenshots`) every 1 hour.
- **30-Minute Max Age**: Only purges files with an `mtime` older than 30 minutes (`DEFAULT_MAX_AGE_MS = 1,800,000ms`), preserving active in-flight uploads.
- **Protected File Invariants**: Automatically skips dotfiles, directories, and repository markers (`.gitkeep`, `.gitignore`, `nothing.txt`).
- **Resilient File Handling**: Catches Windows file locks (`EBUSY` / `EPERM`) cleanly without crashing the daemon.

### IP Address Handling

- **Raw IP is NEVER stored** in the database
- IPs are hashed with SHA-256 before any storage
- Only the hash is used for anonymous identity matching

### Fingerprint Handling

- Browser fingerprint components are hashed with SHA-256
- Only the hash is stored, original components are discarded
- Used solely for anonymous identity restoration (cookie-lost scenario)

### Cookie Consent & DPDP Act 2023 Compliance

- `CookieConsent` component shown on first visit with direct navigation to Cookie Policy and Privacy Policy
- Consent stored in `profiles.cookie_consent`
- PostHog analytics strictly respect consent state (no PII, chat content, or uploaded file data is ever tracked)
- Essential operational tokens (Supabase Auth JWTs, `sreeai_anon_id`) work without non-essential tracking
- Third-party advertising networks (Google AdSense and Monetag on non-Pro sessions) are disclosed in the Privacy and Cookie Policies

### Statutory Legal Consent & Upload Guardrails

- **Mandatory Terms of Service & Privacy Acceptance**: Verified prior to account creation and persisted in `profiles.tos_accepted` and `profiles.tos_accepted_at`.
- **Upload Agreement Modal (`UploadAgreementModal`)**: Enforces explicit acknowledgement that uploaded documents/media are routed to external AI model providers (Google, NVIDIA, Groq, Deepgram) strictly for ephemeral inference execution under enterprise API privacy boundaries.
- **File Upload Cap**: Hard client-side and server-side limit of **10 attachments per prompt** in Chat to prevent request buffer exhaustion and denial-of-service vectors.
- **Crawler & Scraping Control (`robots.txt`)**: Allows standard search crawlers and AI retrieval/grounding crawlers (`GPTBot`, `PerplexityBot`, `ClaudeBot`, `Applebot`, etc.) on public routes while disallowing private user and API routes (`/api/`, `/settings`, `/onboarding`, `/forgot-password`, `/login`, `/signup`, `/upgrade`).

### Server-Side Request Forgery (SSRF) Defense
- **Image & Asset Download Guard**: `/api/ai/download` resolves target URLs and inspects destination hostnames against an allowlist of verified storage origins (Cloudflare R2, image generation hosts, Supabase storage).
- **Prohibited Target IP Ranges**: Strictly blocks connections to loopback (`127.0.0.0/8`, `::1`), link-local/cloud metadata (`169.254.169.254`), and RFC1918 private IPv4 subnets (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`) to eliminate internal network probing or AWS/GCP metadata exfiltration.

### Constant-Time Verification (Timing Attack Defense)
- **Administrative Secrets & Webhooks**: Replaced standard string equality (`===`) with `crypto.timingSafeEqual` across:
  - Admin maintenance route authorization (`x-admin-secret` vs `ADMIN_SECRET`)
  - Feature request status webhook authorization (`X-Webhook-Secret` header only)
  - Razorpay payment and webhook signatures (`verifyPaymentSignature` and `verifyWebhookSignature`)
- **Buffer Safety**: Safely handles buffer length discrepancies without crashing or leaking execution time.
- **Zero Fail-Open**: Webhook validation strictly returns `false` / 400 if secrets are undefined in the environment.

### Prompt Injection & System Prompt Sandboxing
- **Immutable Base System Prompt**: Core platform system instructions (`DEFAULT_SYSTEM_PROMPT` in chat and base prompt in live voice mode) cannot be replaced, overridden, or deleted by client requests.
- **Sandboxed Client Instructions**:
  - Chat completions: Client-provided `system` role messages are encapsulated within a distinct `<user_system_instructions>` boundary and capped at 4,000 characters.
  - Live voice mode: Dynamic instructions (`?systemInstruction=...`) are sandboxed and capped at 2,000 characters.
- **Indirect Prompt Injection Containment**: Text extracted from parsed documents (PDF, DOCX, XLSX) in `multimodal.service.ts` is framed inside `<document_content>` tags with explicit directives instructing the LLM to treat the content as reference data rather than executable operational instructions.
- **High-Utility Deliverables**: System prompts explicitly instruct the AI to generate complete, high-quality deliverables (long-form essays, production-ready code, LaTeX equations, GFM tables) without evasive refusals while maintaining core safety guardrails.

### Account Credential & Password Standards
- **Minimum 8 Characters**: Upgraded minimum password length from 6 to 8 characters.
- **Complexity Enforcement**: Passwords must contain at least one uppercase letter, one lowercase letter, and one numeric digit.
- **Length Upper Bound**: Capped at 128 characters to mitigate hash computation Denial of Service (DoS) attacks.
- **Environment Gated Plan Switching**: The `/api/user/subscription/upgrade` test endpoint is gated strictly to non-production environments (`NODE_ENV !== 'production'`).

---

## CORS Configuration

```typescript
const allowedOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map(o => o.trim())
  .filter(Boolean);

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true
}));
```

---

## Security Headers (Helmet)

Helmet automatically sets:
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `X-XSS-Protection: 1; mode=block`
- `Strict-Transport-Security` (HSTS)
- Content Security Policy headers
- `Referrer-Policy: strict-origin-when-cross-origin`

---

## Error Handling & Monitoring

### Centralized Error Handler

```typescript
app.use((err, req, res, next) => {
  // Log error details
  console.error(`[Error] ${req.method} ${req.path}:`, err.message);

  // Capture in PostHog for error tracking
  posthog.captureException(err, userId, {
    source: 'error_handler',
    endpoint: `${req.method} ${req.originalUrl}`,
    status_code: err.status || 500,
  });

  res.status(err.status || 500).json({
    success: false,
    message: err.message || 'Internal Server Error',
  });
});
```

### PostHog Error Tracking

All caught exceptions in AI routes, payment routes, and the global error handler are reported to PostHog with:
- User ID (or anonymous ID)
- Source (e.g., `ai_stream`, `image_generation`, `video_generation`)
- Model name
- Endpoint
- Status code

---

## Environment Variables (Security-Critical)

| Variable | Purpose |
|----------|---------|
| `SUPABASE_SERVICE_ROLE_KEY` | Backend-only, bypasses RLS |
| `RAZORPAY_KEY_SECRET` | Payment signature verification |
| `RAZORPAY_WEBHOOK_SECRET` | Webhook signature verification |
| `ENCRYPTION_SECRET` | AES encryption for user API keys |
| `NVIDIA_API_KEY` | Platform AI keys (comma-separated pool) |
| `GOOGLE_API_KEY` | Platform AI keys |
| `GROQ_API_KEY` | Platform AI keys |
| `DEEPGRAM_API_KEY` | Platform AI keys |
| `CORS_ORIGINS` | Allowed frontend origins |
| `N8N_WEBHOOK_SECRET` | n8n webhook authentication |
| `POSTHOG_API_KEY` | Analytics (server-side) |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | Cloudflare R2 storage |

> **Rule:** Frontend `.env` only contains `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_URL`, and `VITE_POSTHOG_KEY`. No secrets are ever exposed to the client.
