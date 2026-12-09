-- Core schema shared by web/ (Next.js) and services/worker (render worker).
-- Object storage keys (S3 / MinIO / R2) are stored, never URLs.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------- accounts
CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  name          text NOT NULL DEFAULT '',
  password_hash text,                 -- null for Google-only accounts
  google_sub    text UNIQUE,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,    -- sha256 of the cookie value
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

CREATE TABLE workspaces (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE workspace_members (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role         text NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'editor', 'viewer')),
  PRIMARY KEY (workspace_id, user_id)
);

-- Personal tokens for the Chrome extension (Authorization: Bearer <token>).
CREATE TABLE api_tokens (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         text NOT NULL,
  token_hash   text NOT NULL UNIQUE,
  last_used_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- content
CREATE TABLE folders (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE guides (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id     uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  folder_id        uuid REFERENCES folders(id) ON DELETE SET NULL,
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  title            text NOT NULL DEFAULT 'Untitled guide',
  summary          text NOT NULL DEFAULT '',
  intro_narration  text NOT NULL DEFAULT '',
  outro_narration  text NOT NULL DEFAULT '',
  language         text NOT NULL DEFAULT 'English',
  voice            text NOT NULL DEFAULT 'af_heart',
  app_name         text NOT NULL DEFAULT '',
  -- video settings
  intro_slide      boolean NOT NULL DEFAULT true,
  outro_slide      boolean NOT NULL DEFAULT true,
  audio_source     text NOT NULL DEFAULT 'ai' CHECK (audio_source IN ('ai', 'mic', 'none')),
  use_recording    boolean NOT NULL DEFAULT true,   -- use screen video for steps when available
  show_camera      boolean NOT NULL DEFAULT true,   -- webcam bubble when a camera recording exists
  brand_color      text NOT NULL DEFAULT '#1f6feb',
  -- raw recordings uploaded by the extension
  recording_key    text,              -- screen/tab video (webm), timeline = step timestamps
  camera_key       text,              -- webcam video (webm), same timeline
  recording_has_audio boolean NOT NULL DEFAULT false,
  -- rendered output (written by the worker)
  video_key        text,
  thumbnail_key    text,
  video_duration_ms integer,
  chapters         jsonb NOT NULL DEFAULT '[]',     -- [{step_id, start_ms, title}]
  render_status    text NOT NULL DEFAULT 'none' CHECK (render_status IN ('none', 'queued', 'rendering', 'ready', 'failed')),
  render_error     text,
  rendered_at      timestamptz,
  -- sharing
  visibility       text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'public')),
  share_slug       text NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(9), 'hex'),
  view_count       integer NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX guides_workspace_idx ON guides(workspace_id, updated_at DESC);

CREATE TABLE steps (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guide_id      uuid NOT NULL REFERENCES guides(id) ON DELETE CASCADE,
  position      integer NOT NULL,
  action        text NOT NULL,
  timestamp_ms  integer NOT NULL DEFAULT 0,       -- since recording start (video timeline)
  url           text NOT NULL DEFAULT '',
  page_title    text NOT NULL DEFAULT '',
  element       jsonb NOT NULL DEFAULT '{}',
  value         text,
  key           text,
  highlight     jsonb,                            -- {x,y,width,height,viewport_width,viewport_height,device_pixel_ratio}
  screenshot_key text,
  title         text NOT NULL DEFAULT '',
  description   text NOT NULL DEFAULT '',
  narration     text NOT NULL DEFAULT '',
  needs_vision  boolean NOT NULL DEFAULT false,
  fallback      boolean NOT NULL DEFAULT false,
  -- editor controls
  annotations   jsonb NOT NULL DEFAULT '{"box": true, "arrow": false, "ripple": true, "zoom": true}',
  duration_ms   integer,                          -- screenshot steps: fixed length (null = fit narration)
  clip_start_ms integer,                          -- recording steps: trim (null = automatic)
  clip_end_ms   integer,
  gif_key       text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX steps_guide_idx ON steps(guide_id, position);

-- ---------------------------------------------------------------- jobs & stats
CREATE TABLE render_jobs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guide_id    uuid NOT NULL REFERENCES guides(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('video', 'gifs')),
  status      text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
  error       text,
  attempts    integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  started_at  timestamptz,
  finished_at timestamptz
);
CREATE INDEX render_jobs_queue_idx ON render_jobs(status, created_at) WHERE status = 'queued';

-- One row per viewer per guide per day (viewer_hash = sha256(ip + user agent + day)).
CREATE TABLE guide_views (
  guide_id    uuid NOT NULL REFERENCES guides(id) ON DELETE CASCADE,
  day         date NOT NULL DEFAULT current_date,
  viewer_hash text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guide_id, day, viewer_hash)
);

CREATE TABLE schema_migrations (
  name       text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
