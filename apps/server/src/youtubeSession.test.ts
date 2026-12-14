import { afterEach, describe, expect, it, vi } from "vitest";
import { YoutubeSession } from "./youtubeSession.js";
import { SIGN_IN_EXPIRED, SignInExpiredError, connectTokens, consentUrl, type GoogleClient, type StoredTokens } from "./youtube.js";

const client: GoogleClient = { clientId: "test-client", clientSecret: "test-secret" };
const TOKEN_URL = "https://oauth2.googleapis.com/token";

function memoryStore(initial?: StoredTokens) {
  const data = new Map<string, unknown>();
  if (initial) data.set("google_tokens", initial);
  return {
    getJson: <T>(key: string) => (data.get(key) as T | undefined) ?? null,
    setJson: (key: string, value: unknown) => {
      data.set(key, value);
    },
    read: () => data.get("google_tokens") as StoredTokens | undefined,
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const channel = () => json(200, { items: [{ snippet: { title: "Test channel" } }] });

/** Routes the token endpoint to `tokens` and every other request (the channel lookup) to a fixed answer. */
function stubGoogle(tokens: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const fetchMock = vi.fn((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    return url.startsWith(TOKEN_URL) ? tokens(url, init) : Promise.resolve(channel());
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const signedIn = (overrides: Partial<StoredTokens> = {}): StoredTokens => ({
  refreshToken: "refresh-1",
  channel: "Test channel",
  clientId: client.clientId,
  ...overrides,
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("YoutubeSession token refresh", () => {
  it("marks the sign-in expired on invalid_grant and keeps the refresh token", async () => {
    const store = memoryStore(signedIn());
    stubGoogle(() => json(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." }));
    const session = new YoutubeSession(store, () => client);

    await expect(session.token()).rejects.toBeInstanceOf(SignInExpiredError);
    await expect(session.token()).rejects.toThrow(SIGN_IN_EXPIRED);
    expect(store.read()).toMatchObject({ refreshToken: "refresh-1", expired: true });
    expect(session.status()).toMatchObject({ connected: false, expired: true });
  });

  it("does not mark the sign-in expired on a network failure", async () => {
    const store = memoryStore(signedIn());
    stubGoogle(() => Promise.reject(new TypeError("fetch failed")));
    const session = new YoutubeSession(store, () => client);

    await expect(session.token()).rejects.toThrow("fetch failed");
    expect(store.read()?.expired).toBeUndefined();
  });

  it("does not mark the sign-in expired on an HTTP 500", async () => {
    const store = memoryStore(signedIn());
    stubGoogle(() => json(500, { error: "server_error" }));
    const session = new YoutubeSession(store, () => client);

    const failed = session.token();
    await expect(failed).rejects.toThrow("Google sign-in failed");
    await expect(failed).rejects.not.toBeInstanceOf(SignInExpiredError);
    expect(store.read()?.expired).toBeUndefined();
  });

  it("keeps a reconnect made during a successful refresh", async () => {
    const store = memoryStore(signedIn());
    let answer!: (res: Response) => void;
    stubGoogle(() => new Promise<Response>((resolve) => (answer = resolve)));
    const session = new YoutubeSession(store, () => client);

    const pending = session.token();
    store.setJson("google_tokens", signedIn({ refreshToken: "refresh-2" }));
    answer(json(200, { access_token: "access-1", expires_in: 3600 }));
    await pending;

    expect(store.read()).toMatchObject({ refreshToken: "refresh-2" });
    expect(store.read()?.accessToken).toBeUndefined();
  });

  it("keeps a reconnect made during a refresh that fails with invalid_grant", async () => {
    const store = memoryStore(signedIn());
    let answer!: (res: Response) => void;
    stubGoogle(() => new Promise<Response>((resolve) => (answer = resolve)));
    const session = new YoutubeSession(store, () => client);

    const pending = session.token();
    store.setJson("google_tokens", signedIn({ refreshToken: "refresh-2" }));
    answer(json(400, { error: "invalid_grant" }));
    await expect(pending).rejects.toBeInstanceOf(SignInExpiredError);

    expect(store.read()).toEqual(signedIn({ refreshToken: "refresh-2" }));
  });

  it("treats a sign-in made with another client as not connected", () => {
    const store = memoryStore(signedIn({ clientId: "other-client" }));
    const session = new YoutubeSession(store, () => client);

    expect(session.tokens()).toBeNull();
    expect(session.status()).toMatchObject({ connected: false, expired: false, channel: null });
  });

  it("still uses a sign-in that has no client id on file", async () => {
    const store = memoryStore({ refreshToken: "refresh-1", channel: "Test channel" });
    stubGoogle(() => json(200, { access_token: "access-1", expires_in: 3600 }));
    const session = new YoutubeSession(store, () => client);

    expect(session.status()).toMatchObject({ connected: true, expired: false });
    await expect(session.token()).resolves.toBe("access-1");
  });

  it("reports a sign-in whose refresh token has already ended, without calling Google", async () => {
    const store = memoryStore(signedIn({ refreshExpiresAt: Date.now() - 1000 }));
    const fetchMock = stubGoogle(() => json(200, { access_token: "access-1", expires_in: 3600 }));
    const session = new YoutubeSession(store, () => client);

    expect(session.status()).toMatchObject({ connected: false, expired: true });
    await expect(session.token()).rejects.toBeInstanceOf(SignInExpiredError);
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith(TOKEN_URL))).toBe(false);
  });

  it("check never rejects", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const failing = new YoutubeSession(memoryStore(signedIn()), () => client);
    stubGoogle(() => Promise.reject(new TypeError("fetch failed")));
    await expect(failing.check()).resolves.toBeUndefined();

    const broken = {
      getJson: () => {
        throw new Error("unreadable");
      },
      setJson: () => undefined,
    };
    await expect(new YoutubeSession(broken, () => client).check()).resolves.toBeUndefined();
  });
});

describe("connectTokens", () => {
  it("stores the client id and the refresh-token end only when Google sends it", async () => {
    stubGoogle(() =>
      json(200, { access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600, refresh_token_expires_in: 604800 }),
    );
    const withEnd = await connectTokens(client, "https://example.test", "code-1");
    expect(withEnd.clientId).toBe(client.clientId);
    expect(withEnd.refreshExpiresAt).toBeGreaterThan(Date.now() + 604000 * 1000);

    stubGoogle(() => json(200, { access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600 }));
    const withoutEnd = await connectTokens(client, "https://example.test", "code-1");
    expect(withoutEnd.clientId).toBe(client.clientId);
    expect("refreshExpiresAt" in withoutEnd).toBe(false);
  });

  it("asks for uploading and for reading the channel, and explains a permission left unticked", async () => {
    const asked = new URL(consentUrl(client, "https://example.test", "state")).searchParams.get("scope")!;
    expect(asked.split(" ").map((scope) => scope.split("/").pop())).toEqual(["youtube.upload", "youtube.readonly"]);

    const answer = (scope: string) => () => json(200, { access_token: "access-1", refresh_token: "refresh-1", scope });
    stubGoogle(answer(asked.split(" ").reverse().join(" ")));
    expect((await connectTokens(client, "https://example.test", "code-1")).channel).toBe("Test channel");
    stubGoogle(answer(asked.split(" ")[0]!));
    await expect(connectTokens(client, "https://example.test", "code-1")).rejects.toThrow("tick both YouTube boxes");
  });
});
