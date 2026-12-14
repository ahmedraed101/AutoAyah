export type GoogleClientFile = { clientId: string; clientSecret: string; redirectUris: string[] };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads the OAuth client file downloaded from Google Cloud. Null when it is something else. */
export function parseGoogleClient(text: string): GoogleClientFile | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  // A desktop ("installed") client cannot use this app's web callback, so only a "web" object counts.
  if (!isObject(data) || !isObject(data.web)) return null;
  const { client_id: id, client_secret: secret, redirect_uris: uris } = data.web;
  const clientId = typeof id === "string" ? id.trim() : "";
  const clientSecret = typeof secret === "string" ? secret.trim() : "";
  if (!clientId.endsWith(".apps.googleusercontent.com") || !clientSecret) return null;
  const redirectUris = Array.isArray(uris) ? uris.filter((uri): uri is string => typeof uri === "string").map((uri) => uri.trim()) : [];
  return { clientId, clientSecret, redirectUris };
}

export const callbackUrl = (publicUrl: string) => `${publicUrl.replace(/\/$/, "")}/api/youtube/callback`;
