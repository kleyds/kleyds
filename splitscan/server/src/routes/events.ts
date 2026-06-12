/**
 * Events: containers for receipts. GET /events/:id returns COMPUTED per-person
 * totals, net balances and settle-up transfers (lib/money.ts via serialize.ts)
 * so the app never re-implements the math.
 */
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import {
  serializeBalances,
  serializeEvent,
  serializeEventSummary,
  type EventRow,
} from "../lib/serialize";
import { asyncHandler, HttpError } from "../middleware/error";

export const eventsRouter = Router();

/** The relations every event query loads — keep in sync with EventRow. */
const EVENT_INCLUDE = {
  participants: { include: { person: true } },
  receipts: {
    orderBy: { createdAt: "asc" },
    include: {
      lineItems: { orderBy: { sortOrder: "asc" }, include: { shares: true } },
      adjustments: true,
    },
  },
} as const;

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

const createSchema = z.object({
  title: z.string().trim().min(1).max(200),
  eventDate: dateString.nullish(),
  participantPersonIds: z.array(z.string().uuid()).min(1, "Pick at least one participant"),
});

const patchSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  eventDate: dateString.nullable().optional(),
  settled: z.boolean().optional(),
  participantPersonIds: z.array(z.string().uuid()).min(1).optional(),
});

async function loadEvent(eventId: string, userId: string): Promise<EventRow> {
  const event = await prisma.event.findFirst({
    where: { id: eventId, userId },
    include: EVENT_INCLUDE,
  });
  if (!event) throw new HttpError(404, "Event not found");
  return event as EventRow;
}

/** All ids must be People belonging to this user. */
async function assertPeopleOwned(personIds: string[], userId: string) {
  const count = await prisma.person.count({
    where: { id: { in: personIds }, userId },
  });
  if (count !== new Set(personIds).size) {
    throw new HttpError(400, "One or more participants are not your people");
  }
}

eventsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const events = await prisma.event.findMany({
      where: { userId: req.userId },
      orderBy: [{ eventDate: "desc" }, { createdAt: "desc" }],
      include: EVENT_INCLUDE,
    });
    res.json((events as EventRow[]).map(serializeEventSummary));
  }),
);

eventsRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const { title, eventDate, participantPersonIds } = createSchema.parse(req.body);
    await assertPeopleOwned(participantPersonIds, req.userId);

    const created = await prisma.event.create({
      data: {
        userId: req.userId,
        title,
        eventDate: eventDate ? new Date(eventDate) : null,
        participants: {
          create: [...new Set(participantPersonIds)].map((personId) => ({ personId })),
        },
      },
    });
    res.status(201).json(serializeEvent(await loadEvent(created.id, req.userId)));
  }),
);

eventsRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    res.json(serializeEvent(await loadEvent(req.params.id, req.userId)));
  }),
);

eventsRouter.get(
  "/:id/balances",
  asyncHandler(async (req, res) => {
    const event = await loadEvent(req.params.id, req.userId);
    const names = new Map(event.participants.map((p) => [p.personId, p.person.name]));
    res.json(serializeBalances(event.receipts, names));
  }),
);

eventsRouter.patch(
  "/:id",
  asyncHandler(async (req, res) => {
    const data = patchSchema.parse(req.body);
    const event = await loadEvent(req.params.id, req.userId);

    if (data.participantPersonIds) {
      await assertPeopleOwned(data.participantPersonIds, req.userId);
      const keep = new Set(data.participantPersonIds);

      // Don't allow removing a person who is still a payer or item-sharer on
      // a receipt in this event — their money is part of the math.
      const referenced = new Set<string>();
      for (const receipt of event.receipts) {
        referenced.add(receipt.payerPersonId);
        for (const item of receipt.lineItems)
          for (const share of item.shares) referenced.add(share.personId);
      }
      for (const p of event.participants) {
        if (!keep.has(p.personId) && referenced.has(p.personId)) {
          throw new HttpError(
            400,
            "Can't remove a participant who still pays for or shares items on a receipt",
          );
        }
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.event.update({
        where: { id: event.id },
        data: {
          title: data.title,
          settled: data.settled,
          eventDate:
            data.eventDate === undefined
              ? undefined
              : data.eventDate === null
                ? null
                : new Date(data.eventDate),
        },
      });
      if (data.participantPersonIds) {
        await tx.eventParticipant.deleteMany({ where: { eventId: event.id } });
        await tx.eventParticipant.createMany({
          data: [...new Set(data.participantPersonIds)].map((personId) => ({
            eventId: event.id,
            personId,
          })),
        });
      }
    });

    res.json(serializeEvent(await loadEvent(event.id, req.userId)));
  }),
);

eventsRouter.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const event = await prisma.event.findFirst({
      where: { id: req.params.id, userId: req.userId },
    });
    if (!event) throw new HttpError(404, "Event not found");
    await prisma.event.delete({ where: { id: event.id } });
    res.json({ ok: true });
  }),
);
