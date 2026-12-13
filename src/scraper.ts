import type { EnergyCostEntry } from "./types.ts";

const MONTH_TO_NUMBER: Record<string, number> = {
	gen: 1,
	feb: 2,
	mar: 3,
	apr: 4,
	mag: 5,
	giu: 6,
	lug: 7,
	ago: 8,
	set: 9,
	ott: 10,
	nov: 11,
	dic: 12,
};

/**
 * Parses Italian month-year strings such as "mag 24", "Nov 26", or "Sett 26"
 * into an ISO-8601 date string ("2024-05-01", "2026-11-01", "2026-09-01").
 */
export function parseItalianMonthDate(raw: string): string | null {
	const parts = raw.trim().split(/\s+/);
	if (parts.length < 2) {
		return null;
	}

	const monthKey = parts[0].toLowerCase().slice(0, 3);
	const month = MONTH_TO_NUMBER[monthKey];
	if (!month) {
		return null;
	}

	const parsedYear = Number.parseInt(parts[1], 10);
	if (!Number.isFinite(parsedYear)) {
		return null;
	}

	const fullYear = parsedYear < 100 ? 2000 + parsedYear : parsedYear;
	const mm = String(month).padStart(2, "0");
	return `${fullYear}-${mm}-01`;
}

/**
 * Parses European decimal numbers such as "0,248848" into a JS number.
 */
export function parseEuropeanFloat(raw: string): number | null {
	const normalized = raw.trim().replace(",", ".");
	if (!normalized) {
		return null;
	}
	const value = Number.parseFloat(normalized);
	return Number.isFinite(value) ? value : null;
}

/**
 * Converts raw table rows (each row is an array of <td> cell texts) into
 * parsed EnergyCostEntry records.
 */
export function parseRowsToEntries(rows: string[][]): EnergyCostEntry[] {
	const entries: EnergyCostEntry[] = [];

	for (const cells of rows) {
		if (cells.length < 2) {
			continue;
		}
		const date = parseItalianMonthDate(cells[0]);
		const cost = parseEuropeanFloat(cells[1]);
		if (date !== null && cost !== null) {
			entries.push({ date, cost });
		}
	}

	return entries;
}

/**
 * Streams an HTML Response through Cloudflare Workers' native HTMLRewriter
 * and extracts <td> rows for the requested zero-based <table> indices in a single pass.
 */
export async function extractTablesFromResponse(
	response: Response,
	targetTableIndices: number[],
): Promise<Map<number, EnergyCostEntry[]>> {
	const targets = new Set(targetTableIndices);
	const rawTables = new Map<number, string[][]>();
	for (const idx of targets) {
		rawTables.set(idx, []);
	}

	let tableCounter = -1;
	let activeTableIndex: number | null = null;
	let currentRow: string[] | null = null;
	let currentCellText: string | null = null;

	const rewriter = new HTMLRewriter()
		.on("table", {
			element(el) {
				tableCounter += 1;
				const thisTableIndex = tableCounter;
				if (targets.has(thisTableIndex)) {
					activeTableIndex = thisTableIndex;
					el.onEndTag(() => {
						if (activeTableIndex === thisTableIndex) {
							activeTableIndex = null;
						}
					});
				}
			},
		})
		.on("table tr", {
			element(el) {
				if (activeTableIndex === null) {
					return;
				}
				const tableIdx = activeTableIndex;
				currentRow = [];
				el.onEndTag(() => {
					if (currentRow && currentRow.length > 0) {
						rawTables.get(tableIdx)?.push(currentRow);
					}
					currentRow = null;
				});
			},
		})
		.on("table tr td", {
			element(el) {
				if (activeTableIndex === null || currentRow === null) {
					return;
				}
				currentCellText = "";
				el.onEndTag(() => {
					if (currentRow !== null && currentCellText !== null) {
						currentRow.push(currentCellText.trim());
					}
					currentCellText = null;
				});
			},
			text(chunk) {
				if (currentCellText !== null) {
					currentCellText += chunk.text;
				}
			},
		});

	// Drain the transformed stream so all HTMLRewriter handlers run to completion.
	await rewriter.transform(response).arrayBuffer();

	const parsed = new Map<number, EnergyCostEntry[]>();
	for (const [idx, rows] of rawTables.entries()) {
		parsed.set(idx, parseRowsToEntries(rows));
	}
	return parsed;
}
