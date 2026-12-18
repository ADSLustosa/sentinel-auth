import { setTimeout as sleep } from "node:timers/promises";
import { Valkey } from "iovalkey";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SessionStore } from "../src/sessions/session-store.ts";
import { type StartedValkey, startValkey } from "./support/valkey.ts";

const timeouts = { idleSeconds: 1800, absoluteSeconds: 28_800 };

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

    const first = await store.create("user-1");
    const second = await store.create("user-1");

    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second).not.toBe(first);
    const keys = await valkey.keys("*");
    const values = await Promise.all(keys.map((key) => valkey.get(key)));
    for (const text of [...keys, ...values]) {
      expect(text).not.toContain(first);
      expect(text).not.toContain(second);
    }
  });

  it("resolves a session by its token", async () => {
    let clock = 1_000_000;
    const store = new SessionStore(valkey, timeouts, () => clock);
    const token = await store.create("user-1");
    clock += 5_000;

    await expect(store.resolve(token)).resolves.toEqual({
      userId: "user-1",
      createdAt: 1_000_000,
    });
  });

  it("resolves nothing for an unknown or malformed token", async () => {
    const store = new SessionStore(valkey, timeouts);
    await store.create("user-1");

    await expect(store.resolve("a".repeat(43))).resolves.toBeUndefined();
    await expect(store.resolve("not a token")).resolves.toBeUndefined();
    await expect(store.resolve("")).resolves.toBeUndefined();
  });

  it("expires a session after the idle timeout", async () => {
    const store = new SessionStore(valkey, { ...timeouts, idleSeconds: 1 });
    const token = await store.create("user-1");

    await sleep(1_500);

    await expect(store.resolve(token)).resolves.toBeUndefined();
  });

  it("renews the idle timeout on every use", async () => {
    const store = new SessionStore(valkey, timeouts);
    const token = await store.create("user-1");
    await valkey.expire(await onlyKey(), 5);

    await store.resolve(token);

    expect(await valkey.ttl(await onlyKey())).toBeGreaterThan(1_790);
  });

  it("never renews past the absolute timeout", async () => {
    let clock = 0;
    const store = new SessionStore(valkey, timeouts, () => clock);
    const token = await store.create("user-1");
    clock = (timeouts.absoluteSeconds - 10) * 1000;

    await store.resolve(token);

    expect(await valkey.ttl(await onlyKey())).toBeLessThanOrEqual(10);
  });

  it("ends a session at the absolute timeout, even if it is in use", async () => {
    let clock = 0;
    const store = new SessionStore(valkey, timeouts, () => clock);
    const token = await store.create("user-1");
    clock = timeouts.absoluteSeconds * 1000;

    await expect(store.resolve(token)).resolves.toBeUndefined();
    expect(await valkey.keys("session:*")).toHaveLength(0);
  });

  it("destroys a session on the server", async () => {
    const store = new SessionStore(valkey, timeouts);
    const token = await store.create("user-1");

    await store.destroy(token);

    await expect(store.resolve(token)).resolves.toBeUndefined();
    expect(await valkey.keys("session:*")).toHaveLength(0);
  });
});
