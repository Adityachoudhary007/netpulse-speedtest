export function onRequestGet({ request }) {
  return Response.json(
    {
      ok: true,
      version: '1.0.0',
      platform: 'cloudflare-pages',
      internetReachable: true,
      colo: request.cf?.colo || '',
    },
    {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    }
  );
}
