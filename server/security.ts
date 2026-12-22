import crypto from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

export function setSecurityHeaders(res: ServerResponse): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
}

export function timingSafeStringEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) {
    // Perform equal-length compare to avoid short-circuit timing discrepancy
    if (b.length > 0) {
      crypto.timingSafeEqual(b, b);
    }
    return false;
  }
  if (a.length === 0) return true;
  return crypto.timingSafeEqual(a, b);
}

export function extractApiToken(req: IncomingMessage): string | null {
  const headerToken = req.headers["x-api-token"];
  if (typeof headerToken === "string" && headerToken.trim()) {
    return headerToken.trim();
  }
  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    return token || null;
  }
  return null;
}

export function verifyApiToken(req: IncomingMessage, configuredToken: string): boolean {
  if (!configuredToken) return true;
  const provided = extractApiToken(req);
  if (!provided) return false;
  return timingSafeStringEqual(provided, configuredToken);
}

export function parseBooleanEnv(raw?: string): boolean {
  if (!raw) return false;
  const norm = raw.trim().toLowerCase();
  return norm === "true" || norm === "1" || norm === "yes";
}

export function decodeSubsonicPassword(rawPassword: string): string | null {
  if (/^enc:/i.test(rawPassword)) {
    const hex = rawPassword.slice(4);
    if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
      return null;
    }
    return Buffer.from(hex, "hex").toString("utf8");
  }
  return rawPassword;
}

export interface SubsonicAuthConfig {
  username?: string;
  password?: string;
}

export function isSubsonicAuthEnabled(config?: SubsonicAuthConfig): boolean {
  const user = (config?.username ?? process.env.IQLEX_SUBSONIC_USER ?? "").trim();
  const pass = (config?.password ?? process.env.IQLEX_SUBSONIC_PASS ?? "").trim();
  return Boolean(user || pass);
}

export function verifySubsonicCredentials(
  params: URLSearchParams,
  config?: SubsonicAuthConfig
): boolean {
  const expectedUser = (config?.username ?? process.env.IQLEX_SUBSONIC_USER ?? "").trim();
  const expectedPass = (config?.password ?? process.env.IQLEX_SUBSONIC_PASS ?? "").trim();

  // Zero-config open on localhost when neither credential is configured
  if (!expectedUser && !expectedPass) {
    return true;
  }
  // Fail-closed if only one of username/password is configured
  if (!expectedUser || !expectedPass) {
    return false;
  }

  const providedUser = (params.get("u") || "").trim();
  if (!providedUser || !timingSafeStringEqual(providedUser, expectedUser)) {
    return false;
  }

  // Standard Subsonic token+salt auth: t = MD5(password + salt)
  const token = (params.get("t") || "").trim();
  const salt = params.get("s") || "";
  if (token && salt) {
    const expectedDigest = crypto
      .createHash("md5")
      .update(`${expectedPass}${salt}`, "utf8")
      .digest("hex");
    return timingSafeStringEqual(token.toLowerCase(), expectedDigest.toLowerCase());
  }

  // Plaintext or hex-encoded (enc:...) password auth
  const rawPass = params.get("p");
  if (rawPass !== null && rawPass !== "") {
    const decoded = decodeSubsonicPassword(rawPass);
    if (decoded === null) return false;
    return timingSafeStringEqual(decoded, expectedPass);
  }

  return false;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
}

export class SlidingWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly nowFn: () => number;
  private readonly buckets = new Map<string, number[]>();
  private checkCounter = 0;

  constructor(options: { maxRequests?: number; windowMs?: number; nowFn?: () => number } = {}) {
    const parsedMax =
      typeof options.maxRequests === "number" && Number.isFinite(options.maxRequests)
        ? Math.floor(options.maxRequests)
        : 60;
    this.maxRequests = Math.max(1, parsedMax);
    this.windowMs =
      typeof options.windowMs === "number" && options.windowMs > 0 ? options.windowMs : 60_000;
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  private pruneAll(cutoff: number): void {
    for (const [key, timestamps] of this.buckets.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        this.buckets.delete(key);
      } else if (fresh.length !== timestamps.length) {
        this.buckets.set(key, fresh);
      }
    }
  }

  check(clientKey: string): RateLimitResult {
    const now = this.nowFn();
    const cutoff = now - this.windowMs;
    this.checkCounter += 1;
    if (this.checkCounter % 256 === 0) {
      this.pruneAll(cutoff);
    }

    const existing = this.buckets.get(clientKey) || [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      this.buckets.set(clientKey, active);
      const oldest = active[0];
      const retryAfterMs = Math.max(1000, oldest + this.windowMs - now);
      return {
        allowed: false,
        limit: this.maxRequests,
        remaining: 0,
        retryAfterSec: Math.ceil(retryAfterMs / 1000)
      };
    }

    active.push(now);
    this.buckets.set(clientKey, active);
    return {
      allowed: true,
      limit: this.maxRequests,
      remaining: Math.max(0, this.maxRequests - active.length),
      retryAfterSec: 0
    };
  }
}

export function extractClientIp(req: IncomingMessage, trustProxy = false): string {
  if (trustProxy) {
    const xff = req.headers["x-forwarded-for"];
    if (typeof xff === "string" && xff.trim()) {
      const first = xff.split(",")[0]?.trim();
      if (first) return first;
    }
  }
  return req.socket?.remoteAddress || "127.0.0.1";
}
