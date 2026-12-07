/**
 * Discord Webhook Security, Encryption, Formatting & Delivery Service
 *
 * Security invariants:
 * - Strict webhook URL allowlist: https://discord.com/api/webhooks/<digits>/<token> (and discordapp.com)
 *   Rejects http, other hosts, extra path segments, userinfo, ports, query strings, fragments, redirects.
 * - AES-256-GCM encryption at rest with fresh random 12-byte IV per value.
 * - Secret URL scrubbing on all returned errors and logs.
 * - Markdown escaping and mention neutralization (@everyone, @here, <@...>).
 * - Outbound POST with flags=4 (suppress embeds), strict allowed_mentions.users, 8s timeout, 1 retry on 429,
 *   auto-disable signal on 401/404, and non-throwing return contract.
 */

import crypto from 'crypto';
import { parseNotifyEncryptionKey } from '../config/env.js';

const WEBHOOK_REGEX = /^https:\/\/(?:discord\.com|discordapp\.com)\/api\/webhooks\/([0-9]{1,30})\/([A-Za-z0-9._-]{4,180})$/;
const DISCORD_USER_ID_REGEX = /^[0-9]{17,20}$/;
const SCRUB_WEBHOOK_REGEX = /https:\/\/(?:discord\.com|discordapp\.com)\/api\/webhooks\/[^\s"'<>)]+/gi;
const ENCRYPTED_PREFIX = 'v1';

export function isDiscordEncryptionConfigured() {
  return Boolean(parseNotifyEncryptionKey(process.env.NOTIFY_ENCRYPTION_KEY));
}

export function isValidDiscordUserId(id) {
  return typeof id === 'string' && DISCORD_USER_ID_REGEX.test(id.trim());
}

/**
 * Scrubs any Discord webhook URL (both explicit and pattern-matched) from arbitrary text.
 */
export function scrubDiscordSecrets(text, secretUrl = null) {
  let out = text == null ? '' : String(text);
  if (secretUrl && typeof secretUrl === 'string') {
    out = out.split(secretUrl).join('[REDACTED_WEBHOOK_URL]');
  }
  out = out.replace(SCRUB_WEBHOOK_REGEX, '[REDACTED_WEBHOOK_URL]');
  return out;
}

/**
 * Strictly validates a Discord webhook URL.
 * Returns normalized URL string if valid, or null if invalid.
 */
export function validateDiscordWebhookUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 512) return null;

  // Enforce canonical pattern before and after URL parsing to block ports (:443), userinfo (@),
  // query strings (?), fragments (#), backslashes, or extra path segments.
  const match = trimmed.match(WEBHOOK_REGEX);
  if (!match) return null;

  const token = match[2];
  if (token.includes('..') || token.startsWith('.') || token.endsWith('.')) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname !== 'discord.com' && parsed.hostname !== 'discordapp.com') return null;
    if (parsed.username || parsed.password || parsed.port || parsed.search || parsed.hash) return null;
    if (parsed.href !== trimmed) return null;
    return trimmed;
  } catch {
    return null;
  }
}

export function getWebhookLastFour(url) {
  if (typeof url !== 'string' || url.length < 4) return '****';
  return url.slice(-4);
}

/**
 * Encrypts a validated webhook URL using AES-256-GCM and a fresh 12-byte random IV.
 */
