export type EnergyCostType = "pun" | "psv";

export type ScraperRunStatus = "OK" | "ERROR";

export interface EnergyCostEntry {
	/** ISO-8601 date string in YYYY-MM-01 format, e.g. "2026-11-01" */
	date: string;
	cost: number;
}

export interface EmailPayload {
	to: string;
	from: string;
	subject: string;
	text: string;
	html: string;
}

export interface EmailBinding {
	send(message: EmailPayload): Promise<{ messageId?: string } | void>;
}

export interface WorkerEnv {
	DB: D1Database;
	EMAIL: EmailBinding;
	ECS_ENERGYCOSTSCRAPER_DEBUG?: string;
	ECS_ENERGYCOSTSCRAPER_SITEURL?: string;
	ECS_ENERGYCOSTSCRAPER_PUN_TABLE_INDEX?: string;
	ECS_ENERGYCOSTSCRAPER_PSV_TABLE_INDEX?: string;
	ECS_ENERGYCOSTSCRAPER_PUN_REFERENCE_COST?: string;
	ECS_ENERGYCOSTSCRAPER_PSV_REFERENCE_COST?: string;
	ECS_ENERGYCOSTSCRAPER_MAIL_FROM?: string;
	ECS_ENERGYCOSTSCRAPER_MAIL_TO?: string;
}

export interface ScrapeTypeResult {
	type: EnergyCostType;
	scrapedCount: number;
	insertedCount: number;
	latestDate: string | null;
	latestCost: number | null;
	alertSent: boolean;
}
