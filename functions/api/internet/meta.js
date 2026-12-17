export function onRequestGet({ request }) {
  const cf = request.cf || {};
  const clientIp =
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'Unavailable';

  return Response.json(
    {
      clientIp,
      asOrganization: cf.asOrganization || 'Internet Provider',
      asn: cf.asn || '',
      city: cf.city || '',
      country: cf.country || '',
      colo: cf.colo || '',
    },
    {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    }
  );
}
