import { randomBytes } from "node:crypto";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const YOUTUBE_API = "https://www.googleapis.com/youtube/v3";
const YOUTUBE_UPLOAD = "https://www.googleapis.com/upload/youtube/v3/videos";
/** The thumbnail endpoint is its own upload URI — it does not hang off the videos one. */
const YOUTUBE_THUMBNAILS = "https://www.googleapis.com/upload/youtube/v3/thumbnails/set";

/** Uploading, plus reading the channel's name: the upload scope alone can't look up the channel. */
const SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"];

export type GoogleClient = { clientId: string; clientSecret: string };

/** What sits in the store's `google_tokens` secret: the refresh token Google gave at connect time. */
export type StoredTokens = {
  refreshToken?: string;
  accessToken?: string;
  /** Epoch ms when the access token expires. */
  expiresAt?: number;
  /** Channel title, for the "Connected as" label. */
  channel?: string;
  /** Client the sign-in belongs to; a sign-in made with another client does not count. */
  clientId?: string;
  /** Epoch ms when Google ends the refresh token, only when Google says it does. */
  refreshExpiresAt?: number;
  /** Set once Google refused the refresh token. */
  expired?: boolean;
};

export const SIGN_IN_EXPIRED = "The YouTube sign-in has expired — connect YouTube again in Settings";

/** Google refused the refresh token: the user has to connect again. */
export class SignInExpiredError extends Error {}

export const redirectUri = (publicUrl: string) => `${publicUrl.replace(/\/$/, "")}/api/youtube/callback`;

/** Ties the callback to the browser that started the connect; lives ten minutes in memory. */
export const newState = () => randomBytes(16).toString("hex");

/** Google's consent screen for this app's client, asking to upload videos and see the channel. */
export function consentUrl(client: GoogleClient, publicUrl: string, state: string): string {
  const params = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirectUri(publicUrl),
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline",
    // select_account reopens the account/channel chooser on every connect, so an account with several channels
    // picks the one to publish to instead of Google quietly reusing the last choice.
    prompt: "select_account consent",
    state,
  });
  return `${GOOGLE_AUTH_URL}?${params}`;
}

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  expires_in?: number;
  /** Space-separated; the consent screen lets people leave some unticked. */
  scope?: string;
  error?: string;
  error_description?: string;
};

async function postTokens(body: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(30_000),
  });
  const data = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok) {
    if (data.error === "invalid_grant" && body.grant_type === "refresh_token") throw new SignInExpiredError(SIGN_IN_EXPIRED);
    throw new Error(`Google sign-in failed: ${data.error_description ?? data.error ?? `HTTP ${res.status}`}`);
  }
  return data;
}

const expiry = (seconds?: number) => Date.now() + (seconds ?? 3600) * 1000;

/** First-time connect: exchange the consent code for tokens, and remember which channel they upload to. */
export async function connectTokens(client: GoogleClient, publicUrl: string, code: string): Promise<StoredTokens> {
  const data = await postTokens({
    code,
    client_id: client.clientId,
    client_secret: client.clientSecret,
    redirect_uri: redirectUri(publicUrl),
    grant_type: "authorization_code",
  });
  if (!data.access_token) throw new Error("Google returned no access token");
  const granted = data.scope?.split(" ");
  if (granted && !SCOPES.every((scope) => granted.includes(scope))) {
    throw new Error("Google didn't grant every permission — connect again and tick both YouTube boxes");
  }
  // Half-connected tokens are worse than a failed connect: the upload would 403 later with no hint why.
  const channel = await channelOf(data.access_token);
  if (!channel) throw new Error("That Google account has no YouTube channel — connect again and pick a channel");
  const refreshSeconds = data.refresh_token_expires_in;
  return {
    refreshToken: data.refresh_token,
    accessToken: data.access_token,
    expiresAt: expiry(data.expires_in),
    channel,
    clientId: client.clientId,
    ...(typeof refreshSeconds === "number" && refreshSeconds > 0 ? { refreshExpiresAt: Date.now() + refreshSeconds * 1000 } : {}),
  };
}

