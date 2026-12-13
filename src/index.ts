import { getLatestEntryDate, insertCostEntries, recordScraperRun } from "./db.ts";
import { sendPriceAlertEmail } from "./email.ts";
import { extractTablesFromResponse } from "./scraper.ts";
import type {
	EnergyCostEntry,
	EnergyCostType,
	ScrapeTypeResult,
	WorkerEnv,
} from "./types.ts";

const DEFAULTS = {
	siteUrl: "https://www.acea.it/tariffe-indici",
	punTableIndex: 0,
	psvTableIndex: 1,
	punReferenceCost: 0.11,
	psvReferenceCost: 0.39,
	mailFrom: "bot@kinetics.top",
	mailTo: "tmp@gmail.com",
} as const;

function parseNumberEnv(value: string | undefined, fallback: number): number {
	if (!value) {
		return fallback;
	}
	const parsed = Number.parseFloat(value);
	return Number.isFinite(parsed) ? parsed : fallback;
}

function parseIntEnv(value: string | undefined, fallback: number): number {
	if (!value) {
		return fallback;
	}
	const parsed = Number.parseInt(value, 10);
	return Number.isFinite(parsed) ? parsed : fallback;
}

function isVerboseDebug(env: WorkerEnv): boolean {
	return parseIntEnv(env.ECS_ENERGYCOSTSCRAPER_DEBUG, 0) > 1000;
}

export async function processEnergyCostType(
	env: WorkerEnv,
	energyType: EnergyCostType,
	entries: EnergyCostEntry[],
	referenceCost: number,
): Promise<ScrapeTypeResult> {
	if (entries.length === 0) {
		throw new Error(
			`No entries found for ${energyType.toUpperCase()}; check if the source page table structure changed`,
		);
	}

	const verbose = isVerboseDebug(env);
	for (const entry of entries) {
		console.log(`[${energyType}] ${entry.date} ${entry.cost}`);
	}

	const latestStoredDate = await getLatestEntryDate(env.DB, energyType);
	if (verbose) {
		console.log(`[index:processEnergyCostType] latest ${energyType} entry in DB: ${latestStoredDate}`);
	}

	const newEntries = entries.filter((entry) => entry.date > latestStoredDate);
	if (newEntries.length === 0) {
		console.log(`[index:processEnergyCostType] no new ${energyType} cost entries found`);
		return {
			type: energyType,
			scrapedCount: entries.length,
			insertedCount: 0,
			latestDate: latestStoredDate,
			latestCost: null,
			alertSent: false,
		};
	}

	console.log(
		`[index:processEnergyCostType] ${newEntries.length} new ${energyType} cost entries found`,
	);
	await insertCostEntries(env.DB, energyType, newEntries, verbose);

	const mostRecentEntry = entries.reduce((latest, current) =>
		current.date > latest.date ? current : latest,
	);

	let alertSent = false;
	if (mostRecentEntry.cost < referenceCost) {
		await sendPriceAlertEmail(env.EMAIL, {
			to: env.ECS_ENERGYCOSTSCRAPER_MAIL_TO || DEFAULTS.mailTo,
			from: env.ECS_ENERGYCOSTSCRAPER_MAIL_FROM || DEFAULTS.mailFrom,
			energyType,
			entry: mostRecentEntry,
			referenceCost,
		});
		alertSent = true;
	}

	return {
		type: energyType,
		scrapedCount: entries.length,
		insertedCount: newEntries.length,
		latestDate: mostRecentEntry.date,
		latestCost: mostRecentEntry.cost,
		alertSent,
	};
}

export async function runScraper(env: WorkerEnv): Promise<ScrapeTypeResult[]> {
	const siteUrl = env.ECS_ENERGYCOSTSCRAPER_SITEURL || DEFAULTS.siteUrl;
	const punTableIndex = parseIntEnv(
		env.ECS_ENERGYCOSTSCRAPER_PUN_TABLE_INDEX,
		DEFAULTS.punTableIndex,
	);
	const psvTableIndex = parseIntEnv(
		env.ECS_ENERGYCOSTSCRAPER_PSV_TABLE_INDEX,
		DEFAULTS.psvTableIndex,
	);
	const punRefCost = parseNumberEnv(
		env.ECS_ENERGYCOSTSCRAPER_PUN_REFERENCE_COST,
		DEFAULTS.punReferenceCost,
	);
	const psvRefCost = parseNumberEnv(
		env.ECS_ENERGYCOSTSCRAPER_PSV_REFERENCE_COST,
		DEFAULTS.psvReferenceCost,
	);

	console.log(`Loading URL: ${siteUrl}`);
	const response = await fetch(siteUrl, {
		headers: {
			"User-Agent": "energy-cost-scraper/1.0 (+https://developers.cloudflare.com/workers/)",
			Accept: "text/html,application/xhtml+xml",
		},
	});

	if (!response.ok) {
		throw new Error(`Failed to fetch ${siteUrl}: HTTP ${response.status} ${response.statusText}`);
	}

	const tables = await extractTablesFromResponse(response, [punTableIndex, psvTableIndex]);

	console.log("PUN - energy");
	const punResult = await processEnergyCostType(
		env,
		"pun",
		tables.get(punTableIndex) ?? [],
		punRefCost,
	);

	console.log("PSV - gas");
	const psvResult = await processEnergyCostType(
		env,
		"psv",
		tables.get(psvTableIndex) ?? [],
		psvRefCost,
	);

	return [punResult, psvResult];
}

export default {
	async scheduled(
		_controller: ScheduledController,
		env: WorkerEnv,
		_ctx: ExecutionContext,
	): Promise<void> {
		try {
			await runScraper(env);
			await recordScraperRun(env.DB, "OK");
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			try {
				await recordScraperRun(env.DB, "ERROR", message);
			} catch (dbErr) {
				console.error("[scheduled] failed to record scraper run error:", dbErr);
			}
			throw err;
		}
	},
} satisfies ExportedHandler<WorkerEnv>;
