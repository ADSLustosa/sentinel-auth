import { setTimeout as sleep } from "node:timers/promises";
import { Valkey } from "iovalkey";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SessionStore } from "../src/sessions/session-store.ts";
import { type StartedValkey, startValkey } from "./support/valkey.ts";

const timeouts = { idleSeconds: 1800, absoluteSeconds: 28_800 };
// 203.0.113.0/24 é reservado para documentação (RFC 5737): nunca é um IP real.
const client = { ipAddress: "203.0.113.7", userAgent: "test-agent/1.0" };

describe("SessionStore with Valkey 9", () => {
  let started: StartedValkey | undefined;
  let valkey: Valkey;

  beforeAll(async () => {
    started = await startValkey();
    valkey = new Valkey(started.url);
  }, 120_000);

  afterAll(async () => {
    await valkey?.quit();
    await started?.container.stop();
  });

  beforeEach(async () => {
    await valkey.flushall();
  });

  const onlyKey = async (): Promise<string> => {
    const keys = await valkey.keys("session:*");
    expect(keys).toHaveLength(1);
    return keys[0] ?? "";
  };

  it("issues a new 256-bit token per session and stores only its hash", async () => {
    const store = new SessionStore(valkey, timeouts);

    const first = await store.create("user-1", client);
    const second = await store.create("user-1", client);

    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second).not.toBe(first);
    const keys = await valkey.keys("*");
    // Sessões são strings; o índice por usuário é um hash do Valkey.
    expect(keys).toContain("user-sessions:user-1");
    const values = await Promise.all(
      keys.map(async (key) =>
        (await valkey.type(key)) === "hash"
          ? JSON.stringify(await valkey.hgetall(key))
          : valkey.get(key),
      ),
    );
    for (const text of [...keys, ...values]) {
      expect(text).not.toContain(first);
      expect(text).not.toContain(second);
    }
  });

  it("resolves a session by its token", async () => {
    let clock = 1_000_000;
    const store = new SessionStore(valkey, timeouts, () => clock);
    const token = await store.create("user-1", client);
    clock += 5_000;

    await expect(store.resolve(token)).resolves.toEqual({
      id: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/),
      userId: "user-1",
      createdAt: 1_000_000,
      lastSeenAt: 1_005_000,
      ipAddress: "203.0.113.7",
      userAgent: "test-agent/1.0",
    });
  });

  it("gives each session a public ID unrelated to its token", async () => {
    const store = new SessionStore(valkey, timeouts);
    const first = await store.create("user-1", client);
    const second = await store.create("user-1", client);

    const a = await store.resolve(first);
    const b = await store.resolve(second);

    // 16 bytes em base64url: 22 caracteres.
    expect(a?.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(b?.id).not.toBe(a?.id);
    expect(first).not.toContain(a?.id ?? "-");
    expect(await valkey.keys("*")).not.toContain(`session:${a?.id}`);
  });

  it("records the last use in Valkey, not only in the answer", async () => {
    let clock = 0;
    const store = new SessionStore(valkey, timeouts, () => clock);
    const token = await store.create("user-1", client);
    clock = 60_000;

    await store.resolve(token);

    const stored = JSON.parse((await valkey.get(await onlyKey())) ?? "{}");
    expect(stored.lastSeenAt).toBe(60_000);
  });

  it("keeps a missing User-Agent as null", async () => {
    const store = new SessionStore(valkey, timeouts);
    const token = await store.create("user-1", {
      ipAddress: "203.0.113.7",
      userAgent: null,
    });

    const session = await store.resolve(token);

    expect(session?.userAgent).toBeNull();
  });

  it("resolves nothing for an unknown or malformed token", async () => {
    const store = new SessionStore(valkey, timeouts);
    await store.create("user-1", client);

    await expect(store.resolve("a".repeat(43))).resolves.toBeUndefined();
    await expect(store.resolve("not a token")).resolves.toBeUndefined();
    await expect(store.resolve("")).resolves.toBeUndefined();
  });

  it("expires a session after the idle timeout", async () => {
    const store = new SessionStore(valkey, { ...timeouts, idleSeconds: 1 });
    const token = await store.create("user-1", client);

    await sleep(1_500);

    await expect(store.resolve(token)).resolves.toBeUndefined();
  });

  it("renews the idle timeout on every use", async () => {
    const store = new SessionStore(valkey, timeouts);
    const token = await store.create("user-1", client);
    await valkey.expire(await onlyKey(), 5);

    await store.resolve(token);

    expect(await valkey.ttl(await onlyKey())).toBeGreaterThan(1_790);
  });

  it("never renews past the absolute timeout", async () => {
    let clock = 0;
    const store = new SessionStore(valkey, timeouts, () => clock);
    const token = await store.create("user-1", client);
    clock = (timeouts.absoluteSeconds - 10) * 1000;

    await store.resolve(token);

    expect(await valkey.ttl(await onlyKey())).toBeLessThanOrEqual(10);
  });

  it("ends a session at the absolute timeout, even if it is in use", async () => {
    let clock = 0;
    const store = new SessionStore(valkey, timeouts, () => clock);
    const token = await store.create("user-1", client);
    clock = timeouts.absoluteSeconds * 1000;

    await expect(store.resolve(token)).resolves.toBeUndefined();
    expect(await valkey.keys("session:*")).toHaveLength(0);
  });

  it("destroys a session on the server", async () => {
    const store = new SessionStore(valkey, timeouts);
    const token = await store.create("user-1", client);

    await store.destroy(token);

    await expect(store.resolve(token)).resolves.toBeUndefined();
    expect(await valkey.keys("session:*")).toHaveLength(0);
  });

  const indexOf = (userId: string) => `user-sessions:${userId}`;

  it("lists a user's sessions, newest first, and no one else's", async () => {
    let clock = 1_000;
    const store = new SessionStore(valkey, timeouts, () => clock);
    const older = await store.create("user-1", client);
    clock = 2_000;
    const newer = await store.create("user-1", client);
    await store.create("user-2", client);

    const ids = (await store.list("user-1")).map((session) => session.id);

    expect(ids).toEqual([
      (await store.resolve(newer))?.id,
      (await store.resolve(older))?.id,
    ]);
  });

  it("drops expired sessions from the list and from the index", async () => {
    const store = new SessionStore(valkey, { ...timeouts, idleSeconds: 1 });
    await store.create("user-1", client);

    await sleep(1_500);

    await expect(store.list("user-1")).resolves.toEqual([]);
    expect(await valkey.hlen(indexOf("user-1"))).toBe(0);
  });

  it("removes a destroyed session from the index", async () => {
    const store = new SessionStore(valkey, timeouts);
    const token = await store.create("user-1", client);

    await store.destroy(token);

    await expect(store.list("user-1")).resolves.toEqual([]);
    expect(await valkey.hlen(indexOf("user-1"))).toBe(0);
  });

  it("keeps at most 10 sessions per user, revoking the oldest", async () => {
    let clock = 0;
    const store = new SessionStore(valkey, timeouts, () => clock);
    const tokens: string[] = [];
    for (let i = 0; i < 11; i++) {
      clock = i * 1_000;
      tokens.push(await store.create("user-1", client));
    }

    expect(await store.list("user-1")).toHaveLength(10);
    await expect(store.resolve(tokens[0] ?? "")).resolves.toBeUndefined();
    await expect(store.resolve(tokens[1] ?? "")).resolves.toBeDefined();
  });

  it("never keeps the index longer than a session can live", async () => {
    const store = new SessionStore(valkey, timeouts);

    await store.create("user-1", client);

    const ttl = await valkey.ttl(indexOf("user-1"));
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(timeouts.absoluteSeconds);
  });
});
