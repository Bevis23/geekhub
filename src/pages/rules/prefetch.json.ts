import type { APIRoute } from 'astro'

// Speculation Rules prefetch is intentionally disabled. Every prefetched
// page is a full SSR render that fetches and parses the Telegram channel,
// so eager/moderate prefetch multiplies CPU-heavy requests and can push
// the site over the Workers Free 10ms CPU budget. The endpoint is kept
// (returning empty rules) so any cached Speculation-Rules header pointing
// here does not 404. Re-enable it only after the shared cache in
// src/lib/telegram/request.ts makes a render cheap, and then only with
// conservative eagerness.
export const GET: APIRoute = () => {
  return Response.json({
    prerender: [],
    prefetch: [],
  }, {
    headers: {
      'Content-Type': 'application/speculationrules+json',
    },
  })
}
