"""Daily encrypted off-site copy of the research database, run inside the monitor (Dec 7, launch data audit).

Why inside the monitor: the database lives on the monitor's Railway volume, and a volume can be mounted on one service only.
Until now every copy (the hourly snapshots in RESEARCH_DATA_DIR/backups) sat on that same volume, about four hours deep.

What one run does, reusing scripts/tech-phase/external_research_backup.py (the reviewed design, unchanged in behaviour):
  1. Take the newest verified hourly snapshot (persistence.create_backup made it under the database lock) and hard-link it into
     a private staging folder on the volume, so the hourly retention cannot remove it mid-copy. No extra lock on the live DB.
  2. external.backup(): SQLite copy + integrity check -> AES-256-GCM (object name as associated data) -> conditional upload
     (If-None-Match: *) -> download the stored bytes -> size/SHA check -> authenticated decryption and an isolated SQLite restore
     with integrity and required-table checks -> only then the completion manifest (<object>.json), read back as well.
  3. Record the result in RESEARCH_DATA_DIR/offsite-backup-state.json (times, size, a stage code; no secrets) for /health.
Failures: an operational incident (backup:offsite, critical) like the local backup's, a JSON log line with a fixed stage code,
and an optional Healthchecks ping (start / success / fail), which also catches runs that never happen.

Off unless TECH_PHASE_EXTERNAL_BACKUP_ENABLED=true. Never deletes anything in the bucket (an R2 lifecycle rule keeps it bounded).
Never restores into the serving database.

Storage requests are signed by hand (AWS Signature V4), as voice_inbox.py does for the desk media bucket: no new package.
"""

from contextlib import suppress
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
import urllib.error
import urllib.request
from urllib.parse import quote, urlsplit

ROOT = Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location("external_research_backup", ROOT / "scripts/tech-phase/external_research_backup.py")
external = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(external)
persistence = external.persistence

STATE_FILE = "offsite-backup-state.json"
STAGING_DIR = "offsite-staging"
DEFAULT_HOUR_UTC = 7            # 16:00 JST: U.S. markets closed, before Japan's evening and the U.S. pre-market news.
RETRY_SECONDS = 3 * 3600        # a failed day is tried again every three hours until it succeeds
OVERDUE_SECONDS = 26 * 3600     # one day plus two hours of grace
MAX_SNAPSHOT_AGE_SECONDS = 3 * 3600
STAGES = external.STAGES | {"capacity", "internal"}
PING_URL = re.compile(r"https://hc-ping\.com/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")


def enabled(env=None):
    env = os.environ if env is None else env
    return env.get("TECH_PHASE_EXTERNAL_BACKUP_ENABLED") == "true"


def hour_utc(env=None):
    env = os.environ if env is None else env
    raw = env.get("RESEARCH_OFFSITE_BACKUP_HOUR_UTC", "").strip()
    return int(raw) if re.fullmatch(r"[0-9]{1,2}", raw) and int(raw) < 24 else DEFAULT_HOUR_UTC


def _parse(value):
    try:
        moment = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return moment if moment.tzinfo else None
    except (TypeError, ValueError):
        return None


def seconds_until_due(now, state, hour):
    """0 when a run is due now. The day's slot opens at `hour` UTC; one success per slot; a failure retries every RETRY_SECONDS."""
    slot = now.replace(hour=hour, minute=0, second=0, microsecond=0)
    if now < slot:
        slot -= timedelta(days=1)
    success, attempt = _parse(state.get("lastSuccessAt")), _parse(state.get("lastAttemptAt"))
    if success and success >= slot:
        return ((slot + timedelta(days=1)) - now).total_seconds()
    if attempt and attempt >= slot and attempt > (success or attempt - timedelta(seconds=1)):
        return max(0.0, (attempt + timedelta(seconds=RETRY_SECONDS) - now).total_seconds())
    return 0.0


# ---- state on the volume (no secrets: times, size, stage code) ------------------------------------------------------------

def load_state(data_dir):
    try:
        raw = (Path(data_dir) / STATE_FILE).read_bytes()
        value = json.loads(raw[:4096])
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def save_state(data_dir, state):
    path = Path(data_dir) / STATE_FILE
    temporary = path.with_name(path.name + ".tmp")
    keep = {k: state.get(k) for k in ("lastAttemptAt", "lastSuccessAt", "lastError", "lastHttpStatus", "lastBytes", "restoreVerified")}
    temporary.write_text(json.dumps(keep, sort_keys=True))
    os.replace(temporary, path)


