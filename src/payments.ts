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
  ]);
  return payment.id;
}

export async function cancelBookingPayment(bookingId: string, allowRefund: boolean) {
  const payment = await prisma.payment.findUnique({ where: { bookingId } });
  if (!payment || payment.status === "FAILED" || payment.status === "REFUNDED") return;
  if (!payment.stripeCheckoutSessionId) {
    if (payment.status === "COMPLETED") {
      throw new ApiError(409, allowRefund
        ? "Stripe payment details are unavailable for a refund"
        : "Paid bookings cannot be cancelled");
    }
    return;
  }

  const session = await stripe().checkout.sessions.retrieve(payment.stripeCheckoutSessionId);
  const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : null;
  if (session.payment_status === "paid") {
    if (!allowRefund) throw new ApiError(409, "Paid bookings cannot be cancelled");
    if (!paymentIntentId) throw new ApiError(409, "Stripe did not provide a refundable payment intent");
    await stripe().refunds.create(
      { payment_intent: paymentIntentId },
      { idempotencyKey: `booking-cancel-${bookingId}` },
    );
    await prisma.payment.update({
      where: { id: payment.id },
      data: { status: "REFUNDED", stripePaymentIntentId: paymentIntentId },
    });
    return;
  }

  if (session.status === "open") await stripe().checkout.sessions.expire(session.id);
  await prisma.payment.update({ where: { id: payment.id }, data: { status: "FAILED" } });
}

export const paymentWebhook = async (req: import("express").Request, res: import("express").Response) => {
  const signature = req.header("stripe-signature");
  if (!signature) throw new ApiError(400, "Stripe signature is required");
  if (!config.stripeWebhookSecret) throw new ApiError(503, "Stripe webhook verification is not configured");
  let event: StripeClient.Event;
  try {
    event = stripe().webhooks.constructEvent(req.body as Buffer, signature, config.stripeWebhookSecret);
  } catch {
    throw new ApiError(400, "Invalid Stripe webhook signature");
  }

  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    await completeCheckout(event.data.object as StripeClient.Checkout.Session);
  } else if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed") {
    const session = event.data.object as StripeClient.Checkout.Session;
    await prisma.payment.updateMany({
      where: { stripeCheckoutSessionId: session.id, status: "PENDING" },
