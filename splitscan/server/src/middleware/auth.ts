import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../env";
import { HttpError } from "./error";

/** What we put inside the access token. */
export interface AccessTokenPayload {
  sub: string; // user id
  type: "access";
}

// Make `req.userId` a real typed property on every request.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId: string;
    }
  }
}

/**
 * Auth gate for all /api data routes. Verifies the Bearer access token and
 * attaches `req.userId`, which every query below MUST filter on — a user can
 * only ever see their own people/events/receipts.
 */
export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return next(new HttpError(401, "Missing access token"));
  }
  try {
    const payload = jwt.verify(header.slice("Bearer ".length), env.jwtAccessSecret) as
      | AccessTokenPayload
      | string;
    if (typeof payload === "string" || payload.type !== "access") {
      return next(new HttpError(401, "Invalid access token"));
    }
    req.userId = payload.sub;
    return next();
  } catch {
    return next(new HttpError(401, "Invalid or expired access token"));
  }
}
