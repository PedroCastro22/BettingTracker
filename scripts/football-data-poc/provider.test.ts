import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { teamAverages } from './averages.ts';
import { parseCsv } from './csv.ts';
import { PublicDataProvider } from './provider.ts';

test('CSV preserves a quoted comma and an explicit zero', () => {
  assert.deepEqual(parseCsv('\uFEFFTeam,S,xG\r\n"Name, ""FC""",0,\r\n'), [
    ['Team', 'S', 'xG'], ['Name, "FC"', '0', ''],
  ]);
  assert.throws(() => parseCsv('a,"unclosed'), /Unclosed CSV/);
});

test('reconciles a moved match, preserves zero and excludes an unresolved match from averages', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'betting-tracker-poc-'));
  const workingDirectory = process.cwd();
  const cache = join(directory, '.cache', 'football-data-poc');
  const schedulePath = join(cache, 'openfootball-2025-26-es.1.json');
  const resultsPath = join(cache, 'football-data-2025-26-SP1.csv');
  await mkdir(cache, { recursive: true });
  try {
    await writeFile(schedulePath, JSON.stringify({
      name: 'La Liga',
      matches: [
        { round: 'Matchday 23', date: '2026-02-08', team1: 'FC Barcelona', team2: 'Club Atlético de Madrid' },
        { round: 'Matchday 2', date: '2025-08-24', time: '21:30', team1: 'FC Barcelona', team2: 'Elche CF', score: [1, 0] },
        { round: 'Matchday 3', date: '2025-08-31', team1: 'Getafe CF', team2: 'FC Barcelona' },
        { round: 'Matchday 4', date: '2025-09-02', team1: 'FC Barcelona', team2: 'Valencia CF', score: { ft: [0, 0] } },
      ],
    }));
    await writeFile(resultsPath, [
      'Div,Date,Time,HomeTeam,AwayTeam,FTHG,FTAG,FTR,HS,AS,HST,AST,HxG,AxG',
      'SP1,01/12/2025,20:30,Barcelona,Ath Madrid,2,1,H,15,8,6,2,2.3,0.3',
      'SP1,24/08/2025,20:30,Barcelona,Elche,1,0,H,8,0,3,0,,0',
      'SP1,02/09/2025,20:30,Barcelona,Valencia,1,0,H,8,5,3,1,0.7,0.2',
    ].join('\n'));
    process.chdir(directory);

    const { fixtures, stats, observations } = await new PublicDataProvider(true).loadSeason('es.1', '2025-26');
    const [first, unresolved, conflict, moved] = fixtures;
    assert.equal(first.kickoff.utc, '2025-08-24T19:30:00.000Z');
    assert.equal(stats.get(first.id)?.away.totalShots, 0);
    assert.equal(stats.get(first.id)?.home.xg, null);
    assert.equal(unresolved.status, 'unknown');
    assert.equal(conflict.status, 'unknown');
    assert.equal(conflict.finalScore, null);
    assert.ok(observations.some((message) => message.includes('conflicting scores')));
    assert.equal(moved.matchday, 23);
    assert.equal(moved.originalSchedule.date, '2026-02-08');
    assert.equal(moved.kickoff.utc, '2025-12-01T20:30:00.000Z');

    const barcelona = teamAverages(fixtures, stats, 1).find(({ team }) => team.id === 'barcelona');
    assert.equal(barcelona?.season.completedMatches, 2);
    assert.deepEqual(barcelona?.season.attacking.xg, { average: 2.3, matchesWithValue: 1 });
    assert.deepEqual(barcelona?.season.defending.totalShots, { average: 4, matchesWithValue: 2 });
    assert.deepEqual(barcelona?.recent.fixtureIds, [moved.id]);
    const limited = teamAverages(fixtures, stats, 5, '2025-12-01').find(({ team }) => team.id === 'barcelona');
    assert.equal(limited?.recent.completedMatches, 1);
    assert.deepEqual(limited?.recent.attacking.xg, { average: null, matchesWithValue: 0 });
  } finally {
    process.chdir(workingDirectory);
    await Promise.allSettled([unlink(schedulePath), unlink(resultsPath)]);
    await rmdir(cache);
    await rmdir(join(directory, '.cache'));
    await rmdir(directory);
  }
});
