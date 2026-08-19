"""
Render pipeline: English paragraph -> ordered explanation steps (+ Malayalam
translation per step) -> deterministic Manim CE scenes -> concatenated mp4
with a segment-timing manifest.

DESIGN CHOICE — structured data in, deterministic rendering out:
Math-To-Manim's own pipeline has the LLM write free-form Manim Python and
execute it. We deliberately DON'T do that here: this worker is reachable
from the AI Guru backend and eventually serves school content, so letting
an LLM emit arbitrary Python that gets exec'd server-side is both a
security surface and a reliability problem (one bad scene script crashes
the render). Instead the LLM returns small, checkable JSON (title, bullet
lines, an optional formula, an optional simple diagram spec) and this file
deterministically builds the Manim Scene class from that data — the same
"AI supplies small checkable data, deterministic code renders it" pattern
already used elsewhere in AI Guru's visual rendering.
"""
from __future__ import annotations

import hashlib
import json
import os
import subprocess
import tempfile
import textwrap
import uuid
from dataclasses import dataclass, field

from google import genai

GEMINI_MODEL = "gemini-2.5-flash"


@dataclass
class Step:
    en_text: str
    ml_text: str
    formula: str | None = None          # optional LaTeX, e.g. "a^2+b^2=c^2"
    bullets: list[str] = field(default_factory=list)


@dataclass
class RenderedSegment:
    text: str
    text_malayalam: str
    t_start: float
    t_end: float
    clip_path: str


def _gemini_client(api_key: str) -> genai.Client:
    # BYOK: AI Guru never holds a shared Gemini key server-side (see
    # lib/student-key.ts) — the advocate/student's own key is forwarded
    # per-request from the browser, through the Next.js API route, to
    # here. Never logged, never written to disk.
    if not api_key:
        raise RuntimeError("No Gemini API key supplied (BYOK key must be forwarded per-request)")
    return genai.Client(api_key=api_key)


LESSON_PLAN_PROMPT = textwrap.dedent("""
    You are an AI Guru teaching assistant for a Kerala school student.
    Given the paragraph below, produce a JSON array of 3 to 6 explanation
    steps that a teacher would write on a board while explaining it aloud.

    Return ONLY valid JSON, no markdown fences, matching this shape:
    [
      {
        "en_text": "one short sentence of narration, in English",
        "ml_text": "the same sentence translated to Malayalam",
        "formula": "optional LaTeX with no leading '$', or null",
        "bullets": ["optional short board bullet", "..."]
      }
    ]

    Keep en_text under 20 words per step. Keep bullets under 8 words each,
    at most 3 per step. Only include "formula" when the paragraph is
    mathematical.

    Paragraph:
    ---
    {paragraph}
    ---
""")


def plan_steps(paragraph: str, api_key: str) -> list[Step]:
    client = _gemini_client(api_key)
    resp = client.models.generate_content(
        model=GEMINI_MODEL,
        contents=LESSON_PLAN_PROMPT.format(paragraph=paragraph),
    )
    raw = resp.text.strip()
    if raw.startswith("```"):
        raw = raw.strip("`")
        raw = raw[raw.find("["):]
    data = json.loads(raw)
    steps: list[Step] = []
    for item in data:
        steps.append(Step(
            en_text=str(item.get("en_text", "")).strip(),
            ml_text=str(item.get("ml_text", "")).strip(),
            formula=(item.get("formula") or None),
            bullets=[str(b).strip() for b in (item.get("bullets") or [])][:3],
        ))
    if not steps:
        raise ValueError("Gemini returned no usable steps")
    return steps


def _scene_source(step: Step, index: int) -> str:
    """Deterministically build a Manim CE scene from a Step's structured data.
    No LLM-authored code is ever executed here."""
    bullets_literal = json.dumps(step.bullets)
    formula_literal = json.dumps(step.formula) if step.formula else "None"
    title_literal = json.dumps(step.en_text)
    class_name = f"Step{index}"
    return textwrap.dedent(f"""
        from manim import *

        class {class_name}(Scene):
            def construct(self):
                self.camera.background_color = "#16241d"
                title = Text({title_literal}, font_size=32, color="#f4f1e8").to_edge(UP)
                self.play(Write(title), run_time=1.2)

                formula = {formula_literal}
                bullets = {bullets_literal}
                y = -0.5
                mobjects = []
                if formula:
                    tex = MathTex(formula, color="#f4b942").scale(1.2)
                    self.play(Write(tex), run_time=1.5)
                    mobjects.append(tex)
                    y -= 1.2
                for b in bullets:
                    line = Text("\\u2022 " + b, font_size=26, color="#f4f1e8")
                    line.move_to([0, y, 0])
                    self.play(FadeIn(line, shift=UP * 0.2), run_time=0.8)
                    mobjects.append(line)
                    y -= 0.8
                self.wait(1.0)
    """)


def _render_scene(source: str, class_name: str, workdir: str) -> str:
    scene_file = os.path.join(workdir, f"{class_name}.py")
    with open(scene_file, "w", encoding="utf-8") as f:
        f.write(source)
    out_dir = os.path.join(workdir, "media")
    subprocess.run(
        [
            "manim", "render", "-ql",  # -ql: fast/low-quality preview tier;
                                        # switch to -qm/-qh for final class content
            "--media_dir", out_dir,
            scene_file, class_name,
        ],
        check=True,
        cwd=workdir,
    )
    # manim's low-quality output path convention
    for root, _dirs, files in os.walk(out_dir):
        for fn in files:
            if fn.endswith(".mp4") and class_name in root:
                return os.path.join(root, fn)
    raise RuntimeError(f"Manim did not produce an mp4 for {class_name}")


def _clip_duration_seconds(path: str) -> float:
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=noprint_wrappers=1:nokey=1", path],
        check=True, capture_output=True, text=True,
    )
    return float(result.stdout.strip())


def render_lesson(paragraph: str, api_key: str, renders_dir: str = "/app/renders") -> dict:
    cache_key = hashlib.sha256(paragraph.strip().encode("utf-8")).hexdigest()[:16]
    job_dir = os.path.join(renders_dir, cache_key)
    os.makedirs(job_dir, exist_ok=True)

    final_path = os.path.join(job_dir, "lesson.mp4")
    manifest_path = os.path.join(job_dir, "manifest.json")
    if os.path.exists(final_path) and os.path.exists(manifest_path):
        with open(manifest_path, encoding="utf-8") as f:
            return json.load(f)

    steps = plan_steps(paragraph, api_key)
    with tempfile.TemporaryDirectory() as workdir:
        clip_paths: list[str] = []
        for i, step in enumerate(steps):
            source = _scene_source(step, i)
            clip = _render_scene(source, f"Step{i}", workdir)
            clip_paths.append(clip)

        concat_list = os.path.join(workdir, "concat.txt")
        with open(concat_list, "w", encoding="utf-8") as f:
            for p in clip_paths:
                f.write(f"file '{p}'\n")
        subprocess.run(
            ["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", concat_list,
             "-c", "copy", final_path],
            check=True,
        )

        segments: list[dict] = []
        t = 0.0
        for step, clip in zip(steps, clip_paths):
            dur = _clip_duration_seconds(clip)
            segments.append({
                "text": step.en_text,
                "textMalayalam": step.ml_text,
                "tStart": round(t, 2),
                "tEnd": round(t + dur, 2),
            })
            t += dur

    manifest = {
        "id": cache_key,
        "videoPath": final_path,
        "segments": segments,
    }
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f)
    return manifest
