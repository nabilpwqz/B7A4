import "dotenv/config";
import { PrismaClient, type Domain } from "@prisma/client";

const prisma = new PrismaClient();
const domains: Array<{ domain: Domain; categories: Array<[string, string]> }> = [
  { domain: "RENTNEST", categories: [["Apartment", "apartment"], ["House", "house"], ["Studio", "studio"]] },
  { domain: "GEARUP", categories: [["Cycling", "cycling"], ["Camping", "camping"], ["Fitness", "fitness"], ["Water sports", "water-sports"]] },
  { domain: "FIXITNOW", categories: [["Plumbing", "plumbing"], ["Electrical", "electrical"], ["Cleaning", "cleaning"], ["Painting", "painting"]] },
];

async function main() {
  for (const group of domains) {
    for (const [name, slug] of group.categories) {
      await prisma.category.upsert({
        where: { domain_slug: { domain: group.domain, slug } },
        create: { domain: group.domain, name, slug },
        update: { name },
      });
    }
  }
  console.log("Seeded default marketplace categories");
}

main()
  .catch((error: unknown) => {
    console.error("Database seed failed", error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
