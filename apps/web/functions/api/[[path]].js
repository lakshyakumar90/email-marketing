// Cloudflare Pages Function. Keep the API same-origin for session cookies.
export async function onRequest({request,env}) {
  const path = new URL(request.url);
  if (path.hostname !== 'app.chimpmail.store' || env.API_ORIGIN !== 'https://api.chimpmail.store') {
    return new Response('API unavailable on this host', {status:503, headers:{'Cache-Control':'no-store'}});
  }
  const upstream = new URL(env.API_ORIGIN);
  if (upstream.protocol !== 'https:' || upstream.host === path.host) return new Response('Invalid API origin',{status:503});
  upstream.pathname=path.pathname;
  upstream.search=path.search;
  const forwarded = new Request(upstream,request);
  forwarded.headers.delete('host');
  const response = await fetch(forwarded,{redirect:'manual'});
  const result = new Response(response.body,response);
  result.headers.set('Cache-Control','private, no-store');
  return result;
}
