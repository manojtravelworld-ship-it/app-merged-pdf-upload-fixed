"use client";

/**
 * Downloadable, fully local Piper TTS.
 *
 * The Piper web runtime is cached alongside the voice models. Voice models
 * themselves are stored by piper-tts-web in Origin Private File System
 * (OPFS), so they survive reloads without placing 100+ MB in localStorage.
 */
export type PiperStatus = "not-downloaded" | "downloading" | "ready" | "error";

const STATUS_KEY = "ai-guru:piper-tts-status";
const RUNTIME_CACHE = "ai-guru-piper-runtime-v1";
const RUNTIME_URL = "https://esm.sh/@realtimex/piper-tts-web@1.1.1?bundle";

export const PIPER_VOICES = {
  english: "en_US-hfc_female-medium",
  malayalam: "ml_IN-meera-medium",
} as const;

type PiperModule = {
  download: (voiceId: string, progress?: (value: { loaded?: number; total?: number; url?: string }) => void) => Promise<void>;
  predict: (input: { text: string; voiceId: string }, progress?: (value: unknown) => void) => Promise<Blob>;
  stored: () => Promise<string[]>;
};

let modulePromise: Promise<PiperModule> | null = null;

function setStatus(value: PiperStatus) {
  if (typeof window !== "undefined") localStorage.setItem(STATUS_KEY, value);
}

async function importUrl(url: string): Promise<PiperModule> {
  // Keep the URL opaque to Next/Webpack: it is an installed runtime asset,
  // not a server-side dependency.
  const dynamicImport = new Function("url", "return import(url)") as (url: string) => Promise<PiperModule>;
  return dynamicImport(url);
}

async function loadRuntime(): Promise<PiperModule> {
  if (modulePromise) return modulePromise;
  modulePromise = (async () => {
    if (typeof window === "undefined") throw new Error("Piper is available in the browser only.");
    const cache = await caches.open(RUNTIME_CACHE);
    let response = await cache.match(RUNTIME_URL);
    if (!response) {
      response = await fetch(RUNTIME_URL);
      if (!response.ok) throw new Error(`Could not download Piper runtime (${response.status}).`);
      await cache.put(RUNTIME_URL, response.clone());
    }
    // esm.sh deliberately writes dependency specifiers as root-relative
    // paths (for example "/node/buffer.mjs"). A cached module is imported
    // from a blob URL, which has no host against which those paths can be
    // resolved, so make them absolute before storing/executing the module.
    let rawSource = await response.text();
    // esm.sh's first response can be a tiny re-export shim. Fetch the
    // actual bundled module so its runtime constants can also be corrected
    // and cached, instead of letting the browser import it unmodified.
    const bundlePath = rawSource.match(/from\s*["'](\/[^"']+\.mjs)["']/)?.[1];
    if (bundlePath) {
      const bundleUrl = `https://esm.sh${bundlePath}`;
      let bundleResponse = await cache.match(bundleUrl);
      if (!bundleResponse) {
        bundleResponse = await fetch(bundleUrl);
        if (!bundleResponse.ok) throw new Error(`Could not download Piper bundle (${bundleResponse.status}).`);
        await cache.put(bundleUrl, bundleResponse.clone());
      }
      rawSource = await bundleResponse.text();
    }
    const source = rawSource
      .replace(/(["'])\/(?!\/)/g, "$1https://esm.sh/")
      // The wrapper's old cdnjs base does not contain ORT's JSEP module.
      // jsDelivr serves the complete official npm dist, including the
      // module and WASM files selected by ONNX Runtime at run time.
      .replaceAll(
        "https://cdnjs.cloudflare.com/ajax/libs/onnxruntime-web/1.18.0/",
        "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/",
      );
    const objectUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    try {
      return await importUrl(objectUrl);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  })().catch(error => {
    modulePromise = null;
    throw error;
  });
  return modulePromise;
}

function voiceFor(language: string) {
  const value = String(language || "").toLowerCase();
  return value.startsWith("ml") || value.includes("malayalam")
    ? PIPER_VOICES.malayalam
    : PIPER_VOICES.english;
}

export const piperTTS = {
  getStatus(): PiperStatus {
    if (typeof window === "undefined") return "not-downloaded";
    return (localStorage.getItem(STATUS_KEY) as PiperStatus) || "not-downloaded";
  },

  async refreshStatus(): Promise<PiperStatus> {
    try {
      const runtime = await loadRuntime();
      const voices = await runtime.stored();
      // Model files alone are not enough: "ready" also means ONNX and the
      // phonemizer completed the warm-up synthesis successfully.
      const ready = this.getStatus() === "ready"
        && Object.values(PIPER_VOICES).every(voice => voices.includes(voice));
      const next: PiperStatus = ready ? "ready" : "not-downloaded";
      setStatus(next);
      return next;
    } catch {
      return this.getStatus() === "ready" ? "ready" : "not-downloaded";
    }
  },

  async download(onProgress?: (percent: number) => void): Promise<void> {
    setStatus("downloading");
    onProgress?.(0);
    try {
      const runtime = await loadRuntime();
      const voices = Object.values(PIPER_VOICES);
      for (let index = 0; index < voices.length; index++) {
        await runtime.download(voices[index], progress => {
          const loaded = Number(progress?.loaded || 0);
          const total = Math.max(1, Number(progress?.total || 1));
          const withinVoice = Math.max(0, Math.min(1, loaded / total));
          onProgress?.(Math.round(((index + withinVoice) / voices.length) * 96));
        });
      }
      // Warm both voices once. Besides verifying the models, this downloads
      // and caches Piper's ONNX/phonemizer WASM while the student is online.
      await runtime.predict({ text: "Ready.", voiceId: PIPER_VOICES.english });
      onProgress?.(98);
      await runtime.predict({ text: "തയ്യാർ.", voiceId: PIPER_VOICES.malayalam });
      onProgress?.(100);
      setStatus("ready");
    } catch (error) {
      setStatus("error");
      throw error;
    }
  },

  async synthesize(text: string, language: string): Promise<Blob> {
    if (this.getStatus() !== "ready") throw new Error("Piper voices are not downloaded.");
    const runtime = await loadRuntime();
    return runtime.predict({ text: String(text || "").trim(), voiceId: voiceFor(language) });
  },
};
