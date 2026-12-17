export function onRequestGet() {
  return Response.json(
    {
      connectionType: 'unknown',
      wifiName: '',
      signal: '',
      deviceIp: '',
    },
    {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    }
  );
}
