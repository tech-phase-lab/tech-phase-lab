import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Apple Pay through PayPal: Apple checks this file when the domain is registered for Apple Pay in the PayPal account
// (https://developer.paypal.com/docs/checkout/apm/apple-pay/#register-your-live-domain). Off unless
// RESOLUTE_APPLE_PAY_ENABLED=true, and served only when the owner has put PayPal's file in the repository at
// lib/resolute/apple-pay/apple-developer-merchantid-domain-association (downloaded from PayPal; public, no secret).
// Otherwise 404, exactly as today. Registering the live domain in PayPal stays the owner's step.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const APPLE_PAY_ASSOCIATION_FILE = join("lib", "resolute", "apple-pay", "apple-developer-merchantid-domain-association");
const missing = () => new Response("Not Found", { status: 404, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" } });

export async function GET() {
  if (process.env.RESOLUTE_APPLE_PAY_ENABLED !== "true") return missing();
  try {
    const text = await readFile(join(process.cwd(), APPLE_PAY_ASSOCIATION_FILE), "utf8");
    // PayPal's file is a single line of hex-like text; anything else is not served.
    if (!text.trim() || text.length > 65536 || !/^[\x20-\x7e\r\n]+$/.test(text)) return missing();
    return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
  } catch { return missing(); }
}
