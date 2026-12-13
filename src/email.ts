import type { EmailBinding, EnergyCostEntry, EnergyCostType } from "./types.ts";

export interface AlertEmailParams {
	to: string;
	from: string;
	energyType: EnergyCostType;
	entry: EnergyCostEntry;
	referenceCost: number;
}

/**
 * Sends a price-drop alert email using the Cloudflare Email Routing / Email Service `send_email` binding.
 */
export async function sendPriceAlertEmail(
	emailBinding: EmailBinding,
	params: AlertEmailParams,
): Promise<void> {
	const energyLabel = params.energyType.toUpperCase();
	const percentageDiscount = (
		((params.referenceCost - params.entry.cost) * 100) /
		params.entry.cost
	).toFixed(2);

	const subject = `Energy Cost Scraper - ${energyLabel} market price getting lower!`;
	const text =
		`${energyLabel} market price ${params.entry.cost} EUR (${params.entry.date}) ` +
		`is lower than your current bill price ${params.referenceCost} EUR ` +
		`with a discount of ${percentageDiscount}%.\n` +
		`Please, look for alternative energy providers!`;

	const html =
		`<p><strong>${energyLabel}</strong> market price <strong>${params.entry.cost} EUR</strong> ` +
		`(${params.entry.date}) is lower than your current bill price ` +
		`<strong>${params.referenceCost} EUR</strong> with a discount of ` +
		`<strong>${percentageDiscount}%</strong>.</p>` +
		`<p>Please, look for alternative energy providers!</p>`;

	console.log(
		`[email:sendPriceAlertEmail] ${energyLabel} market price [${params.entry.cost} EUR] ` +
			`is lower than current paid price [${params.referenceCost} EUR], ` +
			`discount [${percentageDiscount}%], sending email alert via Cloudflare Email binding...`,
	);

	try {
		const result = await emailBinding.send({
			to: params.to,
			from: params.from,
			subject,
			text,
			html,
		});
		if (result && "messageId" in result && result.messageId) {
			console.log(`[email:sendPriceAlertEmail] alert sent (messageId: ${result.messageId})`);
		}
	} catch (error) {
		const code =
			error instanceof Error && "code" in error
				? String((error as { code?: unknown }).code)
				: undefined;
		const message = error instanceof Error ? error.message : String(error);
		console.error(
			`[email:sendPriceAlertEmail] error sending email${code ? ` (${code})` : ""}: ${message}`,
		);
		throw error;
	}
}
