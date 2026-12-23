import type { MfaHandler } from '../utilities/types.js';

/** The credentials or account setup are wrong. Retrying cannot help and could lock the account. */
export class AuthError extends Error {
  override name = 'AuthError';
}

/** The utility or Opower could not be reached, or answered unexpectedly. Worth retrying later. */
export class ServiceError extends Error {
  override name = 'ServiceError';

  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

/** The utility wants a code from the person. The settings page or opower-check can enter it. */
export class MfaRequired extends Error {
  override name = 'MfaRequired';

  constructor(message: string, readonly handler: MfaHandler) {
    super(message);
  }
}

/** A sign-in stopped for a code. An AuthError, so Homebridge waits instead of retrying. */
export class CodeNeededError extends AuthError {
  override name = 'CodeNeededError';

  constructor(message: string, readonly handler: MfaHandler) {
    super(message);
  }
}
