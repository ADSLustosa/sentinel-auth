import { Valkey } from "iovalkey";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SlidingWindowLimiter } from "../src/rate-limit/sliding-window.ts";
import { type StartedValkey, startValkey } from "./support/valkey.ts";

const perMinute = (limit: number) => ({ limit, windowSeconds: 60 });

describe("SlidingWindowLimiter with Valkey 9", () => {
  let started: StartedValkey | undefined;
  let valkey: Valkey;
  let clock = 0;
  let limiter: SlidingWindowLimiter;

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
    clock = 0;
    limiter = new SlidingWindowLimiter(valkey, () => clock);
  });

  const consumeTimes = async (times: number, limit: number) => {
    const allowed: boolean[] = [];
    for (let i = 0; i < times; i++) {
      allowed.push((await limiter.consume("ip", perMinute(limit))).allowed);
    }
    return allowed;
  };

  it("allows up to the limit and then blocks", async () => {
    expect(await consumeTimes(4, 3)).toEqual([true, true, true, false]);
  });

  it("does not count a blocked attempt", async () => {
    await consumeTimes(5, 3);

    expect(await valkey.get("rate:ip:0")).toBe("3");
  });

  it("weighs the previous window, so there is no burst at the boundary", async () => {
    clock = 1_000;
    await consumeTimes(10, 10);
    // Metade da janela seguinte: a anterior ainda pesa 10 × 0,5 = 5.
    clock = 90_000;

    const allowed = await consumeTimes(10, 10);

    expect(allowed.filter(Boolean)).toHaveLength(5);
  });

  it("tells how long to wait before the next attempt fits", async () => {
    await consumeTimes(3, 3);
    clock = 10_000;

    const decision = await limiter.consume("ip", perMinute(3));

    expect(decision).toEqual({ allowed: false, retryAfterSeconds: 50 });
  });

  it("peek never counts and add always counts", async () => {
    for (let i = 0; i < 3; i++) {
      await limiter.add("account", perMinute(2));
    }

    const first = await limiter.peek("account", perMinute(2));
    const second = await limiter.peek("account", perMinute(2));

    expect(first.allowed).toBe(false);
    expect(second).toEqual(first);
    expect(await valkey.get("rate:account:0")).toBe("3");
  });

  it("keeps each key apart", async () => {
    await consumeTimes(3, 3);

    const other = await limiter.consume("another-ip", perMinute(3));

    expect(other).toEqual({ allowed: true, retryAfterSeconds: 0 });
  });

  it("lets the counters expire after two windows", async () => {
    await consumeTimes(1, 3);

    const ttl = await valkey.pttl("rate:ip:0");

    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(120_000);
  });
});
