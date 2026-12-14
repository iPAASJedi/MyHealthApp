import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

/** Gives every request a server-generated id. A client-supplied id is ignored. */
export function requestId(): RequestHandler {
  return (_req, res, next) => {
    const id = randomUUID();
    res.locals.requestId = id;
    res.setHeader("X-Request-Id", id);
    next();
  };
}
