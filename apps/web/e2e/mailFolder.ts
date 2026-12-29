import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Where the E2E API saves outgoing email (Email:Provider=Folder, refused in Production), one folder per stack.
 * The tests read one-time codes and appointment emails from here; playwright.config.ts empties it before the API starts.
 */
export const MAIL_FOLDER = join(tmpdir(), `dental-clinic-e2e-mail-${Number(process.env.E2E_STACK ?? 0)}`);
