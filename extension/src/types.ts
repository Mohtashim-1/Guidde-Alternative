// Mirrors services/ai/app/schemas.py (RecordedStep / ElementInfo / GeneratedStep).

export type ActionType = "click" | "input" | "select" | "navigate" | "keypress" | "submit" | "scroll" | "hover";

export interface ElementInfo {
  tag?: string;
  role?: string;
  text?: string;
  aria_label?: string;
  title?: string;
  placeholder?: string;
  name?: string;
  input_type?: string;
  alt?: string;
  href?: string;
  label?: string;
  nearby_text?: string;
  breadcrumb?: string[];
  selector?: string;
}

/** Where the element was on screen, in CSS pixels, so the screenshot can be highlighted. */
export interface Highlight {
  x: number;
  y: number;
  width: number;
  height: number;
  viewport_width: number;
  viewport_height: number;
  device_pixel_ratio: number;
}

/** What the content script sends to the background for each action. */
export interface CapturedAction {
  action: ActionType;
  url: string;
  page_title: string;
  element: ElementInfo;
  value?: string; // "" for typed text (never the real text), option text for <select>
  key?: string;
  highlight?: Highlight;
  wantsScreenshot: boolean;
}

export interface GeneratedText {
  title: string;
  description: string;
  narration: string;
  needs_vision: boolean;
}

export interface StoredStep {
  id: string;
  index: number;
  action: ActionType;
  timestamp_ms: number; // since recording start
  url: string;
  page_title: string;
  element: ElementInfo;
  value?: string;
  key?: string;
  highlight?: Highlight;
  screenshot?: string; // JPEG data URL
  generated?: GeneratedText;
  fallback?: boolean; // generated text came from templates, not the LLM
}

export interface GuideMeta {
  title: string;
  summary: string;
  intro_narration: string;
  outro_narration: string;
  model?: string;
}

export interface Settings {
  aiUrl: string;
  ttsUrl: string;
  serviceApiKey: string;
  appName: string;
  language: string;
  voice: string;
}

export const DEFAULT_SETTINGS: Settings = {
  aiUrl: "http://localhost:8100",
  ttsUrl: "http://localhost:8200",
  serviceApiKey: "",
  appName: "",
  language: "English",
  voice: "af_heart",
};

// Messages between content script / UI and the background service worker.
export type Message =
  | { type: "action"; payload: CapturedAction }
  | { type: "start" }
  | { type: "stop" }
  | { type: "status" };

export interface Status {
  recording: boolean;
  stepCount: number;
}
