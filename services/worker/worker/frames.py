"""Pillow frame composition: slides, captions, annotations, step renderers.

Every renderer returns raw RGB bytes of size WIDTH x HEIGHT x 3 for a given time `t`
(seconds since the start of its segment). Frames that stop changing are cached.
"""

from __future__ import annotations

from PIL import Image, ImageDraw, ImageFilter

from .fonts import font
from .layout import (
    CAPTION_H,
    HEIGHT,
    MARGIN_X,
    RIPPLE_S,
    WIDTH,
    ZOOM_IN_S,
    Rect,
    content_area,
    ease_in_out,
    fit_rect,
    lerp,
    map_rect,
    strip_markdown,
    zoom_factor_for,
    zoom_window,
)

BG = (15, 23, 42)  # slate-900
ACCENT = (249, 115, 22)  # orange highlight
WHITE = (255, 255, 255)
MUTED = (203, 213, 225)
BUBBLE = 240


# ---------------------------------------------------------------- text helpers
def wrap_text(text: str, fnt, max_w: float, max_lines: int) -> list[str]:
    words = text.split()
    lines: list[str] = []
    cur = ""
    for w in words:
        trial = f"{cur} {w}".strip()
        if fnt.getlength(trial) <= max_w or not cur:
            cur = trial
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    if len(lines) > max_lines:
        lines = lines[:max_lines]
        last = lines[-1]
        while last and fnt.getlength(last + "…") > max_w:
            last = last[:-1]
        lines[-1] = last.rstrip() + "…"
    # Single words longer than the line: hard-cut.
    out = []
    for ln in lines:
        while fnt.getlength(ln) > max_w and len(ln) > 1:
            ln = ln[:-2] + "…"
        out.append(ln)
    return out


def _mix(a: tuple[int, int, int], b: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    return tuple(int(lerp(x, y, t)) for x, y in zip(a, b))  # type: ignore[return-value]


def to_bytes(img: Image.Image) -> bytes:
    if img.mode != "RGB":
        img = img.convert("RGB")
    return img.tobytes()


# ---------------------------------------------------------------- slides
def render_slide(title: str, subtitle: str, brand: tuple[int, int, int], kind: str = "intro") -> Image.Image:
    """Intro / outro card: brand gradient, big title, smaller subtitle."""
    img = Image.new("RGB", (WIDTH, HEIGHT), brand)
    # Vertical gradient from brand to a darker shade.
    dark = _mix(brand, (0, 0, 0), 0.45)
    grad = Image.linear_gradient("L").resize((WIDTH, HEIGHT))
    img = Image.composite(Image.new("RGB", (WIDTH, HEIGHT), dark), img, grad)
    d = ImageDraw.Draw(img)

    title_font = font(84, bold=True)
    sub_font = font(40)
    max_w = WIDTH - 2 * 200
    t_lines = wrap_text(strip_markdown(title) or " ", title_font, max_w, 3)
    s_lines = wrap_text(strip_markdown(subtitle), sub_font, max_w, 4) if subtitle else []

    line_h_t, line_h_s = 104, 58
    block_h = len(t_lines) * line_h_t + (40 + len(s_lines) * line_h_s if s_lines else 0)
    y = (HEIGHT - block_h) / 2
    if kind == "outro":
        # A simple check mark above the text.
        cx, cy, r = WIDTH / 2, y - 110, 56
        d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=WHITE, width=8)
        d.line([(cx - 26, cy + 2), (cx - 6, cy + 24), (cx + 30, cy - 20)], fill=WHITE, width=10, joint="curve")
    for ln in t_lines:
        d.text((WIDTH / 2, y), ln, font=title_font, fill=WHITE, anchor="ma")
        y += line_h_t
    if s_lines:
        y += 40
        for ln in s_lines:
            d.text((WIDTH / 2, y), ln, font=sub_font, fill=_mix(WHITE, brand, 0.15), anchor="ma")
            y += line_h_s
    return img


# ---------------------------------------------------------------- shared step chrome
def _rounded_mask(w: int, h: int, r: int) -> Image.Image:
    m = Image.new("L", (w, h), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, w - 1, h - 1), radius=r, fill=255)
    return m


def step_background(step_no: int, title: str, brand: tuple[int, int, int], dest: Rect | None) -> Image.Image:
    """Dark canvas + caption band (+ soft shadow where the media will go)."""
    img = Image.new("RGB", (WIDTH, HEIGHT), BG)
    if dest is not None:
        shadow = Image.new("L", (WIDTH, HEIGHT), 0)
        ImageDraw.Draw(shadow).rounded_rectangle(
            (dest.x + 6, dest.y + 14, dest.x2 + 6, dest.y2 + 14), radius=18, fill=150
        )
        shadow = shadow.filter(ImageFilter.GaussianBlur(18))
        img = Image.composite(Image.new("RGB", (WIDTH, HEIGHT), (2, 6, 23)), img, shadow)
    draw_caption(img, step_no, title, brand)
    return img


