#!/usr/bin/env python3
"""Daily regulatory source watch for sources.lock.json.

Fetches each official URL in sources.lock.json, normalizes HTML text lines,
computes a SHA-256 digest, and compares it with watch/latest.json.
When content changes, writes a dated snapshot under watch/<country>/<YYYY-MM-DD>.json
and never edits rule packs directly. Any network or HTTP error is recorded
without aborting so scheduled runs exit 0.
"""

from __future__ import annotations

import argparse
import datetime as dt
import difflib
import hashlib
import json
import re
from html.parser import HTMLParser
from pathlib import Path
from typing import Callable
from urllib.parse import urlparse
from urllib.request import Request, urlopen

IGNORED_TAGS = {"script", "style", "noscript", "svg"}
BLOCK_BREAK_TAGS = {
    "p", "div", "li", "tr", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6",
    "section", "article", "header", "footer", "br", "hr",
}


class _VisibleTextParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._skip_depth = 0
        self._chunks: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        lowered = tag.lower()
        if lowered in IGNORED_TAGS:
            self._skip_depth += 1
        elif self._skip_depth == 0 and lowered in BLOCK_BREAK_TAGS:
            self._chunks.append("\n")

    def handle_endtag(self, tag: str) -> None:
        lowered = tag.lower()
        if lowered in IGNORED_TAGS and self._skip_depth > 0:
            self._skip_depth -= 1
        elif self._skip_depth == 0 and lowered in BLOCK_BREAK_TAGS:
            self._chunks.append("\n")

    def handle_data(self, data: str) -> None:
        if self._skip_depth == 0 and data:
            self._chunks.append(data)

    def lines(self) -> list[str]:
        raw = "".join(self._chunks)
        result: list[str] = []
        for raw_line in raw.splitlines():
            cleaned = re.sub(r"\s+", " ", raw_line).strip()
            if cleaned:
                result.append(cleaned)
        return result


def normalize_html_to_lines(raw_html: str) -> list[str]:
    """Strip HTML markup and collapse whitespace into deterministic lines."""
    parser = _VisibleTextParser()
    parser.feed(raw_html)
    parser.close()
    return parser.lines()


def hash_lines(lines: list[str]) -> str:
    """Compute SHA-256 over normalized visible text lines."""
    return hashlib.sha256("\n".join(lines).encode("utf-8")).hexdigest()


def make_http_fetcher(timeout_seconds: float = 15.0, allow_file_urls: bool = False) -> Callable[[str], str]:
    """Create a standard-library URL fetcher with optional file:// fixture support."""

    def _fetch(url: str) -> str:
        parsed = urlparse(url)
        if parsed.scheme == "file":
            if not allow_file_urls:
                raise ValueError("file:// URLs require --allow-file-urls")
            return Path(parsed.path).read_text(encoding="utf-8")
        if parsed.scheme not in {"http", "https"}:
            raise ValueError(f"Unsupported URL scheme: {parsed.scheme}")
        req = Request(
            url,
            headers={
                "User-Agent": "aeo-geo-regulatory-watch/1.0 (+https://github.com/itsoumya-d/aeo_geo)",
                "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
            },
        )
        with urlopen(req, timeout=timeout_seconds) as resp:  # noqa: S310
            charset = resp.headers.get_content_charset() or "utf-8"
            return resp.read().decode(charset, errors="replace")

    return _fetch


def _group_sources_by_url(entries: list[dict]) -> list[dict]:
    grouped: dict[str, dict] = {}
    order: list[str] = []
    for entry in entries:
        url = str(entry.get("source_url", "")).strip()
        if not url:
            continue
        if url not in grouped:
            order.append(url)
            grouped[url] = {
                "source_url": url,
                "country": str(entry.get("country", "")).strip().lower(),
                "rule_ids": [],
                "checked_on": str(entry.get("checked_on", "")).strip() or None,
            }
        rule_id = str(entry.get("rule_id", "")).strip()
        if rule_id and rule_id not in grouped[url]["rule_ids"]:
            grouped[url]["rule_ids"].append(rule_id)
        entry_checked = str(entry.get("checked_on", "")).strip()
        if entry_checked and (
            grouped[url]["checked_on"] is None or entry_checked < grouped[url]["checked_on"]
        ):
            grouped[url]["checked_on"] = entry_checked
    return [grouped[u] for u in order]


