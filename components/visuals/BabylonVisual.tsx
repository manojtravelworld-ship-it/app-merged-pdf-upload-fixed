"use client";

import { useEffect, useRef, useState } from "react";

declare global {
  interface Window { BABYLON?: any }
}

type BabylonConfig = {
  scene_type?: string;
  shape?: string;
  radius?: number;
  height?: number;
  side?: number;
  model_url?: string;
};

let babylonLoader: Promise<any> | null = null;

function loadBabylon() {
  if (typeof window === "undefined") return Promise.reject(new Error("Browser only"));
  if (window.BABYLON) return Promise.resolve(window.BABYLON);
  if (babylonLoader) return babylonLoader;
  babylonLoader = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-ai-guru-babylon="1"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(window.BABYLON));
      existing.addEventListener("error", () => reject(new Error("Babylon.js failed to load")));
      return;
    }
    const script = document.createElement("script");
    script.src = "https://cdn.babylonjs.com/babylon.js";
    script.async = true;
    script.dataset.aiGuruBabylon = "1";
    script.onload = () => window.BABYLON ? resolve(window.BABYLON) : reject(new Error("Babylon.js global missing"));
    script.onerror = () => reject(new Error("Babylon.js failed to load"));
    document.head.appendChild(script);
  });
  return babylonLoader;
}

function hasWebGL() {
  try {
    const canvas = document.createElement("canvas");
    return !!(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch { return false; }
}

export function BabylonVisual({ config = {} }: { config?: BabylonConfig }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState("");
  const [webglLost, setWebglLost] = useState(false);

  useEffect(() => {
    let disposed = false;
    let engine: any;
    let scene: any;
    let resize: (() => void) | undefined;
    let handleContextLost: ((event: Event) => void) | undefined;
    let handleContextRestored: (() => void) | undefined;

    if (!hasWebGL()) {
      setError("WebGL is unavailable on this device.");
      return;
    }

    (async () => {
      try {
        const B = await loadBabylon();
        if (disposed || !canvasRef.current) return;

        const canvas = canvasRef.current;
        engine = new B.Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true });
        handleContextLost = (event: Event) => {
          event.preventDefault();
          try { engine?.stopRenderLoop(); } catch {}
          if (!disposed) setWebglLost(true);
        };
        handleContextRestored = () => {
          if (!disposed) {
            setWebglLost(false);
            // Re-mounting the component is safer than attempting to revive
            // Babylon's internal GPU resources after a mobile context loss.
            engine?.dispose?.();
          }
        };
        canvas.addEventListener("webglcontextlost", handleContextLost, false);
        canvas.addEventListener("webglcontextrestored", handleContextRestored, false);
        scene = new B.Scene(engine);
        scene.clearColor = new B.Color4(0.97, 0.97, 0.95, 1);

        const camera = new B.ArcRotateCamera("camera", -Math.PI / 2.2, Math.PI / 2.7, 7, B.Vector3.Zero(), scene);
        camera.attachControl(canvasRef.current, true);
        camera.lowerRadiusLimit = 3;
        camera.upperRadiusLimit = 14;
        camera.wheelPrecision = 45;

        const hemi = new B.HemisphericLight("hemi", new B.Vector3(0, 1, 0), scene);
        hemi.intensity = 1.0;
        const point = new B.PointLight("point", new B.Vector3(3, 4, 4), scene);
        point.intensity = 0.8;

        const material = new B.StandardMaterial("teaching-material", scene);
        material.diffuseColor = new B.Color3(0.12, 0.42, 0.75);
        material.specularColor = new B.Color3(0.2, 0.2, 0.2);

        const type = String(config.scene_type || config.shape || "generic_3d").toLowerCase();
        let mesh: any;
        if (type.includes("sphere") || type.includes("atom") || type.includes("molecule")) {
          mesh = B.MeshBuilder.CreateSphere("sphere", { diameter: 2.6 }, scene);
        } else if (type.includes("cylinder")) {
          mesh = B.MeshBuilder.CreateCylinder("cylinder", { height: config.height || 3, diameter: (config.radius || 1) * 2, tessellation: 48 }, scene);
        } else if (type.includes("cone")) {
          mesh = B.MeshBuilder.CreateCylinder("cone", { height: config.height || 3, diameterTop: 0.05, diameterBottom: (config.radius || 1.4) * 2, tessellation: 48 }, scene);
        } else if (type.includes("cube") || type.includes("solid")) {
          mesh = B.MeshBuilder.CreateBox("cube", { size: config.side || 2.4 }, scene);
        } else if (type.includes("solar")) {
          mesh = B.MeshBuilder.CreateSphere("sun", { diameter: 2.4 }, scene);
          const sunMaterial = new B.StandardMaterial("sun-material", scene);
          sunMaterial.diffuseColor = new B.Color3(0.95, 0.55, 0.12);
          mesh.material = sunMaterial;
          const orbit = B.MeshBuilder.CreateTorus("orbit", { diameter: 6, thickness: 0.025, tessellation: 96 }, scene);
          orbit.rotation.x = Math.PI / 2;
          const planet = B.MeshBuilder.CreateSphere("planet", { diameter: 0.65 }, scene);
          planet.position.x = 3;
          planet.material = material;
          scene.onBeforeRenderObservable.add(() => {
            planet.position.x = Math.cos(performance.now() * 0.0005) * 3;
            planet.position.z = Math.sin(performance.now() * 0.0005) * 3;
          });
        } else {
          mesh = B.MeshBuilder.CreateTorusKnot("teaching-object", { radius: 1.15, tube: 0.28, radialSegments: 96, tubularSegments: 32 }, scene);
        }
        if (mesh) mesh.material = material;

        scene.onBeforeRenderObservable.add(() => {
          if (mesh) {
            mesh.rotation.y += 0.006;
            mesh.rotation.x = Math.sin(performance.now() * 0.0005) * 0.12;
          }
        });

        resize = () => engine?.resize();
        window.addEventListener("resize", resize);
        engine.runRenderLoop(() => scene?.render());
      } catch (e: any) {
        if (!disposed) setError(e?.message || "Babylon.js could not start.");
      }
    })();

    return () => {
      disposed = true;
      if (resize) window.removeEventListener("resize", resize);
      const canvas = canvasRef.current;
      try { if (canvas && handleContextLost) canvas.removeEventListener("webglcontextlost", handleContextLost); } catch {}
      try { if (canvas && handleContextRestored) canvas.removeEventListener("webglcontextrestored", handleContextRestored); } catch {}
      try { scene?.dispose(); } catch {}
      try { engine?.dispose(); } catch {}
    };
  }, [config.scene_type, config.shape, config.radius, config.height, config.side]);

  if (error || webglLost) {
    return <div className="rounded-[2rem] border border-black/10 bg-[#f7f7f5] p-8 text-center text-sm text-black/55">
      <div className="text-xs font-semibold uppercase tracking-[.2em] text-black/40">3D visual fallback</div>
      <p className="mt-3">{webglLost ? "The device graphics context was lost. The lesson continues with a safe 2D fallback." : `Babylon 3D unavailable: ${error}`}</p>
    </div>;
  }

  return (
    <div className="overflow-hidden rounded-[2rem] border border-black/10 bg-[#f7f7f5]">
      <div className="border-b border-black/10 px-5 py-3 text-xs font-semibold uppercase tracking-[.2em] text-black/40">Babylon.js 3D interactive scene</div>
      <canvas ref={canvasRef} className="h-[430px] w-full touch-none outline-none" aria-label="Interactive Babylon.js 3D teaching scene" />
    </div>
  );
}
