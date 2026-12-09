from __future__ import annotations

import os
from dataclasses import dataclass


def _bool(v: str | None, default: bool) -> bool:
    if v is None or v == "":
        return default
    return v.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Config:
    database_url: str
    s3_endpoint: str
    s3_region: str
    s3_bucket: str
    s3_access_key_id: str
    s3_secret_access_key: str
    s3_force_path_style: bool
    tts_url: str
    service_api_key: str
    poll_interval_s: float

    @classmethod
    def from_env(cls) -> "Config":
        def e(key: str, default: str | None = None) -> str | None:
            # Empty values (e.g. blank lines in .env) count as unset.
            return os.environ.get(key) or default

        return cls(
            database_url=e("DATABASE_URL", "postgres://guides:guides@localhost:5442/guides"),
            s3_endpoint=e("S3_ENDPOINT", "http://localhost:9100"),
            s3_region=e("S3_REGION", "auto"),
            s3_bucket=e("S3_BUCKET", "guides"),
            s3_access_key_id=e("S3_ACCESS_KEY_ID", "devaccesskey"),
            s3_secret_access_key=e("S3_SECRET_ACCESS_KEY", "devsecretkey"),
            s3_force_path_style=_bool(e("S3_FORCE_PATH_STYLE"), True),
            tts_url=e("TTS_URL", "http://localhost:8200"),
            service_api_key=e("SERVICE_API_KEY", ""),
            poll_interval_s=float(e("POLL_INTERVAL_S", "2")),
        )
