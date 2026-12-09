FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /srv

RUN pip install --no-cache-dir "fastapi>=0.115" "uvicorn[standard]>=0.30" "pydantic>=2.8" \
    "pydantic-settings>=2.4" "openai>=1.50"

COPY app ./app

RUN useradd --create-home --uid 10001 appuser
USER appuser

EXPOSE 8100
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8100/health')"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8100"]
