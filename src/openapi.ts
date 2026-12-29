export const openApiDocument = {
  openapi: "3.1.0",
  info: {
    title: "FixItNow API",
    version: "1.0.0",
    description: "API for customers booking home services and technicians managing services and jobs.",
  },
  servers: [{ url: "/api" }],
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
    },
    schemas: {
      Error: {
        type: "object",
        required: ["success", "message", "errorDetails"],
        properties: {
          success: { type: "boolean", const: false },
          message: { type: "string" },
          errorDetails: { nullable: true },
        },
      },
      ListingInput: {
        type: "object",
        required: ["categoryId", "name", "description", "location", "price"],
        properties: {
          categoryId: { type: "string" },
          name: { type: "string" },
          description: { type: "string" },
          location: { type: "string" },
          price: { type: "number", exclusiveMinimum: 0 },
          priceUnit: { type: "string", enum: ["hour", "booking"] },
          available: { type: "boolean" },
          details: { type: "object", additionalProperties: true },
        },
      },
      BookingInput: {
        type: "object",
        required: ["listingId", "startsAt", "endsAt"],
        properties: {
          listingId: { type: "string" },
          startsAt: { type: "string", format: "date-time" },
          endsAt: { type: "string", format: "date-time" },
          notes: { type: "string" },
        },
      },
    },
  },
  paths: {
    "/auth/register": { post: { summary: "Register a customer or technician", tags: ["Authentication"] } },
    "/auth/login": { post: { summary: "Log in and receive a JWT", tags: ["Authentication"] } },
    "/auth/me": {
      get: { summary: "Get the current user", security: [{ bearerAuth: [] }], tags: ["Authentication"] },
      patch: { summary: "Update the current user's profile", security: [{ bearerAuth: [] }], tags: ["Authentication"] },
    },
    "/fixitnow/categories": { get: { summary: "List service categories", tags: ["Services"] } },
    "/fixitnow/listings": { get: { summary: "Browse services with filters and pagination", tags: ["Services"] } },
    "/fixitnow/listings/{id}": { get: { summary: "Get service details and reviews", tags: ["Services"] } },
    "/fixitnow/technicians": { get: { summary: "Find active technicians and their services", tags: ["Technicians"] } },
    "/fixitnow/technicians/{id}": { get: { summary: "Get a technician profile and services", tags: ["Technicians"] } },
    "/fixitnow/technician/profile": { put: { summary: "Update technician profile", security: [{ bearerAuth: [] }], tags: ["Technicians"] } },
    "/fixitnow/technician/availability": { put: { summary: "Replace technician availability slots", security: [{ bearerAuth: [] }], tags: ["Technicians"] } },
    "/fixitnow/provider/listings": {
      get: { summary: "List technician services", security: [{ bearerAuth: [] }], tags: ["Technicians"] },
      post: {
        summary: "Create a service listing",
        security: [{ bearerAuth: [] }],
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/ListingInput" } } } },
        tags: ["Technicians"],
      },
    },
    "/fixitnow/provider/listings/{id}": {
      put: { summary: "Update an owned service listing", security: [{ bearerAuth: [] }], tags: ["Technicians"] },
      delete: { summary: "Delete an owned service listing", security: [{ bearerAuth: [] }], tags: ["Technicians"] },
    },
    "/fixitnow/bookings": {
      get: { summary: "List customer bookings", security: [{ bearerAuth: [] }], tags: ["Bookings"] },
      post: {
        summary: "Book a technician",
        security: [{ bearerAuth: [] }],
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/BookingInput" } } } },
        tags: ["Bookings"],
      },
    },
    "/fixitnow/bookings/{id}": { get: { summary: "Get a booking", security: [{ bearerAuth: [] }], tags: ["Bookings"] } },
    "/fixitnow/bookings/{id}/cancel": { patch: { summary: "Cancel an eligible booking", security: [{ bearerAuth: [] }], tags: ["Bookings"] } },
    "/fixitnow/provider/bookings": { get: { summary: "List incoming technician bookings", security: [{ bearerAuth: [] }], tags: ["Bookings"] } },
    "/fixitnow/provider/bookings/{id}": { patch: { summary: "Accept, decline, or update booking status", security: [{ bearerAuth: [] }], tags: ["Bookings"] } },
    "/fixitnow/reviews": { post: { summary: "Review a completed service booking", security: [{ bearerAuth: [] }], tags: ["Reviews"] } },
    "/fixitnow/admin/users": { get: { summary: "List users", security: [{ bearerAuth: [] }], tags: ["Admin"] } },
    "/fixitnow/admin/users/{id}": { patch: { summary: "Suspend or activate a user", security: [{ bearerAuth: [] }], tags: ["Admin"] } },
    "/fixitnow/admin/listings": { get: { summary: "List service listings", security: [{ bearerAuth: [] }], tags: ["Admin"] } },
    "/fixitnow/admin/bookings": { get: { summary: "List service bookings", security: [{ bearerAuth: [] }], tags: ["Admin"] } },
    "/fixitnow/admin/categories": {
      get: { summary: "List service categories", security: [{ bearerAuth: [] }], tags: ["Admin"] },
      post: { summary: "Create a service category", security: [{ bearerAuth: [] }], tags: ["Admin"] },
    },
    "/payments/create": { post: { summary: "Create a Stripe Checkout session for an accepted booking", security: [{ bearerAuth: [] }], tags: ["Payments"] } },
    "/payments/confirm": { post: { summary: "Verify a Stripe Checkout session with Stripe", security: [{ bearerAuth: [] }], tags: ["Payments"] } },
    "/payments": { get: { summary: "List the current user's payments", security: [{ bearerAuth: [] }], tags: ["Payments"] } },
    "/payments/{id}": { get: { summary: "Get the current user's payment", security: [{ bearerAuth: [] }], tags: ["Payments"] } },
    "/payments/webhook": { post: { summary: "Receive signed Stripe payment events", tags: ["Payments"] } },
  },
};
