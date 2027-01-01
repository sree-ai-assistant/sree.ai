import React from 'react';
import { LegalLayout } from './LegalLayout';
import { Shield, Info, Lock, CheckCircle2 } from 'lucide-react';
import styles from './LegalLayout.module.css';

export const CookiePolicyPage: React.FC = () => {
  return (
    <LegalLayout
      title="Cookie Policy"
      subtitle="Transparency regarding strictly necessary tokens, sanitized PostHog diagnostics, interface preferences, and third-party ad networks on Sree AI."
      badge="Cookie & Storage Transparency"
      lastUpdated="January 1, 2027"
    >
      <div className={styles.callout}>
        <Shield className={styles.calloutIcon} size={20} />
        <div className={styles.calloutContent}>
          <strong>Transparent Storage Policy:</strong>
          Sree AI does <strong>NOT</strong> sell personal data to data brokers. Core platform storage is strictly operational, functional, or sanitized diagnostic telemetry; third-party ad networks (<strong>Google AdSense</strong> and <strong>Monetag</strong>) may set cookies or local identifiers on ad-supported experiences as disclosed below.
        </div>
      </div>

      <h2>1. What Are Cookies and Local Storage?</h2>
      <p>
        Cookies and browser local storage are small text files or key-value data structures stored locally on your device (computer, tablet, or mobile phone) when you visit our website. They allow the platform to remember your active session, authenticate requests, enforce rate limits, and maintain your user interface preferences.
      </p>

      <hr />

      <h2>2. Categories of Cookies & Storage We Use</h2>

      <h3>2.1 Strictly Necessary Cookies & Storage (Essential)</h3>
      <p>These tokens and identifiers are required for core platform functionality, user authentication, and rate limiting:</p>

      <div className={styles.tableContainer}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Key / Cookie Name</th>
              <th>Provider</th>
              <th>Storage Type</th>
              <th>Expiration</th>
              <th>Purpose</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><code>sb-*-auth-token</code></td>
              <td>Supabase Auth</td>
              <td>Cookie / LocalStorage</td>
              <td>1 Year (Rolling)</td>
              <td>Secure encrypted session token authenticating your active user session.</td>
            </tr>
            <tr>
              <td><code>sreeai_anon_id</code></td>
              <td>Sree AI</td>
              <td>Cookie / LocalStorage</td>
              <td>90 Days</td>
              <td>Anonymous visitor identifier enabling guest chat, voice trials, and usage quotas.</td>
            </tr>
            <tr>
              <td><code>ai_sass_device_id</code></td>
              <td>Sree AI</td>
              <td>LocalStorage</td>
              <td>Persistent</td>
              <td>Cryptographically generated unique device ID for trusted devices and session security.</td>
            </tr>
            <tr>
              <td><code>sreeai_cookie_consent</code></td>
              <td>Sree AI</td>
              <td>LocalStorage</td>
              <td>1 Year</td>
              <td>Stores proof of user cookie consent decision (accepted or declined).</td>
            </tr>
            <tr>
              <td><code>sree_file_agreement</code></td>
              <td>Sree AI</td>
              <td>LocalStorage</td>
              <td>1 Year</td>
              <td>Stores consent for file processing & upload policy disclaimer.</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h3>2.2 Analytics & Diagnostics Storage (PostHog)</h3>
      <p>
        We utilize <strong>PostHog Inc.</strong> for privacy-conscious application performance monitoring, UI latency tracking, and error diagnostics:
      </p>

      <div className={styles.tableContainer}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Key / Cookie Name</th>
              <th>Provider</th>
              <th>Storage Type</th>
              <th>Expiration</th>
              <th>Purpose</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><code>ph_&lt;project_token&gt;_posthog</code></td>
              <td>PostHog</td>
              <td>Cookie / LocalStorage</td>
              <td>1 Year</td>
              <td>Stores anonymous session telemetry, active feature flags, and UI interaction timestamps without PII.</td>
            </tr>
            <tr>
              <td><code>ph_distinct_id</code></td>
              <td>PostHog</td>
              <td>Cookie / LocalStorage</td>
              <td>1 Year</td>
              <td>Unique random UUID to deduplicate client crash reports and measure page load performance.</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className={styles.callout}>
        <Info className={styles.calloutIcon} size={20} />
        <div className={styles.calloutContent}>
          <strong>PostHog Privacy Guarantee:</strong> Sree AI's telemetry integration is configured to strip cleartext IP addresses, personal identifiers, chat message bodies, and uploaded file contents. Telemetry is utilized solely for platform reliability and speed optimization.
        </div>
      </div>

      <h3>2.3 Functional & Preference Storage</h3>
      <p>These preferences ensure a seamless and personalized user experience across page reloads:</p>

      <div className={styles.tableContainer}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Key / Cookie Name</th>
              <th>Provider</th>
              <th>Storage Type</th>
              <th>Purpose</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><code>sidebar-collapsed</code></td>
              <td>Sree AI</td>
              <td>LocalStorage</td>
              <td>Remembers whether your navigation sidebar is open or minimized.</td>
            </tr>
            <tr>
              <td><code>model-storage</code></td>
              <td>Sree AI</td>
              <td>LocalStorage (Zustand)</td>
              <td>Remembers your selected AI model, search query, and filter preferences.</td>
            </tr>
            <tr>
              <td><code>image-storage</code></td>
              <td>Sree AI</td>
              <td>LocalStorage (Zustand)</td>
              <td>Remembers Creative Studio settings, aspect ratio, and active prompt.</td>
            </tr>
            <tr>
              <td><code>sreeai_live_voice</code></td>
              <td>Sree AI</td>
              <td>LocalStorage</td>
              <td>Remembers your preferred voice (e.g. Zephyr, Aoede, Puck) for Gemini Live bidirectional voice mode.</td>
            </tr>
            <tr>
              <td><code>last_login_method</code></td>
              <td>Sree AI</td>
              <td>LocalStorage</td>
              <td>Remembers your last used sign-in provider (email, Google, GitHub) for quick access.</td>
            </tr>
            <tr>
              <td><code>sree_notif_prefs</code></td>
              <td>Sree AI</td>
              <td>LocalStorage</td>
              <td>Remembers your in-app notification preferences.</td>
            </tr>
            <tr>
              <td><code>voice_lockout</code> / <code>chat_lockout</code></td>
              <td>Sree AI</td>
              <td>LocalStorage</td>
              <td>Temporary countdown timestamps stored only when rate limits are exceeded to avoid spamming the backend.</td>
            </tr>
            <tr>
              <td><code>sree_anon_banner_dismissed</code></td>
              <td>Sree AI</td>
              <td>SessionStorage</td>
              <td>Records whether the anonymous sign-up prompt banner has been dismissed. Cleared automatically when the browser tab is closed — never persists across sessions.</td>
            </tr>
            <tr>
              <td><code>sree_anon_modal_last_shown_at</code></td>
              <td>Sree AI</td>
              <td>LocalStorage</td>
              <td>Unix timestamp (milliseconds) of when the sign-in prompt modal was last displayed to an anonymous user. Used to enforce a 24-hour cooldown so the modal does not re-appear more than once per day.</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h3>2.4 Advertising Storage & Third-Party Ad Networks</h3>
      <p>To support free and lower-cost tiers, Sree AI loads third-party advertising tags on eligible sessions:</p>

      <div className={styles.tableContainer}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Ad Network</th>
              <th>Provider / Domains</th>
              <th>Storage & Scope</th>
              <th>Tier Eligibility</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>Google AdSense</strong> (<code>ca-pub-2859422528584446</code>)</td>
              <td>Google LLC (<code>pagead2.googlesyndication.com</code>)</td>
              <td>May set cookies (e.g., <code>__gads</code>, <code>__gpi</code>, <code>IDE</code>) for ad delivery, frequency capping, fraud prevention, and personalization (unless opted out).</td>
              <td>Anonymous, Free, and Starter tiers; Pro users only see <code>chat-response</code> units while AI is actively thinking.</td>
            </tr>
            <tr>
              <td><strong>Monetag</strong> (In-Page Push <code>12367332</code>, Vignette <code>12367346</code>)</td>
              <td>Monetag (<code>nap5k.com</code>, <code>n6wxm.com</code>)</td>
              <td>Delayed script injection (15s / 30s) that may store cookies or local identifiers for ad frequency capping and delivery.</td>
              <td>Non-Pro users only (completely disabled and purged upon upgrading to Pro).</td>
            </tr>
          </tbody>
        </table>
      </div>

      <hr />

      <h2>3. How to Manage and Control Cookies</h2>
      <ol>
        <li><strong>Browser Controls:</strong> You can block, disable, or delete cookies directly through your browser settings (Chrome, Safari, Firefox, Edge, Brave).</li>
        <li><strong>Ad Personalization Controls:</strong> You can opt out of personalized Google advertising at <a href="https://adssettings.google.com" target="_blank" rel="noreferrer">Google Ad Settings</a>. Upgrading to the <strong>Pro</strong> tier disables Monetag scripts and removes persistent display ad slots.</li>
        <li>
          <strong>Impact of Disabling Cookies:</strong> Blocking essential cookies (<code>sb-*-auth-token</code>, <code>sreeai_anon_id</code>) will prevent you from signing in, persisting chat conversations, or accessing paid subscription tiers.
        </li>
      </ol>

      <hr />

      <h2>4. Contact Information</h2>
      <p>If you have questions regarding our use of cookies or local storage, please contact:</p>
      <ul>
        <li><strong>Privacy Desk:</strong> <a href="mailto:privacy@sreeai.qzz.io">privacy@sreeai.qzz.io</a></li>
        <li><strong>Official Website:</strong> <a href="https://sreeai.qzz.io" target="_blank" rel="noreferrer">https://sreeai.qzz.io</a></li>
      </ul>
    </LegalLayout>
  );
};
