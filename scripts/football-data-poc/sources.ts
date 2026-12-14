import { mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const DAY = 24 * 60 * 60 * 1000;
export const CACHE_DIR = '.cache/football-data-poc';

export type SourceDownload = {
  file: string;
  url: string;
  maxAgeMs: number;
  resultsDownload?: boolean;
};

export async function readIfPresent(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export async function writeCache(path: string, contents: string) {
  const temporary = `${path}.${crypto.randomUUID()}.tmp`;
  await writeFile(temporary, contents, { encoding: 'utf8', flag: 'wx' });
  try {
    await rename(temporary, path);
  } catch (error) {
    await unlink(temporary);
    throw error;
  }
}

// Football-Data.co.uk allows at most two automatic downloads a week for personal use.
async function reserveResultsDownload() {
  const log = join(CACHE_DIR, 'results-downloads.json');
  const lock = join(CACHE_DIR, 'results-downloads.lock');
  const handle = await open(lock, 'wx').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'EEXIST') throw new Error('Another run is reserving a results download.');
    throw error;
  });

  try {
    const now = Date.now();
    const previous: unknown = JSON.parse(await readIfPresent(log) ?? '[]');
    if (!Array.isArray(previous) || previous.some((value) => !Number.isSafeInteger(value))) {
      throw new Error('The results download log is invalid.');
    }
    const recent = previous.filter((time: number) => time > now - 7 * DAY);
    if (recent.length >= 2) throw new Error('Results download limit reached (two per rolling week).');
    await writeFile(log, JSON.stringify([...recent, now]), 'utf8');
  } finally {
    await handle.close();
    await unlink(lock);
  }
}

export async function loadSource<T>(
  source: SourceDownload,
  offline: boolean,
  parse: (contents: string) => T,
) {
  const path = join(CACHE_DIR, source.file);
  const cached = await readIfPresent(path);
  const fresh = cached !== null && Date.now() - (await stat(path)).mtimeMs < source.maxAgeMs;

  if (offline || fresh) {
    if (cached === null) throw new Error(`No saved copy of ${source.file} is available.`);
    return { data: parse(cached), notice: offline ? `Using saved ${source.file} (offline mode).` : null,
      savedAt: (await stat(path)).mtime.toISOString() };
  }

  await mkdir(CACHE_DIR, { recursive: true });
  try {
    if (source.resultsDownload) await reserveResultsDownload();
    const response = await fetch(source.url, {
      signal: AbortSignal.timeout(15_000),
      redirect: 'error',
      headers: { 'User-Agent': 'BettingTracker-FootballDataPoC/1.0' },
    });
    if (!response.ok) {
      const retryAfter = response.headers.get('Retry-After');
      throw new Error(`HTTP ${response.status}${retryAfter ? ` (Retry-After: ${retryAfter})` : ''}`);
    }

    const contents = await response.text();
    const data = parse(contents);
    await writeCache(path, contents);
    return { data, notice: null, savedAt: (await stat(path)).mtime.toISOString() };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (cached === null) throw new Error(`${source.file}: ${message}`, { cause: error });
    return { data: parse(cached), notice: `Using saved ${source.file} because refresh failed: ${message}`,
      savedAt: (await stat(path)).mtime.toISOString() };
  }
}

export const scheduleMaxAge = DAY;
export const resultsMaxAge = 4 * DAY;
