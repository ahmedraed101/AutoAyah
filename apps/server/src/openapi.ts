import { zodToJsonSchema } from "zod-to-json-schema";
import { JobSchema, VideoConfigSchema } from "@autoayah/core";

export const videoConfigJsonSchema = zodToJsonSchema(VideoConfigSchema, { target: "openApi3", $refStrategy: "none" });
const jobJsonSchema = zodToJsonSchema(JobSchema, { target: "openApi3", $refStrategy: "none" });

const idParam = [{ name: "id", in: "path", required: true, schema: { type: "string" } }];
const configBody = { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/VideoConfig" } } } };
const jobResponse = { "200": { description: "Job", content: { "application/json": { schema: { $ref: "#/components/schemas/Job" } } } } };

export function openApiSpec(publicUrl: string) {
  return {
    openapi: "3.0.3",
    info: {
      title: "AutoAyah API",
      version: "0.2.0",
      description:
        "Generate Quran videos. Quran text is always fetched by surah/ayah reference. Typical flow: GET /api/surahs, POST /api/preview, POST /api/jobs, then GET /api/jobs/{id} until status is done and download outputUrl.",
    },
    servers: [{ url: publicUrl }],
    paths: {
      "/api/health": { get: { summary: "Health", responses: { "200": { description: "OK" } } } },
      "/api/config": { get: { summary: "App config and capabilities", responses: { "200": { description: "Config" } } } },
      "/api/surahs": { get: { summary: "List surahs", responses: { "200": { description: "Surahs" } } } },
      "/api/reciters": { get: { summary: "List reciters", responses: { "200": { description: "Reciters" } } } },
      "/api/divisions": {
        get: { summary: "Juz, hizb, rub', page and manzil boundaries", responses: { "200": { description: "Divisions by kind" } } },
      },
      "/api/tafsirs": { get: { summary: "List tafsirs", responses: { "200": { description: "Tafsirs" } } } },
      "/api/translations": { get: { summary: "List translations", responses: { "200": { description: "Translations" } } } },
      "/api/preview": {
        post: {
          summary: "Dry-run: resolved slides, duration and warnings without rendering",
          parameters: [
            {
              name: "draft",
              in: "query",
              required: false,
              description: "1 = text only: no recitation audio or word timings, durations are estimates",
              schema: { type: "string", enum: ["1"] },
            },
          ],
          requestBody: configBody,
          responses: { "200": { description: "Composition props" } },
        },
      },
      "/api/jobs": {
        get: {
          summary: "List render jobs, newest first",
          parameters: [
            {
              name: "limit",
              in: "query",
              required: false,
              description: "How many jobs to return at most. Defaults to 50 (or every matching job when a status is given).",
              schema: { type: "integer", minimum: 1, maximum: 5000 },
            },
            {
              name: "status",
              in: "query",
              required: false,
              description: "Only jobs in this status. active means queued or rendering: a small answer for following progress.",
              schema: { type: "string", enum: ["queued", "rendering", "done", "failed", "cancelled", "active"] },
            },
          ],
          responses: { "200": { description: "Jobs" } },
        },
        post: { summary: "Enqueue a render (identical finished renders are reused)", requestBody: configBody, responses: jobResponse },
      },
      "/api/jobs/{id}": {
        get: { summary: "Get job", parameters: idParam, responses: jobResponse },
        delete: { summary: "Delete job and its files", parameters: idParam, responses: { "200": { description: "Deleted" } } },
      },
      "/api/jobs/{id}/cancel": { post: { summary: "Cancel job", parameters: idParam, responses: jobResponse } },
      "/api/jobs/{id}/retry": { post: { summary: "Retry failed or cancelled job", parameters: idParam, responses: jobResponse } },
      "/api/jobs/{id}/events": { get: { summary: "SSE job progress", parameters: idParam, responses: { "200": { description: "text/event-stream of Job" } } } },
      "/api/jobs/{id}/thumbnail": {
        get: {
          summary: "Full-size JPEG of a finished MP4 or WebM at ?at= seconds (the first ayah by default); ?download= saves it under that name",
          parameters: [
            ...idParam,
            { name: "at", in: "query", required: false, schema: { type: "number" } },
            { name: "download", in: "query", required: false, schema: { type: "string" } },
          ],
          responses: { "200": { description: "image/jpeg" }, "404": { description: "Job is not a finished video" }, "500": { description: "The frame could not be made" } },
        },
      },
      "/api/media/search": {
        post: {
          summary: "Search stock media with people filtered out",
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    query: { type: "string" },
                    kind: { type: "string", enum: ["image", "video"] },
                    page: { type: "integer", minimum: 1, maximum: 50, default: 1 },
                    portrait: { type: "boolean", default: false, description: "Ask providers for portrait (vertical) results" },
                    keys: { type: "object" },
                  },
                },
              },
            },
          },
          responses: { "200": { description: "{ results, unchecked, page, hasMore, detector }" } },
        },
      },
      "/api/media/library": {
        get: {
          summary: "Background media found so far (people-free, previews cached once)",
          parameters: [{ name: "kind", in: "query", schema: { type: "string", enum: ["image", "video"] } }],
          responses: { "200": { description: "{ results, detector }" } },
        },
      },
      "/api/media/keep": {
        post: {
          summary: "Save a chosen stock background's full-size file to the server cache (renders use it)",
          requestBody: {
            content: {
              "application/json": {
                schema: { type: "object", required: ["type", "media"], properties: { type: { type: "string", enum: ["image", "video"] }, media: { type: "object" } } },
              },
            },
          },
          responses: { "200": { description: "{ url } — local /media/backgrounds/… URL" } },
        },
      },
      "/api/media/saved": {
        get: {
          summary: "Favourite and recently used backgrounds of one kind (self-hosted; empty in hosted mode)",
          parameters: [{ name: "kind", in: "query", schema: { type: "string", enum: ["image", "video"] } }],
          responses: { "200": { description: "{ favourites, recent } — SavedItem lists" } },
        },
      },
      "/api/media/used": {
        post: {
          summary: "Record that a background was picked, added to a video (self-hosted)",
          requestBody: {
            content: {
              "application/json": {
                schema: { type: "object", required: ["type", "media"], properties: { type: { type: "string", enum: ["image", "video"] }, media: { type: "object" } } },
              },
            },
          },
          responses: { "200": { description: "{ ok }" } },
        },
      },
      "/api/media/favourite": {
        post: {
          summary: "Favourite or unfavourite a background, keeping its trim (self-hosted)",
          requestBody: {
            content: {
              "application/json": {
                schema: { type: "object", required: ["type", "media", "on"], properties: { type: { type: "string", enum: ["image", "video"] }, media: { type: "object" }, on: { type: "boolean" } } },
              },
            },
          },
          responses: { "200": { description: "{ ok }" } },
        },
      },
      "/api/media/more": {
        post: {
          summary: "Fetch new backgrounds into the library using rotating scenery keywords; never repeats a provider request",
          requestBody: {
            content: {
              "application/json": {
                schema: { type: "object", properties: { kind: { type: "string", enum: ["image", "video"] }, keys: { type: "object" } } },
              },
            },
          },
          responses: { "200": { description: "{ added, unchecked, limited, exhausted, detector }" } },
        },
      },
      "/api/series": {
        get: { summary: "List automation series", responses: { "200": { description: "Series" } } },
        post: { summary: "Create a series from a settings template", responses: { "200": { description: "Series" } } },
      },
      "/api/series/{id}": {
        get: { summary: "Get a series", parameters: idParam, responses: { "200": { description: "Series" } } },
        put: { summary: "Update a series", parameters: idParam, responses: { "200": { description: "Series" } } },
        delete: { summary: "Delete a series (its videos stay)", parameters: idParam, responses: { "200": { description: "Deleted" } } },
      },
      "/api/series/{id}/units": {
        get: { summary: "Every unit in a series with its render status and upload ticks", parameters: idParam, responses: { "200": { description: "{ units }" } } },
      },
      "/api/series/{id}/run": {
        post: {
          summary: "Queue one video per selected unit (all, range, keys, or the next N not done)",
          parameters: idParam,
          responses: { "200": { description: "{ queued, skipped, error? }" } },
        },
      },
      "/api/series/{id}/stop": {
        post: {
          summary: "Cancel a series' queued jobs; the video rendering now finishes on its own",
          parameters: idParam,
          responses: { "200": { description: "{ cancelled }" } },
        },
      },
      "/api/uploads": {
        put: { summary: "Mark a finished video as uploaded to a platform, with an optional link", responses: { "200": { description: "Upload" } } },
      },
      "/api/uploads/{jobId}/{platform}": {
        delete: { summary: "Clear an upload tick", responses: { "200": { description: "Cleared" } } },
      },
      "/api/published": {
        get: { summary: "Hand-made finished renders (not part of a series) with their upload ticks", responses: { "200": { description: "{ items }" } } },
      },
      "/api/youtube/connect": {
        get: { summary: "Start the Google sign-in for YouTube publishing (redirects to Google)", responses: { "302": { description: "Google consent screen" } } },
      },
      "/api/youtube/callback": {
        get: { summary: "Finish the Google sign-in; stores the refresh token (Google redirects a browser here)", responses: { "302": { description: "Back to /settings" } } },
      },
      "/api/youtube/token": {
        delete: { summary: "Disconnect the YouTube account", responses: { "200": { description: "{ ok }" } } },
      },
      "/api/youtube/upload": {
        post: {
          summary:
            "Upload a finished MP4 render to the connected channel, set its thumbnail from the frame showing the first ayah, and record the youtube upload tick",
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["jobId", "title"],
                  properties: {
                    jobId: { type: "string" },
                    title: { type: "string" },
                    description: { type: "string" },
                    tags: { type: "array", items: { type: "string" } },
                    privacyStatus: { type: "string", enum: ["private", "unlisted", "public"] },
                    thumbnailAt: { type: "number", description: "Second the thumbnail frame is taken from; defaults to the first ayah" },
                  },
                },
              },
            },
          },
          responses: {
            "202": {
              description:
                "Starts the upload and answers at once with { started } — follow /api/youtube/progress for the watch link, the thumbnail outcome (thumbnail false + thumbnailError) or the error",
            },
          },
        },
      },
      "/api/youtube/thumbnail/{jobId}/time": {
        get: {
          summary: "The second the publish sheet starts its thumbnail on (the first ayah) and the video's length",
          parameters: [{ name: "jobId", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "{ at, duration }" } },
        },
      },
      "/api/youtube/thumbnail/{jobId}": {
        get: {
          summary: "The exact JPEG the upload would send as the thumbnail, at ?at= seconds (the first ayah by default)",
          parameters: [
            { name: "jobId", in: "path", required: true, schema: { type: "string" } },
            { name: "at", in: "query", required: false, schema: { type: "number" } },
          ],
          responses: { "200": { description: "image/jpeg" } },
        },
      },
      "/api/youtube/thumbnail": {
        post: {
          summary: "Re-apply the thumbnail of a video already on the channel, without uploading it again",
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["jobId"],
                  properties: {
                    jobId: { type: "string" },
                    at: { type: "number", description: "Second the frame is taken from; defaults to the first ayah" },
                  },
                },
              },
            },
          },
          responses: { "200": { description: "{ ok, videoId, at } or the reason YouTube refused it" } },
        },
      },
      "/api/youtube/progress": {
        get: { summary: "Upload progress per job for the browser: progress, done, watch link or error", responses: { "200": { description: "{ uploads: { [jobId]: { progress, done, url?, error? } } }" } } },
      },
      "/api/youtube/quota": {
        get: {
          summary:
            "What this app has spent of today's YouTube quota (10,000 units; 1,600 per upload), with the next Pacific-midnight reset and the last channel refusal",
          responses: {
            "200": {
              description:
                "{ enabled, todayUnits, todayUploads, uploadsLeft, last24hUploads, resetsAt, limitHitAt? } — self-tracked from this server, so uploads made elsewhere are not counted",
            },
          },
        },
      },
      "/api/storage": {
        get: {
          summary: "Counts and disk sizes of finished renders, saved projects, presets, series and the content cache",
          responses: { "200": { description: "{ renders, renderBytes, projects, presets, series, cacheEntries, cacheBytes }" } },
        },
      },
      "/api/jobs/clear": {
        post: { summary: "Delete every finished render job and its output files (queued/rendering/failed stay)", responses: { "200": { description: "{ removed }" } } },
      },
      "/api/projects": {
        get: { summary: "List saved projects, most recently changed first", responses: { "200": { description: "Projects" } } },
        post: {
          summary: "Create a project; with an id, update that project instead (404 when it does not exist). An omitted title is kept",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["config"],
                  properties: {
                    id: { type: "string" },
                    title: { type: "string", nullable: true },
                    config: { $ref: "#/components/schemas/VideoConfig" },
                  },
                },
              },
            },
          },
          responses: { "200": { description: "Project" }, "404": { description: "Not found" } },
        },
      },
      "/api/projects/clear": {
        post: { summary: "Delete every saved project", responses: { "200": { description: "{ removed }" } } },
      },
      "/api/projects/{id}": {
        parameters: idParam,
        put: { summary: "Store a project exactly as given (Undo); the body id must match the path", responses: { "200": { description: "Project" } } },
        patch: { summary: "Rename a project; title null clears it", responses: { "200": { description: "Project" }, "404": { description: "Not found" } } },
        delete: { summary: "Delete a saved project", responses: { "200": { description: "{ ok }" } } },
      },
      "/api/presets": {
        get: { summary: "List presets (name, isDefault, settings without ayat)", responses: { "200": { description: "Presets" } } },
        post: { summary: "Create a preset from settings; isDefault clears the other default", responses: { "200": { description: "Preset" } } },
      },
      "/api/presets/{id}": {
        parameters: idParam,
        put: { summary: "Store a preset exactly as given; the body id must match the path", responses: { "200": { description: "Preset" } } },
        delete: { summary: "Delete a preset", responses: { "200": { description: "{ ok }" } } },
      },
      "/api/presets/clear": {
        post: { summary: "Delete every preset, unreadable ones included", responses: { "200": { description: "{ removed }" } } },
      },
      "/api/series/clear": {
        post: { summary: "Delete every series definition; the videos stay", responses: { "200": { description: "{ removed }" } } },
      },
      "/api/library/clear": {
        post: { summary: "Empty the content cache; QUL imports stay", responses: { "200": { description: "{ removed, importsKept }" } } },
      },
      "/mcp": { post: { summary: "Model Context Protocol endpoint (JSON-RPC 2.0, streamable HTTP, stateless)", responses: { "200": { description: "JSON-RPC response" } } } },
    },
    components: { schemas: { VideoConfig: videoConfigJsonSchema, Job: jobJsonSchema } },
  };
}
