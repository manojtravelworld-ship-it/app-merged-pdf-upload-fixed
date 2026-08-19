import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { verifySession } from "@/lib/session-sign";
import { enforceRateLimit } from "@/lib/rate-limit";

const PROTECTED_PREFIXES: Record<string, "parent" | "school" | "admin"> = {
  "/parent": "parent",
  "/school": "school",
  "/admin": "admin",
  // Admin APIs are role-guarded too — page-level guarding alone leaves
  // every /api/admin endpoint (users, stats, subscriptions, billing
  // actions) callable by anyone who knows the URL.
  "/api/admin": "admin",
};

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  // Every API request receives a small distributed safety budget. Expensive
  // AI/render endpoints get a tighter budget below. Production has no
  // process-memory fallback; Upstash/KV must be configured.
  if (pathname.startsWith("/api/")) {
    const forwarded = req.headers.get("x-forwarded-for") || "unknown";
    const ip = forwarded.split(",")[0].trim().slice(0, 100);
    const expensive = /\/(manim|gemini|tts|material|textbook|files)\//i.test(pathname);
    try {
      const result = await enforceRateLimit(`api:${ip}:${expensive ? "expensive" : "general"}`, expensive ? 30 : 120, 60);
      if (!result.allowed) {
        return NextResponse.json({ error: "Too many requests. Please try again shortly." }, { status: 429, headers: { "Retry-After": String(Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000))), "X-RateLimit-Limit": String(result.limit), "X-RateLimit-Remaining": String(result.remaining) } });
      }
    } catch (error: any) {
      // In production fail closed: allowing requests without a central store
      // would defeat the distributed limiter on serverless instances.
      if (process.env.NODE_ENV === "production" || process.env.AI_GURU_PRODUCTION === "1") {
        return NextResponse.json({ error: "Production rate limiting is not configured." }, { status: 503 });
      }
    }
  }

  const prefix = Object.keys(PROTECTED_PREFIXES).find((p) => pathname.startsWith(p));
  if (!prefix) return NextResponse.next();

  const isApi = pathname.startsWith("/api/");
  const deny = () => isApi
    ? NextResponse.json({ error: "Admin access required." }, { status: 401 })
    : (() => {
        const loginUrl = new URL("/login", req.url);
        loginUrl.searchParams.set("next", pathname);
        return NextResponse.redirect(loginUrl);
      })();

  const raw = req.cookies.get("gg_session")?.value;
  // Signature verified BEFORE the role is trusted — an unsigned or
  // tampered cookie (including the old plain-JSON format) is a denial,
  // not a fallback.
  const parsed = await verifySession<{ role?: string }>(raw);
  if (!parsed) return deny();

  const requiredRole = PROTECTED_PREFIXES[prefix];
  if (parsed.role !== requiredRole && parsed.role !== "admin") return deny();

  return NextResponse.next();
}

export const config = {
  matcher: ["/parent/:path*", "/school/:path*", "/admin/:path*", "/api/:path*"],
};
