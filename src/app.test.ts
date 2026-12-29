import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { app } from "./app";

test("health, API documentation, and validation responses are available", async () => {
  const server = app.listen(0);
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 200);
    assert.deepEqual((await health.json() as { data: { marketplaces: string[] } }).data.marketplaces, [
      "rentnest",
      "gearup",
      "fixitnow",
    ]);

    const docs = await fetch(`${baseUrl}/openapi.json`);
    assert.equal(docs.status, 200);
    const specification = await docs.json() as { paths: Record<string, unknown> };
    assert.ok(specification.paths["/rentnest/listings"]);
    assert.ok(specification.paths["/gearup/bookings"]);
    assert.ok(specification.paths["/fixitnow/technicians"]);
    assert.ok(specification.paths["/payments/webhook"]);

    const invalidRegistration = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(invalidRegistration.status, 400);
    assert.deepEqual(
      Object.keys(await invalidRegistration.json() as Record<string, unknown>).sort(),
      ["errorDetails", "message", "success"],
    );
  } finally {
    server.close();
    server.closeAllConnections();
    await once(server, "close");
  }
});
