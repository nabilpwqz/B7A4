import { BookingStatus, type Domain, type Prisma, type Role } from "@prisma/client";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { authenticate, requireDomain, requireRoles } from "./auth";
import { prisma } from "./db";
import { ApiError } from "./errors";
import { cancelBookingPayment } from "./payments";

const domainNames: Record<string, Domain> = {
  rentnest: "RENTNEST",
  gearup: "GEARUP",
  fixitnow: "FIXITNOW",
};

const providerRoles: Record<Domain, Role> = {
  RENTNEST: "LANDLORD",
  GEARUP: "PROVIDER",
  FIXITNOW: "TECHNICIAN",
};

const customerRoles: Record<Domain, Role> = {
  RENTNEST: "TENANT",
  GEARUP: "CUSTOMER",
  FIXITNOW: "CUSTOMER",
};

const listingInputSchema = z.object({
  categoryId: z.string().min(1),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().min(10).max(5000),
  location: z.string().trim().min(2).max(150),
  price: z.coerce.number().positive().max(1_000_000),
  priceUnit: z.enum(["day", "hour", "booking"]).optional(),
  stock: z.coerce.number().int().positive().max(100_000).default(1),
  available: z.boolean().default(true),
  details: z.record(z.string(), z.unknown()).optional(),
});

const bookingInputSchema = z.object({
  listingId: z.string().min(1),
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }).optional(),
  quantity: z.coerce.number().int().positive().max(100).default(1),
  notes: z.string().trim().max(2000).optional(),
});

const categorySchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
});

const profileSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  location: z.string().trim().max(150).nullable().optional(),
  bio: z.string().trim().max(3000).nullable().optional(),
  skills: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  experienceYears: z.number().int().min(0).max(80).nullable().optional(),
});

const statusSchema = z.object({ status: z.nativeEnum(BookingStatus) });
const userStatusSchema = z.object({ status: z.enum(["ACTIVE", "SUSPENDED"]) });
const reviewSchema = z.object({
  bookingId: z.string().min(1),
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().min(5).max(2000),
});
const availabilitySchema = z.object({
  slots: z.array(z.object({
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
  })).max(100),
});

function success(res: Response, message: string, data: unknown, status = 200) {
  res.status(status).json({ success: true, message, data });
}

function pagination(query: Request["query"]) {
  const parsed = z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }).parse(query);
  return { ...parsed, skip: (parsed.page - 1) * parsed.limit };
}

function routeId(req: Request) {
  return z.string().min(1).parse(req.params.id);
}

function roleGuard(domain: Domain, role: Role) {
  return [authenticate, requireDomain(domain), requireRoles(role)];
}

function roleForProvider(domain: Domain) {
  return providerRoles[domain];
}

function rolesForDomain(domain: Domain) {
  return [providerRoles[domain], customerRoles[domain]] as Role[];
}

