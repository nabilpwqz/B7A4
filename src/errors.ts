import type { ErrorRequestHandler } from "express";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly errorDetails: unknown = null,
  ) {
    super(message);
    this.name = "ApiError";
  }
}
