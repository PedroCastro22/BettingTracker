// Teams grouped by competition for the manual match form dropdowns.
export const teamsByCompetition = {
    'La Liga': [
        'Alaves',
        'Athletic Bilbao',
        'Atletico Madrid',
        'Barcelona',
        'Celta Vigo',
        'Elche',
        'Espanyol',
        'Getafe',
        'La Coruna',
        'Levante',
        'Malaga',
        'Osasuna',
        'Racing Santander',
        'Rayo Vallecano',
        'Real Betis',
        'Real Madrid',
        'Real Sociedad',
        'Sevilla',
        'Valencia',
        'Villarreal'
    ],
    'Serie A': [
        'Atalanta',
        'Bologna',
        'Cagliari',
        'Como',
        'Cremonese',
        'Fiorentina',
        'Genoa',
        'Inter',
        'Juventus',
        'Lazio',
        'Lecce',
        'Milan',
        'Napoli',
        'Parma',
        'Pisa',
        'Roma',
        'Sassuolo',
        'Torino',
        'Udinese',
        'Verona'
    ]
} as const;

// Flat competition list used by dropdowns and datalist controls.
export const competitions = Object.keys(teamsByCompetition);
