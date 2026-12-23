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
