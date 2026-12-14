// Vapi custom voice -> Inworld TTS bridge (Vercel Edge function)
// Vapi POSTs {"message":{"type":"voice-request","text":"...","sampleRate":24000}}
// We stream raw 16-bit mono PCM back, as Vapi requires.

export const config = { runtime: "edge" };

const INWORLD_URL = "https://api.inworld.ai/tts/v1/voice:stream";

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export default async function handler(req) {
  if (req.method === "GET") return new Response("ok"); // health check
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  // Only Vapi (which knows the secret) may use this endpoint
  const secret = process.env.VAPI_SECRET;
  const provided = req.headers.get("x-vapi-secret") || new URL(req.url).searchParams.get("key");
  if (secret && provided !== secret) {
    return new Response("Unauthorized", { status: 401 });
  }

  let body;
  try { body = await req.json(); } catch { return new Response("Bad JSON", { status: 400 }); }
  const msg = body?.message || {};
  const text = (msg.text || "").trim();
  const sampleRate = Number(msg.sampleRate) || 24000;
  if (msg.type !== "voice-request" || !text) {
    return new Response("Invalid request", { status: 400 });
  }

  const upstream = await fetch(INWORLD_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${process.env.INWORLD_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      text: text.slice(0, 4000),
      voiceId: process.env.INWORLD_VOICE_ID,
      modelId: process.env.INWORLD_MODEL || "inworld-tts-2",
      audioConfig: {
        audioEncoding: "PCM", // raw 16-bit little-endian, no header
        sampleRateHertz: sampleRate,
        ...(process.env.SPEAKING_RATE ? { speakingRate: Number(process.env.SPEAKING_RATE) } : {}),
      },
    }),
  });

  if (!upstream.ok || !upstream.body) {
    const detail = await upstream.text().catch(() => "");
    console.error("Inworld error", upstream.status, detail.slice(0, 300));
    return new Response("TTS failed", { status: 502 }); // lets Vapi use its fallback voice
  }

  // Inworld streams NDJSON: {"result":{"audioContent":"<base64 PCM>"}} per line
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let carry = null; // keep PCM aligned to 2-byte samples

  const stream = new ReadableStream({
    async pull(controller) {
      while (true) {
        const nl = buf.indexOf("\n");
        if (nl >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          let obj;
          try { obj = JSON.parse(line); } catch { continue; }
          if (obj.error) { console.error("Inworld stream error", JSON.stringify(obj.error)); continue; }
          const b64 = obj.result?.audioContent;
          if (!b64) continue;
          let bytes = b64ToBytes(b64);
          if (carry) { const m = new Uint8Array(carry.length + bytes.length); m.set(carry); m.set(bytes, carry.length); bytes = m; carry = null; }
          if (bytes.length % 2) { carry = bytes.slice(-1); bytes = bytes.slice(0, -1); }
          if (bytes.length) { controller.enqueue(bytes); return; }
          continue;
        }
        const { value, done } = await reader.read();
        if (done) {
          if (buf.trim()) { buf += "\n"; continue; }
          controller.close();
          return;
        }
        buf += decoder.decode(value, { stream: true });
      }
    },
    cancel() { reader.cancel(); },
  });

  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "application/octet-stream" },
  });
}
