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

function createListingReadRouter(domain: Domain) {
  const router = Router();
  router.get("/", async (req, res) => {
    const query = z.object({
      categoryId: z.string().optional(),
      location: z.string().trim().max(150).optional(),
      q: z.string().trim().max(150).optional(),
      minPrice: z.coerce.number().nonnegative().optional(),
      maxPrice: z.coerce.number().nonnegative().optional(),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(20),
    }).parse(req.query);
    if (query.minPrice !== undefined && query.maxPrice !== undefined && query.minPrice > query.maxPrice) {
      throw new ApiError(400, "minPrice cannot be greater than maxPrice");
    }

    const where: Prisma.ListingWhereInput = {
      domain,
      available: true,
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.location ? { location: { contains: query.location, mode: "insensitive" } } : {}),
      ...(query.q ? { OR: [
        { name: { contains: query.q, mode: "insensitive" } },
        { description: { contains: query.q, mode: "insensitive" } },
      ] } : {}),
      ...((query.minPrice !== undefined || query.maxPrice !== undefined)
        ? { price: {
          ...(query.minPrice !== undefined ? { gte: query.minPrice } : {}),
          ...(query.maxPrice !== undefined ? { lte: query.maxPrice } : {}),
        } }
        : {}),
    };
    const [items, total] = await prisma.$transaction([
      prisma.listing.findMany({
        where,
        include: { category: true, owner: { select: { id: true, name: true, location: true } } },
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.listing.count({ where }),
    ]);
    success(res, "Listings retrieved", {
      items,
      pagination: { page: query.page, limit: query.limit, total, pages: Math.ceil(total / query.limit) },
    });
  });

  router.get("/:id", async (req, res) => {
    const listing = await prisma.listing.findFirst({
      where: { id: routeId(req), domain, available: true },
      include: {
        category: true,
        owner: { select: { id: true, name: true, location: true, bio: true, skills: true, experienceYears: true } },
        reviews: { include: { author: { select: { id: true, name: true } } }, orderBy: { createdAt: "desc" } },
      },
    });
    if (!listing) throw new ApiError(404, "Listing not found");
    success(res, "Listing retrieved", listing);
  });
  return router;
}

function createProviderRouter(domain: Domain) {
  const router = Router();
  const role = roleForProvider(domain);
  router.use(authenticate, requireDomain(domain), requireRoles(role));

  router.get("/listings", async (req, res) => {
    const page = pagination(req.query);
    const [items, total] = await prisma.$transaction([
      prisma.listing.findMany({
        where: { domain, ownerId: req.user!.id },
        include: { category: true },
        orderBy: { createdAt: "desc" },
        skip: page.skip,
        take: page.limit,
      }),
      prisma.listing.count({ where: { domain, ownerId: req.user!.id } }),
    ]);
    success(res, "Your listings retrieved", {
      items,
      pagination: { page: page.page, limit: page.limit, total, pages: Math.ceil(total / page.limit) },
    });
  });

  router.post("/listings", async (req, res) => {
    const input = listingInputSchema.parse(req.body);
    const category = await prisma.category.findFirst({ where: { id: input.categoryId, domain } });
    if (!category) throw new ApiError(400, "Category does not belong to this marketplace");
    const listing = await prisma.listing.create({
      data: {
        ...input,
        priceUnit: input.priceUnit ?? (domain === "FIXITNOW" ? "hour" : "day"),
        details: input.details as Prisma.InputJsonValue | undefined,
        domain,
        ownerId: req.user!.id,
      },
      include: { category: true },
    });
    success(res, "Listing created", listing, 201);
  });

  router.put("/listings/:id", async (req, res) => {
    const input = listingInputSchema.partial().parse(req.body);
    if (Object.keys(input).length === 0) throw new ApiError(400, "Provide at least one listing field to update");
    const existing = await prisma.listing.findFirst({ where: { id: routeId(req), domain, ownerId: req.user!.id } });
    if (!existing) throw new ApiError(404, "Listing not found");
    if (input.categoryId) {
      const category = await prisma.category.findFirst({ where: { id: input.categoryId, domain } });
      if (!category) throw new ApiError(400, "Category does not belong to this marketplace");
    }
    const updated = await prisma.listing.update({
      where: { id: existing.id },
      data: { ...input, details: input.details as Prisma.InputJsonValue | undefined },
      include: { category: true },
    });
    success(res, "Listing updated", updated);
  });

  router.delete("/listings/:id", async (req, res) => {
    const existing = await prisma.listing.findFirst({ where: { id: routeId(req), domain, ownerId: req.user!.id } });
    if (!existing) throw new ApiError(404, "Listing not found");
    const activeBooking = await prisma.booking.findFirst({
      where: { listingId: existing.id, status: { notIn: ["REJECTED", "DECLINED", "CANCELLED", "COMPLETED", "RETURNED"] } },
    });
    if (activeBooking) throw new ApiError(409, "A listing with active bookings cannot be deleted");
    await prisma.listing.delete({ where: { id: existing.id } });
    success(res, "Listing deleted", { id: existing.id });
  });

  router.get("/bookings", async (req, res) => {
    const page = pagination(req.query);
    const where = { domain, providerId: req.user!.id };
    const [items, total] = await prisma.$transaction([
      prisma.booking.findMany({
        where,
        include: { customer: { select: { id: true, name: true, email: true } }, listing: true, payment: true },
        orderBy: { createdAt: "desc" },
        skip: page.skip,
        take: page.limit,
      }),
      prisma.booking.count({ where }),
    ]);
    success(res, "Incoming bookings retrieved", {
      items,
      pagination: { page: page.page, limit: page.limit, total, pages: Math.ceil(total / page.limit) },
    });
  });

  router.patch("/bookings/:id", async (req, res) => {
    const { status } = statusSchema.parse(req.body);
    const booking = await prisma.booking.findFirst({
      where: { id: routeId(req), domain, providerId: req.user!.id },
    });
    if (!booking) throw new ApiError(404, "Booking not found");
    const allowed = domain === "RENTNEST"
      ? { REQUESTED: ["APPROVED", "REJECTED"], PAID: ["ACTIVE", "COMPLETED"], ACTIVE: ["COMPLETED"] }
      : domain === "GEARUP"
        ? { REQUESTED: ["CONFIRMED", "DECLINED"], PAID: ["PICKED_UP"], PICKED_UP: ["RETURNED"] }
        : { REQUESTED: ["ACCEPTED", "DECLINED"], PAID: ["IN_PROGRESS"], IN_PROGRESS: ["COMPLETED"] };
    const targets = allowed[booking.status as keyof typeof allowed] as BookingStatus[] | undefined;
    if (!targets?.includes(status)) throw new ApiError(409, `Cannot change booking from ${booking.status} to ${status}`);
    const updated = await prisma.booking.update({
      where: { id: booking.id },
      data: { status },
      include: { customer: { select: { id: true, name: true } }, listing: true, payment: true },
    });
    success(res, "Booking status updated", updated);
  });
  return router;
}

function getBookingStatusForDomain(domain: Domain) {
  return domain === "RENTNEST" ? "APPROVED" : domain === "GEARUP" ? "CONFIRMED" : "ACCEPTED";
}

function createBookingRouter(domain: Domain) {
  const router = Router();
  router.use(authenticate, requireDomain(domain), requireRoles(customerRoles[domain]));

  router.post("/", async (req, res) => {
    const input = bookingInputSchema.parse(req.body);
    const startsAt = new Date(input.startsAt);
    const endsAt = input.endsAt ? new Date(input.endsAt) : null;
    if (startsAt <= new Date()) throw new ApiError(400, "startsAt must be in the future");
    if (endsAt && endsAt <= startsAt) throw new ApiError(400, "endsAt must be later than startsAt");
    if (domain !== "FIXITNOW" && !endsAt) throw new ApiError(400, "endsAt is required for rental bookings");
    if (domain === "FIXITNOW" && !endsAt) throw new ApiError(400, "endsAt is required for service bookings");

    const listing = await prisma.listing.findFirst({ where: { id: input.listingId, domain, available: true } });
    if (!listing) throw new ApiError(404, "Available listing not found");
    if (listing.ownerId === req.user!.id) throw new ApiError(400, "You cannot book your own listing");

    const duration = !endsAt || listing.priceUnit === "booking"
      ? 1
      : Math.max(1, Math.ceil((endsAt.getTime() - startsAt.getTime()) / (listing.priceUnit === "hour" ? 3_600_000 : 86_400_000)));
    const totalAmount = Number(listing.price) * input.quantity * duration;
    if (!Number.isFinite(totalAmount) || totalAmount <= 0) throw new ApiError(400, "Booking amount is invalid");

    const created = await prisma.$transaction(async (tx) => {
      const overlaps = await tx.booking.findMany({
        where: {
          listingId: listing.id,
          status: { notIn: ["REJECTED", "DECLINED", "CANCELLED", "COMPLETED", "RETURNED"] },
          startsAt: { lt: endsAt! },
          endsAt: { gt: startsAt },
        },
        select: { quantity: true },
      });
      const reserved = overlaps.reduce((sum, item) => sum + item.quantity, 0);
      if (reserved + input.quantity > listing.stock) {
        throw new ApiError(409, "This listing is not available for the selected dates and quantity");
      }

      if (domain === "FIXITNOW") {
        const slot = await tx.availabilitySlot.findFirst({
          where: { userId: listing.ownerId, startsAt: { lte: startsAt }, endsAt: { gte: endsAt! } },
        });
        if (!slot) throw new ApiError(409, "Technician is not available for this time slot");
      }

      return tx.booking.create({
        data: {
          domain,
          customerId: req.user!.id,
          providerId: listing.ownerId,
          listingId: listing.id,
          startsAt,
          endsAt,
          quantity: input.quantity,
          totalAmount,
          notes: input.notes,
        },
        include: { listing: true, provider: { select: { id: true, name: true } } },
      });
    }, { isolationLevel: "Serializable" });
    success(res, "Booking request created", created, 201);
  });

  router.get("/", async (req, res) => {
    const page = pagination(req.query);
    const where = { domain, customerId: req.user!.id };
    const [items, total] = await prisma.$transaction([
      prisma.booking.findMany({
        where,
        include: { listing: true, provider: { select: { id: true, name: true, email: true } }, payment: true },
        orderBy: { createdAt: "desc" },
        skip: page.skip,
        take: page.limit,
      }),
      prisma.booking.count({ where }),
    ]);
    success(res, "Bookings retrieved", {
      items,
      pagination: { page: page.page, limit: page.limit, total, pages: Math.ceil(total / page.limit) },
    });
  });

  router.get("/:id", async (req, res) => {
    const booking = await prisma.booking.findFirst({
      where: { id: routeId(req), domain, customerId: req.user!.id },
      include: { listing: true, provider: { select: { id: true, name: true, email: true } }, payment: true },
    });
    if (!booking) throw new ApiError(404, "Booking not found");
    success(res, "Booking retrieved", booking);
  });

  router.patch("/:id/cancel", async (req, res) => {
    const booking = await prisma.booking.findFirst({ where: { id: routeId(req), domain, customerId: req.user!.id } });
    if (!booking) throw new ApiError(404, "Booking not found");
    const cancellable = domain === "FIXITNOW"
      ? ["REQUESTED", "ACCEPTED", "PAID"]
      : ["REQUESTED", "APPROVED", "CONFIRMED"];
    if (!cancellable.includes(booking.status)) {
      throw new ApiError(409, "This booking can no longer be cancelled");
    }
    await cancelBookingPayment(booking.id, domain === "FIXITNOW");
    const updated = await prisma.booking.update({ where: { id: booking.id }, data: { status: "CANCELLED" } });
    success(res, "Booking cancelled", updated);
  });
  return router;
}

export function createMarketplaceRouter(domain: Domain) {
  const router = Router();
  router.get("/categories", async (_req, res) => {
    const categories = await prisma.category.findMany({ where: { domain }, orderBy: { name: "asc" } });
    success(res, "Categories retrieved", categories);
  });

  router.use("/listings", createListingReadRouter(domain));
  router.use("/bookings", createBookingRouter(domain));
  router.use("/provider", createProviderRouter(domain));

  router.get("/technicians", domain === "FIXITNOW" ? async (req, res) => {
    const page = pagination(req.query);
    const where = { role: "TECHNICIAN" as const, domain, status: "ACTIVE" as const };
    const [items, total] = await prisma.$transaction([
      prisma.user.findMany({
        where,
        select: {
          id: true, name: true, location: true, bio: true, skills: true, experienceYears: true,
          listings: { where: { domain, available: true }, include: { category: true } },
        },
        orderBy: { createdAt: "desc" },
        skip: page.skip,
        take: page.limit,
      }),
      prisma.user.count({ where }),
    ]);
    success(res, "Technicians retrieved", {
      items,
      pagination: { page: page.page, limit: page.limit, total, pages: Math.ceil(total / page.limit) },
    });
  } : (_req, _res) => { throw new ApiError(404, "Route not found"); });

  router.get("/technicians/:id", domain === "FIXITNOW" ? async (req, res) => {
    const technician = await prisma.user.findFirst({
      where: { id: routeId(req), domain, role: "TECHNICIAN", status: "ACTIVE" },
      select: {
        id: true, name: true, location: true, bio: true, skills: true, experienceYears: true,
        listings: { where: { domain, available: true }, include: { category: true, reviews: true } },
      },
    });
    if (!technician) throw new ApiError(404, "Technician not found");
    success(res, "Technician retrieved", technician);
  } : (_req, _res) => { throw new ApiError(404, "Route not found"); });

  router.put("/technician/profile", ...roleGuard("FIXITNOW", "TECHNICIAN"), async (req, res) => {
    if (domain !== "FIXITNOW") throw new ApiError(404, "Route not found");
    const input = profileSchema.parse(req.body);
    if (Object.keys(input).length === 0) throw new ApiError(400, "Provide at least one profile field");
    const user = await prisma.user.update({
      where: { id: req.user!.id },
      data: input,
      select: { id: true, name: true, email: true, domain: true, role: true, phone: true, location: true, bio: true, skills: true, experienceYears: true },
    });
    success(res, "Technician profile updated", user);
  });

  router.put("/technician/availability", ...roleGuard("FIXITNOW", "TECHNICIAN"), async (req, res) => {
    if (domain !== "FIXITNOW") throw new ApiError(404, "Route not found");
    const { slots } = availabilitySchema.parse(req.body);
    const parsedSlots = slots.map((slot) => ({ startsAt: new Date(slot.startsAt), endsAt: new Date(slot.endsAt) }));
    for (const slot of parsedSlots) {
      if (slot.endsAt <= slot.startsAt) throw new ApiError(400, "Each availability end must be later than its start");
    }
    parsedSlots.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    for (let index = 1; index < parsedSlots.length; index += 1) {
      if (parsedSlots[index].startsAt < parsedSlots[index - 1].endsAt) {
        throw new ApiError(400, "Availability slots cannot overlap");
      }
    }
    const activeBookings = await prisma.booking.findMany({
      where: {
        domain: "FIXITNOW",
        providerId: req.user!.id,
        status: { notIn: ["DECLINED", "CANCELLED", "COMPLETED"] },
      },
      select: { startsAt: true, endsAt: true },
    });
    for (const booking of activeBookings) {
      if (!booking.endsAt || !parsedSlots.some((slot) => slot.startsAt <= booking.startsAt && slot.endsAt >= booking.endsAt!)) {
        throw new ApiError(409, "Availability must continue to cover all active bookings");
      }
    }
    const saved = await prisma.$transaction(async (tx) => {
      await tx.availabilitySlot.deleteMany({ where: { userId: req.user!.id } });
      if (parsedSlots.length > 0) {
        await tx.availabilitySlot.createMany({ data: parsedSlots.map((slot) => ({ ...slot, userId: req.user!.id })) });
      }
      return tx.availabilitySlot.findMany({ where: { userId: req.user!.id }, orderBy: { startsAt: "asc" } });
    });
    success(res, "Technician availability updated", saved);
  });

  router.post("/reviews", authenticate, requireDomain(domain), requireRoles(customerRoles[domain]), async (req, res) => {
    const input = reviewSchema.parse(req.body);
    const booking = await prisma.booking.findFirst({
      where: {
        id: input.bookingId,
        domain,
        customerId: req.user!.id,
        status: domain === "GEARUP" ? "RETURNED" : "COMPLETED",
      },
    });
    if (!booking) throw new ApiError(404, "Completed booking not found for this customer");
    const existing = await prisma.review.findUnique({ where: { bookingId: booking.id } });
    if (existing) throw new ApiError(409, "A review already exists for this booking");
    const review = await prisma.review.create({
      data: { ...input, listingId: booking.listingId, authorId: req.user!.id },
      include: { author: { select: { id: true, name: true } } },
    });
    success(res, "Review created", review, 201);
  });

  router.get("/admin/users", authenticate, requireRoles("ADMIN"), async (req, res) => {
    const page = pagination(req.query);
    const users = await prisma.user.findMany({
      where: req.query.domain ? { domain: z.enum(["RENTNEST", "GEARUP", "FIXITNOW"]).parse(req.query.domain) } : {},
      select: { id: true, name: true, email: true, role: true, domain: true, status: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      skip: page.skip,
      take: page.limit,
    });
    success(res, "Users retrieved", users);
  });

  router.patch("/admin/users/:id", authenticate, requireRoles("ADMIN"), async (req, res) => {
    const { status } = userStatusSchema.parse(req.body);
    const target = await prisma.user.findUnique({ where: { id: routeId(req) } });
    if (!target) throw new ApiError(404, "User not found");
    if (target.role === "ADMIN") throw new ApiError(403, "Admin accounts cannot be suspended here");
    const updated = await prisma.user.update({
      where: { id: target.id },
      data: { status },
      select: { id: true, name: true, email: true, role: true, domain: true, status: true },
    });
    success(res, "User status updated", updated);
  });

  router.get("/admin/listings", authenticate, requireRoles("ADMIN"), async (req, res) => {
    const page = pagination(req.query);
    const items = await prisma.listing.findMany({
      where: req.query.domain ? { domain: z.enum(["RENTNEST", "GEARUP", "FIXITNOW"]).parse(req.query.domain) } : { domain },
      include: { category: true, owner: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: "desc" },
      skip: page.skip,
      take: page.limit,
    });
    success(res, "Listings retrieved", items);
  });

  router.get("/admin/bookings", authenticate, requireRoles("ADMIN"), async (req, res) => {
    const page = pagination(req.query);
    const items = await prisma.booking.findMany({
      where: req.query.domain ? { domain: z.enum(["RENTNEST", "GEARUP", "FIXITNOW"]).parse(req.query.domain) } : { domain },
      include: { customer: { select: { id: true, name: true, email: true } }, provider: { select: { id: true, name: true, email: true } }, listing: true, payment: true },
      orderBy: { createdAt: "desc" },
      skip: page.skip,
      take: page.limit,
    });
    success(res, "Bookings retrieved", items);
  });

  router.post("/admin/categories", authenticate, requireRoles("ADMIN"), async (req, res) => {
    const input = categorySchema.parse(req.body);
    const category = await prisma.category.create({ data: { ...input, domain } });
    success(res, "Category created", category, 201);
  });
  router.get("/admin/categories", authenticate, requireRoles("ADMIN"), async (_req, res) => {
    const categories = await prisma.category.findMany({ where: { domain }, orderBy: { name: "asc" } });
    success(res, "Categories retrieved", categories);
  });
  return router;
}

export function domainFromName(name: string) {
  const domain = domainNames[name.toLowerCase()];
  if (!domain) throw new ApiError(404, "Marketplace not found");
  return domain;
}

export function supportedDomains() {
  return Object.keys(domainNames);
}
