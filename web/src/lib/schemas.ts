import { z } from "zod";

const text = (max: number) => z.string().max(max);

export const signupSchema = z.object({
  email: z.email().max(200),
  password: z.string().min(8, "Password must be at least 8 characters").max(200),
  name: text(100).default(""),
});

export const loginSchema = z.object({ email: z.email().max(200), password: z.string().min(1).max(200) });

export const annotationsSchema = z.object({
  box: z.boolean(),
  arrow: z.boolean(),
  ripple: z.boolean(),
  zoom: z.boolean(),
});

const highlightSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().min(0),
  height: z.number().min(0),
  viewport_width: z.number().positive(),
  viewport_height: z.number().positive(),
  device_pixel_ratio: z.number().positive().optional(),
});

const elementSchema = z.record(z.string(), z.union([z.string().max(2000), z.array(z.string().max(200)).max(10)]));

/** One step as uploaded by the extension. */
export const uploadStepSchema = z.object({
  client_id: z.string().min(1).max(64),
  action: z.enum(["click", "input", "select", "navigate", "keypress", "submit", "scroll", "hover"]),
  timestamp_ms: z.number().int().min(0).default(0),
  url: text(4000).default(""),
  page_title: text(500).default(""),
  element: elementSchema.default({}),
  value: text(500).nullish(),
  key: text(50).nullish(),
  highlight: highlightSchema.nullish(),
  generated: z
    .object({ title: text(300), description: text(2000), narration: text(2000), needs_vision: z.boolean().default(false) })
    .nullish(),
  fallback: z.boolean().optional(),
});

export const uploadSchema = z.object({
  title: text(200).optional(),
  app_name: text(100).optional(),
  language: text(40).optional(),
  voice: text(40).optional(),
  recording_has_audio: z.boolean().optional(),
  meta: z
    .object({ title: text(200), summary: text(2000), intro_narration: text(2000), outro_narration: text(2000) })
    .nullish(),
  steps: z.array(uploadStepSchema).min(1).max(500),
});

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const guidePatchSchema = z
  .object({
    title: text(200),
    summary: text(2000),
    intro_narration: text(2000),
    outro_narration: text(2000),
    language: text(40),
    voice: z.string().regex(/^[a-z]{2}_[a-z]+$/),
    app_name: text(100),
    intro_slide: z.boolean(),
    outro_slide: z.boolean(),
    audio_source: z.enum(["ai", "mic", "none"]),
    use_recording: z.boolean(),
    show_camera: z.boolean(),
    brand_color: hexColor,
    visibility: z.enum(["private", "public"]),
    folder_id: z.uuid().nullable(),
  })
  .partial()
  .strict();

const ms = z.number().int().min(0).max(3_600_000).nullable();

export const stepPatchSchema = z
  .object({
    title: text(300),
    description: text(2000),
    narration: text(2000),
    annotations: annotationsSchema,
    duration_ms: ms,
    clip_start_ms: ms,
    clip_end_ms: ms,
  })
  .partial()
  .strict();

export const reorderSchema = z.object({ step_ids: z.array(z.uuid()).min(1).max(500) });
export const generateSchema = z.object({ step_ids: z.array(z.uuid()).max(500).optional() });
export const renderSchema = z.object({ kind: z.enum(["video", "gifs"]).default("video") });
export const folderSchema = z.object({ name: z.string().trim().min(1).max(80) });
export const tokenSchema = z.object({ name: z.string().trim().min(1).max(80).default("Chrome extension") });
export const ttsSchema = z.object({ text: z.string().trim().min(1).max(2000), voice: z.string().regex(/^[a-z]{2}_[a-z]+$/) });
