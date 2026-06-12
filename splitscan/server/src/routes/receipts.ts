/**
 * Receipts: scanning (gpt-4o-mini, server-side) + CRUD.
 *
 * Flow: POST /receipts/scan returns a DRAFT (nothing persisted) → the app's
 * Item Editor edits it → POST /receipts persists the final version.
 * PATCH does a full replace of the nested items/adjustments arrays.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { env } from "../env";
import { scanReceiptImage } from "../lib/openai";
import { prisma } from "../lib/prisma";
import { serializeReceipt, type ReceiptRow } from "../lib/serialize";
import { asyncHandler, HttpError } from "../middleware/error";

export const receiptsRouter = Router();

const RECEIPT_INCLUDE = {
  lineItems: { orderBy: { sortOrder: "asc" as const }, include: { shares: true } },
  adjustments: true,
} as const;

// ---------- validation ----------

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

const shareSchema = z.object({
  personId: z.string().uuid(),
  // Percent with up to 3 decimals; money.ts flags items that don't sum to 100.
  sharePercent: z.number().min(0).max(100),
});

const itemSchema = z.object({
  name: z.string().trim().min(1).max(200),
  quantity: z.number().positive().max(99999).default(1),
  // INTEGER centavos — floats are rejected end-to-end.
  amountCents: z.number().int().min(0),
  shares: z.array(shareSchema).default([]),
});

const adjustmentSchema = z.object({
  kind: z.enum(["service_charge", "delivery_fee", "discount", "other"]),
  label: z.string().trim().min(1).max(200),
  // Positive for charges, negative for discounts.
  amountCents: z.number().int(),
});

const receiptBodySchema = z.object({
  eventId: z.string().uuid(),
  payerPersonId: z.string().uuid(),
  storeName: z.string().trim().max(200).nullish(),
  receiptDate: dateString.nullish(),
  imageUrl: z.string().max(1000).nullish(),
  printedTotalCents: z.number().int().nullish(),
  scanConfidence: z.enum(["high", "medium", "low"]).nullish(),
  items: z.array(itemSchema).max(100),
  adjustments: z.array(adjustmentSchema).max(20).default([]),
});

// PATCH reuses the same nested shape, minus eventId (a receipt can't move).
const receiptPatchSchema = receiptBodySchema.omit({ eventId: true });

// ---------- helpers ----------

async function assertEventOwned(eventId: string, userId: string) {
  const event = await prisma.event.findFirst({
    where: { id: eventId, userId },
    include: { participants: true },
  });
  if (!event) throw new HttpError(404, "Event not found");
  return event;
}

/** Payer and every share person must be participants of the event. */
function assertPeopleAreParticipants(
  body: { payerPersonId: string; items: { shares: { personId: string }[] }[] },
  participantIds: Set<string>,
) {
  if (!participantIds.has(body.payerPersonId)) {
    throw new HttpError(400, "Payer must be a participant of the event");
  }
  for (const item of body.items) {
    for (const share of item.shares) {
      if (!participantIds.has(share.personId)) {
        throw new HttpError(400, "Every item share must belong to an event participant");
      }
    }
  }
}

async function loadReceipt(receiptId: string, userId: string): Promise<ReceiptRow> {
  const receipt = await prisma.receipt.findFirst({
    where: { id: receiptId, event: { userId } },
    include: RECEIPT_INCLUDE,
  });
  if (!receipt) throw new HttpError(404, "Receipt not found");
  return receipt as ReceiptRow;
}

// ---------- scan ----------

// Images are held in memory (≤10 MB) then written to UPLOAD_DIR.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    cb(null, /^image\/(jpe?g|png|webp|heic|heif)$/i.test(file.mimetype));
  },
});

const uploadDir = path.resolve(env.uploadDir);
mkdirSync(uploadDir, { recursive: true });

receiptsRouter.post(
  "/scan",
  upload.single("image"),
  asyncHandler(async (req, res) => {
    const { eventId } = z.object({ eventId: z.string().uuid() }).parse(req.body);
    await assertEventOwned(eventId, req.userId);

    if (!req.file) throw new HttpError(400, "Attach the photo as the 'image' field");

    // Store the original first — the user keeps the photo even if the scan fails.
    const ext = req.file.mimetype === "image/png" ? "png" : "jpg";
    const filename = `${randomUUID()}.${ext}`;
    await writeFile(path.join(uploadDir, filename), req.file.buffer);
    const imageUrl = `${env.publicBaseUrl}/uploads/${filename}`;

    // gpt-4o-mini does its best; a bad image returns an empty low-confidence
    // draft and the user enters items manually.
    const draft = await scanReceiptImage(req.file.buffer, req.file.mimetype);

    res.json({ eventId, imageUrl, draft });
  }),
);

// ---------- CRUD ----------

receiptsRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const body = receiptBodySchema.parse(req.body);
    const event = await assertEventOwned(body.eventId, req.userId);
    assertPeopleAreParticipants(body, new Set(event.participants.map((p) => p.personId)));

    const created = await prisma.receipt.create({
      data: {
        eventId: body.eventId,
        payerPersonId: body.payerPersonId,
        storeName: body.storeName ?? null,
        receiptDate: body.receiptDate ? new Date(body.receiptDate) : null,
        imageUrl: body.imageUrl ?? null,
        printedTotalCents: body.printedTotalCents ?? null,
        scanConfidence: body.scanConfidence ?? null,
        lineItems: {
          create: body.items.map((item, index) => ({
            name: item.name,
            quantity: item.quantity,
            amountCents: item.amountCents,
            sortOrder: index,
            shares: { create: item.shares },
          })),
        },
        adjustments: { create: body.adjustments },
      },
    });

    res.status(201).json(serializeReceipt(await loadReceipt(created.id, req.userId)));
  }),
);

receiptsRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    res.json(serializeReceipt(await loadReceipt(req.params.id, req.userId)));
  }),
);

receiptsRouter.patch(
  "/:id",
  asyncHandler(async (req, res) => {
    const body = receiptPatchSchema.parse(req.body);
    const receipt = await loadReceipt(req.params.id, req.userId);
    const event = await assertEventOwned(receipt.eventId, req.userId);
    assertPeopleAreParticipants(body, new Set(event.participants.map((p) => p.personId)));

    // Full replace of the nested arrays, atomically.
    await prisma.$transaction(async (tx) => {
      await tx.lineItem.deleteMany({ where: { receiptId: receipt.id } });
      await tx.adjustment.deleteMany({ where: { receiptId: receipt.id } });
      await tx.receipt.update({
        where: { id: receipt.id },
        data: {
          payerPersonId: body.payerPersonId,
          storeName: body.storeName ?? null,
          receiptDate: body.receiptDate ? new Date(body.receiptDate) : null,
          imageUrl: body.imageUrl ?? receipt.imageUrl,
          printedTotalCents: body.printedTotalCents ?? null,
          scanConfidence: body.scanConfidence ?? receipt.scanConfidence,
          lineItems: {
            create: body.items.map((item, index) => ({
              name: item.name,
              quantity: item.quantity,
              amountCents: item.amountCents,
              sortOrder: index,
              shares: { create: item.shares },
            })),
          },
          adjustments: { create: body.adjustments },
        },
      });
    });

    res.json(serializeReceipt(await loadReceipt(receipt.id, req.userId)));
  }),
);

receiptsRouter.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const receipt = await loadReceipt(req.params.id, req.userId);
    await prisma.receipt.delete({ where: { id: receipt.id } });
    res.json({ ok: true });
  }),
);
