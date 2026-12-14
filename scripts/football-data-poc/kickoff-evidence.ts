// These fixtures were checked individually against the official La Liga match pages.
export const checkedKickoffs: Readonly<Record<string, { utc: string; madridDate: string; source: string }>> = {
  'es.1:2026-27:rayo:athletic': { utc: '2026-12-09T19:00:00.000Z', madridDate: '2026-12-09',
    source: 'https://www.laliga.com/partido/temporada-2026-2027-laliga-ea-sports-rayo-vallecano-athletic-club-8' },
  'es.1:2026-27:atletico:malaga': { utc: '2026-08-19T19:00:00.000Z', madridDate: '2026-08-19',
    source: 'https://www.laliga.com/partido/temporada-2026-2027-laliga-ea-sports-atletico-de-madrid-malaga-cf-1' },
  'es.1:2025-26:barcelona:athletic': { utc: '2025-11-22T15:15:00.000Z', madridDate: '2025-11-22',
    source: 'https://www.laliga.com/partido/temporada-2025-2026-laliga-ea-sports-fc-barcelona-athletic-club-13' },
};