/** A valid access token; the stored one is refreshed (and written back) when it has run out. */
export async function accessToken(
  client: GoogleClient,
  stored: StoredTokens,
): Promise<{ token: string; stored: StoredTokens }> {
  if (stored.accessToken && (stored.expiresAt ?? 0) > Date.now() + 60_000) return { token: stored.accessToken, stored };
  if (!stored.refreshToken) throw new Error("YouTube is not connected: no refresh token on file");
  const data = await postTokens({
    client_id: client.clientId,
    client_secret: client.clientSecret,
    refresh_token: stored.refreshToken,
    grant_type: "refresh_token",
  });
  if (!data.access_token) throw new Error("Google returned no access token");
  // Renamed channels stay current: the title is re-read whenever the access token is refreshed. A failed
  // lookup only keeps the last known title — an upload should not die over the label.
  const channel = await channelOf(data.access_token).catch(() => stored.channel);
  const next: StoredTokens = { ...stored, accessToken: data.access_token, expiresAt: expiry(data.expires_in), channel };
  return { token: data.access_token, stored: next };
}

/** The channel the token uploads to. */
export async function channelOf(token: string): Promise<string> {
  const res = await fetch(`${YOUTUBE_API}/channels?part=snippet&mine=true`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(await apiError("YouTube channel lookup", res));
  const data = (await res.json()) as { items?: { snippet?: { title?: string } }[] };
  return data.items?.[0]?.snippet?.title ?? "";
}

export type UploadMeta = {
  title: string;
  description?: string;
  tags?: string[];
  privacyStatus: "private" | "unlisted" | "public";
};

/** Big enough to keep request overhead low, small enough that one stalled socket does not cost a whole video. */
const CHUNK_BYTES = 4 * 1024 * 1024;
/** A chunk that has said nothing for this long is a dead socket. Google can be asked where it got to. */
const CHUNK_TIMEOUT_MS = 3 * 60_000;
/** A long upload over a home line may lose its socket a few times; each one resumes where Google stopped. */
const MAX_STALLS = 10;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Asks a resumable session how many bytes it holds. `308` answers with a Range header; `200`/`201` means
 * the video finished while the socket was down, and the body is the video resource.
 */
async function sessionState(location: string, total: number): Promise<{ at: number; video?: { id?: string } }> {
  const res = await fetch(location, {
    method: "PUT",
    headers: { "Content-Length": "0", "Content-Range": `bytes */${total}` },
    signal: AbortSignal.timeout(60_000),
  });
  if (res.status === 200 || res.status === 201) {
    return { at: total, video: (await res.json().catch(() => ({}))) as { id?: string } };
  }
  if (res.status !== 308) throw new Error(await apiError("YouTube upload", res));
  const last = Number(/bytes=0-(\d+)/.exec(res.headers.get("range") ?? "")?.[1]);
  return { at: Number.isFinite(last) ? last + 1 : 0 };
}

/** The session probe is the only way back from a dropped connection; give a flaky line time to return. */
async function resumePoint(location: string, total: number) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await sessionState(location, total);
    } catch (e) {
      if (attempt >= 4) throw e;
      await wait(5_000 * (attempt + 1));
    }
  }
}

/**
 * Resumable upload: open a session with the video's metadata, then send the file in chunks. Google answers
 * each chunk with the bytes it has committed, which is the upload's real progress. A chunk that dies is not
 * a failed upload — the session still holds everything Google acknowledged, so the next request resumes there.
 */
