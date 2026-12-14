import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { openDatabase } from '../server/database/connection.ts';
import { migrate } from '../server/database/migrate.ts';
import { startServer } from '../server/index.ts';

test('localhost health checks detect a missing schema and a closed connection', async (t) => {
  const db = openDatabase(':memory:');
  const server = startServer(db, 0);
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (db.open) db.close();
  });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  assert.equal(address.address, '127.0.0.1');
  const url = `http://${address.address}:${address.port}/health`;

  const unmigrated = await fetch(url);
  assert.equal(unmigrated.status, 503);
  assert.deepEqual(await unmigrated.json(), { status: 'unavailable' });

  migrate(db);
  const healthy = await fetch(url);
  assert.equal(healthy.status, 200);
  assert.deepEqual(await healthy.json(), { status: 'ok' });

  db.close();
  const closed = await fetch(url);
  assert.equal(closed.status, 503);
  assert.deepEqual(await closed.json(), { status: 'unavailable' });
});
