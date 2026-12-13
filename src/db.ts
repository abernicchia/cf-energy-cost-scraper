import type { EnergyCostEntry, EnergyCostType } from "./types.ts";

const EPOCH_DATE = "1970-01-01";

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