export async function uploadVideo(
  token: string,
  file: Buffer,
  meta: UploadMeta,
  onProgress?: (fraction: number) => void,
): Promise<{ id: string; url: string }> {
  const init = await fetch(`${YOUTUBE_UPLOAD}?uploadType=resumable&part=snippet,status`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "X-Upload-Content-Type": "video/mp4",
      "X-Upload-Content-Length": String(file.length),
    },
    body: JSON.stringify({
      snippet: {
        title: meta.title,
        description: meta.description ?? "",
        tags: meta.tags?.length ? meta.tags : undefined,
        categoryId: "27",
      },
      status: { privacyStatus: meta.privacyStatus, selfDeclaredMadeForKids: false },
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!init.ok) throw new Error(await apiError("YouTube upload", init));
  const location = init.headers.get("location");
  if (!location) throw new Error("YouTube returned no upload session");
  onProgress?.(0);

  const chunk = CHUNK_BYTES;
  let start = 0;
  let stalls = 0;
  while (start < file.length) {
    const end = Math.min(start + chunk, file.length) - 1;
    let res: Response;
    try {
      res = await fetch(location, {
        method: "PUT",
        headers: { "Content-Type": "video/mp4", "Content-Range": `bytes ${start}-${end}/${file.length}` },
        body: file.subarray(start, end + 1),
        signal: AbortSignal.timeout(CHUNK_TIMEOUT_MS),
      });
    } catch (e) {
      if (stalls++ >= MAX_STALLS) {
        const why = (e as Error).name === "TimeoutError" ? "the connection to Google stopped responding" : (e as Error).message;
        throw new Error(`YouTube upload stopped at ${Math.round((start / file.length) * 100)}% (${why}); nothing was published`);
      }
      const state = await resumePoint(location, file.length);
      if (state.video?.id) {
        onProgress?.(1);
        return { id: state.video.id, url: `https://youtu.be/${state.video.id}` };
      }
      if (state.at > start) stalls = 0;
      start = Math.max(start, state.at);
      onProgress?.(start / file.length);
      continue;
    }
    // 308 = "keep going"; 200/201 carries the finished video.
    if (res.status === 200 || res.status === 201) {
      const video = (await res.json().catch(() => ({}))) as { id?: string };
      if (!video.id) throw new Error("YouTube returned no video id");
      onProgress?.(1);
      return { id: video.id, url: `https://youtu.be/${video.id}` };
    }
    if (res.status === 308) {
      // "Range: bytes=0-N" is how much of the file YouTube has safely stored so far.
      const stored = Number(/bytes=0-(\d+)/.exec(res.headers.get("range") ?? "")?.[1] ?? end);
      onProgress?.((stored + 1) / file.length);
      start = stored + 1;
      stalls = 0;
      continue;
    }
    throw new Error(await apiError("YouTube upload", res));
  }
  throw new Error("The render file is empty");
}

/**
 * Sets the video's thumbnail image. A channel YouTube has not verified for custom thumbnails refuses this;
 * the refusal is reported, not thrown — the video is already up and stays up.
 *
 * `thumbnails/set` is a media-upload method: it lives under `/upload/youtube/v3/thumbnails/set`, not under
 * the videos upload URI, and it wants `uploadType=media` with the JPEG as the raw body.
 */
export async function setThumbnail(token: string, videoId: string, image: Buffer): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch(`${YOUTUBE_THUMBNAILS}?videoId=${encodeURIComponent(videoId)}&uploadType=media`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "image/jpeg" },
    body: new Uint8Array(image),
    signal: AbortSignal.timeout(30_000),
  });
  // Google's own words are the only way to tell "not verified" from "bad image" from "quota".
  if (!res.ok) return { ok: false, error: await apiError("YouTube thumbnail", res) };
  return { ok: true };
}

async function apiError(what: string, res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    const data = JSON.parse(text) as { error?: { message?: string; errors?: { reason?: string }[] } };
    const reason = data.error?.errors?.[0]?.reason;
    return `${what} failed: ${reason ? `${reason} — ` : ""}${data.error?.message ?? `HTTP ${res.status}`}`;
  } catch {
    return `${what} failed: HTTP ${res.status}`;
  }
}
