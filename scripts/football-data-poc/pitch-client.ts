import { createHash } from 'node:crypto';
import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pitchApiKey } from './pitch-config.ts';
import { CACHE_DIR, readIfPresent, writeCache } from './sources.ts';

const base = 'https://api.pitchapi.dev';
const knownCodes = new Set([
  'INVALID_PARAMETER', 'UNAUTHORIZED', 'SUBSCRIPTION_SUSPENDED', 'PLAN_UPGRADE_REQUIRED',
  'RESOURCE_NOT_FOUND', 'ANALYTICS_UNAVAILABLE', 'HALVES_UNAVAILABLE', 'RATE_LIMIT_EXCEEDED',
  'DAILY_QUOTA_EXCEEDED', 'INTERNAL_SERVER_ERROR',
]);

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class PitchRequestError extends Error {
  readonly status: number | null;
  readonly code: string | null;
  readonly fatal: boolean;

  constructor(message: string, status: number | null = null, code: string | null = null, fatal = false) {
    super(message);
    this.status = status;
    this.code = code;
    this.fatal = fatal;
  }
}

const headerNames = [
  'retry-after', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset',
  'x-quota-limit', 'x-quota-remaining', 'x-quota-reset',
] as const;

function safeHeaders(headers: Headers) {
  const sanitized: Partial<Record<typeof headerNames[number], string | number>> = {};
  for (const name of headerNames) {
    const value = headers.get(name);
    if (!value) continue;
    if (/^\d{1,14}$/.test(value)) sanitized[name] = Number(value);
    if (value && /^(?:\w{3}, \d{2} \w{3} \d{4} \d{2}:\d{2}:\d{2} GMT|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)$/.test(value) &&
      Number.isFinite(Date.parse(value))) sanitized[name] = new Date(value).toISOString();
  }
  return sanitized;
}

type PitchClientOptions = {
  offline?: boolean;
  refresh?: boolean;
  cacheDir?: string;
  fetch?: typeof fetch;
  intervalMs?: number;
};

export class PitchClient {
  private readonly options: PitchClientOptions;
  private readonly key: string | null;
  private readonly cacheDir: string;
  private readonly started = performance.now();
  private nextRequest = 0;
  private stopped: PitchRequestError | null = null;
  private readonly counts = { requests: 0, cacheHits: 0, statuses: {} as Record<string, number> };
  private lastHeaders: ReturnType<typeof safeHeaders> = {};

  constructor(options: PitchClientOptions = {}) {
    this.options = options;
    this.key = options.offline ? null : pitchApiKey();
    this.cacheDir = options.cacheDir ?? join(CACHE_DIR, 'pitchapi');
  }

  usage() {
    return { ...this.counts, statuses: { ...this.counts.statuses }, headers: { ...this.lastHeaders },
      elapsedMs: Math.round(performance.now() - this.started), stopped: this.stopped?.message ?? null };
  }

  async get(path: string, maxAgeMs: number) {
    // The API origin is fixed. Redirects are rejected before the key can be forwarded.
    if (!/^\/v1\/(?:leagues|matches|date)(?:[/?]|$)/.test(path)) throw new Error('Invalid PitchAPI endpoint.');
    const cachePath = join(this.cacheDir, `${createHash('sha256').update(path).digest('hex')}.json`);
    const cached = await readIfPresent(cachePath);
    if (cached !== null) {
      const savedAt = await stat(cachePath);
      if (this.options.offline || (!this.options.refresh && Date.now() - savedAt.mtimeMs < maxAgeMs)) {
        this.counts.cacheHits++;
        return { ...this.parseSuccess(cached), savedAt: savedAt.mtime.toISOString() };
      }
    }
    if (this.options.offline) throw new PitchRequestError('PitchAPI response is missing from the offline cache.');
    if (this.stopped) throw this.stopped;
    const slot = Math.max(performance.now(), this.nextRequest);
    this.nextRequest = slot + (this.options.intervalMs ?? 200);
    await delay(Math.max(0, slot - performance.now()));
    if (this.stopped) throw this.stopped;

    this.counts.requests++;
    let response: Response;
    let contents: string;
    try {
      response = await (this.options.fetch ?? fetch)(base + path, {
        signal: AbortSignal.timeout(15_000), redirect: 'error', headers: { 'X-API-KEY': this.key! },
      });
      this.counts.statuses[response.status] = (this.counts.statuses[response.status] ?? 0) + 1;
      this.lastHeaders = { ...this.lastHeaders, ...safeHeaders(response.headers) };
      contents = await response.text();
    } catch {
      this.counts.statuses.transportError = (this.counts.statuses.transportError ?? 0) + 1;
      throw this.stopped = new PitchRequestError('PitchAPI connection failed or timed out.', null, null, true);
    }

    if (!response.ok) {
      const body = this.readJson(contents);
      const code = record(body) && record(body.error) && typeof body.error.code === 'string' && knownCodes.has(body.error.code)
        ? body.error.code : null;
      const fatal = response.status === 401 || response.status === 429 || code === 'SUBSCRIPTION_SUSPENDED' ||
        (response.status === 403 && code !== 'PLAN_UPGRADE_REQUIRED');
      const message = response.status === 401 ? 'PitchAPI authentication failed (HTTP 401). Check PITCHAPI_KEY.'
        : response.status === 429 ? `PitchAPI rate or quota limit reached (HTTP 429${code ? ` ${code}` : ''}). See retry and quota headers.`
        : `PitchAPI HTTP ${response.status}${code ? ` ${code}` : ''}.`;
      const error = new PitchRequestError(message, response.status, code, fatal);
      if (fatal) this.stopped = error;
      throw error;
    }

    if (this.key && contents.includes(this.key)) throw new PitchRequestError('PitchAPI response contained the configured credential.');
    const data = this.parseSuccess(contents);
    await mkdir(this.cacheDir, { recursive: true });
    await writeCache(cachePath, contents);
    return { ...data, savedAt: new Date().toISOString() };
  }

  private readJson(contents: string): unknown {
    try { return JSON.parse(contents); } catch { return null; }
  }

  private parseSuccess(contents: string) {
    const body = this.readJson(contents);
    if (!record(body) || !record(body.data) || 'error' in body) throw new PitchRequestError('Invalid PitchAPI JSON response envelope.');
    const nextPageAdvertised = [body, body.data, body.meta, body.pagination, body.links].some((item) => record(item) &&
      Boolean(item.next || item.next_page || item.next_cursor || item.has_more));
    return { data: body.data, nextPageAdvertised };
  }
}
