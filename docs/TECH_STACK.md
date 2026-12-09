# Tech stack

Goal: low cost to start (about $5–10/month plus AI usage), self-hostable, no vendor lock-in.

## Stack

| Layer | Choice | Cost to start |
|---|---|---|
| Chrome extension | Manifest V3 + TypeScript + Vite (CRXJS plugin) | Free |
| Web app / editor | Next.js + React + Tailwind + shadcn/ui | — |
| Frontend hosting | Cloudflare Pages (Vercel is fine while prototyping) | Free |
| Backend API | Next.js API routes or Hono | Free tier |
| Database | Postgres on Supabase or Neon | Free tier |
| Auth | Supabase Auth or Better Auth | Free |
| Video / screenshot storage | Cloudflare R2 | Free up to 10 GB, no egress fees |
| CDN | Cloudflare, in front of R2 | Free |
| AI step text | gpt-oss-120b, any OpenAI-compatible endpoint (`services/ai`) | Pay per use or own GPU |
| Voiceover | Kokoro-82M on CPU (`services/tts`) | Runs on the VPS |
| Render worker | FFmpeg in Docker on a VPS (Hetzner ~€4/mo, Railway, Fly.io) | ~$5/mo |
| Job queue | BullMQ + Redis (Upstash free tier) or Cloudflare Queues | Free tier |
| Video player | `<video>` with a custom UI, or Plyr / Video.js | Free |

## Architecture

```
Chrome extension ──upload──► R2 (raw recording, screenshots, click events JSON)
        │
        ▼
   Next.js API ──► Postgres (guides, steps)
        │
        ├──► AI service (gpt-oss)  → step titles, descriptions, narration
        ├──► TTS service (Kokoro)  → voiceover WAV → R2
        └──► Queue → FFmpeg worker → final MP4 → R2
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
