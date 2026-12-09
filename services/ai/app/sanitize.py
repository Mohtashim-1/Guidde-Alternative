"""Turn raw recorded steps into a compact, privacy-safe payload for the LLM."""

from __future__ import annotations

import re
from urllib.parse import urlsplit

from .schemas import RecordedStep

_SENSITIVE_NAME = re.compile(
    r"pass(word)?|pwd|secret|token|api[_-]?key|otp|2fa|mfa|pin|cvv|cvc|card|iban|ssn|social|routing|account[_-]?number",
    re.IGNORECASE,
)
_SENSITIVE_TYPES = {"password", "hidden"}
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
_LONG_DIGITS = re.compile(r"\d{6,}")

MAX_FIELD_LEN = 160


def _clip(text: str | None, limit: int = MAX_FIELD_LEN) -> str | None:
    if not text:
        return None
    text = " ".join(text.split())
    if not text:
        return None
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _scrub(text: str | None) -> str | None:
    """Mask emails and long numbers that may appear in visible page text."""
    text = _clip(text)
    if text is None:
        return None
    text = _EMAIL.sub("[email]", text)
    return _LONG_DIGITS.sub("[number]", text)


def is_sensitive(step: RecordedStep) -> bool:
    el = step.element
    if (el.input_type or "").lower() in _SENSITIVE_TYPES:
        return True
    haystack = " ".join(filter(None, [el.name, el.label, el.aria_label, el.placeholder, el.selector]))
    return bool(_SENSITIVE_NAME.search(haystack))


def _path_only(url: str | None) -> str | None:
    """Keep host + path; drop query strings and fragments (they often hold tokens/IDs)."""
    if not url:
        return None
    parts = urlsplit(url)
    path = _LONG_DIGITS.sub(":id", parts.path or "/")
    return _clip(f"{parts.netloc}{path}")


def step_to_llm_payload(step: RecordedStep) -> dict:
    el = step.element
    payload: dict = {
        "index": step.index,
        "action": step.action,
        "page": _path_only(step.url),
        "page_title": _scrub(step.page_title),
        "element": {
            k: v
            for k, v in {
                "tag": el.tag,
                "role": el.role,
                "text": _scrub(el.text),
                "aria_label": _scrub(el.aria_label),
                "label": _scrub(el.label),
                "title": _scrub(el.title),
                "placeholder": _scrub(el.placeholder),
                "name": _clip(el.name),
                "input_type": el.input_type,
                "alt": _scrub(el.alt),
                "link_target": _path_only(el.href),
                "section": _scrub(el.nearby_text),
                "breadcrumb": [b for b in (_scrub(x) for x in el.breadcrumb[:6]) if b] or None,
            }.items()
            if v
        },
    }
    if step.key:
        payload["key"] = _clip(step.key, 30)
    if step.value is not None:
        if is_sensitive(step):
            payload["value"] = "[hidden]"
        elif step.action == "select":
            payload["value"] = _scrub(step.value)
        else:
            # Typed text is never sent verbatim: the guide should say "Enter your email",
            # not repeat what the recorder typed.
            payload["value"] = "[user input]"
    return {k: v for k, v in payload.items() if v not in (None, {}, [])}


def has_thin_context(step: RecordedStep) -> bool:
    """True when nothing human-readable identifies the element (icon-only button, canvas, ...)."""
    if step.action == "navigate":
        return False
    el = step.element
    return not any([el.text, el.aria_label, el.label, el.title, el.placeholder, el.alt])
