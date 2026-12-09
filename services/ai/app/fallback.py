"""Deterministic template text, used when the LLM is down or returns bad output for a step.

Good enough that a guide is never blocked; the user can edit or regenerate later.
"""

from __future__ import annotations

from urllib.parse import urlsplit

from .sanitize import has_thin_context, is_sensitive
from .schemas import GeneratedStep, RecordedStep


def _label(step: RecordedStep) -> str | None:
    el = step.element
    for candidate in (el.label, el.aria_label, el.text, el.title, el.placeholder, el.alt, el.name):
        if candidate and candidate.strip():
            text = " ".join(candidate.split())
            return text if len(text) <= 40 else text[:39] + "…"
    return None


def _page_name(step: RecordedStep) -> str:
    if step.page_title:
        return step.page_title.split(" | ")[0].split(" - ")[0].strip()
    if step.url:
        path = urlsplit(step.url).path.strip("/").split("/")
        return (path[-1] or "home").replace("-", " ").replace("_", " ").title() if path else "page"
    return "page"


def fallback_step(step: RecordedStep) -> GeneratedStep:
    label = _label(step)
    bold = f"**{label}**" if label else None
    tag = (step.element.tag or "").lower()

    if step.action == "navigate":
        page = _page_name(step)
        title, narration = f"Go to the **{page}** page", f"Go to the {page} page."
    elif step.action == "input":
        field = label or "the field"
        if is_sensitive(step):
            title, narration = f"Enter your {field.lower()}", f"Enter your {field.lower()}."
        else:
            title = f"Fill in {bold}" if bold else "Fill in the field"
            narration = f"Fill in {field}."
    elif step.action == "select":
        what = f" {step.value}" if step.value and not is_sensitive(step) else " an option"
        title = f"Select{what} in {bold}" if bold else f"Select{what}"
        narration = f"Select{what}" + (f" in {label}." if label else ".")
    elif step.action == "keypress":
        key = step.key or "the key"
        title, narration = f"Press **{key}**", f"Press {key}."
    elif step.action == "submit":
        title, narration = "Submit the form", "Submit the form."
    elif step.action == "scroll":
        title, narration = "Scroll down", "Scroll down the page."
    elif step.action == "hover":
        title = f"Hover over {bold}" if bold else "Hover over the element"
        narration = f"Hover over {label}." if label else "Hover over the element."
    else:  # click
        noun = "link" if tag == "a" else "button" if tag == "button" else ""
        if bold:
            title = f"Click {bold}"
            narration = f"Click {label}" + (f" {noun}." if noun else ".")
        else:
            title, narration = "Click the highlighted element", "Click the highlighted element."

    return GeneratedStep(
        index=step.index,
        title=title,
        description=f"On the {_page_name(step)} page." if step.action != "navigate" else "",
        narration=narration,
        needs_vision=has_thin_context(step),
    )


def fallback_meta(steps: list[RecordedStep]) -> dict:
    first_page = _page_name(steps[0]) if steps else "the app"
    return {
        "title": f"How to complete a task in {first_page}"[:70],
        "summary": f"A {len(steps)}-step walkthrough.",
        "intro_narration": f"In this guide, you'll learn how to complete this task in {len(steps)} steps.",
        "outro_narration": "That's it, you're all done.",
    }
