import { authenticate } from "@/lib/auth";
import { body, route } from "@/lib/http";
import { ttsSchema } from "@/lib/schemas";
import { synthesize } from "@/lib/services";

/** Voiceover preview for the editor; proxies to the TTS service so its key stays server-side. */
export const POST = route(async (req: Request) => {
  await authenticate(req);
  const { text, voice } = ttsSchema.parse(await body(req));
  const r = await synthesize(text, voice);
  return new Response(r.body, {
    headers: { "content-type": "audio/wav", "x-audio-duration-ms": r.headers.get("x-audio-duration-ms") ?? "" },
  });
});
