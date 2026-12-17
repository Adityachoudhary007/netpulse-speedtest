export function onRequestGet({ request }) {
  return Response.json(
    {
      edge: true,
      colo: request.cf?.colo || '',
    },
    {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    }
  );
}
