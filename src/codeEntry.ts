import type { PlatformConfig } from 'homebridge';

import { parseConfig } from './config.js';
import { AuthError, MfaRequired } from './opower/errors.js';
import { HttpSession, type FetchLike } from './opower/http.js';
import { loadLoginData, saveLoginData, saveSignIn } from './store.js';
import type { MfaHandler } from './utilities/index.js';

export type CodeStep =
  | { status: 'signed-in' }
  | { status: 'choose'; options: Record<string, string> }
  | { status: 'enter-code' }
  | { status: 'saved' }
  | { status: 'refused'; message: string };

/**
 * Runs a sign-in from the settings page and, when the utility wants a code, walks the person
 * through sending and entering it. What the utility returns is saved in the plugin's folder, so
 * the plugin's own sign-ins skip the code. Only one code entry is open at a time.
 */
export class CodeEntry {
  private pending?: { handler: MfaHandler; utility: string; username: string };

  constructor(private readonly directory: string, private readonly fetchImpl?: FetchLike) {}

  async start(raw: Partial<PlatformConfig>): Promise<CodeStep> {
    this.pending = undefined;
    const config = parseConfig({ ...raw, platform: 'Opower' });
    const loginData = await loadLoginData(this.directory, config.utility.id, config.username);
    const before = JSON.stringify(loginData);
    try {
      await config.utility.login({
        http: new HttpSession(this.fetchImpl), username: config.username, password: config.password, loginData, totpSecret: config.totpSecret,
      });
    } catch (error) {
      if (error instanceof MfaRequired) {
        this.pending = { handler: error.handler, utility: config.utility.id, username: config.username };
        const options = await error.handler.options();
        return Object.keys(options).length > 0 ? { status: 'choose', options } : { status: 'enter-code' };
      }
      if (error instanceof AuthError) {
        return { status: 'refused', message: error.message };
      }
      throw error;
    }
    if (JSON.stringify(loginData) !== before) {
      await saveLoginData(this.directory, config.utility.id, config.username, loginData);
    }
    // The login works, so the plugin may sign in again at its next start even if it was refused before.
    await saveSignIn(this.directory, null).catch(() => undefined);
    return { status: 'signed-in' };
  }

  async send(option: string): Promise<CodeStep> {
    if (!this.pending) {
      throw new Error('Start the sign-in again');
    }
    await this.pending.handler.select(option);
    return { status: 'enter-code' };
  }

  async verify(code: string): Promise<CodeStep> {
    const pending = this.pending;
    if (!pending) {
      throw new Error('Start the sign-in again');
    }
    try {
      const data = await pending.handler.submit(code.trim());
      await saveLoginData(this.directory, pending.utility, pending.username, data);
    } catch (error) {
      if (error instanceof AuthError) {
        return { status: 'refused', message: error.message };
      }
      throw error;
    }
    this.pending = undefined;
    return { status: 'saved' };
  }
}
