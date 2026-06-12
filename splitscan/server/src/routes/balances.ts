/**
 * Global running balance: nets every receipt across ALL of the user's events
 * by Person, then emits the simplified settle-up transfers.
 */
import { Router } from "express";
import { prisma } from "../lib/prisma";
import { serializeBalances, type ReceiptRow } from "../lib/serialize";
import { asyncHandler } from "../middleware/error";

export const balancesRouter = Router();

balancesRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const [receipts, people] = await Promise.all([
      prisma.receipt.findMany({
        where: { event: { userId: req.userId } },
        include: {
          lineItems: { orderBy: { sortOrder: "asc" }, include: { shares: true } },
          adjustments: true,
        },
      }),
      prisma.person.findMany({ where: { userId: req.userId } }),
    ]);

    const names = new Map(people.map((p) => [p.id, p.name]));
    res.json(serializeBalances(receipts as ReceiptRow[], names));
  }),
);
