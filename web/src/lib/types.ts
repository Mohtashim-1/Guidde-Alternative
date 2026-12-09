// Shared between server and client components. Rows mirror db/migrations/001_init.sql.

export interface Annotations {
  box: boolean;
  arrow: boolean;
  ripple: boolean;
  zoom: boolean;
}

export interface Highlight {
  x: number;
  y: number;
  width: number;
  height: number;
  viewport_width: number;
  viewport_height: number;
  device_pixel_ratio?: number;
}

export interface Chapter {
  step_id: string;
  start_ms: number;
  title: string;
}

export type RenderStatus = "none" | "queued" | "rendering" | "ready" | "failed";
export type AudioSource = "ai" | "mic" | "none";

export interface GuideRow {
  id: string;
  workspace_id: string;
  folder_id: string | null;
  created_by: string | null;
  title: string;
  summary: string;
  intro_narration: string;
  outro_narration: string;
  language: string;
  voice: string;
  app_name: string;
  intro_slide: boolean;
  outro_slide: boolean;
  audio_source: AudioSource;
  use_recording: boolean;
  show_camera: boolean;
  brand_color: string;
  recording_key: string | null;
  camera_key: string | null;
  recording_has_audio: boolean;
  video_key: string | null;
  thumbnail_key: string | null;
  video_duration_ms: number | null;
  chapters: Chapter[];
  render_status: RenderStatus;
  render_error: string | null;
  rendered_at: Date | null;
  visibility: "private" | "public";
  share_slug: string;
  view_count: number;
  created_at: Date;
  updated_at: Date;
}

export interface StepRow {
  id: string;
  guide_id: string;
  position: number;
  action: string;
  timestamp_ms: number;
  url: string;
  page_title: string;
  element: Record<string, unknown>;
  value: string | null;
  key: string | null;
  highlight: Highlight | null;
  screenshot_key: string | null;
  title: string;
  description: string;
  narration: string;
  needs_vision: boolean;
  fallback: boolean;
  annotations: Partial<Annotations>;
  duration_ms: number | null;
  clip_start_ms: number | null;
  clip_end_ms: number | null;
  gif_key: string | null;
  created_at: Date;
}

export interface ClientStep {
  id: string;
  position: number;
  action: string;
  timestamp_ms: number;
  url: string;
  page_title: string;
  element: Record<string, unknown>;
  value: string | null;
  key: string | null;
  highlight: Highlight | null;
  title: string;
  description: string;
  narration: string;
  needs_vision: boolean;
  fallback: boolean;
  annotations: Annotations;
  duration_ms: number | null;
  clip_start_ms: number | null;
  clip_end_ms: number | null;
  screenshot_url: string | null;
  gif_url: string | null;
}

export interface ClientGuide {
  id: string;
  folder_id: string | null;
  title: string;
  summary: string;
  intro_narration: string;
  outro_narration: string;
  language: string;
  voice: string;
  app_name: string;
  intro_slide: boolean;
  outro_slide: boolean;
  audio_source: AudioSource;
  use_recording: boolean;
  show_camera: boolean;
  brand_color: string;
  has_recording: boolean;
  has_camera: boolean;
  recording_has_audio: boolean;
  render_status: RenderStatus;
  render_error: string | null;
  rendered_at: string | null;
  video_url: string | null;
  video_download_url: string | null;
  video_duration_ms: number | null;
  chapters: Chapter[];
  visibility: "private" | "public";
  share_url: string;
  embed_code: string;
  view_count: number;
  updated_at: string;
  steps: ClientStep[];
}

export interface FolderRow {
  id: string;
  name: string;
}

export const VOICES: { id: string; label: string }[] = [
  { id: "af_heart", label: "US female, warm" },
  { id: "af_bella", label: "US female, bright" },
  { id: "af_nicole", label: "US female, soft" },
  { id: "am_michael", label: "US male" },
  { id: "am_fenrir", label: "US male, deep" },
  { id: "bf_emma", label: "UK female" },
  { id: "bm_george", label: "UK male" },
  { id: "ef_dora", label: "Spanish female" },
  { id: "em_alex", label: "Spanish male" },
  { id: "ff_siwis", label: "French female" },
  { id: "hf_alpha", label: "Hindi female" },
  { id: "hm_omega", label: "Hindi male" },
  { id: "if_sara", label: "Italian female" },
  { id: "im_nicola", label: "Italian male" },
  { id: "pf_dora", label: "Portuguese female" },
  { id: "pm_alex", label: "Portuguese male" },
];
