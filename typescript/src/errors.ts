// SPDX-License-Identifier: MIT

/** Any answer that is not a success. `status` is the HTTP status and `body` what the API sent, when it was JSON. */
export class BellrooError extends Error {
  readonly status: number;
  readonly body: unknown;
  readonly retryAfterSeconds: number | null;

  constructor(message: string, status: number, body: unknown, retryAfterSeconds: number | null = null) {
    super(message);
    this.name = 'BellrooError';
    this.status = status;
    this.body = body;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** 401: no token, a wrong one, a revoked one, or a suspended account. */
export class AuthenticationError extends BellrooError {
  constructor(message: string, body: unknown) {
    super(message, 401, body);
    this.name = 'AuthenticationError';
  }
}

/** 403: the role of the token does not hold the permission the call needs (the `x-bellroo-permission` of the operation). */
export class PermissionError extends BellrooError {
  constructor(message: string, body: unknown) {
    super(message, 403, body);
    this.name = 'PermissionError';
  }
}

export class NotFoundError extends BellrooError {
  constructor(message: string, body: unknown) {
    super(message, 404, body);
    this.name = 'NotFoundError';
  }
}

/** 422: `fieldErrors` is the `errors` object, a list of messages for each field. */
export class ValidationError extends BellrooError {
  readonly fieldErrors: Record<string, string[]>;

  constructor(message: string, body: unknown) {
    super(message, 422, body);
    this.name = 'ValidationError';
    const errors = (body as { errors?: unknown } | null)?.errors;
    this.fieldErrors = typeof errors === 'object' && errors !== null ? (errors as Record<string, string[]>) : {};
  }
}

/** 429 after the built in retries ran out. `retryAfterSeconds` is what the last answer asked for. */
export class RateLimitError extends BellrooError {
  constructor(message: string, body: unknown, retryAfterSeconds: number | null) {
    super(message, 429, body, retryAfterSeconds);
    this.name = 'RateLimitError';
  }
}

/** The request never got an answer: the network failed, or the call timed out or was cancelled. */
export class ConnectionError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ConnectionError';
  }
}

export function errorFor(status: number, body: unknown, retryAfterSeconds: number | null): BellrooError {
  const message = typeof (body as { message?: unknown } | null)?.message === 'string' ? (body as { message: string }).message : `The API answered HTTP ${status}.`;
  if (status === 401) return new AuthenticationError(message, body);
  if (status === 403) return new PermissionError(message, body);
  if (status === 404) return new NotFoundError(message, body);
  if (status === 422) return new ValidationError(message, body);
  if (status === 429) return new RateLimitError(message, body, retryAfterSeconds);
  return new BellrooError(message, status, body, retryAfterSeconds);
}
