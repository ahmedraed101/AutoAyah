import { describe, expect, it } from "vitest";
import { callbackUrl, parseGoogleClient } from "./googleClient";

const web = {
  client_id: "123-abc.apps.googleusercontent.com",
  client_secret: "test-secret",
  redirect_uris: ["https://app.example.test/api/youtube/callback"],
};
const file = (client: unknown) => JSON.stringify({ web: client });

describe("parseGoogleClient", () => {
  it("reads a web client file", () => {
    expect(parseGoogleClient(file(web))).toEqual({
      clientId: "123-abc.apps.googleusercontent.com",
      clientSecret: "test-secret",
      redirectUris: ["https://app.example.test/api/youtube/callback"],
    });
  });

  it("trims the values", () => {
    const parsed = parseGoogleClient(file({ ...web, client_id: `  ${web.client_id} `, client_secret: " test-secret " }));
    expect(parsed?.clientId).toBe(web.client_id);
    expect(parsed?.clientSecret).toBe("test-secret");
  });

  it("rejects a desktop (installed) client", () => {
    expect(parseGoogleClient(JSON.stringify({ installed: web }))).toBeNull();
  });

  it("rejects invalid JSON without throwing", () => {
    expect(parseGoogleClient("{not json")).toBeNull();
  });

  it("rejects null and arrays", () => {
    expect(parseGoogleClient("null")).toBeNull();
    expect(parseGoogleClient("[]")).toBeNull();
    expect(parseGoogleClient(JSON.stringify({ web: [] }))).toBeNull();
  });

  it("rejects a missing or empty secret", () => {
    expect(parseGoogleClient(file({ ...web, client_secret: undefined }))).toBeNull();
    expect(parseGoogleClient(file({ ...web, client_secret: "   " }))).toBeNull();
  });

  it("rejects a client id without the Google suffix", () => {
    expect(parseGoogleClient(file({ ...web, client_id: "123-abc.example.com" }))).toBeNull();
  });

  it("returns no redirect URIs when the file has none, and keeps only strings", () => {
    expect(parseGoogleClient(file({ ...web, redirect_uris: undefined }))?.redirectUris).toEqual([]);
    expect(parseGoogleClient(file({ ...web, redirect_uris: ["https://a.test/cb", 4] }))?.redirectUris).toEqual(["https://a.test/cb"]);
  });
});

describe("callbackUrl", () => {
  it("appends the callback path", () => {
    expect(callbackUrl("https://app.example.test")).toBe("https://app.example.test/api/youtube/callback");
  });

  it("drops one trailing slash", () => {
    expect(callbackUrl("https://app.example.test/")).toBe("https://app.example.test/api/youtube/callback");
  });
});
