# FixItNow 🔧

FixItNow is a backend API for a home-services marketplace. Customers can find service professionals and book jobs; technicians manage service listings, availability, and bookings; admins oversee users, bookings, and service categories.

## Features

- Customer and technician registration, login, and JWT authentication.
- Public service and technician browsing, including category, location, text, and price filters.
- Technician profile, service listing, and availability management.
- Customer booking, cancellation, and history.
- Booking status workflow: requested → accepted → paid → in progress → completed.
- Stripe Checkout payments, server-side payment verification, signed webhooks, and refunds for eligible cancellations.
- Reviews restricted to completed bookings.
- Admin tools for managing users, service listings, bookings, and categories.
- Request validation and consistent JSON error responses.
- OpenAPI documentation and Swagger UI.

## Tech stack

| Component | Technology |
|---|---|
| Runtime | Node.js 24+ |
| API | Express 5, TypeScript |
| Database | PostgreSQL, Prisma |
| Validation | Zod |
| Authentication | JWT, bcrypt |
| Payments | Stripe Checkout |
| API docs | OpenAPI 3.1, Swagger UI |

## Quick start

### Requirements

- Node.js 24+ and npm
- PostgreSQL
- Stripe test-mode secret key (for payment tests)

### Setup

1. Copy the environment template:

   ```powershell
   Copy-Item .env.example .env
   ```

2. Set `DATABASE_URL` and a random `JWT_SECRET` of at least 32 characters in `.env`. Add Stripe credentials to exercise payment routes.
3. Install dependencies, generate Prisma Client, apply the initial migration, and seed starter records:

   ```sh
   npm install
   npm run db:generate
   npx prisma migrate dev --name init
   npm run db:seed
   ```

4. Start the development server:

   ```sh
   npm run dev
   ```

The API defaults to `http://localhost:3000`. Check `GET /health` for service status.

## Environment variables

| Variable | Required | Description |
|---|:---:|---|
| `DATABASE_URL` | Yes | PostgreSQL connection string for Prisma. |
| `JWT_SECRET` | Yes | Token signing secret; use at least 32 random characters. |
| `JWT_EXPIRES_IN` | No | JWT lifetime; default `7d`. |
| `PORT` | No | HTTP port; default `3000`. |
| `STRIPE_SECRET_KEY` | For payments | Stripe secret API key; use a test key locally. |
| `STRIPE_WEBHOOK_SECRET` | For webhooks | Stripe CLI/dashboard webhook signing secret. |
| `CLIENT_URL` | No | Base URL used for Stripe return links. |
| `CORS_ORIGINS` | No | Comma-separated allowed browser origins. |
| `ADMIN_EMAIL` | For seed | Admin email; defaults to `admin@fixitnow.local`. |
| `ADMIN_PASSWORD` | For seed | Admin password; at least 12 characters. Required in production. |

Keep `.env` private and never deploy the development admin password.

## API documentation

- Swagger UI: `GET /api-docs`
- OpenAPI JSON: `GET /openapi.json`
- Health: `GET /health`

All routes below are relative to `http://localhost:3000`.

### Roles

| Role | Permissions |
|---|---|
| `CUSTOMER` | Browse services and technicians, create/cancel bookings, pay, and review completed jobs. |
| `TECHNICIAN` | Manage technician profile, services, availability, and assigned bookings. |
| `ADMIN` | Manage users, listings, bookings, and service categories. |

Registration payloads must use `"domain": "FIXITNOW"` and role `CUSTOMER` or `TECHNICIAN`. Protected routes require:

```http
Authorization: Bearer <JWT>
```

### Authentication

| Method | Path | Access |
|---|---|---|
| `POST` | `/api/auth/register` | Public |
| `POST` | `/api/auth/login` | Public |
| `GET` | `/api/auth/me` | Authenticated |
| `PATCH` | `/api/auth/me` | Authenticated |

### Services and technicians

| Method | Path | Access | Description |
|---|---|---|---|
| `GET` | `/api/fixitnow/categories` | Public | List service categories. |
| `GET` | `/api/fixitnow/listings` | Public | Search services by `categoryId`, `location`, `q`, `minPrice`, `maxPrice`; supports `page` and `limit`. |
| `GET` | `/api/fixitnow/listings/:id` | Public | Service details and reviews. |
| `GET` | `/api/fixitnow/technicians` | Public | Find active technicians and their services. |
| `GET` | `/api/fixitnow/technicians/:id` | Public | Get technician profile and services. |
| `GET` | `/api/fixitnow/provider/listings` | Technician | List the signed-in technician's service listings. |
| `POST` | `/api/fixitnow/provider/listings` | Technician | Create a service listing. |
| `PUT` | `/api/fixitnow/provider/listings/:id` | Listing owner | Update a service listing. |
| `DELETE` | `/api/fixitnow/provider/listings/:id` | Listing owner | Delete a listing without active bookings. |
| `PUT` | `/api/fixitnow/technician/profile` | Technician | Update name, bio, skills, experience, and contact details. |
| `PUT` | `/api/fixitnow/technician/availability` | Technician | Replace availability slots. |

Listing creation requires `categoryId`, `name`, `description`, `location`, and positive `price`. The default price unit is `hour`; `booking` is also supported.