def public_state(saved, env=None):
    """The /health block. Never the bucket, endpoint, object name or key."""
    return {"enabled": enabled(env), "hourUtc": hour_utc(env), "destination": "r2", "lastAttemptAt": saved.get("lastAttemptAt"),
            "lastSuccessAt": saved.get("lastSuccessAt"), "lastError": saved.get("lastError"), "lastHttpStatus": saved.get("lastHttpStatus"),
            "lastBytes": saved.get("lastBytes"), "restoreVerified": saved.get("restoreVerified"),
            "healthy": None if not saved.get("lastAttemptAt") else saved.get("lastError") is None}


# ---- storage client (just the two calls external.backup makes) ------------------------------------------------------------

class StorageHTTPError(RuntimeError):
    def __init__(self, status):
        super().__init__("storage request failed")
        self.status = status


def _hmac(key, text):
    return hmac.new(key, text.encode(), hashlib.sha256).digest()


def authorization(method, host, path, headers, payload_hash, access, secret, amz_date, region="auto", service="s3"):
    """AWS Signature V4 Authorization header for a request without query parameters. headers: lower-case name -> value,
    including host, x-amz-date and x-amz-content-sha256; every header given is signed."""
    date = amz_date[:8]
    names = sorted(headers)
    canonical = "\n".join([method, path, "", "".join(f"{name}:{str(headers[name]).strip()}\n" for name in names), ";".join(names), payload_hash])
    scope = f"{date}/{region}/{service}/aws4_request"
    to_sign = f"AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{hashlib.sha256(canonical.encode()).hexdigest()}"
    key = _hmac(_hmac(_hmac(_hmac(("AWS4" + secret).encode(), date), region), service), "aws4_request")
    signature = hmac.new(key, to_sign.encode(), hashlib.sha256).hexdigest()
    return f"AWS4-HMAC-SHA256 Credential={access}/{scope},SignedHeaders={';'.join(names)},Signature={signature}"


class R2Client:
    """put_object / get_object with the boto3 call shapes external.backup uses. Path-style URLs on the validated R2 endpoint."""

    def __init__(self, values, urlopen=urllib.request.urlopen, clock=None):
        parts = urlsplit(values["ENDPOINT"])
        self.host = parts.hostname
        self.region = values["REGION"]
        self.access, self.secret = values["ACCESS_KEY_ID"], values["SECRET_ACCESS_KEY"]
        self.urlopen, self.clock = urlopen, clock or (lambda: datetime.now(timezone.utc))

    def _request(self, method, bucket, key, body=None, length=None, extra=None):
        amz_date = self.clock().strftime("%Y%m%dT%H%M%SZ")
        path = "/" + quote(bucket, safe="") + "/" + quote(key, safe="/")
        headers = {"host": self.host, "x-amz-content-sha256": "UNSIGNED-PAYLOAD", "x-amz-date": amz_date, **(extra or {})}
        sent = {name: value for name, value in headers.items() if name != "host"}
        sent["Authorization"] = authorization(method, self.host, path, headers, "UNSIGNED-PAYLOAD", self.access, self.secret, amz_date, self.region)
        if body is not None:
            sent["Content-Length"] = str(length)
            sent["Content-Type"] = "application/octet-stream"
        request = urllib.request.Request(f"https://{self.host}{path}", data=body, method=method, headers=sent)
        try:
            return self.urlopen(request, timeout=600)
        except urllib.error.HTTPError as error:
            with suppress(Exception):
                error.close()
            raise StorageHTTPError(error.code) from None

    def put_object(self, Bucket, Key, Body, IfNoneMatch=None):
        if hasattr(Body, "read"):
            length = os.fstat(Body.fileno()).st_size
        else:
            Body = bytes(Body)
            length = len(Body)
        response = self._request("PUT", Bucket, Key, Body, length, {"if-none-match": IfNoneMatch} if IfNoneMatch else None)
        try:
            if not 200 <= response.status < 300:
                raise StorageHTTPError(response.status)
        finally:
            response.close()

    def get_object(self, Bucket, Key):
        response = self._request("GET", Bucket, Key)
        if not 200 <= response.status < 300:
            response.close()
            raise StorageHTTPError(response.status)
        return {"Body": response}


