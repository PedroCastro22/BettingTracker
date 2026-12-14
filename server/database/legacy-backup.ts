import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { competitions, teamsByCompetition } from '../../src/data/competition.ts';
import {
  DATABASE_METADATA_KEY, DEFAULT_MODEL, DEFAULT_SEASON, LEGACY_DATABASE_MIGRATION_KEY, LEGACY_MODEL,
  LEGACY_OPTA_STORAGE_KEY, OPTA_STORAGE_PREFIX, STORAGE_KEY, matchDatabaseStorageKey, normalizeMetadata,
  parseStoredMatches, readCompetitionStats,
} from '../../src/storage.ts';
import type { LocalStorageBackup, LocalStorageBackupEntry } from '../../src/storageBackup.ts';
import { LOCAL_STORAGE_PREFIX } from '../../src/storageKeys.ts';
import type { Match } from '../../src/types.ts';
import { hasLabel, identityLabel, isObject, matchIssue, parsePayload, profileIssue } from './legacy-records.ts';

export type ValidatedBackup = { backup: LocalStorageBackup; sha256: string };
type Labels = { season: string; model: string };
type ArchivedRow = { raw: unknown; issue?: string };
export type MatchRow = ArchivedRow & { match?: Match };
type ProfileRow = ArchivedRow & { competition?: string; team?: string };

export type StorageEntry = LocalStorageBackupEntry & {
  kind: 'matches' | 'profiles' | 'metadata' | 'other';
  disposition: 'active' | 'archive-only' | 'metadata';
  reason?: string;
  labels?: Labels;
  competition?: string;
  matches?: MatchRow[];
  profiles?: ProfileRow[];
};

type Collection = Labels & { entry?: StorageEntry };
export type ImportIssue = { key: string; row?: number; message: string };