def _write_dated_change(
    watch_dir: Path,
    country: str,
    today_str: str,
    change_record: dict,
) -> Path:
    country_dir = watch_dir / (country or "unknown")
    country_dir.mkdir(parents=True, exist_ok=True)
    dated_path = country_dir / f"{today_str}.json"
    existing_changes: list[dict] = []
    if dated_path.exists():
        try:
            loaded = json.loads(dated_path.read_text(encoding="utf-8"))
            if isinstance(loaded.get("changes"), list):
                existing_changes = loaded["changes"]
        except Exception:
            existing_changes = []

    filtered = [c for c in existing_changes if c.get("source_url") != change_record["source_url"]]
    filtered.append(change_record)
    payload = {
        "date": today_str,
        "country": country,
        "changes": filtered,
    }
    dated_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    return dated_path


def run_watch(
    lock_path: Path,
    watch_dir: Path,
    fetcher: Callable[[str], str],
    today_str: str | None = None,
) -> dict:
    """Run one watch cycle over all URLs in lock_path and update watch_dir/latest.json."""
    run_date = today_str or dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")
    lock_data = json.loads(lock_path.read_text(encoding="utf-8"))
    grouped_sources = _group_sources_by_url(lock_data.get("sources", []))

    watch_dir.mkdir(parents=True, exist_ok=True)
    latest_path = watch_dir / "latest.json"
    prior_sources: dict[str, dict] = {}
    if latest_path.exists():
        try:
            prior_payload = json.loads(latest_path.read_text(encoding="utf-8"))
            if isinstance(prior_payload.get("sources"), dict):
                prior_sources = prior_payload["sources"]
        except Exception:
            prior_sources = {}

    next_sources: dict[str, dict] = {}
    checked = 0
    changed = 0
    errors = 0
    change_files: list[str] = []

    for item in grouped_sources:
        checked += 1
        url = item["source_url"]
        country = item["country"]
        rule_ids = item["rule_ids"]
        prev = prior_sources.get(url, {})
        prev_hash = prev.get("content_sha256")
        prev_lines = prev.get("lines") if isinstance(prev.get("lines"), list) else []
        prev_changed_on = prev.get("last_changed_on") or item["checked_on"]

        try:
            raw_html = fetcher(url)
            lines = normalize_html_to_lines(raw_html)
            new_hash = hash_lines(lines)
        except Exception as exc:
            errors += 1
            next_sources[url] = {
                "country": country,
                "rule_ids": rule_ids,
                "content_sha256": prev_hash,
                "last_changed_on": prev_changed_on,
                "last_checked_on": run_date,
                "status": "error",
                "error": f"{type(exc).__name__}: {exc}",
                "lines": prev_lines,
            }
            continue

        if prev_hash and new_hash != prev_hash:
            changed += 1
            diff_lines = [
                line
                for line in difflib.unified_diff(prev_lines, lines, lineterm="", n=0)
                if (line.startswith("+") or line.startswith("-"))
                and not line.startswith("+++")
                and not line.startswith("---")
            ]
            dated_path = _write_dated_change(
                watch_dir=watch_dir,
                country=country,
                today_str=run_date,
                change_record={
                    "source_url": url,
                    "rule_ids": rule_ids,
                    "old_hash": prev_hash,
                    "new_hash": new_hash,
                    "changed_lines": diff_lines[:40],
                },
            )
            change_files.append(str(dated_path))
            last_changed_on = run_date
        else:
            last_changed_on = prev_changed_on

        next_sources[url] = {
            "country": country,
            "rule_ids": rule_ids,
            "content_sha256": new_hash,
            "last_changed_on": last_changed_on,
            "last_checked_on": run_date,
            "status": "ok",
            "lines": lines[:250],
        }

    latest_payload = {
        "checked_on": run_date,
        "sources": next_sources,
    }
    latest_path.write_text(json.dumps(latest_payload, indent=2) + "\n", encoding="utf-8")

    return {
        "date": run_date,
        "checked": checked,
        "changed": changed,
        "errors": errors,
        "change_files": change_files,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Watch statutory source URLs in sources.lock.json")
    parser.add_argument("--lock", default="sources.lock.json", help="Path to sources.lock.json")
    parser.add_argument("--watch-dir", default="watch", help="Output watch directory")
    parser.add_argument("--date", default=None, help="Override UTC date (YYYY-MM-DD)")
    parser.add_argument("--timeout", type=float, default=15.0, help="HTTP timeout in seconds")
    parser.add_argument(
        "--allow-file-urls",
        action="store_true",
        help="Allow reading local file:// fixture URLs for offline tests",
    )
    args = parser.parse_args(argv)

    summary = run_watch(
        lock_path=Path(args.lock),
        watch_dir=Path(args.watch_dir),
        fetcher=make_http_fetcher(timeout_seconds=args.timeout, allow_file_urls=args.allow_file_urls),
        today_str=args.date,
    )
    print(
        f"watch date={summary['date']} checked={summary['checked']} "
        f"changed={summary['changed']} errors={summary['errors']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
