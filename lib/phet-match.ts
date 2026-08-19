/**
 * Maps a student's free-text Virtual Lab query ("Verifying Ohm's Law",
 * "projectile launched at an angle"...) to one of the real PhET
 * simulations components/visuals/PhetSimulation.tsx actually knows how
 * to embed. Deliberately keyword-based and deterministic, not an AI
 * call — this only needs to pick from ~10 known slugs, and a fixed
 * keyword table is auditable and free, where an LLM call would be
 * slower, cost a request, and could still hallucinate a slug outside
 * PhetSimulation's SIMS map.
 *
 * Physics-only, matching what PhET actually offers here — Chemistry and
 * Biology queries correctly return undefined so Virtual Lab falls back
 * to the generic InteractiveLab model for those, rather than forcing an
 * unrelated physics simulation onto a titration or leaf-starch test.
 */

interface SimMatch {
  slug: string;
  keywords: string[];
}

// Order matters: checked top to bottom, first confident match wins. More
// specific matches (e.g. "ohms-law") are listed before the general
// simulation they share a slug with (e.g. "circuit-construction-kit-dc"),
// so a student asking about Ohm's Law gets the Ohm's-Law-labelled title.
const SIM_MATCHES: SimMatch[] = [
  { slug: "ohms-law", keywords: ["ohm", "ohm's law", "ohms law", "v=ir", "resistance and current"] },
  { slug: "circuit-construction-kit-dc", keywords: ["circuit", "resistor", "battery", "ammeter", "voltmeter", "series circuit", "parallel circuit"] },
  { slug: "projectile-motion", keywords: ["projectile", "trajectory", "launch angle", "range of a projectile"] },
  { slug: "forces-and-motion-basics", keywords: ["net force", "friction", "newton's second law", "force and motion", "pushing", "pulling a cart"] },
  { slug: "motion-in-2d", keywords: ["2d motion", "two-dimensional motion", "velocity vector", "position vector"] },
  { slug: "wave-on-a-string", keywords: ["wave on a string", "transverse wave", "amplitude and frequency", "standing wave"] },
  { slug: "bending-light", keywords: ["refraction", "bending of light", "snell's law", "total internal reflection"] },
  { slug: "gravity-and-orbits", keywords: ["orbit", "gravity between", "satellite motion", "kepler"] },
  { slug: "buoyancy", keywords: ["buoyancy", "archimedes", "floating and sinking", "upthrust"] },
  { slug: "plinko-probability", keywords: ["probability distribution", "plinko", "random walk"] },
];

export function matchPhetSimulation(query: string, subject: string): string | undefined {
  if (subject !== "Physics") return undefined;
  const q = query.trim().toLowerCase();
  if (!q) return undefined;
  for (const sim of SIM_MATCHES) {
    if (sim.keywords.some((k) => q.includes(k))) return sim.slug;
  }
  return undefined;
}
