# Tech stack

Goal: low cost to start (about $5–10/month plus AI usage), self-hostable, no vendor lock-in.

## Stack

| Layer | Choice | Cost to start |
|---|---|---|
| Chrome extension | Manifest V3 + TypeScript, bundled with esbuild | Free |
| Web app / editor | Next.js 16 (App Router) + React 19, plain CSS | — |
| Hosting | The web app's Docker image on the same VPS as the worker (or Vercel/Cloudflare while prototyping) | — |
| Backend API | Next.js route handlers | — |
| Database | Postgres (any: own container, Neon or Supabase free tier) | Free tier |
| Auth | Built in: email + password (scrypt), session cookies, Google OAuth, extension tokens | Free |
| Video / screenshot storage | Cloudflare R2 (SeaweedFS locally; any S3-compatible store works) | Free up to 10 GB, no egress fees |
| CDN | Cloudflare, in front of R2 | Free |
| AI step text | gpt-oss-120b, any OpenAI-compatible endpoint (`services/ai`) | Pay per use or own GPU |
| Voiceover | Kokoro-82M on CPU (`services/tts`) | Runs on the VPS |
| Render worker | FFmpeg in Docker on a VPS (Hetzner ~€4/mo, Railway, Fly.io) | ~$5/mo |
| Job queue | A Postgres table (`render_jobs`, `FOR UPDATE SKIP LOCKED`): no Redis needed | Free |
| Video player | `<video>` with chapters | Free |

## Architecture

```
Chrome extension ──upload──► Next.js API ──► R2 (screen/webcam WebM, screenshots)
                                   │       └──► Postgres (users, workspaces, guides, steps, render_jobs)
                                   │
                                   ├──► AI service (gpt-oss)  → step titles, descriptions, narration
                                   ├──► TTS service (Kokoro)  → voiceover previews
                                   └──► render_jobs ──► FFmpeg worker ──► TTS ──► MP4, GIFs → R2
                                                 │
Viewers ◄──────────── Cloudflare CDN ◄───────────┘
```

## Why Cloudflare and not Vercel for video

| | Cloudflare | Vercel Hobby (free) |
|---|---|---|
| CDN bandwidth | Free, unlimited | About 100 GB/month |
| Commercial use on free tier | Allowed | Not allowed (Hobby is non-commercial) |
| Video storage | R2: 10 GB free, no egress fees | No suitable object storage |
| Long tasks (rendering) | Not possible on Workers | Not possible (functions time out) |
| Use it for | Storing and delivering video | Hosting the frontend, if preferred |

Video cost is mostly bandwidth. With R2, viewers watching videos costs nothing in egress.
Cloudflare's terms allow serving video when it comes from R2 or Stream.

Neither platform can run FFmpeg, so the render worker runs on a small VPS.

## Later, if needed

- **Cloudflare Stream** (about $5 per 1,000 minutes stored + $1 per 1,000 minutes watched):
  adaptive streaming and transcoding. Plain MP4 from R2 is fine for the MVP.
- **Remotion** for template-based rendering (intros, outros, zooms) if FFmpeg filters get hard to manage.

## AI cost path

| Stage | LLM | TTS |
|---|---|---|
| MVP | gpt-oss-120b through a provider or own server | Kokoro on the VPS CPU |
| Growing | gpt-oss-20b on one rented 16–24 GB GPU, add Qwen-VL | Kokoro, more replicas |
| Scale | gpt-oss-120b on own 80 GB GPU (H100/A100) | Add Chatterbox for premium voices |

Details in [AI_SERVER.md](AI_SERVER.md).
