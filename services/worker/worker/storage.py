from __future__ import annotations

import logging

import boto3
from botocore.config import Config as BotoConfig
from botocore.exceptions import ClientError

from .config import Config

log = logging.getLogger(__name__)


class Storage:
    def __init__(self, cfg: Config):
        self.bucket = cfg.s3_bucket
        self.s3 = boto3.client(
            "s3",
            endpoint_url=cfg.s3_endpoint or None,
            region_name=cfg.s3_region,
            aws_access_key_id=cfg.s3_access_key_id,
            aws_secret_access_key=cfg.s3_secret_access_key,
            config=BotoConfig(
                signature_version="s3v4",
                s3={"addressing_style": "path" if cfg.s3_force_path_style else "auto"},
                retries={"max_attempts": 3},
            ),
        )

    def ensure_bucket(self) -> None:
        try:
            self.s3.head_bucket(Bucket=self.bucket)
        except ClientError as e:
            code = str(e.response.get("Error", {}).get("Code", ""))
            if code in {"404", "NoSuchBucket", "NotFound"}:
                log.info("creating bucket %s", self.bucket)
                self.s3.create_bucket(Bucket=self.bucket)
            else:
                raise

    def download(self, key: str, path: str) -> bool:
        """Returns False (instead of raising) when the object doesn't exist."""
        try:
            self.s3.download_file(self.bucket, key, path)
            return True
        except ClientError as e:
            code = str(e.response.get("Error", {}).get("Code", ""))
            if code in {"404", "NoSuchKey", "NotFound"}:
                log.warning("missing object %s", key)
                return False
            raise

    def upload(self, path: str, key: str, content_type: str) -> None:
        self.s3.upload_file(path, self.bucket, key, ExtraArgs={"ContentType": content_type})

    def delete(self, key: str) -> None:
        self.s3.delete_object(Bucket=self.bucket, Key=key)
