import type { ClientStep } from "@/lib/types";
import { Icon } from "./Icon";

/** Screenshot with a live preview of the highlight box and arrow, drawn in viewport coordinates. */
export function Screenshot({ step, alt }: { step: Pick<ClientStep, "screenshot_url" | "highlight" | "annotations" | "action" | "position">; alt?: string }) {
  if (!step.screenshot_url) {
    return (
      <div className="shot">
        <div className="noimg"><Icon name="image" size={28} />No screenshot for this step</div>
      </div>
    );
  }
  const h = step.highlight;
  const show = h && h.width > 0 && h.height > 0 && step.action !== "navigate";
  const pad = 5;
  let arrow: { x1: number; y1: number; x2: number; y2: number; p1: string; p2: string } | null = null;
  if (show && step.annotations.arrow) {
    const right = h.x + h.width + 160 < h.viewport_width && h.y + h.height + 110 < h.viewport_height;
    const x2 = right ? h.x + h.width + pad : h.x - pad;
    const y2 = right ? h.y + h.height + pad : h.y - pad;
    const x1 = x2 + (right ? 130 : -130);
    const y1 = y2 + (right ? 90 : -90);
    const a = Math.atan2(y2 - y1, x2 - x1);
    const head = 20;
    arrow = {
      x1,
      y1,
      x2,
      y2,
      p1: `${x2 - head * Math.cos(a - 0.45)},${y2 - head * Math.sin(a - 0.45)}`,
      p2: `${x2 - head * Math.cos(a + 0.45)},${y2 - head * Math.sin(a + 0.45)}`,
    };
  }
  return (
    <div className="shot">
      {/* eslint-disable-next-line @next/next/no-img-element -- presigned URLs, no image optimizer */}
      <img src={step.screenshot_url} alt={alt ?? `Step ${step.position + 1}`} loading="lazy" />
      {show && (step.annotations.box || arrow) && (
        <svg
          viewBox={`0 0 ${h.viewport_width} ${h.viewport_height}`}
          preserveAspectRatio="none"
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}
          aria-hidden
        >
          {step.annotations.box && (
            <rect
              x={h.x - pad}
              y={h.y - pad}
              width={h.width + pad * 2}
              height={h.height + pad * 2}
              rx={6}
              fill="none"
              stroke="#f97316"
              strokeWidth={3}
              vectorEffect="non-scaling-stroke"
            />
          )}
          {arrow && (
            <>
              <line x1={arrow.x1} y1={arrow.y1} x2={arrow.x2} y2={arrow.y2} stroke="#f97316" strokeWidth={4} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
              <polygon points={`${arrow.x2},${arrow.y2} ${arrow.p1} ${arrow.p2}`} fill="#f97316" />
            </>
          )}
        </svg>
      )}
    </div>
  );
}
