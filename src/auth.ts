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

