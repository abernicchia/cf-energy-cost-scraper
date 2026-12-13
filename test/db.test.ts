import { afterEach, describe, expect, it, vi } from "vitest";
import { recordScraperRun } from "../src/db.ts";
import worker from "../src/index.ts";
import type { EmailBinding, WorkerEnv } from "../src/types.ts";

describe("recordScraperRun", () => {
	it("inserts an OK run and prunes rows beyond the last 20 in a single batch", async () => {
		const prepared: Array<{ sql: string; args: unknown[] }> = [];
		const mockDb = {
			prepare: vi.fn((sql: string) => ({
				bind: vi.fn((...args: unknown[]) => {
					const entry = { sql, args };
					prepared.push(entry);
					return entry;
				}),
			})),
			batch: vi.fn(async () => []),
		} as unknown as D1Database;

		await recordScraperRun(mockDb, "OK", null, "2026-12-13T08:00:00.000Z");

		expect(mockDb.batch).toHaveBeenCalledTimes(1);
		expect(prepared).toHaveLength(2);
		expect(prepared[0].sql).toContain("INSERT INTO scraper_runs");
		expect(prepared[0].args).toEqual(["2026-12-13T08:00:00.000Z", "OK", null]);
		expect(prepared[1].sql).toContain("DELETE FROM scraper_runs");
		expect(prepared[1].args).toEqual([20]);
	});

	it("inserts an ERROR run with the error message", async () => {
		const prepared: Array<{ sql: string; args: unknown[] }> = [];
		const mockDb = {
			prepare: vi.fn((sql: string) => ({
				bind: vi.fn((...args: unknown[]) => {
					const entry = { sql, args };
					prepared.push(entry);
					return entry;
				}),
			})),
			batch: vi.fn(async () => []),
		} as unknown as D1Database;

		await recordScraperRun(mockDb, "ERROR", "HTTP 503 Service Unavailable", "2026-12-13T08:00:00.000Z");

		expect(mockDb.batch).toHaveBeenCalledTimes(1);
		expect(prepared[0].args).toEqual([
			"2026-12-13T08:00:00.000Z",
			"ERROR",
			"HTTP 503 Service Unavailable",
		]);
		expect(prepared[1].args).toEqual([20]);
	});
});

describe("scheduled handler run logging", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("records ERROR and rethrows when scraping fails", async () => {
		vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response("Upstream error", { status: 502, statusText: "Bad Gateway" }),
		);

		const batches: Array<Array<{ sql: string; args: unknown[] }>> = [];
		const mockDb = {
			prepare: vi.fn((sql: string) => ({
				bind: vi.fn((...args: unknown[]) => ({ sql, args })),
			})),
			batch: vi.fn(async (stmts: Array<{ sql: string; args: unknown[] }>) => {
				batches.push(stmts);
				return [];
			}),
		} as unknown as D1Database;

		const env: WorkerEnv = {
			DB: mockDb,
			EMAIL: { send: vi.fn() } as EmailBinding,
		};

		await expect(
			worker.scheduled(
				{} as ScheduledController,
				env,
				{} as ExecutionContext,
			),
		).rejects.toThrow("HTTP 502 Bad Gateway");

		expect(batches).toHaveLength(1);
		expect(batches[0][0].sql).toContain("INSERT INTO scraper_runs");
		expect(batches[0][0].args[1]).toBe("ERROR");
		expect(batches[0][0].args[2]).toContain("HTTP 502 Bad Gateway");
		expect(batches[0][1].args).toEqual([20]);
	});
});
