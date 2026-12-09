FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /srv

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir "psycopg[binary]>=3.2" "boto3>=1.35" "Pillow>=10.4" "numpy>=1.26" "httpx>=0.27"

COPY worker ./worker

RUN useradd --create-home --uid 10001 appuser
USER appuser

CMD ["python", "-m", "worker.main"]
