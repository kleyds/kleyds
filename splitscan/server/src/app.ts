import path from "node:path";
import cors from "cors";
import express from "express";
import { env } from "./env";
import { requireAuth } from "./middleware/auth";
import { errorHandler } from "./middleware/error";
import { authRouter } from "./routes/auth";
import { balancesRouter } from "./routes/balances";
import { eventsRouter } from "./routes/events";
import { peopleRouter } from "./routes/people";
import { receiptsRouter } from "./routes/receipts";

/** Build the Express app (exported separately from index.ts for testability). */
export function createApp() {
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: "1mb" }));

  // Stored receipt images, e.g. GET /uploads/<uuid>.jpg
  app.use("/uploads", express.static(path.resolve(env.uploadDir)));

  app.get("/health", (_req, res) => res.json({ ok: true }));

  // Auth is the only unauthenticated group; everything else requires a token
  // and is scoped to the authenticated user.
  app.use("/api/auth", authRouter);
  app.use("/api/people", requireAuth, peopleRouter);
  app.use("/api/events", requireAuth, eventsRouter);
  app.use("/api/receipts", requireAuth, receiptsRouter);
  app.use("/api/balances", requireAuth, balancesRouter);

  app.use(errorHandler);
  return app;
}
