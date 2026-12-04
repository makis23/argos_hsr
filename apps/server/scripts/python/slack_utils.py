import os
from pathlib import Path
from typing import Iterable, Optional, Sequence

import requests

SLACK_API_URL = "https://slack.com/api"
_DEFAULT_TOKEN = ""  # set SLACK_BOT_TOKEN env var


def _get_token() -> Optional[str]:
    token = os.getenv("SLACK_BOT_TOKEN")
    if token:
        return token
    return _DEFAULT_TOKEN or None


def _get_headers(token: str) -> dict:
    return {
        "Authorization": f"Bearer {token}",
    }


def send_slack_update(
    header: str,
    details: Sequence[str],
    channel: Optional[str] = None,
    file_paths: Optional[Iterable[Path]] = None,
    thread: bool = True,
) -> Optional[str]:
    token = _get_token()
    if not token:
        print("⚠️ Slack token not configured; skipping Slack notification.")
        return None

    channel = channel or os.getenv("SLACK_DEFAULT_CHANNEL")
    if not channel:
        print("⚠️ Slack channel not configured; skipping Slack notification.")
        return None

    lines = [header.strip()]
    lines.extend(line.strip() for line in details if line)
    message = "\n".join(lines)

    response = requests.post(
        f"{SLACK_API_URL}/chat.postMessage",
        headers={"Content-Type": "application/json", **_get_headers(token)},
        json={"channel": channel, "text": message},
        timeout=15,
    )

    try:
        payload = response.json()
    except ValueError:
        print(f"⚠️ Slack response parsing failed: {response.text}")
        return None

    if not payload.get("ok"):
        error = payload.get("error", "unknown_error")
        print(f"⚠️ Slack message failed ({error})")
        return None

    thread_ts = payload.get("ts") if thread else None

    if file_paths:
        for file_path in file_paths:
            path = Path(file_path)
            if not path.exists():
                continue
            with path.open("rb") as file_data:
                files = {"file": file_data}
                data = {
                    "channels": channel,
                    "filename": path.name,
                    "title": path.name,
                }
                if thread_ts:
                    data["thread_ts"] = thread_ts
                file_resp = requests.post(
                    f"{SLACK_API_URL}/files.upload",
                    headers=_get_headers(token),
                    data=data,
                    files=files,
                    timeout=30,
                )
                try:
                    file_payload = file_resp.json()
                except ValueError:
                    print(f"⚠️ Slack file upload failed: {file_resp.text}")
                    continue
                if not file_payload.get("ok"):
                    error = file_payload.get("error", "unknown_error")
                    print(f"⚠️ Slack file upload failed ({error}) for {path.name}")
    return thread_ts












