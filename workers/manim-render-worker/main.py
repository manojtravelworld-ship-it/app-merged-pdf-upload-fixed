import os
import threading
import uuid

from fastapi import FastAPI, Header, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from render_pipeline import render_lesson

app = FastAPI(title="AI Guru Manim Lesson Render Worker")

RENDERS_DIR = "/app/renders"
os.makedirs(RENDERS_DIR, exist_ok=True)
app.mount("/renders", StaticFiles(directory=RENDERS_DIR), name="renders")

# In-memory job table. Swap for Upstash Redis (matching the rest of AI
# Guru's infra) before shipping — this is fine for a single Cloud Run
# instance / local dev only.
_jobs: dict[str, dict] = {}


class RenderRequest(BaseModel):
    paragraphEnglish: str
    apiKey: str  # BYOK Gemini key, forwarded per-request — see render_pipeline._gemini_client
    subject: str | None = None
    classLevel: str | None = None


def _check_secret(secret: str | None):
    expected = os.getenv("MANIM_WORKER_SHARED_SECRET")
    if expected and secret != expected:
        raise HTTPException(401, "Invalid secret")


@app.get("/health")
def health():
    return {"ok": True, "engine": "manim-ce"}


def _run_job(job_id: str, paragraph: str, api_key: str):
    try:
        manifest = render_lesson(paragraph, api_key, renders_dir=RENDERS_DIR)
        video_url = f"/renders/{manifest['id']}/lesson.mp4"
        _jobs[job_id] = {
            "status": "done",
            "videoUrl": video_url,
            "segments": manifest["segments"],
        }
    except Exception as e:  # noqa: BLE001 — surface any failure to the poller
        _jobs[job_id] = {"status": "error", "error": str(e)}


@app.post("/v1/render")
def start_render(req: RenderRequest, x_ai_guru_secret: str | None = Header(default=None)):
    _check_secret(x_ai_guru_secret)
    if not req.paragraphEnglish.strip():
        raise HTTPException(422, "paragraphEnglish is required")
    if not req.apiKey.strip():
        raise HTTPException(422, "apiKey is required (BYOK)")
    job_id = str(uuid.uuid4())
    _jobs[job_id] = {"status": "pending"}
    thread = threading.Thread(target=_run_job, args=(job_id, req.paragraphEnglish, req.apiKey), daemon=True)
    thread.start()
    return {"jobId": job_id, "status": "pending"}


@app.get("/v1/render/{job_id}")
def render_status(job_id: str, x_ai_guru_secret: str | None = Header(default=None)):
    _check_secret(x_ai_guru_secret)
    job = _jobs.get(job_id)
    if not job:
        raise HTTPException(404, "Unknown job id")
    return {"jobId": job_id, **job}
