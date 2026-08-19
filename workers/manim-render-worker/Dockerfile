FROM python:3.11-slim
ENV PORT=8080
# Manim CE needs ffmpeg + a LaTeX toolchain + Cairo/Pango for text rendering.
# texlive-full is large; swap for a slimmer texlive profile once you know
# exactly which packages your rendered scenes need (amsmath/amssymb usually
# suffice for school-level math).
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg build-essential libcairo2-dev libpango1.0-dev pkg-config \
    texlive texlive-latex-extra texlive-fonts-extra texlive-science \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY main.py .
COPY render_pipeline.py .
# jobs/output dir — mount a real volume or bucket in production; local disk
# here is fine for Cloud Run only if paired with the caching layer in
# lib/manim-lesson-pipeline.ts uploading finished mp4s to durable storage.
RUN mkdir -p /app/renders
CMD exec uvicorn main:app --host 0.0.0.0 --port ${PORT}
