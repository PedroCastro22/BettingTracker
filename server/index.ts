import { pathToFileURL } from 'node:url';
import express from 'express';
import type { Database } from 'better-sqlite3';
import { openDatabase } from './database/connection.ts';
import { migrate } from './database/migrate.ts';
import { trackerRouter } from './api/routes.ts';

const host = '127.0.0.1';

export function startServer(db: Database, port: number) {
  const app = express();
  app.disable('x-powered-by');
  app.get('/health', (_request, response) => {
    try {
      const schema = db.prepare('SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1').get();
      if (!schema) throw new Error('Database schema is missing');
      response.json({ status: 'ok' });
    } catch {
      response.status(503).json({ status: 'unavailable' });
    }
  });
  app.use('/api', trackerRouter(db));
  return app.listen(port, host);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.BETTINGTRACKER_PORT || '3001');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('BETTINGTRACKER_PORT must be an integer from 1 to 65535');
  }

  const db = openDatabase();
  try {
    migrate(db);
    const server = startServer(db, port);
    server.once('listening', () => console.log(`BettingTracker backend listening at http://${host}:${port}`));
    server.once('close', () => db.close());
    server.once('error', (error) => {
      console.error(error);
      process.exitCode = 1;
      server.close();
    });
    process.once('SIGINT', () => server.close());
    process.once('SIGTERM', () => server.close());
  } catch (error) {
    db.close();
    throw error;
  }
}
