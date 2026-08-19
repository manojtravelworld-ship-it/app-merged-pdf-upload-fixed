"use client";
/**
 * Renders a rotatable 3D solid (cone/cylinder/sphere/cube) via Three.js —
 * the one justified 3D use case for a maths-focused app: CBSE/state
 * Class 9-10 mensuration (volume & surface area). Seeing a solid rotate
 * makes the "why" behind the formula visible, not just the formula.
 *
 * Deliberately isolated from the rest of the visual layer:
 *  - Lazy-loaded (dynamic import) — never in the main bundle, since most
 *    lessons never need 3D.
 *  - Device-capability checked before mounting — no WebGL2 → falls back
 *    to a static 2D net/cross-section instead of a frozen page. This
 *    matters because the offline path already asks the same device to
 *    hold a 3.1GB LLM in memory; concurrent WebGL adds real GPU/battery
 *    load on top of that, so it must degrade gracefully, not assume
 *    a capable device.
 *  - The classroom page is responsible for never mounting this while
 *    the AI is still generating — sequence, don't run concurrently.
 */
import { useEffect, useRef, useState } from "react";
import type { Model3DVisual, Solid3DVisual as Solid3DVisualType } from "@/lib/visual-schema";

function hasWebGL2(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    return !!canvas.getContext("webgl2");
  } catch { return false; }
}

type Props = { visual: Solid3DVisualType | Model3DVisual };

const CURATED_MODELS: Record<string, { url: string; title: string; license: string }> = {
  // Explicit registry: the model id, URL and license are controlled by the
  // application rather than being accepted from arbitrary AI-generated URLs.
  "khronos-duck": {
    url: "https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/Duck/glTF-Binary/Duck.glb",
    title: "Khronos Duck",
    license: "CC0 / Khronos sample asset",
  },
  "khronos-helmet": {
    url: "https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/DamagedHelmet/glTF-Binary/DamagedHelmet.glb",
    title: "Khronos Damaged Helmet",
    license: "CC BY-NC 4.0 / Khronos sample asset",
  },
};

export function Solid3DVisual({ visual }: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [capable] = useState(hasWebGL2);
  const [contextLost, setContextLost] = useState(false);

  useEffect(() => {
    if (!capable || !mountRef.current) return;
    let cleanup: (() => void) | undefined;
    let cancelled = false;

    (async () => {
      const THREE = await import("three");
      if (cancelled || !mountRef.current) return;

      const width = mountRef.current.clientWidth || 320;
      const height = 240;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
      camera.position.set(3.5, 2.5, 4.5);
      camera.lookAt(0, 0, 0);

      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      const handleContextLost = (event: Event) => { event.preventDefault(); setContextLost(true); };
      renderer.domElement.addEventListener("webglcontextlost", handleContextLost, false);
      renderer.setSize(width, height);
      mountRef.current.appendChild(renderer.domElement);

      const light1 = new THREE.DirectionalLight(0xffffff, 1.2);
      light1.position.set(3, 5, 4);
      scene.add(light1);
      scene.add(new THREE.AmbientLight(0x404040, 1.5));

      let modelRoot: any = null;
      if (visual.type === "model-3d") {
        const entry = CURATED_MODELS[visual.modelId];
        if (entry) {
          try {
            const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
            const loader = new GLTFLoader();
            const gltf = await new Promise<any>((resolve, reject) => loader.load(entry.url, resolve, undefined, reject));
            if (!cancelled && mountRef.current) {
              modelRoot = gltf.scene;
              modelRoot.scale.setScalar(2.2);
              scene.add(modelRoot);
            }
          } catch {
            // Keep the existing graceful 3D fallback; a failed remote asset
            // must never strand the classroom surface.
          }
        }
      }

      let geometry: any;
      const solid = visual.type === "solid-3d" ? visual : null;
      switch (solid ? solid.shape : "sphere") {
        case "cone":     geometry = new THREE.ConeGeometry(solid?.radius || 1, solid?.height || 2, 32); break;
        case "cylinder": geometry = new THREE.CylinderGeometry(solid?.radius || 1, solid?.radius || 1, solid?.height || 2, 32); break;
        case "sphere":   geometry = new THREE.SphereGeometry(solid?.radius || 1, 32, 32); break;
        case "cube":     geometry = new THREE.BoxGeometry(solid?.side || 1.5, solid?.side || 1.5, solid?.side || 1.5); break;
        default:         geometry = new THREE.SphereGeometry(1, 32, 32);
      }
      const material = new THREE.MeshStandardMaterial({ color: 0xe8a33d, metalness: 0.15, roughness: 0.55 });
      const mesh = new THREE.Mesh(geometry, material);
      if (!modelRoot) scene.add(mesh);

      const wireframe = new THREE.LineSegments(
        new THREE.WireframeGeometry(geometry),
        new THREE.LineBasicMaterial({ color: 0x16241d, transparent: true, opacity: 0.3 }),
      );
      mesh.add(wireframe);

      let frameId: number;
      function animate() {
        const animatedRoot = modelRoot || mesh;
        animatedRoot.rotation.y += 0.008;
        animatedRoot.rotation.x = Math.sin(Date.now() * 0.0003) * 0.15;
        renderer.render(scene, camera);
        frameId = requestAnimationFrame(animate);
      }
      animate();

      cleanup = () => {
        cancelAnimationFrame(frameId);
        renderer.domElement.removeEventListener("webglcontextlost", handleContextLost);
        renderer.dispose();
        geometry.dispose();
        material.dispose();
        if (modelRoot) modelRoot.traverse((node: any) => {
          node.geometry?.dispose?.();
          if (Array.isArray(node.material)) node.material.forEach((m:any) => m.dispose?.());
          else node.material?.dispose?.();
        });
        mountRef.current?.removeChild(renderer.domElement);
      };
    })();

    return () => { cancelled = true; cleanup?.(); };
  }, [capable, visual.type, (visual as any).shape, (visual as any).radius, (visual as any).height, (visual as any).side, (visual as any).modelId]);

  if (!capable || contextLost) {
    const fallbackSolid = visual.type === "solid-3d" ? visual : null;
    return (
      <div className="rounded-lg border border-board3 bg-board p-4 text-center text-xs text-chalkdim">
        3D preview isn't available right now — the lesson continues with a safe 2D fallback. Imagine the {visual.type === "model-3d" ? "3D model" : visual.shape}
        {fallbackSolid?.radius ? ` with radius ${fallbackSolid.radius}` : ""}
        {fallbackSolid?.height ? ` and height ${fallbackSolid.height}` : ""}.
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-board3 bg-board overflow-hidden flex justify-center">
      <div ref={mountRef} style={{ width: "100%", maxWidth: 320, height: 240 }} />
    </div>
  );
}
