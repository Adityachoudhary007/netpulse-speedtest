const CHUNK_SIZE = 65536;
const MAX_BYTES = 50 * 1024 * 1024;
const DEFAULT_BYTES = 25 * 1024 * 1024;

let cachedChunk = null;

function getRandomChunk() {
  if (!cachedChunk) {
    cachedChunk = new Uint8Array(CHUNK_SIZE);
    crypto.getRandomValues(cachedChunk);
  }
  return cachedChunk;
}

export function onRequestGet({ request }) {
  const url = new URL(request.url);
  const raw = Number(url.searchParams.get('bytes'));
  const totalBytes =
    Number.isFinite(raw) && raw >= 0 ? Math.min(Math.floor(raw), MAX_BYTES) : DEFAULT_BYTES;

  const chunk = getRandomChunk();
  let remaining = totalBytes;
  let cancelled = false;

  const stream = new ReadableStream({
    pull(controller) {
      if (cancelled || remaining <= 0) {
        controller.close();
        return;
      }
      const toSend = Math.min(CHUNK_SIZE, remaining);
      controller.enqueue(toSend === CHUNK_SIZE ? chunk : chunk.subarray(0, toSend));
      remaining -= toSend;
      if (remaining <= 0) {
        controller.close();
      }
    },
    cancel() {
      cancelled = true;
      remaining = 0;
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(totalBytes),
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    },
  });
}