# ---- one run ----------------------------------------------------------------------------------------------------------------

def latest_snapshot(backup_dir, now=None):
    """The newest hourly snapshot whose manifest is valid and recent. Its full check happens again during the copy."""
    now = now or datetime.now(timezone.utc)
    names = sorted((entry for entry in Path(backup_dir).iterdir() if persistence.BACKUP_NAME.fullmatch(entry.name)), reverse=True)
    for path in names[:persistence.MAX_RECOVERY_CANDIDATES]:
        try:
            manifest, created = persistence._read_manifest(path, now)
        except ValueError:
            continue
        if (now - created).total_seconds() <= MAX_SNAPSHOT_AGE_SECONDS:
            return path, manifest
    return None, None


VOLUME_WORKDIR = "offsite-work"


def needed_bytes(snapshot_bytes):
    # The snapshot copy, the ciphertext, the downloaded ciphertext and the isolated restore exist at the same time.
    return snapshot_bytes * 4.2 + 64 * 1024 * 1024


def choose_workdir(db_path, snapshot_bytes, explicit=None):
    """Where the temporary copies go. A configured folder is used as is. Otherwise the container's temp disk, and when that is too
    small, a private folder on the volume (cleared of an interrupted run's leftovers first). Neither fits: ValueError (stage capacity)."""
    need = needed_bytes(snapshot_bytes)
    if explicit:
        if shutil.disk_usage(explicit).free < need:
            raise ValueError("not enough temporary space")
        return str(explicit)
    if shutil.disk_usage(tempfile.gettempdir()).free >= need:
        return tempfile.gettempdir()
    volume = Path(db_path).parent / VOLUME_WORKDIR
    volume.mkdir(mode=0o700, exist_ok=True)
    volume.chmod(0o700)
    for leftover in volume.iterdir():
        if leftover.name.startswith("research-external-") and leftover.is_dir() and not leftover.is_symlink():
            shutil.rmtree(leftover)
    if shutil.disk_usage(volume).free < need:
        raise ValueError("not enough temporary space")
    return str(volume)


def run_once(db_path, backup_dir, lock, env=None, urlopen=urllib.request.urlopen, workdir=None, now=None):
    """One off-site copy. Returns external.backup's report; raises external.BackupStageError(stage) on failure."""
    env = os.environ if env is None else env
    db_path = Path(db_path).resolve()
    with external.stage("configuration"):
        _, values, key = external.configuration({**env, "RESEARCH_DB_PATH": str(db_path)})
    staging = db_path.parent / STAGING_DIR
    with external.stage("snapshot"):
        staging.mkdir(mode=0o700, exist_ok=True)
        staging.chmod(0o700)
        for leftover in staging.iterdir():       # a run that died mid-way
            leftover.unlink()
        with lock:                               # create_backup prunes under the same lock
            snapshot, manifest = latest_snapshot(backup_dir, now)
            if snapshot is None:
                raise ValueError("no recent verified local snapshot")
            linked = staging / snapshot.name
            os.link(snapshot, linked)
    try:
        with external.stage("capacity"):
            workdir = choose_workdir(db_path, manifest["bytes"], workdir or env.get("RESEARCH_OFFSITE_BACKUP_WORKDIR"))
        with external.stage("client"):
            client = R2Client(values, urlopen=urlopen)
        return external.backup(linked, client, values["BUCKET"], key, workdir=workdir)
    finally:
        linked.unlink(missing_ok=True)


def failure(exc):
    """Fixed stage code and, for storage answers, the HTTP status. Never exception text."""
    stage = exc.stage if isinstance(exc, external.BackupStageError) and exc.stage in STAGES else "internal"
    cause = exc.__cause__
    return stage, cause.status if isinstance(cause, StorageHTTPError) else None


def ping(url, phase, urlopen=urllib.request.urlopen):
    """Healthchecks: an empty POST to start / success / fail, only to a fixed hc-ping.com check URL. No payload, no error text."""
    if not url:
        return "disabled"
    if phase not in ("start", "success", "fail") or not PING_URL.fullmatch(url):
        return "failed"
    try:
        request = urllib.request.Request(url + ("" if phase == "success" else "/" + phase), data=b"", method="POST")
        with urlopen(request, timeout=5) as response:
            return "sent" if response.status == 200 else "failed"
    except Exception:
        return "failed"
