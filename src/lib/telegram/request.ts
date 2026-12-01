import type { GetChannelInfoParams } from '../../types'
import type { LoadedChannelDocument } from './types'
import * as cheerio from 'cheerio'
import { defineCachedFunction } from 'ocache'
import { $fetch } from 'ofetch'
import { getBooleanEnv, getEnv, getStaticProxy, getTelegramHost } from '../env'

interface TelegramHtmlParams {
  host: string
  channel: string
  id?: string
  before?: string
  after?: string
  q?: string
  headers: Record<string, string>
}

function getRequiredEnv(name: string): string {
  const value = getEnv(import.meta.env, name)
  if (!value) {
    throw new Error(`Missing required env: ${name}`)
  }
  return value
}

export function getTelegramRequestHeaders(): Record<string, string> {
  return {
    'accept': 'text/html,application/xhtml+xml',
    'user-agent': 'BroadcastChannel/0.2.0',
  }
}

async function fetchTelegramHtml({ host, channel, id, before, after, q, headers }: TelegramHtmlParams): Promise<string> {
  const requestUrl = id
    ? `https://${host}/${channel}/${id}?embed=1&mode=tme`
    : `https://${host}/s/${channel}`

  return await $fetch<string, 'text'>(requestUrl, {
    headers,
    query: {
      before: before || undefined,
      after: after || undefined,
      q: q || undefined,
    },
    responseType: 'text',
    timeout: 15000,
    retry: 3,
    retryDelay: 100,
  })
}

const loadTelegramHtml = defineCachedFunction(fetchTelegramHtml, {
  name: 'telegram-html',
  // In-process cache only helps within one isolate. The shared edge cache
  // below is what actually avoids a re-fetch on other isolates / nodes.
  maxAge: 60 * 30,
  // A detached refresh has no Cloudflare waitUntil context and can leave a stuck pending promise.
  swr: false,
  getKey: ({ host, channel, id, before, after, q }) => JSON.stringify({
    host,
    channel,
    id: id || '',
    before: before || '',
    after: after || '',
    q: q || '',
  }),
})

// Telegram channel content changes only when a new post is published, so
// 30 minutes is a safe shared-cache lifetime for a small, non-commercial
// site. This is what keeps a request under the Workers Free 10ms CPU
// budget: a cache hit skips the Telegram fetch and the cheerio parse.
export const TELEGRAM_HTML_CACHE_MAX_AGE = 60 * 30

function getEdgeCache(): Cache | undefined {
  try {
    // `caches.default` is a Cloudflare Workers extension; the standard
    // DOM CacheStorage type does not declare it.
    const storage = typeof caches !== 'undefined'
      ? caches as unknown as { default?: Cache }
      : undefined
    return storage?.default
  }
  catch {
    return undefined
  }
}

function getEdgeCacheRequest({ host, channel, id, before, after, q }: TelegramHtmlParams): Request {
  const url = new URL('https://cache.local/telegram-html')
  url.searchParams.set('host', host)
  url.searchParams.set('channel', channel)
  url.searchParams.set('id', id || '')
  url.searchParams.set('before', before || '')
  url.searchParams.set('after', after || '')
  url.searchParams.set('q', q || '')
  return new Request(url)
}

async function loadTelegramHtmlWithEdgeCache(params: TelegramHtmlParams): Promise<string> {
  const edgeCache = getEdgeCache()
  if (!edgeCache) {
    return loadTelegramHtml(params)
  }

  const cacheRequest = getEdgeCacheRequest(params)
  try {
    const cached = await edgeCache.match(cacheRequest)
    if (cached) {
      return await cached.text()
    }
  }
  catch {
    // A cache lookup failure must not fail the page; fall through to fetch.
  }

  const html = await loadTelegramHtml(params)

  try {
    await edgeCache.put(cacheRequest, new Response(html, {
      headers: {
        'Cache-Control': `public, max-age=${TELEGRAM_HTML_CACHE_MAX_AGE}`,
        'Content-Type': 'text/html; charset=utf-8',
      },
    }))
  }
  catch {
    // A cache write failure must not fail the page.
  }

  return html
}

export async function loadChannelDocument(
  params: GetChannelInfoParams & { id?: string } = {},
): Promise<LoadedChannelDocument> {
  const { before, after, q, id } = params
  const host = getTelegramHost(import.meta.env)
  const channel = getRequiredEnv('CHANNEL')
  const staticProxy = getStaticProxy(import.meta.env)
  const reactionsEnabled = getBooleanEnv(import.meta.env, 'REACTIONS')
  const html = await loadTelegramHtmlWithEdgeCache({
    host,
    channel,
    id,
    before,
    after,
    q,
    headers: getTelegramRequestHeaders(),
  })

  return {
    $: cheerio.load(html, {}, false),
    channel,
    telegramHost: host,
    staticProxy,
    reactionsEnabled,
  }
}
