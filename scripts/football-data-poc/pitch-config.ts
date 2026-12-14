import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

export function pitchApiKey(): string {
  const configured = process.env.PITCHAPI_KEY?.trim() || process.env.PITCHAPI_API_KEY?.trim();
  if (configured) return configured;

  let local: ReturnType<typeof parseEnv> = {};
  try {
    local = parseEnv(readFileSync(new URL('../../.env.local', import.meta.url), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new Error('PitchAPI configuration error: could not read .env.local.');
    }
  }
  const key = local.PITCHAPI_KEY?.trim() || local.PITCHAPI_API_KEY?.trim();
  if (!key) throw new Error('PitchAPI configuration error: set PITCHAPI_KEY in the environment or in the ignored .env.local file.');
  return key;
}
