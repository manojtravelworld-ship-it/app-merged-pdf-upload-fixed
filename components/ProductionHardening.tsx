"use client";

import { useEffect } from "react";
import { startStorageQuotaMonitor } from "@/lib/client/storage-quota";
import { pruneTtsCache } from "@/lib/client/tts-cache";
import { pruneLocalLessonCaches } from "@/lib/client/lesson-cache";

export function ProductionHardening() {
  useEffect(() => {
    const stop = startStorageQuotaMonitor({ threshold: 0.8 });
    const onPressure = () => {
      void pruneTtsCache({ targetBytes: 20 * 1024 * 1024 });
      pruneLocalLessonCaches(60);
    };
    window.addEventListener("ai-guru:storage-pressure", onPressure);
    return () => {
      window.removeEventListener("ai-guru:storage-pressure", onPressure);
      stop();
    };
  }, []);
  return null;
}
