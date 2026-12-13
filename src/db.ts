import type { EnergyCostEntry, EnergyCostType, ScraperRunStatus } from "./types.ts";

const EPOCH_DATE = "1970-01-01";
const MAX_SCRAPER_RUNS = 20;

const VALID_TABLES: Record<EnergyCostType, string> = {
	pun: "pun",
	psv: "psv",
};

function getTableName(costType: EnergyCostType): string {
	const table = VALID_TABLES[costType];
	if (!table) {
		throw new Error(`Unsupported energy cost type: ${String(costType)}`);
	}
	return table;
}

/**
 * Returns the latest stored date (YYYY-MM-01) for the given energy cost type,
 * or "1970-01-01" if the table has no rows yet.
 */
export async function getLatestEntryDate(
	db: D1Database,
	costType: EnergyCostType,
): Promise<string> {
	const table = getTableName(costType);
	const row = await db
		.prepare(`SELECT MAX(time) AS max_time FROM ${table}`)
		.first<{ max_time: string | null }>();

	return row?.max_time ?? EPOCH_DATE;
}

/**
 * Inserts new energy cost entries in a single D1 batch.
 * Uses INSERT OR IGNORE so retries are idempotent against the UNIQUE(time) constraint.
 */
export async function insertCostEntries(
	db: D1Database,
	costType: EnergyCostType,
	entries: EnergyCostEntry[],
	debug = false,
): Promise<void> {
	if (entries.length === 0) {
		return;
	}

	const table = getTableName(costType);
	const stmt = db.prepare(`INSERT OR IGNORE INTO ${table} (time, cost) VALUES (?, ?)`);

	const statements = entries.map((entry) => {
		if (debug) {
			console.log(
				`[db:insertCostEntries] inserting cost entry type[${costType}] date[${entry.date}] cost[${entry.cost}]`,
			);
		}
		return stmt.bind(entry.date, entry.cost);
	});

	await db.batch(statements);
}

/**
 * Records a scraper run outcome (OK or ERROR) and prunes older rows so at most
 * the last 20 runs are kept in D1.
 */
export async function recordScraperRun(
	db: D1Database,
	status: ScraperRunStatus,
	errorMessage: string | null = null,
	ranAt: string = new Date().toISOString(),
): Promise<void> {
	await db.batch([
		db
			.prepare("INSERT INTO scraper_runs (ran_at, status, error_message) VALUES (?, ?, ?)")
			.bind(ranAt, status, errorMessage),
		db
			.prepare(
				"DELETE FROM scraper_runs WHERE id NOT IN (SELECT id FROM scraper_runs ORDER BY id DESC LIMIT ?)",
			)
			.bind(MAX_SCRAPER_RUNS),
	]);
}
