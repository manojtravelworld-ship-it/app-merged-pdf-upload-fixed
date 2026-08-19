"use client";

export type AudioOwner = "classroom" | "doubt" | "preview";
type Stopper = () => void;

let owner: AudioOwner | null = null;
let generation = 0;
const stoppers = new Map<AudioOwner, Stopper>();

/**
 * Global AudioPlaybackManager.
 *
 * Browser speech, classroom audio, and Gemini Live all enter the same arbiter.
 * Claiming a channel immediately stops the previous channel. Components can
 * register a hard-stop callback for WebAudio/MediaStream resources that
 * speechSynthesis.cancel() cannot reach.
 */
export const AudioPlaybackManager = {
  register(channel: AudioOwner, stop: Stopper) {
    stoppers.set(channel, stop);
    return () => { if (stoppers.get(channel) === stop) stoppers.delete(channel); };
  },
  claim(channel: AudioOwner) {
    if (owner && owner !== channel) {
      try { stoppers.get(owner)?.(); } catch {}
      try { window.speechSynthesis?.cancel(); } catch {}
    }
    owner = channel;
    generation += 1;
    return generation;
  },
  current() { return { owner, generation }; },
  isCurrent(channel: AudioOwner, token: number) { return owner === channel && generation === token; },
  release(channel: AudioOwner, token?: number) {
    if (owner === channel && (token === undefined || token === generation)) owner = null;
  },
  stopAll() {
    for (const stop of stoppers.values()) try { stop(); } catch {}
    try { window.speechSynthesis?.cancel(); } catch {}
    owner = null;
    generation += 1;
  },
};

/** Backwards-compatible name used by the existing classroom/doubt code. */
export const audioSession = AudioPlaybackManager;
