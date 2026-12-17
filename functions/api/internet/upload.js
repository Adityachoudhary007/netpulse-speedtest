export async function onRequestPost({ request }) {
  let totalBytes = 0;

  if (request.body) {
    const reader = request.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) totalBytes += value.byteLength;
      }
    } catch {
      // Client may abort stream at end of upload window
    }
  }

  return Response.json(
    { uploadedBytes: totalBytes },
    {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    }
  );
}
