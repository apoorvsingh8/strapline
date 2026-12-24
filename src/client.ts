import type { StraplineConfig } from "./config.js";
import { loadTokens, saveTokens, isExpired, hasScope, type TokenSet } from "./tokens.js";
import { refreshTokens, type FetchLike } from "./oauth.js";
import { tokensPath } from "./paths.js";
import { ApiError, AuthRequiredError, MissingScopeError, RateLimitError, StraplineError } from "./errors.js";

export const API_BASE = "https://api.prod.whoop.com/developer";
export const PAGE_SIZE = 25; // WHOOP's maximum page size

export interface ClientOptions {
  config: StraplineConfig;
  fetch?: FetchLike;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface Page<T> {
  records: T[];
  next_token?: string | null;
}

export interface CollectionResult<T> {
  records: T[];
  /** True when more data existed than max_records allowed. */
  truncated: boolean;
}

type Query = Record<string, string | number | undefined>;

/**
 * Refreshes in flight, keyed by token file. Module level on purpose: every tool call builds its own
 * WhoopClient, and WHOOP accepts each refresh token only once.
 */
const inFlight = new Map<string, Promise<TokenSet>>();

export class WhoopClient {
  private readonly cfg: StraplineConfig;
  private readonly fetchImpl: FetchLike;
  private readonly env: NodeJS.ProcessEnv;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(opts: ClientOptions) {
    this.cfg = opts.config;
    this.fetchImpl = opts.fetch ?? fetch;
    this.env = opts.env ?? process.env;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Returns a usable access token, refreshing (once, shared) when it is close to expiring. */
  private async accessToken(scope?: string): Promise<string> {
    const tokens = await loadTokens(this.env);
    if (!tokens) throw new AuthRequiredError();
    if (scope && !hasScope(tokens, scope)) throw new MissingScopeError(scope);
    if (!isExpired(tokens, 60_000, this.now())) return tokens.accessToken;
    return (await this.refresh(tokens.accessToken)).accessToken;
  }

  /**
   * Replaces `stale`, an access token that expired or was rejected. All callers share one refresh, and
   * a caller that arrives after it finished gets the saved result instead of spending another token.
   */
  private refresh(stale: string): Promise<TokenSet> {
    const key = tokensPath(this.env);
    let pending = inFlight.get(key);
    if (!pending) {
      pending = (async () => {
        const current = await loadTokens(this.env);
        if (!current) throw new AuthRequiredError();
        if (current.accessToken !== stale && !isExpired(current, 60_000, this.now())) return current;
        const fresh = await refreshTokens(this.cfg, current, this.fetchImpl, this.now());
        await saveTokens(fresh, this.env);
        return fresh;
      })().finally(() => inFlight.delete(key));
      inFlight.set(key, pending);
    }
    return pending;
  }

  /** GET a path under /v2. Resolves to null on 404 when allowNotFound is set. */
  async get<T>(path: string, opts: { query?: Query; scope?: string; allowNotFound?: boolean } = {}): Promise<T | null> {
    const url = new URL(API_BASE + path);
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));

    let token = await this.accessToken(opts.scope);
    let retriedAuth = false;
    let retriedRate = false;
    for (;;) {
      let res: Response;
      try {
        res = await this.fetchImpl(url, { headers: { authorization: "Bearer " + token, accept: "application/json" } });
      } catch (err) {
        throw new StraplineError("network", "Could not reach api.prod.whoop.com. Check your internet connection. (" + (err as Error).message + ")");
      }
      if (res.ok) return (await res.json()) as T;

      if (res.status === 401 && !retriedAuth) {
        retriedAuth = true;
        token = (await this.refresh(token)).accessToken;
        continue;
      }
      if (res.status === 401) throw new AuthRequiredError("WHOOP rejected the access token");
      if (res.status === 403) throw new MissingScopeError(opts.scope ?? "the required read scope");
      if (res.status === 404 && opts.allowNotFound) return null;
      if (res.status === 429) {
        const wait = retryAfterSeconds(res);
        if (!retriedRate && wait !== undefined && wait <= 5) {
          retriedRate = true;
          await this.sleep(wait * 1000 + 100);
          continue;
        }
        throw new RateLimitError(wait);
      }
      if (res.status >= 500) throw new ApiError(res.status, "WHOOP's API had a problem (HTTP " + res.status + "). Try again in a few minutes.");
      throw new ApiError(res.status, "WHOOP returned HTTP " + res.status + " for " + path + ".");
    }
  }

  /** Asks WHOOP to revoke this app's access for the member (DELETE /v2/user/access). */
  async revokeAccess(): Promise<void> {
    const token = await this.accessToken();
    const res = await this.fetchImpl(API_BASE + "/v2/user/access", { method: "DELETE", headers: { authorization: "Bearer " + token } });
    if (!res.ok && res.status !== 404) throw new ApiError(res.status, "WHOOP refused the revoke request (HTTP " + res.status + ").");
  }

  /**
   * Follows nextToken pages for a collection endpoint until maxRecords is reached or data runs out.
   * With `keep`, only matching records are returned and counted against maxRecords.
   */
  async collect<T>(
    path: string,
    opts: { start?: number; end?: number; scope: string; maxRecords: number; keep?: (record: T) => boolean },
  ): Promise<CollectionResult<T>> {
    const records: T[] = [];
    let nextToken: string | undefined;
    for (;;) {
      const page = (await this.get<Page<T>>(path, {
        scope: opts.scope,
        query: {
          limit: opts.keep ? PAGE_SIZE : Math.min(PAGE_SIZE, Math.max(1, opts.maxRecords - records.length)),
          start: opts.start !== undefined ? new Date(opts.start).toISOString() : undefined,
          end: opts.end !== undefined ? new Date(opts.end).toISOString() : undefined,
          nextToken,
        },
      }))!;
      const found = page.records ?? [];
      records.push(...(opts.keep ? found.filter(opts.keep) : found));
      nextToken = page.next_token || undefined;
      if (records.length > opts.maxRecords || (!opts.keep && records.length === opts.maxRecords)) {
        return { records: records.slice(0, opts.maxRecords), truncated: Boolean(nextToken) || records.length > opts.maxRecords };
      }
      if (!nextToken || found.length === 0) return { records, truncated: false };
    }
  }
}

function retryAfterSeconds(res: Response): number | undefined {
  const raw = res.headers.get("retry-after") ?? res.headers.get("x-ratelimit-reset");
  if (!raw) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.ceil(n) : undefined;
}
