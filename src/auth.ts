import bcrypt from "bcryptjs";
import type { Domain, Role } from "@prisma/client";
import type { NextFunction, Request, Response } from "express";
import jwt, { type JwtPayload } from "jsonwebtoken";
import { z } from "zod";
import { config } from "./config";
import { prisma } from "./db";
import { ApiError } from "./errors";

const domainRoles: Record<Domain, Role[]> = {
  RENTNEST: ["TENANT", "LANDLORD"],
  GEARUP: ["CUSTOMER", "PROVIDER"],
  FIXITNOW: ["CUSTOMER", "TECHNICIAN"],
};

export const registerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.email().transform((value) => value.toLowerCase()),
  password: z.string().min(8).max(128),
  domain: z.enum(["RENTNEST", "GEARUP", "FIXITNOW"]),
  role: z.enum(["TENANT", "LANDLORD", "CUSTOMER", "PROVIDER", "TECHNICIAN"]),
  phone: z.string().trim().max(30).optional(),
  location: z.string().trim().max(150).optional(),
});

export const loginSchema = z.object({
  email: z.email().transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(128),
});

const profileSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  location: z.string().trim().max(150).nullable().optional(),
  bio: z.string().trim().max(3000).nullable().optional(),
  skills: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  experienceYears: z.number().int().min(0).max(80).nullable().optional(),
});

export function issueToken(user: { id: string; email: string; role: Role; domain: Domain | null }) {
  if (!config.jwtSecret || config.jwtSecret.length < 32) {
    throw new Error("JWT_SECRET must be configured with at least 32 characters");
  }
  return jwt.sign(
    { sub: user.id, email: user.email, role: user.role, domain: user.domain },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn as jwt.SignOptions["expiresIn"] },
  );
}

export function publicUser(user: {
  id: string;
  name: string;
  email: string;
  role: Role;
  domain: Domain | null;
  status: string;
  phone: string | null;
  location: string | null;
  bio?: string | null;
  skills?: string[];
  experienceYears?: number | null;
  createdAt: Date;
}) {
  const { passwordHash: _passwordHash, ...safeUser } = user as typeof user & { passwordHash?: string };
  return safeUser;
}

export async function register(req: Request, res: Response) {
  const input = registerSchema.parse(req.body);
  if (!domainRoles[input.domain].includes(input.role)) {
    throw new ApiError(400, `Role ${input.role} is not available in ${input.domain}`);
  }
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) throw new ApiError(409, "An account with this email already exists");

  const user = await prisma.user.create({
    data: {
      name: input.name,
      email: input.email,
      passwordHash: await bcrypt.hash(input.password, 12),
      role: input.role,
      domain: input.domain,
      phone: input.phone,
      location: input.location,
    },
  });
  res.status(201).json({ success: true, message: "Account registered", data: {
    user: publicUser(user),
    token: issueToken(user),
  } });
}

export async function login(req: Request, res: Response) {
  const input = loginSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
    throw new ApiError(401, "Invalid email or password");
  }
  if (user.status !== "ACTIVE") throw new ApiError(403, "This account is suspended");
  res.json({ success: true, message: "Login successful", data: {
    user: publicUser(user),
    token: issueToken(user),
  } });
}

export async function updateProfile(req: Request, res: Response) {
  const input = profileSchema.parse(req.body);
  if (Object.keys(input).length === 0) throw new ApiError(400, "Provide at least one profile field");
  if (req.user!.role !== "TECHNICIAN" &&
      (input.bio !== undefined || input.skills !== undefined || input.experienceYears !== undefined)) {
    throw new ApiError(400, "Technician profile fields are only available to technicians");
  }
  const user = await prisma.user.update({
    where: { id: req.user!.id },
    data: input,
    select: {
      id: true, name: true, email: true, role: true, domain: true, status: true,
      phone: true, location: true, bio: true, skills: true, experienceYears: true, createdAt: true,
    },
  });
  res.json({ success: true, message: "Profile updated", data: user });
}

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const header = req.header("authorization");
    if (!header?.startsWith("Bearer ")) throw new ApiError(401, "Bearer token is required");
    if (!config.jwtSecret || config.jwtSecret.length < 32) {
      throw new Error("JWT_SECRET must be configured with at least 32 characters");
    }
    const decoded = jwt.verify(header.slice(7), config.jwtSecret);
    if (typeof decoded === "string" || !("sub" in decoded)) {
      throw new ApiError(401, "Invalid or expired token");
    }
    const user = await prisma.user.findUnique({ where: { id: decoded.sub as string } });
    if (!user || user.status !== "ACTIVE") throw new ApiError(401, "Account is unavailable");
    req.user = { id: user.id, email: user.email, role: user.role, domain: user.domain };
    next();
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError || error instanceof jwt.TokenExpiredError) {
      next(new ApiError(401, "Invalid or expired token"));
      return;
    }
    next(error);
  }
}

export function requireRoles(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(new ApiError(401, "Authentication is required"));
    if (!roles.includes(req.user.role)) return next(new ApiError(403, "You do not have permission to perform this action"));
    next();
  };
}

export function requireDomain(domain: Domain) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(new ApiError(401, "Authentication is required"));
    if (req.user.role !== "ADMIN" && req.user.domain !== domain) {
      return next(new ApiError(403, "This account cannot access another marketplace"));
    }
    next();
  };
}

export function isValidTokenPayload(payload: string | JwtPayload) {
  return typeof payload !== "string" && typeof payload.sub === "string";
}
