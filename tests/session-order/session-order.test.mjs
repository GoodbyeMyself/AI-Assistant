import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { InMemoryAgentStore } from "../../apps/agent-server/dist/modules/session/store.js";
import { createPostgresStorage } from "../../apps/agent-server/dist/index.js";

for (const backend of ["memory", "postgres"]) {
  test(
    `${backend}: newest sessions come first and identity isolation is preserved`,
    {
      skip: backend === "postgres" && !process.env.TEST_DATABASE_URL,
    },
    async (t) => {
      const url = process.env.TEST_DATABASE_URL;
      if (backend === "postgres") {
        assert.ok(new URL(url).pathname.endsWith("_test"), "Use a dedicated test database");
      }
      const storage = backend === "postgres" ? await createPostgresStorage(url, "test@1") : null;
      const store = storage?.store ?? new InMemoryAgentStore();
      const principal = {
        id: randomUUID(),
        tenantId: randomUUID(),
        displayName: "Session ordering test",
        permissionScopes: [],
        authorizedObjectIds: [],
      };
      t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
      try {
        const first = await store.createSession(principal, "standalone", "Oldest");
        t.mock.timers.tick(1000);
        const second = await store.createSession(principal, "assistant", "Middle");
        t.mock.timers.tick(1000);
        const third = await store.createSession(principal, "standalone", "Newest");
        assert.deepEqual(
          (await store.listSessions(principal)).map((s) => s.id),
          [third.id, second.id, first.id],
        );
        assert.deepEqual(await store.listSessions({ ...principal, id: randomUUID() }), []);
        assert.deepEqual(await store.listSessions({ ...principal, tenantId: randomUUID() }), []);
        await store.deleteSession(third.id, principal);
        assert.deepEqual(
          (await store.listSessions(principal)).map((s) => s.id),
          [second.id, first.id],
        );
      } finally {
        t.mock.timers.reset();
        await storage?.close();
      }
    },
  );
}