export function encryptWebhookUrl(plaintextUrl) {
  const key = parseNotifyEncryptionKey(process.env.NOTIFY_ENCRYPTION_KEY);
  if (!key) {
    throw new Error('NOTIFY_ENCRYPTION_KEY is not configured or invalid.');
  }
  const validated = validateDiscordWebhookUrl(plaintextUrl);
  if (!validated) {
    throw new Error('Invalid Discord webhook URL.');
  }

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(validated, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENCRYPTED_PREFIX}:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

/**
 * Decrypts a stored `v1:<iv>:<tag>:<ciphertext>` payload back into the webhook URL.
 */
export function decryptWebhookUrl(encoded) {
  const key = parseNotifyEncryptionKey(process.env.NOTIFY_ENCRYPTION_KEY);
  if (!key) {
    throw new Error('NOTIFY_ENCRYPTION_KEY is not configured or invalid.');
  }
  if (typeof encoded !== 'string') {
    throw new Error('Encrypted webhook payload is missing.');
  }

  const parts = encoded.split(':');
  if (parts.length !== 4 || parts[0] !== ENCRYPTED_PREFIX) {
    throw new Error('Unsupported encrypted webhook format.');
  }

  const iv = Buffer.from(parts[1], 'base64');
  const authTag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');

  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error('Malformed encrypted webhook payload.');
  }

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  const validated = validateDiscordWebhookUrl(decrypted);
  if (!validated) {
    throw new Error('Decrypted webhook URL failed validation.');
  }
  return validated;
}

/**
 * Escapes Discord markdown and neutralizes @everyone, @here, and <@...> sequences
 * in dynamic user/room/problem text.
 */
