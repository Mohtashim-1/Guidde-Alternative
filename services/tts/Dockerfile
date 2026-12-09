FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    HF_HOME=/models/hf \
    OMP_NUM_THREADS=4
WORKDIR /srv

# espeak-ng: phonemizer fallback for unknown English words and for non-English voices
RUN apt-get update && apt-get install -y --no-install-recommends espeak-ng libsndfile1 \
    && rm -rf /var/lib/apt/lists/*

# CPU-only torch keeps the image ~1.5 GB instead of ~6 GB
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu
RUN pip install --no-cache-dir "kokoro>=0.9.4" soundfile numpy \
    "fastapi>=0.115" "uvicorn[standard]>=0.30" "pydantic>=2.8"
# misaki (Kokoro's English G2P) needs this spaCy model; bake it in so it never downloads at runtime
RUN python -m spacy download en_core_web_sm

# Bake model weights + voices into the image (no network needed at runtime)
RUN python -c "from huggingface_hub import snapshot_download; \
snapshot_download('hexgrad/Kokoro-82M', allow_patterns=['config.json','*.pth','voices/*.pt'])"

COPY app ./app

RUN useradd --create-home --uid 10001 appuser && chown -R appuser /models
USER appuser
ENV HF_HUB_OFFLINE=1

EXPOSE 8200
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8200/health')"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8200"]
