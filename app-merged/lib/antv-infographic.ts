/**
 * AntV Infographic bridge.
 *
 * AI Guru loads the pinned AntV browser build on demand so the existing
 * Next.js dependency graph stays stable. If AntV is unavailable, the caller
 * falls back to AI Guru's deterministic SVG/card renderers.
 */
export const ANTV_VERSION = "0.2.14";
export const ANTV_SCRIPT_SRC = `https://unpkg.com/@antv/infographic@${ANTV_VERSION}/dist/infographic.min.js`;

let loader: Promise<any> | null = null;

export function loadAntVInfographic(): Promise<any> {
  if (typeof window === "undefined") return Promise.reject(new Error("AntV requires a browser"));
  const existing = (window as any).AntVInfographic?.Infographic;
  if (existing) return Promise.resolve(existing);
  if (loader) return loader;
  loader = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = ANTV_SCRIPT_SRC;
    script.async = true;
    script.onload = () => {
      const Ctor = (window as any).AntVInfographic?.Infographic;
      if (Ctor) resolve(Ctor);
      else reject(new Error("AntV loaded without a global constructor"));
    };
    script.onerror = () => reject(new Error("Could not load AntV Infographic"));
    document.head.appendChild(script);
  });
  return loader;
}

function clean(value: unknown, max = 180): string {
  return String(value ?? "").replace(/\r?\n/g, " ").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}
function line(text: string, indent = 2) { return `${" ".repeat(indent)}${text}`; }

/**
 * AntV's own package ships ~100 real template IDs (structure + visual skin
 * combos) — verified directly against @antv/infographic@0.2.14's
 * src/templates/built-in.ts, not guessed from docs. Previously this bridge
 * only ever emitted 5 IDs (one of which, bare "compare-binary-horizontal",
 * isn't a real registered template at all — it needs a skin suffix like
 * "-simple-vs"). This picker rotates deterministically across a curated
 * subset of the *actually valid* IDs so a deck of several sections doesn't
 * render the same visual skin over and over. "Deterministic" matters here:
 * the same section content must always render the same way (stable across
 * reloads/replays), so the pick is a hash of the section's own title/label
 * text, never Math.random().
 */
function pick<T>(seed: string, options: T[]): T {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return options[hash % options.length];
}

/** Convert AI Guru's grounded information-graphic schema to AntV syntax. */
export function visualToAntVSyntax(visual: any): string {
  const type = visual?.type;
  const title = clean(visual?.title || "");
  const seed = title || JSON.stringify(visual).slice(0, 60);

  if (type === "comparison") {
    const left = visual.left || { title: "A", items: [] };
    const right = visual.right || { title: "B", items: [] };
    const template = pick(seed, [
      "compare-binary-horizontal-simple-vs",
      "compare-binary-horizontal-simple-arrow",
      "compare-binary-horizontal-badge-card-vs",
    ]);
    return [
      `infographic ${template}`, "data", ...(title ? [line(`title ${title}`)] : []), line("compares"),
      line(`- label ${clean(left.title || "A")}`, 4), line("children", 6),
      ...(left.items || []).slice(0, 8).map((x: string) => line(`- label ${clean(x)}`, 8)),
      line(`- label ${clean(right.title || "B")}`, 4), line("children", 6),
      ...(right.items || []).slice(0, 8).map((x: string) => line(`- label ${clean(x)}`, 8)),
    ].join("\n");
  }

  if (type === "stat-cards") {
    const stats = visual.stats || [];
    const allNumeric = stats.length > 0 && stats.every((s: any) => Number.isFinite(Number(s.value)));
    // A small set of purely numeric stats reads better as a real chart;
    // mixed/textual stats (the common case — "NCERT 2019", "12 states")
    // stay on the card-grid template, which handles free-text values.
    const template = allNumeric && stats.length >= 3
      ? pick(seed, ["chart-column-simple", "chart-bar-plain-text"])
      : pick(seed, ["chart-column-simple", "list-grid-simple", "list-row-circular-progress"]);
    return [
      `infographic ${template}`, "data", ...(title ? [line(`title ${title}`)] : []), line("values"),
      ...stats.slice(0, 8).flatMap((s: any) => [
        line(`- label ${clean(s.label)}`, 4),
        line(`value ${Number.isFinite(Number(s.value)) ? Number(s.value) : 0}`, 6),
        ...(typeof s.value === "string" && !Number.isFinite(Number(s.value)) ? [line(`desc ${clean(String(s.value))}`, 6)] : []),
      ]),
    ].join("\n");
  }

  if (type === "timeline") {
    const template = pick(seed, ["sequence-timeline-simple", "sequence-timeline-plain-text", "sequence-timeline-rounded-rect-node"]);
    return [
      `infographic ${template}`, "data", ...(title ? [line(`title ${title}`)] : []), line("sequences"),
      ...(visual.events || []).slice(0, 10).flatMap((e: any) => [
        line(`- label ${clean(e.label)}`, 4),
        line(`desc ${clean(String(e.year ?? ""))}`, 6),
      ]),
    ].join("\n");
  }

  if (type === "process-cycle") {
    const byLayout: Record<string, string[]> = {
      cycle: ["sequence-circular-simple", "sequence-circle-arrows-indexed-card"],
      pyramid: ["sequence-pyramid-simple", "list-pyramid-rounded-rect-node"],
      funnel: ["sequence-funnel-simple"],
      steps: ["sequence-steps-simple", "sequence-snake-steps-simple", "sequence-roadmap-vertical-simple"],
    };
    const template = pick(seed, byLayout[visual.layout] || byLayout.steps);
    return [
      `infographic ${template}`, "data", ...(title ? [line(`title ${title}`)] : []), line("sequences"),
      ...(visual.steps || []).slice(0, 10).flatMap((s: any, i: number) => [
        line(`- label ${clean(s.label || `Step ${i + 1}`)}`, 4),
        ...(s.detail ? [line(`desc ${clean(s.detail)}`, 6)] : []),
      ]),
    ].join("\n");
  }

  if (type === "mind-map") {
    const template = pick(seed, [
      "hierarchy-structure",
      "hierarchy-mindmap-branch-gradient-rounded-rect",
      "hierarchy-mindmap-level-gradient-capsule-item",
      "hierarchy-structure-mirror",
    ]);
    return [
      `infographic ${template}`, "data", ...(title ? [line(`title ${title}`)] : []), line("root"),
      line(`label ${clean(visual.center || "Main concept")}`, 4), line("children", 4),
      ...(visual.branches || []).slice(0, 8).flatMap((b: any) => [
        line(`- label ${clean(b.label)}`, 6),
        ...(b.details?.length ? [line("children", 8), ...b.details.slice(0, 4).map((d: string) => line(`- label ${clean(d)}`, 10))] : []),
      ]),
    ].join("\n");
  }

  const template = pick(seed, ["list-row-horizontal-icon-arrow", "list-grid-simple", "list-column-vertical-icon-arrow"]);
  const points = [...(visual?.items || []), ...(visual?.steps || []).map((x: any) => x?.label), ...(visual?.branches || []).map((x: any) => x?.label)].filter(Boolean).slice(0, 10);
  return [`infographic ${template}`, "data", ...(title ? [line(`title ${title}`)] : []), line("lists"), ...points.flatMap((p: any, i: number) => [line(`- label ${clean(p, 120)}`, 4), line(`value ${i + 1}`, 6)])].join("\n");
}
