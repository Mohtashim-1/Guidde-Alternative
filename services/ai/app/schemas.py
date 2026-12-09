"""Request/response models for the step-generation service.

`RecordedStep` is what the Chrome extension sends for every captured action.
`GuideDraft` is what the editor receives back.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

ActionType = Literal["click", "input", "select", "navigate", "keypress", "submit", "scroll", "hover"]


class ElementInfo(BaseModel):
    """DOM context for the element the user interacted with.

    Every field is optional: the richer this is, the better the generated text.
    """

    tag: str | None = None  # "button", "a", "input", ...
    role: str | None = None  # ARIA role or implicit role
    text: str | None = None  # visible innerText (trimmed)
    aria_label: str | None = None
    title: str | None = None
    placeholder: str | None = None
    name: str | None = None
    input_type: str | None = None  # "text", "password", "email", ...
    alt: str | None = None
    href: str | None = None
    label: str | None = None  # text of an associated <label>
    nearby_text: str | None = None  # closest heading / section text
    breadcrumb: list[str] = Field(default_factory=list)  # e.g. ["Settings", "Profile"]
    selector: str | None = None


class RecordedStep(BaseModel):
    index: int = Field(ge=0)
    action: ActionType
    timestamp_ms: int = Field(ge=0, default=0)
    url: str | None = None
    page_title: str | None = None
    element: ElementInfo = Field(default_factory=ElementInfo)
    value: str | None = None  # typed / selected value; dropped if it looks sensitive
    key: str | None = None  # for keypress, e.g. "Enter"
    screenshot_url: str | None = None


class GenerateRequest(BaseModel):
    steps: list[RecordedStep] = Field(min_length=1, max_length=500)
    language: str = Field(default="English", max_length=40)
    tone: Literal["friendly", "neutral", "formal"] = "friendly"
    app_name: str | None = Field(default=None, max_length=80)  # e.g. "Salesforce"
    audience: str | None = Field(default=None, max_length=120)  # e.g. "new support agents"


class GeneratedStep(BaseModel):
    index: int
    title: str = Field(description="Short imperative instruction, max ~60 chars, may use **bold** for UI labels")
    description: str = Field(description="One or two sentences of extra context")
    narration: str = Field(description="Plain spoken sentence for the voiceover, no markdown")
    needs_vision: bool = Field(
        default=False,
        description="True when the DOM context was too thin to know what was clicked",
    )


class GuideDraft(BaseModel):
    title: str
    summary: str
    intro_narration: str
    outro_narration: str
    steps: list[GeneratedStep]


class GenerateResponse(GuideDraft):
    model: str
    used_fallback_for: list[int] = Field(
        default_factory=list,
        description="Step indices where the LLM failed and template text was used instead",
    )


# --- LLM output contract (what the model must return per chunk) -------------


class LLMStepsOutput(BaseModel):
    steps: list[GeneratedStep]


class LLMGuideMeta(BaseModel):
    title: str
    summary: str
    intro_narration: str
    outro_narration: str
