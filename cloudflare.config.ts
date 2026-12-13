import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "cf-energy-cost-scraper",
		compatibilityDate: "2026-12-01",
		entrypoint,
		workersDev: false,
		observability: {
			enabled: true,
		},
		triggers: [
			// Runs daily at 08:00 UTC. Adjust as needed (e.g. "0 8 1-10 * *" for the first 10 days of each month).
			triggers.scheduled({ schedule: "0 8 * * *" }),
		],
		env: {
			DB: bindings.d1({
				id: "39df6da8-4f2e-4c5e-82c2-c3399744c771",
				name: "cf-energy-cost-scraper-db",
			}),
			// Optionally restrict sender/recipient addresses here, e.g.:
			// bindings.sendEmail({ destinationAddress: "you@example.com" })
			EMAIL: bindings.sendEmail({ dev: { remote: true } }),
			ECS_ENERGYCOSTSCRAPER_DEBUG: bindings.text("0"),
			ECS_ENERGYCOSTSCRAPER_SITEURL: bindings.text("https://www.acea.it/tariffe-indici"),
			ECS_ENERGYCOSTSCRAPER_PUN_TABLE_INDEX: bindings.text("0"),
			ECS_ENERGYCOSTSCRAPER_PSV_TABLE_INDEX: bindings.text("1"),
			ECS_ENERGYCOSTSCRAPER_PUN_REFERENCE_COST: bindings.text("0.145"),
			ECS_ENERGYCOSTSCRAPER_PSV_REFERENCE_COST: bindings.text("0.5"),
			ECS_ENERGYCOSTSCRAPER_MAIL_FROM: bindings.text("ecs-bot@kinetics.top"),
			// Secret so local development can override it via .dev.vars.
			// In production, set it with `npx cf secret put ECS_ENERGYCOSTSCRAPER_MAIL_TO`;
			// when unset there, the Worker falls back to the default in src/index.ts.
			ECS_ENERGYCOSTSCRAPER_MAIL_TO: bindings.secret(),
		},
	},
});
