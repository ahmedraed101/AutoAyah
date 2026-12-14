import type express from "express";
import { ZodError } from "zod";

export function errorMessage(e: unknown): string {
  if (e instanceof ZodError) return e.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
  return (e as Error).message ?? String(e);
}

export const handle =
  (fn: (req: express.Request, res: express.Response) => Promise<unknown>) =>
  (req: express.Request, res: express.Response) =>
    fn(req, res).catch((e: unknown) => {
      console.error(req.method, req.url, e);
      if (!res.headersSent) res.status(400).json({ error: errorMessage(e) });
    });

export const notFound = (res: express.Response) => void res.status(404).json({ error: "not found" });
