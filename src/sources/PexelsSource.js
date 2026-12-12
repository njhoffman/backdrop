import { Source, SourceError, resetTime } from './Source.js';

// When a 429 names no reset (no x-ratelimit-reset, no retry-after), the quota counts as used up for this long
const UNKNOWN_RESET_S = 3600;

const BASE = 'https://api.pexels.com/v1/';
const IMAGE_SIZES = ['original', 'large2x', 'large', 'medium', 'small', 'portrait', 'landscape', 'tiny'];

// Pexels' portrait, landscape and tiny sizes are fixed-shape crops (fit=crop) that cut most of the picture
// away; a wallpaper wants the whole of it. Found on 2026-10-31 against the live API: at a 640x360 target the
// 800x1200 portrait crop of a landscape photo was the smallest variant that fit.
const isCrop = url => new URL(url).searchParams.get('fit') === 'crop';

function imageVariant(url, name, width, height) {
  if (!url) return null;
  const params = new URL(url).searchParams;
  const multiplier = Number(params.get('dpr') || 1);
  const w = Number(params.get('w')) * multiplier;
  const h = Number(params.get('h')) * multiplier;
  if (name === 'original') return { url, width, height, mime: 'image/jpeg' };
  if (params.get('fit') === 'crop' && w && h) {
    return { url, width: Math.min(w, width), height: Math.min(h, height), mime: 'image/jpeg' };
  }
  const scale = Math.min(1, w ? w / width : 1, h ? h / height : 1);
  return { url, width: Math.floor(width * scale), height: Math.floor(height * scale), mime: 'image/jpeg' };
}

export class PexelsSource extends Source {
  // store: { get, set } for the rate limit kept between processes (savedRateLimit)
  constructor(config, { fetch: request = globalThis.fetch, store = null, now = () => Date.now() } = {}) {
    super('pexels');
    this.config = config;
    this.fetch = request;
    this.store = store;
    this.now = now;
  }

  limitedError(retryAfter = null) {
    const { limit, reset } = this.rateLimit;
    const of = limit ? ` (${limit} requests a period)` : '';
    return new SourceError(`Pexels rate limited until ${resetTime(reset, new Date(this.now()))}${of}`, { status: 429, retryAfter, rateLimit: this.rateLimit });
  }

  // The headers of every response, a 429 included; a 429 leaves nothing remaining until its reset
  readRateLimit(response) {
    const number = name => {
      const value = response.headers.get(name);
      return value === null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
    };
    const limit = { limit: number('x-ratelimit-limit'), remaining: number('x-ratelimit-remaining'), reset: number('x-ratelimit-reset') };
    if (response.status === 429) {
      const retryAfter = number('retry-after');
      limit.remaining = 0;
      limit.reset ??= Math.ceil(this.now() / 1000) + (retryAfter ?? UNKNOWN_RESET_S);
      limit.limit ??= this.rateLimit?.limit ?? null;
    }
    if (limit.remaining === null && limit.reset === null) return;
    this.rateLimit = limit;
    try {
      this.store?.set(limit);
    } catch {
      // Not kept: the next process finds out from the API
    }
  }

  async request(endpoint, params = {}) {
    const key = this.config.get().sources.pexels?.api_key;
    if (!key) throw new Error('Pexels requires sources.pexels.api_key or PEXELS_API');
    // What another process learned, until this one has its own
    if (!this.rateLimit) {
      try {
        this.rateLimit = this.store?.get() ?? null;
      } catch {
        this.rateLimit = null;
      }
    }
    if (this.rateLimit?.remaining === 0 && this.rateLimit.reset * 1000 > this.now()) throw this.limitedError();
    const url = new URL(endpoint, BASE);
    for (const [name, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(name, value);
    }
    const response = await this.fetch(url, {
      headers: { Authorization: key, Accept: 'application/json' }, signal: AbortSignal.timeout(30000)
    });
    this.readRateLimit(response);
    if (response.status === 429) throw this.limitedError(response.headers.get('retry-after'));
    if (!response.ok) {
      throw new SourceError(`Pexels request failed (HTTP ${response.status})`, { status: response.status, retryAfter: response.headers.get('retry-after') });
    }
    const data = await response.json();
    if (data.error) throw new SourceError(`Pexels: ${data.error}`);
    return data;
  }

  normalize(kind, item) {
    return {
      kind, source: this.name,
      // Photo and video IDs belong to separate API namespaces.
      source_id: `${kind}:${item.id}`,
      width: item.width, height: item.height, duration: item.duration ?? null,
      author: kind === 'image' ? item.photographer : item.user?.name,
      page_url: item.url, tags: item.alt ? [item.alt] : [],
      // A small picture for the web Search panel: the photo's medium size (350 px tall), or the video's still
      preview_url: (kind === 'image' ? item.src?.medium : item.image) ?? null,
      variants: kind === 'image'
        ? IMAGE_SIZES.filter(name => item.src?.[name] && !isCrop(item.src[name]))
          .map(name => imageVariant(item.src[name], name, item.width, item.height)).filter(Boolean)
        : (item.video_files ?? []).filter(file => file.link && file.width && file.height).map(file => ({
          url: file.link, width: file.width, height: file.height, mime: file.file_type
        }))
    };
  }

  async search({ kind, query, page = 1, perPage, orientation, minSize, color }) {
    this.validateKind(kind);
    const settings = this.config.get().sources.pexels;
    const data = await this.request(kind === 'image' ? 'search' : 'videos/search', {
      query, page, per_page: perPage ?? settings.per_page,
      orientation, ...(kind === 'image' ? { size: minSize ?? settings.image_min_size, color } : {})
    });
    const records = data[kind === 'image' ? 'photos' : 'videos'];
    if (!Array.isArray(records)) throw new SourceError('Pexels returned an invalid search response');
    return { items: records.map(item => this.normalize(kind, item)), nextPage: data.next_page ? page + 1 : null, rateLimit: this.rateLimit };
  }

  async metadata(kind, sourceId) {
    this.validateKind(kind);
    const id = String(sourceId).replace(/^(image|video):/, '');
    if (!/^\d+$/.test(id)) throw new Error('Invalid Pexels id');
    return this.normalize(kind, await this.request(kind === 'image' ? `photos/${id}` : `videos/videos/${id}`));
  }

  // Rows saved before 2.32.2 still hold the crops
  usableVariants(media) {
    return (media.variants ?? []).filter(variant => variant.url && !isCrop(variant.url));
  }

  async downloadVariants(media) {
    const stored = this.usableVariants(media);
    return stored.length ? stored : (await this.metadata(media.kind, media.source_id)).variants;
  }

  validateKind(kind) {
    if (!['image', 'video'].includes(kind)) throw new Error(`Pexels does not support ${kind}`);
  }
}
