import { closeSync, copyFileSync, mkdtempSync, openSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse, resolve } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { configuredDatabasePath, openDatabase } from './connection.ts';
import { importLegacyBackup } from './import-legacy.ts';
import { validateBackup, type ValidatedBackup } from './legacy-backup.ts';

const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const usage = `Usage: ${npmCommand} run db:import -- --file "<backup-path>" (--dry-run | --apply)`;
type ImportMode = 'dry-run' | 'apply';
type ImportReport = ReturnType<typeof importLegacyBackup>;

function fingerprint(path: string) {
  const stat = statSync(path, { bigint: true, throwIfNoEntry: false });
  return stat && [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs];
}

function snapshotDatabase(path: string, snapshot: string) {
  // Opening a WAL database even with a read-only connection can create or write its sidecars.
  // Copy the database and recovery files together. SQLite rebuilds the shared-memory index on the copy.
  const suffixes = ['', '-wal', '-journal'];
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = suffixes.map((suffix) => fingerprint(path + suffix));
    if (!before[0]) continue;
    try {
      for (const [index, suffix] of suffixes.entries()) {
        if (before[index]) copyFileSync(path + suffix, snapshot + suffix);
        else rmSync(snapshot + suffix, { force: true });
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    if (isDeepStrictEqual(before, suffixes.map((suffix) => fingerprint(path + suffix)))) return;
  }
  throw new Error('Could not snapshot the target database while its files were changing; retry once writes have settled');
}

function dryRun(path: string, backup: ValidatedBackup) {
  if (path === ':memory:' || !statSync(path, { throwIfNoEntry: false })) {
    const db = openDatabase(':memory:');
    try {
      return importLegacyBackup(db, backup);
    } finally {
      db.close();
    }
  }

  const directory = mkdtempSync(join(tmpdir(), 'bettingtracker-import-'));
  const snapshot = join(directory, 'snapshot.sqlite');
  try {
    snapshotDatabase(path, snapshot);
    const db = openDatabase(snapshot);
    try {
      return importLegacyBackup(db, backup);
    } finally {
      db.close();
    }
  } finally {
    for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(snapshot + suffix, { force: true });
    rmdirSync(directory);
  }
}

function apply(path: string, backup: ValidatedBackup) {
  const db = openDatabase(path);
  try {
    return importLegacyBackup(db, backup);
  } finally {
    db.close();
  }
}

function saveReport(backupPath: string, mode: ImportMode, target: string, report: ImportReport): string {
  const { dir, name } = parse(backupPath);
  const status = mode === 'dry-run' && report.status === 'imported' ? 'would-import' : report.status;
  const json = JSON.stringify({ ...report, mode, target, status }, null, 2) + '\n';
  const stem = `${name}-import-${mode}-report`;
  for (let number = 1; ; number++) {
    const suffix = number === 1 ? '' : `-${number}`;
    const path = join(dir, `${stem}${suffix}.json`);
    let fd: number;
    try {
      fd = openSync(path, 'wx');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw error;
    }
    try {
      try {
        writeFileSync(fd, json, 'utf8');
      } finally {
        closeSync(fd);
      }
    } catch (error) {
      rmSync(path, { force: true });
      throw error;
    }
    return path;
  }
}

function main() {
  const { values, positionals } = parseArgs({
    options: { file: { type: 'string' }, 'dry-run': { type: 'boolean' }, apply: { type: 'boolean' } },
    allowPositionals: true,
  });
  if (positionals.length || !values.file || Boolean(values.apply) === Boolean(values['dry-run'])) {
    throw new Error(`Supply --file and exactly one of --dry-run or --apply.\n${usage}`);
  }

  const backupPath = resolve(values.file);
  let bytes: Buffer;
  try {
    bytes = readFileSync(backupPath);
  } catch (error) {
    throw new Error(`Could not read backup file "${values.file}"`, { cause: error });
  }
  const backup = validateBackup(bytes);
  const target = configuredDatabasePath();
  const path = target === ':memory:' ? target : resolve(target);
  const mode = values['dry-run'] ? 'dry-run' : 'apply';
  const report = mode === 'dry-run' ? dryRun(path, backup) : apply(path, backup);
  let reportPath: string;
  try {
    reportPath = saveReport(backupPath, mode, path, report);
  } catch (error) {
    const outcome = mode === 'apply' ? `Apply completed with status "${report.status}"` : 'Dry run completed';
    throw new Error(`${outcome}. Could not save the report next to "${backupPath}"`, { cause: error });
  }
  console.log(`Report saved to ${reportPath}`);
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : '';
  console.error(`Database import failed: ${message}${cause}`);
  process.exitCode = 1;
}
