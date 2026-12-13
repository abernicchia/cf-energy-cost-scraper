import { describe, expect, it, vi } from "vitest";
import { processEnergyCostType } from "../src/index.ts";
import {
	parseEuropeanFloat,
	parseItalianMonthDate,
	parseRowsToEntries,
} from "../src/scraper.ts";
import type { EmailBinding, EmailPayload, WorkerEnv } from "../src/types.ts";

describe("parseItalianMonthDate", () => {
	it("parses lowercase, capitalized, and 4-letter Italian months", () => {
		expect(parseItalianMonthDate("mag 24")).toBe("2024-05-01");
		expect(parseItalianMonthDate("Nov 26")).toBe("2026-11-01");
		expect(parseItalianMonthDate("Sett 26")).toBe("2026-09-01");
		expect(parseItalianMonthDate("Set 26")).toBe("2026-09-01");
		expect(parseItalianMonthDate("Gen 2026")).toBe("2026-01-01");
		expect(parseItalianMonthDate("Dic 25")).toBe("2025-12-01");
	});

	it("returns null for invalid inputs", () => {
		expect(parseItalianMonthDate("Mese")).toBeNull();
		expect(parseItalianMonthDate("Foo 26")).toBeNull();
		expect(parseItalianMonthDate("")).toBeNull();
	});
});

describe("parseEuropeanFloat", () => {
	it("parses comma and dot decimals", () => {
		expect(parseEuropeanFloat("0,248848")).toBeCloseTo(0.248848);
		expect(parseEuropeanFloat(" 0,114406 ")).toBeCloseTo(0.114406);
		expect(parseEuropeanFloat("0.39")).toBeCloseTo(0.39);
	});

	it("returns null for non-numeric values", () => {
		expect(parseEuropeanFloat("€/Smc")).toBeNull();
		expect(parseEuropeanFloat("")).toBeNull();
	});
});

describe("parseRowsToEntries", () => {
	it("extracts valid date/cost pairs and skips header rows", () => {
		const rows = [
			["Mese", "MONORARIO €/kWh", "F1 €/kWh"],
			["Nov 26", "0,248848", "0,274265"],
			["Sett 26", "0,207542", "0,206350"],
		];
		expect(parseRowsToEntries(rows)).toEqual([
			{ date: "2026-11-01", cost: 0.248848 },
			{ date: "2026-09-01", cost: 0.207542 },
		]);
	});
});

describe("processEnergyCostType", () => {
	function createMockEnv(latestDate: string | null) {
		const inserted: Array<{ date: string; cost: number }> = [];
		const sentEmails: EmailPayload[] = [];

		const mockDb = {
			prepare: vi.fn((sql: string) => ({
				first: vi.fn(async () => ({ max_time: latestDate })),
				bind: vi.fn((date: string, cost: number) => ({ sql, date, cost })),
			})),
			batch: vi.fn(async (stmts: Array<{ date: string; cost: number }>) => {
				for (const stmt of stmts) {
					inserted.push({ date: stmt.date, cost: stmt.cost });
				}
				return [];
			}),
		} as unknown as D1Database;

		const mockEmail: EmailBinding = {
			send: vi.fn(async (payload: EmailPayload) => {
				sentEmails.push(payload);
				return { messageId: "test-msg-1" };
			}),
		};

		const env: WorkerEnv = {
			DB: mockDb,
			EMAIL: mockEmail,
			ECS_ENERGYCOSTSCRAPER_MAIL_FROM: "bot@example.com",
			ECS_ENERGYCOSTSCRAPER_MAIL_TO: "user@example.com",
		};

		return { env, inserted, sentEmails };
	}

	it("inserts new entries and sends an email alert when latest price is below reference", async () => {
		const { env, inserted, sentEmails } = createMockEnv("2026-10-01");

		const result = await processEnergyCostType(
			env,
			"pun",
			[
				{ date: "2026-11-01", cost: 0.09 },
				{ date: "2026-10-01", cost: 0.15 },
			],
			0.11,
		);

		expect(inserted).toEqual([{ date: "2026-11-01", cost: 0.09 }]);
		expect(result.insertedCount).toBe(1);
		expect(result.alertSent).toBe(true);
		expect(sentEmails).toHaveLength(1);
		expect(sentEmails[0].to).toBe("user@example.com");
		expect(sentEmails[0].from).toBe("bot@example.com");
		expect(sentEmails[0].subject).toContain("PUN");
		expect(sentEmails[0].text).toContain("0.09 EUR");
		expect(sentEmails[0].html).toContain("0.09 EUR");
	});

	it("does not insert or email when no newer entries exist", async () => {
		const { env, inserted, sentEmails } = createMockEnv("2026-11-01");

		const result = await processEnergyCostType(
			env,
			"psv",
			[{ date: "2026-11-01", cost: 0.25 }],
			0.39,
		);

		expect(inserted).toHaveLength(0);
		expect(result.insertedCount).toBe(0);
		expect(result.alertSent).toBe(false);
		expect(sentEmails).toHaveLength(0);
	});
});
