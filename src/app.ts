import cors from "cors";
import express from "express";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import { authenticate, login, publicUser, register, updateProfile } from "./auth";
import { config } from "./config";
import { prisma } from "./db";
import { ApiError, errorHandler } from "./errors";
import { createMarketplaceRouter, supportedDomains } from "./marketplaces";
import { openApiDocument } from "./openapi";
import { createPaymentRouter, paymentWebhook } from "./payments";

export const app = express();

app.disable("x-powered-by");
app.use(helmet());
app.use(cors({ origin: config.corsOrigins.length > 0 ? config.corsOrigins : false, credentials: true }));

app.get("/health", (_req, res) => {
  res.json({ success: true, message: "API is healthy", data: { marketplaces: supportedDomains() } });
});

app.post("/api/payments/webhook", express.raw({ type: "application/json", limit: "1mb" }), paymentWebhook);
app.use(express.json({ limit: "1mb" }));

app.post("/api/auth/register", register);
app.post("/api/auth/login", login);
app.get("/api/auth/me", authenticate, async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!user) throw new ApiError(404, "User not found");
  res.json({ success: true, message: "Current user retrieved", data: publicUser(user) });
});
app.patch("/api/auth/me", authenticate, updateProfile);

app.use("/api/rentnest", createMarketplaceRouter("RENTNEST"));
app.use("/api/gearup", createMarketplaceRouter("GEARUP"));
app.use("/api/fixitnow", createMarketplaceRouter("FIXITNOW"));
app.use("/api/payments", createPaymentRouter());

app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(openApiDocument));
app.get("/openapi.json", (_req, res) => res.json(openApiDocument));

app.use((_req, _res, next) => next(new ApiError(404, "Route not found")));
app.use(errorHandler);