def draw_caption(img: Image.Image, step_no: int, title: str, brand: tuple[int, int, int]) -> None:
    d = ImageDraw.Draw(img)
    top = HEIGHT - CAPTION_H
    cy = top + CAPTION_H / 2
    r = 36
    cx = MARGIN_X + r
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=brand)
    d.text((cx, cy), str(step_no), font=font(38, bold=True), fill=WHITE, anchor="mm")
    title_font = font(44, bold=True)
    x = cx + r + 28
    lines = wrap_text(strip_markdown(title) or f"Step {step_no}", title_font, WIDTH - x - MARGIN_X, 2)
    line_h = 54
    y = cy - (len(lines) * line_h) / 2
    for ln in lines:
        d.text((x, y), ln, font=title_font, fill=WHITE)
        y += line_h


def draw_box(overlay: Image.Image, box: Rect, clip: Rect, dim: bool = True) -> None:
    """Dim everything inside `clip` except the box, then outline the box."""
    d = ImageDraw.Draw(overlay)
    pad = 8
    b = (box.x - pad, box.y - pad, box.x2 + pad, box.y2 + pad)
    if dim:
        dim_layer = Image.new("RGBA", overlay.size, (0, 0, 0, 0))
        dd = ImageDraw.Draw(dim_layer)
        dd.rectangle((clip.x, clip.y, clip.x2, clip.y2), fill=(2, 6, 23, 55))
        dd.rounded_rectangle(b, radius=12, fill=(0, 0, 0, 0))
        overlay.alpha_composite(dim_layer)
        d = ImageDraw.Draw(overlay)
    d.rounded_rectangle(b, radius=12, outline=ACCENT + (255,), width=6)


def draw_arrow(overlay: Image.Image, box: Rect, clip: Rect) -> None:
    """Arrow from the emptier side of the screen pointing at the box."""
    d = ImageDraw.Draw(overlay)
    from_left = box.cx > clip.cx
    from_below = box.cy < clip.cy
    dx = -1 if from_left else 1
    dy = 1 if from_below else -1
    tip_x = box.x - 14 if from_left else box.x2 + 14
    tip_y = box.cy
    length = 170
    tail = (tip_x + dx * length * 0.8, tip_y + dy * length * 0.6)
    # Keep the tail inside the media area.
    tail = (min(max(tail[0], clip.x + 10), clip.x2 - 10), min(max(tail[1], clip.y + 10), clip.y2 - 10))
    import math

    ang = math.atan2(tip_y - tail[1], tip_x - tail[0])
    head = 34
    base_x, base_y = tip_x - head * math.cos(ang), tip_y - head * math.sin(ang)
    left = (base_x + head * 0.6 * math.sin(ang), base_y - head * 0.6 * math.cos(ang))
    right = (base_x - head * 0.6 * math.sin(ang), base_y + head * 0.6 * math.cos(ang))
    for color, width in ((WHITE + (255,), 18), (ACCENT + (255,), 10)):
        d.line([tail, (base_x, base_y)], fill=color, width=width)
    d.polygon([(tip_x, tip_y), left, right], fill=ACCENT + (255,), outline=WHITE + (255,))


def draw_ripple(overlay: Image.Image, cx: float, cy: float, progress: float) -> None:
    if not 0 <= progress <= 1:
        return
    d = ImageDraw.Draw(overlay)
    p = 1 - (1 - progress) ** 2  # ease-out
    alpha = int(255 * (1 - progress))
    r = 14 + 60 * p
    d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=ACCENT + (alpha,), width=7)
    inner = 11
    d.ellipse((cx - inner, cy - inner, cx + inner, cy + inner), fill=ACCENT + (int(220 * (1 - progress)),))


# ---------------------------------------------------------------- text card (no screenshot)
def render_text_card(step_no: int, title: str, brand: tuple[int, int, int]) -> Image.Image:
    img = step_background(step_no, title, brand, None)
    area = content_area()
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((area.x, area.y, area.x2, area.y2), radius=24, fill=(30, 41, 59))
    big = font(64, bold=True)
    lines = wrap_text(strip_markdown(title) or f"Step {step_no}", big, area.w - 200, 3)
    y = area.cy - len(lines) * 80 / 2
    for ln in lines:
        d.text((area.cx, y), ln, font=big, fill=WHITE, anchor="ma")
        y += 80
    return img


