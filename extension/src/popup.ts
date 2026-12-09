import type { Status } from "./types";
import { h, nodes, send } from "./ui";

const app = document.getElementById("app")!;

function render(s: Status) {
  const label = s.recording ? `Recording · ${s.stepCount} steps` : s.stepCount ? `${s.stepCount} steps recorded` : "Not recording";
  app.replaceChildren(
    ...nodes(
    h("h1", { text: "Guide Recorder" }),
    h("div", { class: "status" }, h("span", { class: s.recording ? "dot on" : "dot" }), h("span", { text: label })),
    s.recording
      ? h("button", { class: "stop", text: "Stop recording", onclick: () => act("stop") })
      : h("button", { class: "primary", text: "Start recording", onclick: () => act("start") }),
    !s.recording && s.stepCount > 0 && h("button", { text: "Open last recording", onclick: openReview }),
    h("p", {
      class: "hint",
      text: s.recording
        ? "Click through your workflow. Typed text is not saved as text, but shows in screenshots. Password fields are blurred."
        : s.stepCount
          ? "Starting a new recording replaces the last one."
          : "Records each click and page as a step with a screenshot.",
    }),
    ),
  );
}

async function act(type: "start" | "stop") {
  render(await send<Status>({ type }));
  if (type === "start") window.close(); // get out of the way of the page being recorded
}

function openReview() {
  chrome.tabs.create({ url: chrome.runtime.getURL("review.html") });
  window.close();
}

send<Status>({ type: "status" }).then(render);
