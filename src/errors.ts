/** Errors that carry a message safe and useful to show to an end user (and to the AI). */
export class StraplineError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "StraplineError";
    this.code = code;
  }
}

export class NotConfiguredError extends StraplineError {
  constructor() {
    super(
      "not_configured",
      "Strapline has no WHOOP client credentials yet. Run `strapline setup` in a terminal, then `strapline auth`.",
    );
  }
}

export class AuthRequiredError extends StraplineError {
  constructor(detail?: string) {
    super(
      "auth_required",
      "Strapline is not signed in to WHOOP (or the saved sign-in expired). Run `strapline auth` in a terminal to sign in again." +
        (detail ? " (" + detail + ")" : ""),
    );
  }
}

export class MissingScopeError extends StraplineError {
  constructor(readonly scope: string) {
    super(
      "missing_scope",
      "This WHOOP sign-in does not include the `" + scope + "` permission. Tick that scope on your WHOOP developer app, then run `strapline auth` again.",
    );
  }
}

export class RateLimitError extends StraplineError {
  constructor(readonly retryAfterSeconds?: number) {
    super(
      "rate_limited",
      "WHOOP is rate limiting requests right now." +
        (retryAfterSeconds ? " Try again in about " + retryAfterSeconds + " seconds." : " Wait a minute and try again.") +
        " Asking for a smaller date range also helps.",
    );
  }
}

export class ApiError extends StraplineError {
  constructor(readonly status: number, message: string) {
    super("api_error", message);
  }
}

export class InputError extends StraplineError {
  constructor(message: string) {
    super("bad_input", message);
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof StraplineError) return err.message;
  if (err instanceof Error) return "Unexpected error: " + err.message;
  return "Unexpected error: " + String(err);
}
