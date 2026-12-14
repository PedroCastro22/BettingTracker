import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { Match, OptaMatchPrediction, OptaMetricSet, OptaTeamStats } from '../../src/types.ts';
import { calculateOptaMatchPrediction } from '../../src/utils/predictions.ts';

function appSource(relative: string) {
  return ts.createSourceFile(relative, readFileSync(new URL(relative, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
}

function requireFunctions(source: ts.SourceFile, names: string[]) {
  return names.map((name) => {
    const statement = source.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name);
    if (!statement) throw new Error(`The app's ${name} function moved. Review the proof-of-concept model adapter.`);
    return statement.getText(source);
  }).join('\n');
}

type AppModelHelpers = {
  blendedExpectedGoals: (attack: OptaMetricSet, opponent: OptaMetricSet) => number;
  lastFive: (home: OptaTeamStats, away: OptaTeamStats, history: Match[]) => OptaMatchPrediction | null;
};

export function loadAppModelHelpers(): AppModelHelpers {
  const volume = appSource('../../src/components/RecentFormTab.tsx');
  const base = appSource('../../src/utils/predictions.ts');
  const component = volume.statements.find((node): node is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(node) && node.name?.text === 'RecentFormTab');
  const prediction = component?.body?.statements.flatMap((statement) => ts.isVariableStatement(statement)
    ? [...statement.declarationList.declarations] : []).find((node) => node.name.getText(volume) === 'prediction')?.initializer;
  if (!prediction) throw new Error('The Last 5 Matches prediction moved. Review the proof-of-concept model adapter.');

  // Evaluate the trusted local app's declarations without loading React or touching browser state.
  // The entire prediction expression and each math helper are taken verbatim from the app source.
  const source = `
    ${requireFunctions(base, ['roundTo', 'clamp', 'blendedExpectedGoals'])}
    ${requireFunctions(volume, ['normalizeTeamName', 'average', 'teamStatsForMatch', 'isValidRecentStat',
      'calculateRecentTeamAverages', 'effectiveAverages', 'weightedExpectedVolume', 'calculateWeightedShotProjection', 'suggestedHalfLine'])}
    function lastFive(homeStats, awayStats, matches) {
      const recent = (team, mode) => effectiveAverages(team, calculateRecentTeamAverages(matches, team.team, mode), mode);
      const homeAttackingRecent = recent(homeStats, 'attacking');
      const awayAttackingRecent = recent(awayStats, 'attacking');
      const homeDefendingRecent = recent(homeStats, 'defending');
      const awayDefendingRecent = recent(awayStats, 'defending');
      return ${prediction.getText(volume)};
    }
    ({ blendedExpectedGoals, lastFive });
  `;
  const javascript = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return runInNewContext(javascript, { calculateOptaMatchPrediction }, { filename: 'betting-tracker-models.js', timeout: 1000 }) as AppModelHelpers;
}
