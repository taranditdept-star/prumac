import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  checkStartReading,
  checkEndReading,
  isConfirmable,
  issueMessage,
} from "../../lib/trips/reading-checks";

describe("start reading checks", () => {
  it("passes a normal start", () => {
    expect(checkStartReading(203_560, 203_560)).toBeNull();
    expect(checkStartReading(203_600.4, 203_560)).toBeNull();
  });
  it("tolerates rounding up to 1 km below", () => {
    expect(checkStartReading(203_559.2, 203_560)).toBeNull();
  });
  it("flags a start below the last end", () => {
    const i = checkStartReading(203_500, 203_560);
    expect(i?.code).toBe("start_below_last");
    expect(issueMessage(i!)).toContain("lower than the last one (203,560 km)");
    expect(isConfirmable(i!)).toBe(true);
  });
  it("flags Arnold's typo (205385 after 203560) as a jump", () => {
    const i = checkStartReading(205_385, 203_560);
    expect(i?.code).toBe("start_jump");
    expect(issueMessage(i!)).toContain("1,825 km more");
  });
  it("ignores a missing last reading", () => {
    expect(checkStartReading(10, null)).toBeNull();
  });
});

describe("end reading checks", () => {
  it("blocks end below start, and it cannot be confirmed", () => {
    const i = checkEndReading(99.9, 100);
    expect(i?.code).toBe("end_below_start");
    expect(isConfirmable(i!)).toBe(false);
  });
  it("warns on a trip over 1,000 km", () => {
    expect(checkEndReading(1_100.1, 100)?.code).toBe("long_trip");
    expect(checkEndReading(1_100, 100)).toBeNull();
  });
  it("keeps decimals", () => {
    expect(checkEndReading(100.1, 100)).toBeNull();
  });
});

// ── Minimal in-memory IndexedDB, enough for lib/offline/outbox.ts ──────────
function fakeIndexedDB() {
  const stores = new Map<string, Map<string, unknown>>();
  const later = (fn: () => void) => setTimeout(fn, 0);
  return {
    open() {
      const req: Record<string, unknown> & { result?: unknown } = {};
      later(() => {
        const db = {
          objectStoreNames: { contains: (n: string) => stores.has(n) },
          createObjectStore: (n: string) => { stores.set(n, new Map()); },
          close() {},
          transaction(name: string) {
            const tx: Record<string, unknown> = {};
            const map = stores.get(name)!;
            const done = () => later(() => (tx.oncomplete as (() => void) | undefined)?.());
            tx.objectStore = () => ({
              put: (v: { client_ref: string }) => { map.set(v.client_ref, structuredClone(v)); done(); },
              delete: (k: string) => { map.delete(k); done(); },
              clear: () => { map.clear(); done(); },
              getAll: () => {
                const r: Record<string, unknown> = {};
                later(() => { r.result = [...map.values()]; (r.onsuccess as () => void)(); done(); });
                return r;
              },
            });
            return tx;
          },
        };
        req.result = db;
        if (!stores.has("queue")) (req.onupgradeneeded as () => void)?.();
        (req.onsuccess as () => void)();
      });
      return req;
    },
  };
}

describe("offline outbox", () => {
  beforeEach(() => {
    vi.resetModules();
    const ls = new Map<string, string>();
    vi.stubGlobal("indexedDB", fakeIndexedDB());
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => ls.get(k) ?? null,
      setItem: (k: string, v: string) => ls.set(k, v),
      removeItem: (k: string) => ls.delete(k),
    });
    vi.stubGlobal("navigator", { onLine: true });
  });

  it("makes real v4 uuids even without crypto.randomUUID", async () => {
    vi.stubGlobal("crypto", { getRandomValues: (b: Uint8Array) => b.fill(7) });
    const { newClientRef } = await import("../../lib/offline/outbox");
    expect(newClientRef()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    vi.unstubAllGlobals();
  });

  it("keeps items while offline, sends in order once online", async () => {
    const ob = await import("../../lib/offline/outbox");
    await ob.enqueue("trip_start", { start_odometer_km: "100" }, "11111111-1111-4111-8111-111111111111");
    await new Promise((r) => setTimeout(r, 2));
    await ob.enqueue("trip_end", { start_client_ref: "11111111-1111-4111-8111-111111111111", end_odometer_km: "150.4" });
    vi.stubGlobal("navigator", { onLine: false });
    expect((await ob.flush()).remaining).toBe(2);

    vi.stubGlobal("navigator", { onLine: true });
    const sent: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body).kind);
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    const r = await ob.flush();
    expect(sent).toEqual(["trip_start", "trip_end"]);
    expect(r).toEqual({ sent: 2, failed: 0, remaining: 0 });
  });

  it("does not drop work when the session redirected to login (200 HTML)", async () => {
    const ob = await import("../../lib/offline/outbox");
    await ob.enqueue("trip_start", { start_odometer_km: "100" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>login</html>", { status: 200 })));
    expect((await ob.flush()).remaining).toBe(1);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    expect((await ob.flush()).remaining).toBe(1);
  });

  it("drops a refused item and remembers why", async () => {
    const ob = await import("../../lib/offline/outbox");
    await ob.enqueue("trip_start", { start_odometer_km: "1" });
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response(JSON.stringify({ error: "This reading is lower than the last one" }), { status: 422 })));
    expect(await ob.flush()).toEqual({ sent: 0, failed: 1, remaining: 0 });
    expect(ob.rejectedItems()[0].error).toContain("lower than the last one");
  });
});