### Bookings and reviews

| Method | Path | Access | Description |
|---|---|---|---|
| `POST` | `/api/fixitnow/bookings` | Customer | Request a technician booking. |
| `GET` | `/api/fixitnow/bookings` | Customer | List the signed-in customer's bookings. |
| `GET` | `/api/fixitnow/bookings/:id` | Booking owner | Get booking details. |
| `PATCH` | `/api/fixitnow/bookings/:id/cancel` | Customer | Cancel an eligible booking. |
| `GET` | `/api/fixitnow/provider/bookings` | Technician | List incoming bookings. |
| `PATCH` | `/api/fixitnow/provider/bookings/:id` | Booking technician | Accept, decline, or update booking status. |
| `POST` | `/api/fixitnow/reviews` | Customer | Review a completed booking. |

Booking requests require `listingId`, future ISO 8601 `startsAt` and `endsAt` timestamps, and may include `notes`. The selected time must fit inside a technician availability slot.

Technician status transitions:

- `REQUESTED` → `ACCEPTED` or `DECLINED`
- `PAID` → `IN_PROGRESS`
- `IN_PROGRESS` → `COMPLETED`

Customers may cancel `REQUESTED`, `ACCEPTED`, or `PAID` bookings. Cancelling a paid booking requests a Stripe refund.

### Payments

| Method | Path | Access | Description |
|---|---|---|---|
| `POST` | `/api/payments/create` | Booking customer | Create a Stripe Checkout session after technician acceptance. |
| `POST` | `/api/payments/confirm` | Booking customer | Verify Checkout status with Stripe. |
| `GET` | `/api/payments` | Authenticated customer | List payment history. |
| `GET` | `/api/payments/:id` | Payment owner | Get payment details. |
| `POST` | `/api/payments/webhook` | Stripe signature | Receive signed Stripe events. |

Payments are charged in USD. Use Stripe's server-verified payment status; a browser redirect alone is not proof of payment.

### Admin

All admin endpoints require an `ADMIN` token.

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/fixitnow/admin/users` | List users. |
| `PATCH` | `/api/fixitnow/admin/users/:id` | Set user status to `ACTIVE` or `SUSPENDED`. |
| `GET` | `/api/fixitnow/admin/listings` | List service listings. |
| `GET` | `/api/fixitnow/admin/bookings` | List bookings. |
| `GET` | `/api/fixitnow/admin/categories` | List categories. |
| `POST` | `/api/fixitnow/admin/categories` | Create a category using `name` and slug-formatted `slug`. |

### Example requests

Register a customer:

```json
{
  "name": "Avery Customer",
  "email": "avery@example.com",
  "password": "a-strong-password",
  "domain": "FIXITNOW",
  "role": "CUSTOMER",
  "location": "Dhaka"
}
```

Create a booking:

```json
{
  "listingId": "<service-listing-id>",
  "startsAt": "2027-01-15T09:00:00+06:00",
  "endsAt": "2027-01-15T10:00:00+06:00",
  "notes": "Please call before arriving."
}
```

Successful responses use `{ "success": true, "message": "...", "data": ... }`. Errors use the consistent shape:

```json
{
  "success": false,
  "message": "Input validation failed",
  "errorDetails": [
    { "path": "email", "message": "Invalid email address" }
  ]
}
```

## Stripe webhook testing

1. Set `STRIPE_SECRET_KEY` in `.env` and start the API.
2. Run the Stripe CLI listener:

   ```sh
   stripe listen --forward-to localhost:3000/api/payments/webhook
   ```

3. Copy the printed `whsec_...` secret to `STRIPE_WEBHOOK_SECRET` and restart the API.

The endpoint verifies Stripe's signature against the raw request body. Configure `/api/payments/webhook` with the matching events and signing secret in the Stripe Dashboard for production.

## Database and seed data

The schema is in [`prisma/schema.prisma`](./prisma/schema.prisma). It contains FixItNow users, service categories, service listings, bookings, payments, reviews, and technician availability.

Apply migrations locally:

```sh
npx prisma migrate dev --name <migration-name>
```

Seed default plumbing, electrical, cleaning, and painting categories and an admin:

```sh
npm run db:seed
```

The development seed account defaults to `admin@fixitnow.local` / `Admin123!ChangeMe`. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` to override it. The production seed requires both variables and a password of at least 12 characters; replace the development credentials before deployment.

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Run with automatic reload. |
| `npm run build` | Compile TypeScript into `dist/`. |
| `npm start` | Start the compiled API. |
| `npm test` | Run API smoke tests. |
| `npm run db:generate` | Generate Prisma Client. |
| `npm run db:migrate` | Run Prisma's development migration command. |
| `npm run db:seed` | Seed admin and FixItNow categories. |

Before deploying, run:

```sh
npm test
npm run build
npm audit
```

## Deployment

- Configure production secrets in your hosting provider.
- Provision PostgreSQL and apply migrations with `npx prisma migrate deploy`.
- Build with `npm run build`; start with `npm start`.
- Configure Stripe webhook delivery and its signing secret.
- Restrict `CORS_ORIGINS` to approved browser origins.
- Replace development admin credentials and set a strong, unique JWT secret.
