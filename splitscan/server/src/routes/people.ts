/**
 * People: reusable contact labels owned by the user. They never log in.
 * Deleting is intentionally not offered — archive instead, so historical
 * receipts/balances keep their references (DB enforces this with RESTRICT).
 */
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { asyncHandler, HttpError } from "../middleware/error";

export const peopleRouter = Router();

const createSchema = z.object({ name: z.string().trim().min(1).max(100) });
const patchSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    archived: z.boolean().optional(),
  })
  .refine((v) => v.name !== undefined || v.archived !== undefined, {
    message: "Provide name and/or archived",
  });

function serializePerson(p: { id: string; name: string; archived: boolean; createdAt: Date }) {
  return { id: p.id, name: p.name, archived: p.archived, createdAt: p.createdAt.toISOString() };
}

peopleRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const people = await prisma.person.findMany({
      where: { userId: req.userId },
      orderBy: [{ archived: "asc" }, { name: "asc" }],
    });
    res.json(people.map(serializePerson));
  }),
);

peopleRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const { name } = createSchema.parse(req.body);
    const person = await prisma.person.create({ data: { userId: req.userId, name } });
    res.status(201).json(serializePerson(person));
  }),
);

peopleRouter.patch(
  "/:id",
  asyncHandler(async (req, res) => {
    const data = patchSchema.parse(req.body);
    const person = await prisma.person.findFirst({
      where: { id: req.params.id, userId: req.userId },
    });
    if (!person) throw new HttpError(404, "Person not found");

    const updated = await prisma.person.update({ where: { id: person.id }, data });
    res.json(serializePerson(updated));
  }),
);
