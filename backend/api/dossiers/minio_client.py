from __future__ import annotations

import hashlib
import logging
import re
from datetime import datetime
from typing import Any, Iterator, Optional

import boto3
from botocore.client import Config
from botocore.exceptions import ClientError
from django.conf import settings

logger = logging.getLogger(__name__)


def get_s3_client():
    return boto3.client(
        "s3",
        endpoint_url=settings.MINIO_ENDPOINT,
        aws_access_key_id=settings.MINIO_ROOT_USER,
        aws_secret_access_key=settings.MINIO_ROOT_PASSWORD,
        region_name=settings.MINIO_REGION,
        config=Config(
            signature_version="s3v4",
            s3={"addressing_style": "path"},
            connect_timeout=5,
            retries={"max_attempts": 2},
        ),
    )


def ensure_worm_bucket(bucket: Optional[str] = None) -> dict[str, Any]:
    """
    Create the evidence bucket with S3 Object Lock (WORM) enabled if it doesn't exist,
    and configure default GOVERNANCE retention.
    """
    bucket = bucket or settings.MINIO_BUCKET
    client = get_s3_client()
    created = False

    try:
        client.head_bucket(Bucket=bucket)
    except ClientError:
        client.create_bucket(Bucket=bucket, ObjectLockEnabledForBucket=True)
        created = True
        logger.info("Created MinIO WORM bucket %s with Object Lock enabled", bucket)

    try:
        client.put_object_lock_configuration(
            Bucket=bucket,
            ObjectLockConfiguration={
                "ObjectLockEnabled": "Enabled",
                "Rule": {
                    "DefaultRetention": {
                        "Mode": "GOVERNANCE",
                        "Days": int(settings.RETENTION_DAYS_DEFAULT),
                    }
                },
            },
        )
    except ClientError as exc:
        logger.warning("Could not apply default Object Lock rule: %s", exc)

    return {"bucket": bucket, "created": created, "object_lock": "GOVERNANCE"}


def parse_range_header(range_header: Optional[str], total_size: int) -> tuple[Optional[int], Optional[int]]:
    if not range_header or total_size <= 0:
        return None, None
    match = re.match(r"bytes=(\d*)-(\d*)", range_header.strip())
    if not match:
        return None, None
    start_s, end_s = match.groups()
    if start_s == "" and end_s == "":
        return None, None
    if start_s == "":
        suffix = int(end_s)
        start = max(total_size - suffix, 0)
        end = total_size - 1
    else:
        start = int(start_s)
        end = int(end_s) if end_s != "" else total_size - 1
    end = min(end, total_size - 1)
    if start > end or start < 0:
        return None, None
    return start, end


def stream_object(
    bucket: str, key: str, range_header: Optional[str] = None
) -> tuple[Iterator[bytes], int, int, Optional[int], Optional[int], str]:
    """
    Returns (body_iter, status_code, total_size, start, end, content_type).
    Supports HTTP 206 Partial Content for smooth HTML5 video seeking.
    """
    client = get_s3_client()
    head = client.head_object(Bucket=bucket, Key=key)
    total_size = int(head["ContentLength"])
    content_type = head.get("ContentType", "application/octet-stream")

    start, end = parse_range_header(range_header, total_size)
    if start is not None and end is not None:
        resp = client.get_object(Bucket=bucket, Key=key, Range=f"bytes={start}-{end}")
        body = resp["Body"]
        return body.iter_chunks(chunk_size=65536), 206, total_size, start, end, content_type

    resp = client.get_object(Bucket=bucket, Key=key)
    body = resp["Body"]
    return body.iter_chunks(chunk_size=65536), 200, total_size, None, None, content_type


def verify_object_integrity(evidence_file) -> dict[str, Any]:
    """
    Re-computes live SHA-256 of the MinIO object and checks S3 Object Lock retention metadata.
    """
    client = get_s3_client()
    result = {
        "evidence_id": str(evidence_file.id),
        "kind": evidence_file.kind,
        "object_key": evidence_file.object_key,
        "stored_sha256": evidence_file.sha256,
        "computed_sha256": None,
        "sha256_match": False,
        "size_bytes": evidence_file.size_bytes,
        "lock_mode": None,
        "retain_until": None,
        "locked": False,
        "error": None,
    }
    try:
        resp = client.get_object(Bucket=evidence_file.bucket, Key=evidence_file.object_key)
        h = hashlib.sha256()
        total = 0
        for chunk in resp["Body"].iter_chunks(chunk_size=1024 * 256):
            h.update(chunk)
            total += len(chunk)
        computed = h.hexdigest()
        result["computed_sha256"] = computed
        result["size_bytes"] = total
        result["sha256_match"] = computed == evidence_file.sha256

        try:
            ret = client.get_object_retention(
                Bucket=evidence_file.bucket, Key=evidence_file.object_key
            )
            retention = ret.get("Retention", {})
            result["lock_mode"] = retention.get("Mode")
            retain_dt = retention.get("RetainUntilDate")
            if retain_dt is not None:
                result["retain_until"] = retain_dt.isoformat()
            result["locked"] = bool(result["lock_mode"])
        except ClientError as exc:
            result["lock_mode"] = evidence_file.object_lock_mode
            result["retain_until"] = (
                evidence_file.retain_until.isoformat() if evidence_file.retain_until else None
            )
            result["error"] = f"Retention check warning: {exc.response['Error'].get('Code')}"
    except ClientError as exc:
        result["error"] = str(exc)
    return result


def set_object_retention(bucket: str, key: str, until: datetime) -> None:
    """
    Move the end of the lock to `until`. The bypass flag only matters when it is brought forward
    (a rejected dossier is kept for less time): the object stays locked until the new date.
    """
    get_s3_client().put_object_retention(
        Bucket=bucket,
        Key=key,
        Retention={"Mode": "GOVERNANCE", "RetainUntilDate": until},
        BypassGovernanceRetention=True,
    )


def delete_object_if_unlocked(bucket: str, key: str) -> bool:
    """
    Delete every version of an object, without BypassGovernanceRetention, so that Object Lock
    strictly protects the evidence. True when nothing is left, even if it was already gone.
    """
    client = get_s3_client()
    gone = True
    pages = client.get_paginator("list_object_versions").paginate(Bucket=bucket, Prefix=key)
    # Listed first: deleting while paging could skip versions.
    versions = [
        item["VersionId"]
        for page in pages
        for item in [*page.get("Versions", []), *page.get("DeleteMarkers", [])]
        if item["Key"] == key
    ]
    for version_id in versions:
        try:
            client.delete_object(Bucket=bucket, Key=key, VersionId=version_id)
        except ClientError:
            gone = False
    return gone
