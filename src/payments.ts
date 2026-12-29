import { Router } from "express";
import StripeClient from "stripe";
import { z } from "zod";
import { authenticate } from "./auth";
import { config } from "./config";
import { prisma } from "./db";
import { ApiError } from "./errors";

let stripeClient: StripeClient | undefined;

function stripe() {
  if (!config.stripeSecretKey) throw new ApiError(503, "Stripe payments are not configured");
  stripeClient ??= new StripeClient(config.stripeSecretKey);
  return stripeClient;
}

const createSchema = z.object({ bookingId: z.string().min(1) });
const confirmSchema = z.object({ checkoutSessionId: z.string().min(1) });

async function completeCheckout(session: StripeClient.Checkout.Session) {
  const bookingId = session.metadata?.bookingId;
  if (!bookingId) throw new ApiError(400, "Stripe session is missing booking metadata");
  const payment = await prisma.payment.findUnique({ where: { bookingId } });
  const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
  if (!payment || !booking) throw new ApiError(404, "Payment booking was not found");
  if (session.payment_status !== "paid") throw new ApiError(409, "Stripe has not confirmed payment");

  if (booking.status === "CANCELLED") {
    await cancelBookingPayment(booking.id, true);
    return payment.id;
  }

  await prisma.$transaction([
    prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: "COMPLETED",
        paidAt: new Date(),
        stripeCheckoutSessionId: session.id,
        stripePaymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : null,
      },
    }),
    prisma.booking.update({ where: { id: booking.id }, data: { status: "PAID" } }),
