// Shared helpers for the waitlist edge functions.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { COPY } from "./copy.ts";

/** Fills {name}-style placeholders in a message from copy.ts. */
export function fill(s: string, vars: Record<string, string> = {}): string {
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
}

const DEFAULT_ORIGINS = "https://burrowandden.app,https://www.burrowandden.app";
const allowedOrigins = (Deno.env.get("ALLOWED_ORIGINS") ?? DEFAULT_ORIGINS)
  .split(",").map((s) => s.trim()).filter(Boolean);

export const SITE_URL = (Deno.env.get("SITE_URL") ?? "https://burrowandden.app").replace(/\/$/, "");

let _db: SupabaseClient | null = null;
export function db(): SupabaseClient {
  if (!_db) {
    _db = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
  }
  return _db;
}

function corsHeaders(origin: string | null): Record<string, string> {
  const h: Record<string, string> = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
  if (origin && allowedOrigins.includes(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

export function json(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(req.headers.get("origin")),
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Wraps a handler with CORS, method/origin checks, JSON parsing and error handling. */
export function serve(handler: (req: Request, body: Record<string, unknown>) => Promise<Response>) {
  Deno.serve(async (req) => {
    const origin = req.headers.get("origin");
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    try {
      if (req.method !== "POST") throw new HttpError(405, "Method not allowed.");
      if (!origin || !allowedOrigins.includes(origin)) throw new HttpError(403, "Forbidden.");
      const raw = await req.text();
      if (raw.length > 16_384) throw new HttpError(413, "Request too large.");
      let body: unknown;
      try { body = JSON.parse(raw); } catch { throw new HttpError(400, "Invalid request."); }
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Invalid request.");
      return await handler(req, body as Record<string, unknown>);
    } catch (err) {
      if (err instanceof HttpError) return json(req, err.status, { error: err.message });
      console.error(err);
      return json(req, 500, { error: COPY.server.genericError });
    }
  });
}

// ---- Validation -----------------------------------------------------------

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Optional trimmed string, empty → null, too long → 400. */
export function optStr(v: unknown, max: number, field: string): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") throw new HttpError(400, fill(COPY.server.invalidField, { field }));
  const s = v.trim().replace(/[\u0000-\u001F\u007F]/g, "");
  if (!s) return null;
  if (s.length > max) throw new HttpError(400, fill(COPY.server.fieldTooLong, { field }));
  return s;
}

export function oneOf<T extends string>(v: unknown, allowed: readonly T[], field: string, fallback?: T): T {
  if ((v === undefined || v === null || v === "") && fallback !== undefined) return fallback;
  if (typeof v === "string" && (allowed as readonly string[]).includes(v)) return v as T;
  throw new HttpError(400, fill(COPY.server.invalidField, { field }));
}

export function manyOf<T extends string>(v: unknown, allowed: readonly T[], field: string): T[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new HttpError(400, fill(COPY.server.invalidField, { field }));
  const out = new Set<T>();
  for (const x of v) out.add(oneOf(x, allowed, field));
  return [...out];
}

// ---- Crypto ---------------------------------------------------------------

export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 256-bit random token, base64url (43 chars). */
export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export const TOKEN_RE = /^[A-Za-z0-9_-]{40,64}$/;

// ---- Rate limiting --------------------------------------------------------

export function clientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  return (xff?.split(",")[0] ?? req.headers.get("cf-connecting-ip") ?? "unknown").trim();
}

/** Hash with a server-side salt so raw IPs and emails never reach the rate_limit table. */
export async function hashKey(kind: string, value: string): Promise<string> {
  const salt = Deno.env.get("RATE_LIMIT_SALT") ?? "";
  return `${kind}:${await sha256Hex(salt + "|" + value)}`;
}

/** Throws 429 when over the limit. Fails open if the database call errors. */
export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<void> {
  const { data, error } = await db().rpc("hit_rate_limit", {
    p_key: key, p_limit: limit, p_window_seconds: windowSeconds,
  });
  if (error) { console.error("rate limit error", error); return; }
  if (data === false) throw new HttpError(429, COPY.server.rateLimited);
}

// ---- Cloudflare Turnstile (only enforced when TURNSTILE_SECRET_KEY is set) ----

export async function verifyTurnstile(token: unknown, ip: string): Promise<void> {
  const secret = Deno.env.get("TURNSTILE_SECRET_KEY");
  if (!secret) return;
  if (typeof token !== "string" || !token || token.length > 2048) {
    throw new HttpError(400, COPY.server.checkMissing);
  }
  const form = new FormData();
  form.append("secret", secret);
  form.append("response", token);
  if (ip !== "unknown") form.append("remoteip", ip);
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  const out = await res.json().catch(() => ({ success: false }));
  if (!out.success) throw new HttpError(400, COPY.server.checkFailed);
}
