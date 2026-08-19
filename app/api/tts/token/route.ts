import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

type Provider = "auto" | "edge" | "google";

function parseGoogleCredentials() {
  const raw = process.env.GOOGLE_CLOUD_TTS_CREDENTIALS || process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    try {
      return JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
    } catch {
      return null;
    }
  }
}

async function synthesizeWithEdge(text: string, languageCode: string) {
  // Keep this optional so a missing Edge package never prevents the classroom
  // from reaching its Google/browser fallbacks.
  const dynamicImport = new Function("name", "return import(name)") as (name: string) => Promise<any>;
  const edge = await dynamicImport("edge-tts-universal");
  // Keep one stable teacher identity per classroom language. Relying on the
  // first result from Edge's voice list can choose a different voice after a
  // refresh or package update, which sounded like two TTS engines to pupils.
  const preferredVoice:Record<string,string>={
    "en-IN":"en-IN-NeerjaNeural",
    "ml-IN":"ml-IN-SobhanaNeural",
  };
  const preferred=preferredVoice[languageCode];
  let voiceName=preferred;
  // Known classroom languages use their fixed voice directly. This avoids a
  // separate online voice-list request before every paragraph. Other future
  // languages still resolve through Edge's catalogue.
  if(!voiceName){
    const manager = await edge.VoicesManager.create();
    const voices = await manager.find({ Locale: languageCode });
    const voice = Array.isArray(voices) ? voices[0] : voices;
    if (!voice) throw new Error(`No Edge voice for ${languageCode}`);
    voiceName = voice.ShortName || voice.shortName || voice.Name || voice.name;
  }
  const result = await new edge.EdgeTTS(text, voiceName).synthesize();
  const bytes = Buffer.from(await result.audio.arrayBuffer());
  return { provider: "edge", audio: bytes.toString("base64"), mimeType: result.audio.type || "audio/mpeg", subtitle: result.subtitle || [] };
}

async function synthesizeWithGoogle(text: string, languageCode: string) {
  const credentials = parseGoogleCredentials();
  if (!credentials) throw new Error("Google Cloud TTS is not configured");
  const { google } = await import("googleapis");
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ["https://www.googleapis.com/auth/cloud-platform"],
  });
  const client = await auth.getClient();
  const token = await client.getAccessToken();
  if (!token.token) throw new Error("Could not authorize Google Cloud TTS");
  const response = await fetch("https://texttospeech.googleapis.com/v1/text:synthesize", {
    method: "POST",
    headers: { Authorization: `Bearer ${token.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      input: { text },
      voice: { languageCode },
      audioConfig: { audioEncoding: "MP3" },
    }),
  });
  if (!response.ok) throw new Error(`Google Cloud TTS returned ${response.status}`);
  const data = await response.json();
  if (!data.audioContent) throw new Error("Google Cloud TTS returned no audio");
  return { provider: "google", audio: data.audioContent as string, mimeType: "audio/mpeg", subtitle: [] };
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    // Formula tokens are tiny, but the same Edge endpoint also serves
    // complete textbook paragraphs. Keep a firm upper bound while allowing
    // natural paragraph-sized narration instead of truncating at 120 chars.
    const text = String(body.text || "").trim().slice(0, 2400);
    const languageCode = String(body.languageCode || "en-IN").slice(0, 16);
    const provider = (["auto", "edge", "google"].includes(body.provider) ? body.provider : "auto") as Provider;
    if (!text) return NextResponse.json({ error: "Text is required" }, { status: 400 });

    if (provider === "auto" || provider === "edge") {
      try {
        return NextResponse.json(await synthesizeWithEdge(text, languageCode));
      } catch (error) {
        if (provider === "edge") return NextResponse.json({ error: String(error) }, { status: 503 });
      }
    }
    try {
      return NextResponse.json(await synthesizeWithGoogle(text, languageCode));
    } catch (error) {
      return NextResponse.json({ provider: "browser", error: String(error) }, { status: 503 });
    }
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
