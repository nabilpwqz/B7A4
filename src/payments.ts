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
      data: { status: "FAILED" },
    });
  }
  res.json({ received: true });
};

export function createPaymentRouter() {
  const router = Router();
  router.use(authenticate);
  router.post("/create", async (req, res) => {
    const { bookingId } = createSchema.parse(req.body);
    const booking = await prisma.booking.findFirst({ where: { id: bookingId, customerId: req.user!.id } });
    if (!booking) throw new ApiError(404, "Booking not found");
    const requiredStatus = booking.domain === "RENTNEST" ? "APPROVED" : booking.domain === "GEARUP" ? "CONFIRMED" : "ACCEPTED";
    if (booking.status !== requiredStatus) throw new ApiError(409, "The provider must accept this booking before payment");

    const existing = await prisma.payment.findUnique({ where: { bookingId } });
    if (existing?.status === "COMPLETED") throw new ApiError(409, "This booking has already been paid");

    const amount = Math.round(Number(booking.totalAmount) * 100);
    if (!Number.isSafeInteger(amount) || amount < 50) throw new ApiError(400, "Payment amount must be at least USD 0.50");
    const session = await stripe().checkout.sessions.create({
      mode: "payment",
      success_url: `${config.clientUrl.replace(/\/$/, "")}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${config.clientUrl.replace(/\/$/, "")}/payment/cancel`,
      client_reference_id: booking.id,
      metadata: { bookingId: booking.id, domain: booking.domain },
      line_items: [{
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: amount,
          product_data: { name: `Marketplace booking ${booking.id}` },
        },
      }],
    });

    const payment = await prisma.payment.upsert({
      where: { bookingId },
      create: {
        bookingId,
        amount: booking.totalAmount,
        stripeCheckoutSessionId: session.id,
      },
      update: {
        status: "PENDING",
        amount: booking.totalAmount,
        stripeCheckoutSessionId: session.id,
        stripePaymentIntentId: null,
        paidAt: null,
      },
    });
    res.status(201).json({
      success: true,
      message: "Stripe checkout session created",
      data: { payment, checkoutUrl: session.url, checkoutSessionId: session.id },
    });
  });

  router.post("/confirm", async (req, res) => {
    const { checkoutSessionId } = confirmSchema.parse(req.body);
    const session = await stripe().checkout.sessions.retrieve(checkoutSessionId);
    const bookingId = session.metadata?.bookingId;
    if (!bookingId) throw new ApiError(400, "Stripe session is missing booking metadata");
    const booking = await prisma.booking.findFirst({ where: { id: bookingId, customerId: req.user!.id } });
    if (!booking) throw new ApiError(404, "Payment booking was not found");
    const paymentId = await completeCheckout(session);
    const payment = await prisma.payment.findUnique({ where: { id: paymentId }, include: { booking: true } });
    res.json({ success: true, message: "Payment verified with Stripe", data: payment });
  });

  router.get("/", async (req, res) => {
    const page = z.object({
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(20),
    }).parse(req.query);
    const where = { booking: { customerId: req.user!.id } };
    const [items, total] = await prisma.$transaction([
      prisma.payment.findMany({
        where,
        include: { booking: { include: { listing: true } } },
        orderBy: { createdAt: "desc" },
        skip: (page.page - 1) * page.limit,
        take: page.limit,
      }),
      prisma.payment.count({ where }),
    ]);
    res.json({
      success: true,
      message: "Payment history retrieved",
      data: { items, pagination: { ...page, total, pages: Math.ceil(total / page.limit) } },
    });
  });

  router.get("/:id", async (req, res) => {
    const payment = await prisma.payment.findFirst({
      where: { id: req.params.id, booking: { customerId: req.user!.id } },
      include: { booking: { include: { listing: true } } },
    });
    if (!payment) throw new ApiError(404, "Payment not found");
    res.json({ success: true, message: "Payment retrieved", data: payment });
  });
  return router;
}

