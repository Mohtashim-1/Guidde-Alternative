"""Turn recorded steps into a full guide draft: chunked step text + guide meta."""

from __future__ import annotations

import logging

from .fallback import fallback_meta, fallback_step
from .llm import JSONChat, LLMError
from .prompts import meta_messages, steps_messages
from .sanitize import has_thin_context, step_to_llm_payload
from .schemas import GeneratedStep, GenerateRequest, GenerateResponse, LLMGuideMeta, LLMStepsOutput, RecordedStep

log = logging.getLogger(__name__)


def _chunks(items: list[RecordedStep], size: int) -> list[list[RecordedStep]]:
    return [items[i : i + size] for i in range(0, len(items), size)]


async def _generate_chunk(
    llm: JSONChat, req: GenerateRequest, chunk: list[RecordedStep], previous_titles: list[str]
) -> dict[int, GeneratedStep]:
    payload = [step_to_llm_payload(s) for s in chunk]
    out = await llm.complete_json(steps_messages(req, payload, previous_titles), LLMStepsOutput, "guide_steps")
    wanted = {s.index for s in chunk}
    # Keep only steps the model returned for indices we asked about (ignore extras/duplicates).
    result: dict[int, GeneratedStep] = {}
    for gs in out.steps:
        if gs.index in wanted and gs.index not in result and gs.title.strip():
            result[gs.index] = gs
    return result


async def generate_guide(llm: JSONChat, req: GenerateRequest, steps_per_chunk: int = 20) -> GenerateResponse:
    steps = sorted(req.steps, key=lambda s: s.index)
    generated: dict[int, GeneratedStep] = {}
    titles_so_far: list[str] = []

    # Chunks run sequentially so each one sees the previous titles (better flow).
    for chunk in _chunks(steps, max(1, steps_per_chunk)):
        try:
            got = await _generate_chunk(llm, req, chunk, titles_so_far)
        except LLMError as e:
            log.error("step chunk failed, using templates: %s", e)
            got = {}
        generated.update(got)
        titles_so_far.extend(got[s.index].title for s in chunk if s.index in got)

    used_fallback: list[int] = []
    final_steps: list[GeneratedStep] = []
    for s in steps:
        gs = generated.get(s.index)
        if gs is None:
            gs = fallback_step(s)
            used_fallback.append(s.index)
        elif has_thin_context(s):
            # Trust our own signal over the model's: route these to a vision model later.
            gs.needs_vision = True
        final_steps.append(gs)

    try:
        meta = (await llm.complete_json(meta_messages(req, [g.title for g in final_steps]), LLMGuideMeta, "guide_meta")).model_dump()
    except LLMError as e:
        log.error("meta generation failed, using template: %s", e)
        meta = fallback_meta(steps)

    return GenerateResponse(**meta, steps=final_steps, model=llm.model, used_fallback_for=used_fallback)
