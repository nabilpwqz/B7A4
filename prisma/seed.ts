import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient, type Domain } from "@prisma/client";

const prisma = new PrismaClient();
const domains: Array<{ domain: Domain; categories: Array<[string, string]> }> = [
  { domain: "RENTNEST", categories: [["Apartment", "apartment"], ["House", "house"], ["Studio", "studio"]] },
  { domain: "GEARUP", categories: [["Cycling", "cycling"], ["Camping", "camping"], ["Fitness", "fitness"], ["Water sports", "water-sports"]] },
  { domain: "FIXITNOW", categories: [["Plumbing", "plumbing"], ["Electrical", "electrical"], ["Cleaning", "cleaning"], ["Painting", "painting"]] },
];

async function main() {
  const email = process.env.ADMIN_EMAIL ?? "admin@marketplace.local";
  const password = process.env.ADMIN_PASSWORD ?? "Admin123!ChangeMe";
  if (process.env.NODE_ENV === "production" && (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD)) {
    throw new Error("ADMIN_EMAIL and ADMIN_PASSWORD must be set in production");
  }
  if (password.length < 12) throw new Error("ADMIN_PASSWORD must be at least 12 characters");
  const passwordHash = await bcrypt.hash(password, 12);
  await prisma.user.upsert({
    where: { email: email.toLowerCase() },
    create: { name: "Platform Admin", email: email.toLowerCase(), passwordHash, role: "ADMIN" },
    update: { name: "Platform Admin", passwordHash, role: "ADMIN", domain: null, status: "ACTIVE" },
  });

  for (const group of domains) {
    for (const [name, slug] of group.categories) {
      await prisma.category.upsert({
        where: { domain_slug: { domain: group.domain, slug } },
        create: { domain: group.domain, name, slug },
        update: { name },
      });
    }
  }
  console.log(`Seeded admin ${email} and default marketplace categories`);
}

main()
  .catch((error: unknown) => {
    console.error("Database seed failed", error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