export function sanitizeDiscordText(input) {
  if (input == null) return '';
  let text = String(input);
  // Neutralize @everyone and @here (case-insensitive) and <@...> mention tokens
  text = text.replace(/@(everyone|here)/gi, '@\u200b$1');
  text = text.replace(/<@([^>]*)>/g, '<@\u200b$1>');
  // Neutralize bare <@ if malformed
  text = text.replace(/<@/g, '<@\u200b');
  // Escape Discord markdown metacharacters in dynamic text
  text = text.replace(/([\\*_~`|>#[\]])/g, '\\$1');
  return text;
}

/**
 * Formats multi-line Discord message under 2000 characters, truncating overflow items with "...and N more".
 */
export function buildBoundedDiscordLines(headerLines, bodyLines, footerLines = [], maxLen = 1990) {
  const safeMax = Math.min(1999, Math.max(100, maxLen));
  const full = [...headerLines, ...bodyLines, ...footerLines].join('\n');
  if (full.length <= safeMax) {
    return full;
  }

  const headerPart = headerLines.join('\n');
  const footerPart = footerLines.length > 0 ? `\n${footerLines.join('\n')}` : '';
  const kept = [];

  for (let i = 0; i < bodyLines.length; i++) {
    const remaining = bodyLines.length - (i + 1);
    const suffix = remaining > 0 ? `\n...and ${remaining} more` : '';
    const candidateLines = [...kept, bodyLines[i]];
    const candidate = `${headerPart ? `${headerPart}\n` : ''}${candidateLines.join('\n')}${suffix}${footerPart}`;
    if (candidate.length <= safeMax) {
      kept.push(bodyLines[i]);
    } else {
      const remAfter = bodyLines.length - kept.length;
      const truncNotice = remAfter > 0 ? `\n...and ${remAfter} more` : '';
      const built = `${headerPart ? `${headerPart}\n` : ''}${kept.join('\n')}${kept.length > 0 ? truncNotice : truncNotice.trimStart()}${footerPart}`;
      return built.slice(0, safeMax);
    }
  }

  return full.slice(0, safeMax);
}

/**
 * Truncates plain string safely under 2000 characters.
 */
export function truncateDiscordText(text, maxLen = 1990) {
  const safeMax = Math.min(1999, Math.max(50, maxLen));
  const str = String(text || '');
  if (str.length <= safeMax) return str;
  const suffix = '\n...and 1 more';
  return `${str.slice(0, safeMax - suffix.length)}${suffix}`;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(res, bodyJson) {
  const bodyRetry = bodyJson && typeof bodyJson.retry_after === 'number'
    ? bodyJson.retry_after * 1000
    : bodyJson && typeof bodyJson.retry_after === 'string'
      ? parseFloat(bodyJson.retry_after) * 1000
      : NaN;

  if (!Number.isNaN(bodyRetry) && bodyRetry >= 0) {
    return Math.min(10000, Math.round(bodyRetry));
  }

  const hdr = res?.headers?.get?.('retry-after');
  if (hdr) {
    const num = parseFloat(hdr);
    if (!Number.isNaN(num) && num >= 0) {
      return Math.min(10000, Math.round(num * 1000));
    }
  }
  return 1000;
}

/**
 * Posts a Discord webhook payload safely.
 * Never throws; returns structured result `{ ok, status, disableConfig, rateLimited, error, attempts }`.
 *
 * @param {string} url
 * @param {{ content: string, allowedMentionsUsers?: string[] }} payload
 * @param {{ fetchImpl?: Function, sleepImpl?: Function, timeoutMs?: number }} [options]
 */
export async function postDiscordWebhook(url, payload, options = {}) {
  const validatedUrl = validateDiscordWebhookUrl(url);
  if (!validatedUrl) {
    return {
      ok: false,
      status: 0,
      disableConfig: false,
      rateLimited: false,
      attempts: 0,
      error: 'Invalid Discord webhook URL.',
    };
  }

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const sleepImpl = options.sleepImpl || defaultSleep;
  const timeoutMs = options.timeoutMs ?? 8000;

  const allowedUsers = [...new Set(
    (Array.isArray(payload?.allowedMentionsUsers) ? payload.allowedMentionsUsers : [])
      .map((id) => String(id).trim())
      .filter((id) => isValidDiscordUserId(id))
  )];

  const rawContent = String(payload?.content || '');
  const content = rawContent.length >= 2000 ? truncateDiscordText(rawContent, 1990) : rawContent;

  const body = JSON.stringify({
    content,
    allowed_mentions: {
      parse: [],
      users: allowedUsers,
    },
    flags: 4, // Suppress embeds
  });

  for (let attempt = 1; attempt <= 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    try {
      const res = await fetchImpl(validatedUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        redirect: 'manual',
        signal: controller.signal,
      });

      clearTimeout(timer);

      if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
        return {
          ok: false,
          status: res.status || 302,
          disableConfig: false,
          rateLimited: false,
          attempts: attempt,
          error: `Discord webhook redirect rejected (HTTP ${res.status || 302}).`,
        };
      }

      if (res.status >= 200 && res.status < 300) {
        return {
          ok: true,
          status: res.status,
          disableConfig: false,
          rateLimited: false,
          attempts: attempt,
          error: null,
        };
      }

      if (res.status === 401 || res.status === 404) {
        return {
          ok: false,
          status: res.status,
          disableConfig: true,
          rateLimited: false,
          attempts: attempt,
          error: `Discord webhook returned HTTP ${res.status}; webhook disabled.`,
        };
      }

      if (res.status === 429) {
        let bodyJson = null;
        try {
          bodyJson = await res.json();
        } catch {
          bodyJson = null;
        }
        if (attempt === 1) {
          const waitMs = parseRetryAfterMs(res, bodyJson);
          await sleepImpl(waitMs);
          continue;
        }
        return {
          ok: false,
          status: 429,
          disableConfig: false,
          rateLimited: true,
          attempts: attempt,
          error: 'Discord webhook rate limited (429) after retry.',
        };
      }

      return {
        ok: false,
        status: res.status,
        disableConfig: false,
        rateLimited: false,
        attempts: attempt,
        error: `Discord webhook returned HTTP ${res.status}.`,
      };
    } catch (err) {
      clearTimeout(timer);
      const safeErrMsg = scrubDiscordSecrets(
        err?.name === 'AbortError'
          ? `Discord webhook request timed out after ${timeoutMs}ms.`
          : err?.message || 'Discord webhook request failed.',
        validatedUrl
      );
      return {
        ok: false,
        status: 0,
        disableConfig: false,
        rateLimited: false,
        attempts: attempt,
        error: safeErrMsg,
      };
    }
  }

  return {
    ok: false,
    status: 429,
    disableConfig: false,
    rateLimited: true,
    attempts: 2,
    error: 'Discord webhook rate limited (429).',
  };
}
