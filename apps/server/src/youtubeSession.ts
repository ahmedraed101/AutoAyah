import type { DbStore } from "./stores.js";
import { SIGN_IN_EXPIRED, SignInExpiredError, accessToken, type GoogleClient, type StoredTokens } from "./youtube.js";

const KEY = "google_tokens";
const NOT_CONNECTED = "Connect YouTube in Settings first";

const ended = (stored: StoredTokens) =>
  stored.expired === true || (stored.refreshExpiresAt !== undefined && stored.refreshExpiresAt <= Date.now());

/** The one place that decides whether the stored Google sign-in can still publish. */
export class YoutubeSession {
  constructor(
    private store: Pick<DbStore, "getJson" | "setJson">,
    private client: () => GoogleClient | null,
  ) {}

  /** The sign-in on file, ignoring one made with a different Google client. */
  tokens(): StoredTokens | null {
    const stored = this.store.getJson<StoredTokens>(KEY);
    const client = this.client();
    if (!stored || !client) return null;
    if (stored.clientId && stored.clientId !== client.clientId) return null;
    return stored;
  }

  status(): { connected: boolean; expired: boolean; channel: string | null; expiresAt: string | null } {
    const stored = this.tokens();
    const hasToken = Boolean(stored?.refreshToken);
    const expired = hasToken && Boolean(stored && ended(stored));
    return {
      connected: hasToken && !expired,
      expired,
      channel: stored?.channel ?? null,
      expiresAt: stored?.refreshExpiresAt ? new Date(stored.refreshExpiresAt).toISOString() : null,
    };
  }

  /** A usable access token. An ended sign-in is remembered, so Settings can ask to connect again. */
  async token(): Promise<string> {
    const client = this.client();
    const stored = this.tokens();
    if (!client || !stored?.refreshToken) throw new Error(NOT_CONNECTED);
    if (ended(stored)) throw new SignInExpiredError(SIGN_IN_EXPIRED);
    const refreshToken = stored.refreshToken;
    try {
      const { token, stored: next } = await accessToken(client, stored);
      this.writeIfCurrent(refreshToken, next);
      return token;
    } catch (e) {
      if (e instanceof SignInExpiredError) this.writeIfCurrent(refreshToken, { ...stored, expired: true });
      throw e;
    }
  }

  /** Renews in the background, so an ended sign-in shows up before someone tries to publish. */
  async check(): Promise<void> {
    try {
      if (this.status().connected) await this.token();
    } catch (e) {
      console.warn("[youtube] sign-in check failed: " + (e as Error).message);
    }
  }

  /** Skips the write when the user reconnected or disconnected while the refresh was in flight. */
  private writeIfCurrent(refreshToken: string, value: StoredTokens) {
    const current = this.store.getJson<StoredTokens>(KEY);
    if (current?.refreshToken === refreshToken) this.store.setJson(KEY, value);
  }
}
