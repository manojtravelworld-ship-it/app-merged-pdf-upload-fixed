import { NextResponse } from "next/server";

/**
 * Proxies to the Manim render worker (workers/manim-render-worker). Matches
 * the app's existing worker-proxy shape (see lib/math-ocr-client.ts):
 * MATH_OCR_WORKER_URL / MATH_OCR_SHARED_SECRET -> MANIM_WORKER_URL /
 * MANIM_WORKER_SHARED_SECRET. Add both to env.example / your deployment env.
 *
 * BYOK: the client's own Gemini key (from lib/student-key.ts, held client
 * side) is forwarded in the request body as `apiKey` and passed straight
 * through to the worker — this route never stores it.
 */
function workerBase(): string {
  const endpoint = process.env.MANIM_WORKER_URL?.trim();
  if (!endpoint) throw new Error("MANIM_WORKER_URL not configured");
  return endpoint.replace(/\/$/, "");
}

function workerHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (process.env.MANIM_WORKER_SHARED_SECRET) {
    headers["X-AI-Guru-Secret"] = process.env.MANIM_WORKER_SHARED_SECRET;
  }
  return headers;
}

export async function POST(req: Request) {
  const { paragraphEnglish, apiKey } = await req.json();
  if (!paragraphEnglish) {
    return NextResponse.json({ error: "Missing 'paragraphEnglish'." }, { status: 400 });
  }
  if (!apiKey) {
    return NextResponse.json({ error: "Missing 'apiKey' (add a Gemini key in Settings > Brain1 first)." }, { status: 400 });
  }
  try {
    const r = await fetch(`${workerBase()}/v1/render`, {
      method: "POST",
      headers: workerHeaders(),
      body: JSON.stringify({ paragraphEnglish, apiKey }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) {
      return NextResponse.json({ error: `Manim worker failed (${r.status})` }, { status: 502 });
    }
    const data = await r.json();
    return NextResponse.json(data);
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Could not reach the Manim render worker." }, { status: 502 });
  }
}

export async function GET(req: Request) {
  const jobId = new URL(req.url).searchParams.get("jobId");
  if (!jobId) {
    return NextResponse.json({ error: "Missing 'jobId'." }, { status: 400 });
  }
  try {
    const r = await fetch(`${workerBase()}/v1/render/${jobId}`, {
      headers: workerHeaders(),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) {
      return NextResponse.json({ error: `Manim worker failed (${r.status})` }, { status: 502 });
    }
    const data = await r.json();
    // The worker returns a path relative to its own /renders static mount;
    // rewrite to an absolute URL so the browser <video> can load it directly.
    if (data.videoUrl) data.videoUrl = `${workerBase()}${data.videoUrl}`;
    return NextResponse.json(data);
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Could not reach the Manim render worker." }, { status: 502 });
  }
}
