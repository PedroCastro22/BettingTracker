import { PitchClient, PitchRequestError, record } from './pitch-client.ts';

const day = 86_400_000;

export function pitchResourceId(value: unknown, prefix: 'l' | 'm' | 't'): value is string {
  return typeof value === 'string' && value.startsWith(`${prefix}_`) && /^[a-z]_[A-Za-z0-9]+$/.test(value);
}

export async function loadPitchSnapshot(client: PitchClient, season: string, rounds: boolean) {
  const catalogue = await client.get('/v1/leagues', 7 * day);
  if (!Array.isArray(catalogue.data.leagues) || catalogue.nextPageAdvertised) {
    throw new Error('PitchAPI returned an unexpected league catalogue.');
  }
  const laLiga = catalogue.data.leagues.filter((league: unknown) => record(league) &&
    ['ES', 'ESP'].includes(String(league.country_code).toUpperCase()) && /^la ?liga(?: ea sports)?$/i.test(String(league.name)));
  const leagueId = laLiga[0]?.id;
  if (laLiga.length !== 1 || !pitchResourceId(leagueId, 'l')) throw new Error('Expected one La Liga entry in PitchAPI.');
  const schedule = await client.get(`/v1/leagues/${leagueId}/matches?${new URLSearchParams({ season, status: 'all' })}`, day);
  if (!record(schedule.data.league) || schedule.data.league.id !== leagueId || schedule.data.league.season !== season ||
    !Array.isArray(schedule.data.matches)) throw new Error('Invalid league or season in PitchAPI fixture response.');
  if (schedule.nextPageAdvertised) throw new Error('PitchAPI fixture response advertises an unsupported next page.');

  const fixtures: unknown[] = schedule.data.matches;
  const ids = new Map<string, Record<string, unknown>>();
  for (const row of fixtures) {
    if (record(row) && pitchResourceId(row.id, 'm')) {
      if (!ids.has(row.id) || row.status === 'finished') ids.set(row.id, row);
    }
  }
  const tasks = [...ids].filter(([, row]) => row.status === 'finished')
    .map(([id, row]) => ({ id, row, kind: 'stats' as 'stats' | 'details' }));
  if (rounds) tasks.push(...[...ids].map(([id, row]) => ({ id, row, kind: 'details' as const })));
  const stats = new Map<string, Record<string, unknown>>();
  const details = new Map<string, Record<string, unknown>>();
  const failures: { id: string; kind: string; status: number | null; code: string | null; message: string }[] = [];
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(5, tasks.length) }, async () => {
    while (cursor < tasks.length) {
      const { id, row, kind } = tasks[cursor++];
      const recentlyCompleted = typeof row.time_utc === 'string' && Date.now() - Date.parse(row.time_utc) < 3 * day;
      const maxAge = kind === 'stats' ? (recentlyCompleted ? day : 30 * day) :
        (row.status === 'finished' ? 30 * day : day);
      try {
        const response = await client.get(`/v1/matches/${id}${kind === 'stats' ? '/stats' : ''}`, maxAge);
        (kind === 'stats' ? stats : details).set(id, response.data);
      } catch (error) {
        if (!(error instanceof PitchRequestError)) throw error;
        failures.push({ id, kind, status: error.status, code: error.code, message: error.message });
      }
    }
  }));
  failures.sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
  return { fixtures, stats, details, failures, leagueId, scheduleSavedAt: schedule.savedAt, catalogueSavedAt: catalogue.savedAt,
    catalogueSeasons: Array.isArray(laLiga[0].seasons) ? laLiga[0].seasons.filter((item: unknown) =>
      typeof item === 'string' && /^\d{4}\/\d{4}$/.test(item)) as string[] : [], nextPageAdvertised: schedule.nextPageAdvertised };
}
