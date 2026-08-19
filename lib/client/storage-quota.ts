"use client";

export type StorageUsage = { usage: number; quota: number; ratio: number };

let monitorTimer: number | null = null;
let running = false;

export async function getStorageUsage(): Promise<StorageUsage | null> {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) return null;
  try {
    const estimate = await navigator.storage.estimate();
    const usage = Number(estimate.usage || 0);
    const quota = Number(estimate.quota || 0);
    return { usage, quota, ratio: quota > 0 ? usage / quota : 0 };
  } catch {
    return null;
  }
}

/**
 * Starts a lightweight quota watcher. At 80% usage it asks cache owners to
 * prune temporary data. The event is intentionally app-local so every cache
 * implementation can decide what is safe to delete.
 */
export function startStorageQuotaMonitor(options?: { intervalMs?: number; threshold?: number }): () => void {
  if (running || typeof window === "undefined") return () => {};
  running = true;
  const intervalMs = options?.intervalMs ?? 60_000;
  const threshold = options?.threshold ?? 0.8;

  const check = async () => {
    const usage = await getStorageUsage();
    if (usage && usage.ratio >= threshold) {
      window.dispatchEvent(new CustomEvent("ai-guru:storage-pressure", { detail: usage }));
    }
  };

  void check();
  monitorTimer = window.setInterval(check, intervalMs);
  return () => stopStorageQuotaMonitor();
}

export function stopStorageQuotaMonitor() {
  if (monitorTimer !== null && typeof window !== "undefined") window.clearInterval(monitorTimer);
  monitorTimer = null;
  running = false;
}
