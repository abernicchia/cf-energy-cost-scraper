import { describe, expect, it, vi } from "vitest";
import { sendPriceAlertEmail } from "../src/email.ts";
import type { EmailBinding, EmailPayload } from "../src/types.ts";

describe("sendPriceAlertEmail", () => {
	it("sends a formatted alert email via the email binding", async () => {
		const sent: EmailPayload[] = [];
		const mockBinding: EmailBinding = {
			send: vi.fn(async (payload: EmailPayload) => {
				sent.push(payload);
				return { messageId: "msg-123" };
			}),
		};

		await sendPriceAlertEmail(mockBinding, {
			to: "tmp@gmail.com",
			from: "bot@kinetics.top",
			energyType: "pun",
			entry: { date: "2026-11-01", cost: 0.1 },
			referenceCost: 0.14,
		});

		expect(mockBinding.send).toHaveBeenCalledTimes(1);
		expect(sent).toHaveLength(1);
		expect(sent[0]).toMatchObject({
			to: "tmp@gmail.com",
			from: "bot@kinetics.top",
			subject: "Energy Cost Scraper - PUN market price getting lower!",
		});
		expect(sent[0].text).toContain("PUN market price 0.1 EUR (2026-11-01)");
		expect(sent[0].text).toContain("0.14 EUR");
		expect(sent[0].text).toContain("40.00%");
		expect(sent[0].html).toContain("<strong>PUN</strong>");
		expect(sent[0].html).toContain("<strong>0.1 EUR</strong>");
		expect(sent[0].html).toContain("<strong>40.00%</strong>");
	});

	it("propagates errors thrown by the email binding", async () => {
		const mockBinding: EmailBinding = {
			send: vi.fn(async () => {
				throw new Error("destination address not verified");
			}),
		};

		await expect(
			sendPriceAlertEmail(mockBinding, {
				to: "tmp@gmail.com",
				from: "bot@kinetics.top",
				energyType: "psv",
				entry: { date: "2026-11-01", cost: 0.3 },
				referenceCost: 0.39,
			}),
		).rejects.toThrow("destination address not verified");
	});
});
