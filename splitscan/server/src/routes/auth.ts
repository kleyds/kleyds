/**
 * Auth: email + password for the single owner account.
 *
 * - Access token: short-lived JWT, sent as `Authorization: Bearer ...`.
 * - Refresh token: opaque random string. We store only its SHA-256 hash, and
 *   rotate it on every refresh, so logout/refresh genuinely revoke sessions.
 */
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { Router } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "../env";
import { prisma } from "../lib/prisma";
import { asyncHandler, HttpError } from "../middleware/error";

export const authRouter = Router();

const credentialsSchema = z.object({
  email: z.string().email().transform((e) => e.toLowerCase().trim()),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

const refreshSchema = z.object({ refreshToken: z.string().min(1) });

function signAccessToken(userId: string): string {
  return jwt.sign({ sub: userId, type: "access" }, env.jwtAccessSecret, {
    expiresIn: env.accessTokenTtl,
  } as jwt.SignOptions);
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Create + persist a fresh refresh token for this user. */
async function issueRefreshToken(userId: string): Promise<string> {
  const token = randomBytes(48).toString("hex");
  await prisma.refreshToken.create({
    data: {
      userId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + env.refreshTokenTtlDays * 24 * 60 * 60 * 1000),
    },
  });
  return token;
}

async function tokenPair(userId: string) {
  return {
    accessToken: signAccessToken(userId),
    refreshToken: await issueRefreshToken(userId),
  };
}

authRouter.post(
  "/register",
  asyncHandler(async (req, res) => {
    const { email, password } = credentialsSchema.parse(req.body);

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) throw new HttpError(409, "An account with this email already exists");

    const user = await prisma.user.create({
      data: { email, passwordHash: await bcrypt.hash(password, 12) },
    });
    res.status(201).json(await tokenPair(user.id));
  }),
);

authRouter.post(
  "/login",
  asyncHandler(async (req, res) => {
    const { email, password } = credentialsSchema.parse(req.body);

    const user = await prisma.user.findUnique({ where: { email } });
    // Same error either way — don't reveal whether the email exists.
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      throw new HttpError(401, "Invalid email or password");
    }
    res.json(await tokenPair(user.id));
  }),
);

authRouter.post(
  "/refresh",
  asyncHandler(async (req, res) => {
    const { refreshToken } = refreshSchema.parse(req.body);

    const stored = await prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(refreshToken) },
    });
    if (!stored || stored.expiresAt < new Date()) {
      throw new HttpError(401, "Invalid or expired refresh token");
    }

    // Rotate: the old token is single-use.
    await prisma.refreshToken.delete({ where: { id: stored.id } });
    res.json(await tokenPair(stored.userId));
  }),
);

authRouter.post(
  "/logout",
  asyncHandler(async (req, res) => {
    const parsed = refreshSchema.safeParse(req.body);
    if (parsed.success) {
      await prisma.refreshToken.deleteMany({
        where: { tokenHash: hashToken(parsed.data.refreshToken) },
      });
    }
    res.json({ ok: true });
  }),
);
