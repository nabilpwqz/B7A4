export const openApiDocument = {
  openapi: "3.1.0",
  info: {
    title: "B7A4 Marketplace API",
    version: "1.0.0",
    description: "Combined RentNest, GearUp, and FixItNow API. Use the marketplace-specific base path for domain-scoped operations.",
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
      Domain: { type: "string", enum: ["RENTNEST", "GEARUP", "FIXITNOW"] },
      ListingInput: {
        type: "object",
        required: ["categoryId", "name", "description", "location", "price"],
        properties: {
          categoryId: { type: "string" },
          name: { type: "string" },
          description: { type: "string" },
          location: { type: "string" },
          price: { type: "number", exclusiveMinimum: 0 },
          priceUnit: { type: "string", enum: ["day", "hour", "booking"] },
          stock: { type: "integer", minimum: 1 },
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
          quantity: { type: "integer", minimum: 1, default: 1 },
          notes: { type: "string" },
        },
      },
    },
  },
  paths: {
    "/auth/register": { post: { summary: "Register a customer or provider", tags: ["Authentication"] } },
    "/auth/login": { post: { summary: "Log in and receive a JWT", tags: ["Authentication"] } },
    "/auth/me": {
      get: { summary: "Get the current user", security: [{ bearerAuth: [] }], tags: ["Authentication"] },
      patch: { summary: "Update the current user's profile", security: [{ bearerAuth: [] }], tags: ["Authentication"] },
  },
};