# ---------------------------------------------------------------- screenshot steps
class ScreenshotStep:
    """Screenshot with box/arrow/ripple/zoom. Static after the animations finish."""

    def __init__(
        self,
        image: Image.Image,
        step_no: int,
        title: str,
        brand: tuple[int, int, int],
        element: Rect | None,
        annotations: dict,
    ):
        self.img = image.convert("RGB")
        iw, ih = self.img.size
        self.dest = fit_rect(iw, ih, content_area())
        self.dw, self.dh = int(round(self.dest.w)), int(round(self.dest.h))
        self.dest = Rect(int(round(self.dest.x)), int(round(self.dest.y)), self.dw, self.dh)
        self.bg = step_background(step_no, title, brand, self.dest)
        self.mask = _rounded_mask(self.dw, self.dh, 16)
        self.element = element
        ann = annotations or {}
        self.box = bool(ann.get("box", True)) and element is not None
        self.arrow = bool(ann.get("arrow", False)) and element is not None
        self.ripple = bool(ann.get("ripple", True)) and element is not None
        self.zoom_to = zoom_factor_for(element, iw, ih) if (element is not None and ann.get("zoom", True)) else 1.0
        self.anim_s = max(ZOOM_IN_S if self.zoom_to > 1.0 else 0.0, RIPPLE_S + 0.25 if self.ripple else 0.0)
        self._static: bytes | None = None

    def _crop(self, t: float) -> Rect:
        iw, ih = self.img.size
        if self.zoom_to <= 1.0 or self.element is None:
            return Rect(0, 0, iw, ih)
        z = lerp(1.0, self.zoom_to, ease_in_out(t / ZOOM_IN_S))
        return zoom_window(iw, ih, self.element.cx, self.element.cy, z)

    def compose(self, t: float) -> Image.Image:
        crop = self._crop(t)
        frame = self.bg.copy()
        shot = self.img.resize(
            (self.dw, self.dh), Image.Resampling.BILINEAR, box=(crop.x, crop.y, crop.x2, crop.y2)
        )
        frame.paste(shot, (int(self.dest.x), int(self.dest.y)), self.mask)
        if self.element is not None and (self.box or self.arrow or self.ripple):
            overlay = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
            box = map_rect(self.element, crop, self.dest)
            # Box/arrow appear once the zoom has settled a little, so they don't swim.
            settled = self.zoom_to <= 1.0 or t >= ZOOM_IN_S * 0.6
            if self.box and settled:
                draw_box(overlay, box, self.dest)
            if self.arrow and settled:
                draw_arrow(overlay, box, self.dest)
            if self.ripple:
                start = ZOOM_IN_S * 0.6 if self.zoom_to > 1.0 else 0.15
                draw_ripple(overlay, box.cx, box.cy, (t - start) / RIPPLE_S)
            frame = Image.alpha_composite(frame.convert("RGBA"), overlay).convert("RGB")
        return frame

    def frame(self, t: float) -> bytes:
        if t >= self.anim_s:
            if self._static is None:
                self._static = to_bytes(self.compose(self.anim_s + 1.0))
            return self._static
        return to_bytes(self.compose(t))


# ---------------------------------------------------------------- recording steps
def circle_mask(size: int) -> Image.Image:
    m = Image.new("L", (size * 4, size * 4), 0)
    ImageDraw.Draw(m).ellipse((0, 0, size * 4 - 1, size * 4 - 1), fill=255)
    return m.resize((size, size), Image.Resampling.LANCZOS)


class RecordingStep:
    """Frames come from the decoded screen recording (already scaled to `dest`)."""

    def __init__(
        self,
        step_no: int,
        title: str,
        brand: tuple[int, int, int],
        dest: Rect,
        element: Rect | None,  # in dest/frame coordinates already
        click_t: float | None,
        annotations: dict,
    ):
        self.dest = dest
        self.bg = step_background(step_no, title, brand, dest)
        self.mask = _rounded_mask(int(dest.w), int(dest.h), 16)
        self.element = element
        self.click_t = click_t
        ann = annotations or {}
        self.box = bool(ann.get("box", True)) and element is not None and click_t is not None
        self.ripple = bool(ann.get("ripple", True)) and element is not None and click_t is not None
        self.arrow = bool(ann.get("arrow", False)) and element is not None and click_t is not None
        self.bubble_mask = circle_mask(BUBBLE)
        self.bubble_pos = (MARGIN_X - 20, HEIGHT - CAPTION_H - BUBBLE - 24)

    def compose(self, t: float, video: Image.Image, camera: Image.Image | None) -> bytes:
        frame = self.bg.copy()
        frame.paste(video, (int(self.dest.x), int(self.dest.y)), self.mask)
        if self.element is not None and self.click_t is not None:
            # Annotations only around the click: the page changes afterwards.
            show = -1.2 <= t - self.click_t <= 0.5
            ripple_p = (t - self.click_t) / RIPPLE_S
            if show or 0 <= ripple_p <= 1:
                overlay = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
                if show and self.box:
                    draw_box(overlay, self.element, self.dest, dim=False)
                if show and self.arrow:
                    draw_arrow(overlay, self.element, self.dest)
                if self.ripple:
                    draw_ripple(overlay, self.element.cx, self.element.cy, ripple_p)
                frame = Image.alpha_composite(frame.convert("RGBA"), overlay).convert("RGB")
        if camera is not None:
            x, y = self.bubble_pos
            d = ImageDraw.Draw(frame)
            d.ellipse((x - 5, y - 5, x + BUBBLE + 4, y + BUBBLE + 4), fill=WHITE)
            frame.paste(camera, (x, y), self.bubble_mask)
        return to_bytes(frame)
