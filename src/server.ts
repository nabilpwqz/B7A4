import { app } from "./app";
import { config } from "./config";
import { prisma } from "./db";

const server = app.listen(config.port, () => {
  console.log(`B7A4 Marketplace API listening on port ${config.port}`);
});

async function shutdown(signal: string) {
  console.log(`Received ${signal}; shutting down`);
  server.close(async (error) => {
    if (error) {
      console.error("HTTP server shutdown failed", error);
      process.exitCode = 1;
    }
    await prisma.$disconnect();
  });
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