export function validateBackup(bytes: Buffer): ValidatedBackup {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new Error('Backup is not valid UTF-8 JSON');
  }
  if (!isObject(value) || value.format !== 'bettingtracker-localstorage-backup') {
    throw new Error('Invalid BettingTracker backup format');
  }
  if (value.version !== 1) throw new Error('Unsupported BettingTracker backup version (expected 1)');
  if (typeof value.exportedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.exportedAt) ||
      !Number.isFinite(Date.parse(value.exportedAt)) || new Date(value.exportedAt).toISOString() !== value.exportedAt) {
    throw new Error('Invalid backup export timestamp');
  }
  const origin = typeof value.sourceOrigin === 'string' ? URL.parse(value.sourceOrigin) : null;
  // Browsers serialize opaque origins (including file URLs) as the string "null".
  if (value.sourceOrigin !== 'null' && (!origin || origin.origin === 'null' || origin.origin !== value.sourceOrigin)) {
    throw new Error('Invalid backup source origin');
  }
  if (!Array.isArray(value.entries)) throw new Error('Backup entries must be an array');
  const keys = new Set<string>();
  for (const [index, entry] of value.entries.entries()) {
    if (!isObject(entry) || typeof entry.key !== 'string' || !entry.key.startsWith(LOCAL_STORAGE_PREFIX) ||
        typeof entry.rawValue !== 'string') {
      throw new Error(`Invalid backup entry at position ${index}; expected a namespaced key and raw string`);
    }
    if (keys.has(entry.key)) throw new Error(`Duplicate backup storage key at position ${index}`);
    keys.add(entry.key);
  }
  return {
    backup: value as LocalStorageBackup,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

function scopedMatchKey(key: string): boolean {
  return key.startsWith(`${LOCAL_STORAGE_PREFIX}season-`) && key.endsWith('.json');
}

function entryKind(key: string): StorageEntry['kind'] {
  if (key === STORAGE_KEY || scopedMatchKey(key)) return 'matches';
  if (key === LEGACY_OPTA_STORAGE_KEY || key.startsWith(OPTA_STORAGE_PREFIX)) return 'profiles';
  if (key === DATABASE_METADATA_KEY || key === LEGACY_DATABASE_MIGRATION_KEY) return 'metadata';
  return 'other';
}

function readLabels(entry: StorageEntry | undefined, issues: ImportIssue[]) {
  if (!entry) return normalizeMetadata({});
  const metadata = parsePayload(entry.rawValue);
  const list = (field: 'seasons' | 'models') => {
    const values = isObject(metadata) ? metadata[field] : undefined;
    if (!Array.isArray(values) || values.some((value) => !hasLabel(value))) {
      issues.push({ key: entry.key, message: `Invalid metadata ${field}; using readable labels and browser defaults` });
    }
    return Array.isArray(values) ? values.filter(hasLabel) : [];
  };
  return normalizeMetadata({ seasons: list('seasons'), models: list('models') });
}

function selectMatchCollections(entries: Map<string, StorageEntry>, issues: ImportIssue[]): Collection[] {
  const metadata = readLabels(entries.get(DATABASE_METADATA_KEY), issues);
  const candidates = new Map<string, Labels[]>();
  const readable = new Map<string, Match[]>();
  for (const season of metadata.seasons) {
    for (const model of metadata.models) {
      const key = matchDatabaseStorageKey(season, model);
      const labels = { season, model };
      const existing = candidates.get(key);
      if (existing) existing.push(labels);
      else candidates.set(key, [labels]);
    }
  }
  for (const entry of entries.values()) {
    if (entry.kind !== 'matches') continue;
    const payload = parsePayload(entry.rawValue);
    const matches = parseStoredMatches(entry.rawValue);
    if (matches) readable.set(entry.key, matches);
    if (!matches) {
      entry.reason = 'Unreadable browser match collection';
      issues.push({ key: entry.key, message: entry.reason });
    }
    if (Array.isArray(payload)) {
      entry.matches = payload.map((raw, index) => {
        const match = matches?.[index];
        const issue = matchIssue(raw, match);
        if (issue) issues.push({ key: entry.key, row: index, message: issue });
        return { raw, issue, match };
      });
    }
  }

  const legacyKey = matchDatabaseStorageKey(DEFAULT_SEASON, LEGACY_MODEL);
  const lastFiveKey = matchDatabaseStorageKey(DEFAULT_SEASON, DEFAULT_MODEL);
  const marker = entries.get(LEGACY_DATABASE_MIGRATION_KEY);
  const old = entries.get(STORAGE_KEY);
  const legacy = entries.get(legacyKey);
  if (marker && marker.rawValue !== 'done') {
    issues.push({ key: marker.key, message: 'Unrecognised migration marker; applying browser pre-migration precedence' });
  }
  const oldReadable = readable.has(STORAGE_KEY);
  const legacyReadable = readable.get(legacyKey);
  const lastFiveReadable = readable.get(lastFiveKey);
  const migrateLegacy = marker?.rawValue !== 'done' && !legacyReadable?.length;
  const fallback = migrateLegacy
    ? oldReadable ? old : lastFiveReadable ? entries.get(lastFiveKey) : undefined
    : !legacyReadable && oldReadable ? old : undefined;

  const collections: Collection[] = [];
  for (const [key, labels] of candidates) {
    if (labels.length > 1) {
      if (entries.has(key) || (fallback && key === legacyKey)) {
        const reason = `Multiple season/model labels resolve to this key: ${JSON.stringify(labels)}`;
        const entry = entries.get(key);
        if (entry) entry.reason = reason;
        issues.push({ key, message: reason });
      }
      continue;
    }
    let entry = readable.has(key) ? entries.get(key) : undefined;
    if (key === legacyKey && (migrateLegacy || !legacyReadable)) entry = fallback;
    if (key === lastFiveKey && migrateLegacy) entry = undefined;

    // A transfer from an ambiguous physical collection would invent its original scope.
    if (entry && (candidates.get(entry.key)?.length ?? 0) > 1) entry = undefined;
    if (entry) {
      entry.labels = labels[0];
      entry.disposition = 'active';
    }
    collections.push({ ...labels[0], entry });
  }

  for (const entry of entries.values()) {
    if (entry.kind !== 'matches' || entry.disposition === 'active') continue;
    entry.labels ??= candidates.get(entry.key)?.length === 1 ? candidates.get(entry.key)?.[0] : undefined;
    if (entry.reason) continue;
    if (entry.key === STORAGE_KEY) {
      const duplicate = legacy?.disposition === 'active' &&
        isDeepStrictEqual(parsePayload(entry.rawValue), parsePayload(legacy.rawValue));
      entry.reason = duplicate
        ? 'Redundant old matches key; identical to the active scoped Legacy Model collection'
        : 'Old matches key is inactive under browser collection precedence';
    } else if (!candidates.has(entry.key)) {
      entry.reason = 'No season/model metadata resolves to this collection key';
      issues.push({ key: entry.key, message: entry.reason });
    } else {
      entry.reason = 'Physical collection superseded by browser legacy migration precedence';
    }
  }
  return collections;
}

function planProfiles(entries: Map<string, StorageEntry>, issues: ImportIssue[]): void {
  const scoped = [...entries.values()].filter((entry) => entry.key.startsWith(OPTA_STORAGE_PREFIX));
  const knownScoped = scoped.some((entry) => {
    const scope = entry.key.slice(OPTA_STORAGE_PREFIX.length);
    return competitions.includes(scope) && readCompetitionStats(entry.rawValue, scope) !== null;
  });
  for (const entry of scoped) {
    const physicalScope = entry.key.slice(OPTA_STORAGE_PREFIX.length);
    const payload = parsePayload(entry.rawValue);
    if (!isObject(payload) || !Array.isArray(payload.teams)) {
      entry.reason = 'Expected a competition profile wrapper with a teams array';
      issues.push({ key: entry.key, message: entry.reason });
      continue;
    }
    const scope = typeof payload.competition === 'string' && payload.competition.trim()
      ? payload.competition.trim() : physicalScope;
    entry.competition = hasLabel(scope) ? scope : undefined;
    if (!hasLabel(scope) || scope !== physicalScope) {
      entry.reason = 'Profile competition label does not match its storage key';
      issues.push({ key: entry.key, message: entry.reason });
    } else {
      entry.disposition = 'active';
    }
    entry.profiles = payload.teams.map((raw) => profileRow(raw, entry.competition));
  }
  const flat = entries.get(LEGACY_OPTA_STORAGE_KEY);
  if (!flat) return;
  const payload = parsePayload(flat.rawValue);
  if (!Array.isArray(payload)) {
    flat.reason = 'Expected an array of old team profiles';
    issues.push({ key: flat.key, message: flat.reason });
    return;
  }
  if (knownScoped) flat.reason = 'Old flat profiles are inactive when browser-readable scoped profiles exist';
  else flat.disposition = 'active';
  flat.profiles = payload.map((raw) => {
    const row = profileRow(raw);
    if (flat.disposition !== 'active' || !row.team) return row;
    const team = identityLabel(row.team);
    const scopes = Object.entries(teamsByCompetition).filter(([, names]) =>
      names.some((name) => identityLabel(name) === team));
    if (scopes.length !== 1) return { ...row, issue: row.issue ?? 'No unique competition for this old team profile' };
    return { ...row, competition: scopes[0][0] };
  });
}

function profileRow(raw: unknown, competition?: string): ProfileRow {
  return {
    raw, competition, issue: profileIssue(raw),
    team: isObject(raw) && hasLabel(raw.team) ? raw.team : undefined,
  };
}

export function planBackup(backupEntries: LocalStorageBackupEntry[]) {
  const issues: ImportIssue[] = [];
  const entries = new Map(backupEntries.map((original): [string, StorageEntry] => {
    const kind = entryKind(original.key);
    const entry: StorageEntry = { ...original, kind, disposition: kind === 'metadata' ? 'metadata' : 'archive-only' };
    if (kind === 'other') {
      entry.reason = 'Unrecognised BettingTracker storage key';
      issues.push({ key: entry.key, message: entry.reason });
    }
    return [entry.key, entry];
  }));
  const collections = selectMatchCollections(entries, issues);
  planProfiles(entries, issues);
  for (const entry of entries.values()) {
    entry.profiles?.forEach((row, index) => {
      if (row.issue) issues.push({ key: entry.key, row: index, message: row.issue });
    });
  }
  return { entries: [...entries.values()], collections, issues };
}
