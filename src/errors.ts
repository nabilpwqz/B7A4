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

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof ZodError) {
    res.status(400).json({
      success: false,
      message: "Input validation failed",
      errorDetails: error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    });
    return;
  }

  if (error instanceof ApiError) {
    res.status(error.status).json({
      success: false,
      message: error.message,
      errorDetails: error.errorDetails,
    });
    return;
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const mapped = {
      P2002: { status: 409, message: "A record with these values already exists" },
      P2003: { status: 400, message: "A referenced record is invalid" },
      P2025: { status: 404, message: "The requested record was not found" },
      P2034: { status: 409, message: "The request conflicted with another update; try again" },
    }[error.code];
    if (mapped) {
      res.status(mapped.status).json({ success: false, message: mapped.message, errorDetails: null });
      return;
    }
  }

  if (typeof error === "object" && error !== null && "type" in error &&
      error.type === "entity.parse.failed") {
    res.status(400).json({
      success: false,
      message: "Request body contains invalid JSON",
      errorDetails: null,
    });
    return;
  }

  console.error("Unhandled API error", error);
  res.status(500).json({
    success: false,
    message: "Internal server error",
    errorDetails: null,
  });
};
