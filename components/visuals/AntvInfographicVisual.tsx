"use client";
import { useEffect, useRef, useState } from "react";
import { loadAntVInfographic, visualToAntVSyntax } from "@/lib/antv-infographic";
import type { Visual } from "@/lib/visual-schema";
import { InfographicVisual } from "./InfographicVisual";

export function AntvInfographicVisual({ visual }: { visual: Visual }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<any>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const Infographic = await loadAntVInfographic();
        if (cancelled || !hostRef.current) return;
        hostRef.current.innerHTML = "";
        const instance = new Infographic({
          container: hostRef.current,
          width: "100%",
          height: 420,
          padding: 24,
          editable: true,
        });
        instanceRef.current = instance;
        instance.render(visualToAntVSyntax(visual));
      } catch (e) {
        console.warn("AntV infographic unavailable; using deterministic fallback", e);
        if (!cancelled) setError(true);
      }
    })();
    return () => {
      cancelled = true;
      try { instanceRef.current?.destroy?.(); } catch {}
      instanceRef.current = null;
    };
  }, [visual]);

  if (error) return <InfographicVisual visual={visual as any} />;
  return <div ref={hostRef} className="antv-infographic min-h-[220px] w-full overflow-auto rounded-xl bg-white" aria-label="AI generated infographic" />;
}
