"use client";

import { useMemo, useState } from "react";

const SIMS: Record<string, { slug: string; title: string; screen?: string }> = {
  "circuit-construction-kit-dc": { slug: "circuit-construction-kit-dc", title: "Circuit Construction Kit: DC" },
  "ohms-law": { slug: "circuit-construction-kit-dc", title: "Circuit Construction Kit: DC · Ohm's Law" },
  "forces-and-motion-basics": { slug: "forces-and-motion-basics", title: "Forces and Motion: Basics" },
  "projectile-motion": { slug: "projectile-motion", title: "Projectile Motion" },
  "wave-on-a-string": { slug: "wave-on-a-string", title: "Wave on a String" },
  "bending-light": { slug: "bending-light", title: "Bending Light" },
  "gravity-and-orbits": { slug: "gravity-and-orbits", title: "Gravity and Orbits" },
  "plinko-probability": { slug: "plinko-probability", title: "Plinko Probability" },
  "buoyancy": { slug: "buoyancy", title: "Buoyancy" },
  "motion-in-2d": { slug: "motion-in-2d", title: "Motion in 2D" },
};

function normalizeSimulation(value: unknown) {
  const raw = String(value || "").trim().toLowerCase();
  return SIMS[raw] || SIMS["forces-and-motion-basics"];
}

export function PhetSimulation({ simulation, language = "en" }: { simulation?: string; language?: string }) {
  const sim = useMemo(() => normalizeSimulation(simulation), [simulation]);
  const [failed, setFailed] = useState(false);
  const locale = /^[a-z]{2}$/i.test(language) ? language.toLowerCase() : "en";
  const url = `https://phet.colorado.edu/sims/html/${sim.slug}/latest/${sim.slug}_${locale}_iframe.html`;
  const englishUrl = `https://phet.colorado.edu/sims/html/${sim.slug}/latest/${sim.slug}_en_iframe.html`;

  if (failed) {
    return (
      <div className="rounded-[2rem] border border-black/10 bg-[#f7f7f5] p-8 text-center">
        <div className="text-xs font-semibold uppercase tracking-[.2em] text-black/40">PhET Interactive Simulation</div>
        <div className="mt-3 text-2xl font-semibold">{sim.title}</div>
        <p className="mx-auto mt-3 max-w-lg text-sm leading-6 text-black/55">The external simulation could not be embedded in this browser. Open the official PhET simulation in a new tab to continue the experiment.</p>
        <a className="mt-5 inline-flex rounded-full bg-black px-5 py-3 text-sm font-semibold text-white" href={englishUrl} target="_blank" rel="noreferrer">Open PhET simulation</a>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-[2rem] border border-black/10 bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-black/10 px-5 py-3">
        <div>
          <div className="text-xs font-semibold uppercase tracking-[.2em] text-black/40">PhET Interactive Simulation</div>
          <div className="mt-1 text-sm font-semibold">{sim.title}</div>
        </div>
        <a href={englishUrl} target="_blank" rel="noreferrer" className="text-xs font-semibold text-black/55 underline underline-offset-4">Open full screen</a>
      </div>
      <iframe
        key={url}
        title={sim.title}
        src={url}
        className="h-[520px] w-full border-0"
        allow="fullscreen; autoplay"
        allowFullScreen
        loading="lazy"
        onError={() => setFailed(true)}
      />
      <div className="border-t border-black/10 px-5 py-3 text-[11px] text-black/45">Simulation by PhET Interactive Simulations, University of Colorado Boulder, licensed under CC BY 4.0.</div>
    </div>
  );
}
