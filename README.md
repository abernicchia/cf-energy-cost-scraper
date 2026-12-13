# cf-energy-cost-scraper

A Cloudflare Worker that scrapes energy (PUN) and gas (PSV) prices tables from a reference website, stores new monthly entries in Cloudflare D1, and sends an email alert via Cloudflare Email Sending when the latest cost drops below a configured reference threshold. Each scheduled run's outcome (`OK` or `ERROR`) is also stored in D1 so you can check run history; see [Run History](#run-history).

## Prerequisites

- Node.js (v20+)
- Cloudflare account with D1 and Email Sending enabled
- Authenticated `cf` CLI (`npx cf login`)

## Setup & Commands

```bash
# Install dependencies
npm install

# Apply pending D1 migrations (in migrations/) locally or remotely
npm run db:migrate:local
npm run db:migrate:remote

# Run locally
npm run dev

# Type-check and run unit tests
npm run typecheck
npm test

# Build and deploy
npm run build
npm run deploy
```

## Configuration

Bindings, cron triggers, and environment variables are defined in `cloudflare.config.ts`:

| Variable | Description |
| --- | --- |
| `ECS_ENERGYCOSTSCRAPER_SITEURL` | Source page URL to scrape |
| `ECS_ENERGYCOSTSCRAPER_PUN_TABLE_INDEX` | Zero-based HTML table index for PUN (electricity) |
| `ECS_ENERGYCOSTSCRAPER_PSV_TABLE_INDEX` | Zero-based HTML table index for PSV (gas) |
| `ECS_ENERGYCOSTSCRAPER_PUN_REFERENCE_COST` | Alert threshold for PUN cost |
| `ECS_ENERGYCOSTSCRAPER_PSV_REFERENCE_COST` | Alert threshold for PSV cost |
| `ECS_ENERGYCOSTSCRAPER_MAIL_FROM` | Sender address for alert emails |
| `ECS_ENERGYCOSTSCRAPER_MAIL_TO` | Secret recipient address (override locally in `.dev.vars`, set in production with `npx cf secret put ECS_ENERGYCOSTSCRAPER_MAIL_TO`) |
| `ECS_ENERGYCOSTSCRAPER_DEBUG` | Set `> 1000` for verbose logging |

---

## Run History

Every scheduled run is recorded in the `scraper_runs` D1 table (created by `migrations/0002_scraper_runs.sql`). This lets you see when the Worker last ran and whether it succeeded, even after Cloudflare observability logs have expired.

| Column | Description |
| --- | --- |
| `id` | Auto-incrementing primary key |
| `ran_at` | UTC timestamp of the run (ISO-8601) |
| `status` | `OK` if the run completed, `ERROR` if it failed |
| `error_message` | Error message for failed runs, `NULL` otherwise |

- Only the last 20 runs are kept. Older rows are deleted each time a new run is recorded.
- Only scheduled runs are recorded. Manual runs through the `/run` endpoint (Mode 2) are not written to the table.
- Failed runs are still rethrown after being recorded, so Cloudflare marks the execution as failed.

Apply the migration before the first deploy that includes it:

```bash
npm run db:migrate:remote
```

Check the run history (replace `<database-id>` with your D1 database ID):

```bash
npx cf d1 query <database-id> --sql "SELECT ran_at, status, error_message FROM scraper_runs ORDER BY id DESC"
```

Add `--local` to query the local D1 database used by `npm run dev`.

---

## Switching Between Scheduler-Only Mode and HTTP Endpoints

By default, this Worker runs **only via its Cron Trigger** and does not expose any public HTTP endpoints. You can switch between scheduler-only mode and exposing diagnostic/manual HTTP endpoints (`/health`, `/run`, `/test-email`) as described below.

### Mode 1: Scheduler-Only (Default)

In this mode, the Worker cannot be invoked over HTTP in production and only executes on the schedule defined in `cloudflare.config.ts` (`0 8 * * *`, daily at 08:00 UTC).

1. **`cloudflare.config.ts`**: Keep `workersDev: false` so no `*.workers.dev` route is exposed:
   ```ts
   export default defineConfig({
   	worker: {
   		name: "cf-energy-cost-scraper",
   		compatibilityDate: "2026-12-01",
   		entrypoint,
   		workersDev: false,
   		// ...
   	},
   });
   ```
2. **`src/index.ts`**: Export only the `scheduled` handler. It records each run in `scraper_runs` (see [Run History](#run-history)):
   ```ts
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
   ```
3. Deploy with `npm run deploy`.

> **Tip (local testing):** When running `npm run dev`, you can still trigger the `scheduled` handler locally without adding a `fetch` handler:
> ```bash
> curl "http://localhost:8787/__scheduled?cron=0+8+*+*+*"
> ```

---

### Mode 2: Exposing HTTP Endpoints (`/health`, `/run`, `/test-email`)

Use this mode when you want to check Worker health, trigger a scrape on demand, or verify email delivery over HTTP (locally or on `*.workers.dev`).

#### 1. Enable the `workers.dev` route in `cloudflare.config.ts`

Change `workersDev: false` to `workersDev: true` (required if you want to reach the endpoints after deploying; optional if you only test locally with `npm run dev`):

```ts
export default defineConfig({
	worker: {
		name: "cf-energy-cost-scraper",
		compatibilityDate: "2026-12-01",
		entrypoint,
		workersDev: true,
		// ...
	},
});
```

#### 2. Add a `fetch` handler in `src/index.ts`

Update the default export in `src/index.ts` to include a `fetch` handler alongside `scheduled`:

```ts
export default {
	async fetch(request: Request, env: WorkerEnv): Promise<Response> {
		const url = new URL(request.url);

		if (url.pathname === "/health") {
			return Response.json({ status: "ok" });
		}

		if (url.pathname === "/run") {
			const results = await runScraper(env);
			return Response.json({ ok: true, results });
		}

		if (url.pathname === "/test-email") {
			await sendPriceAlertEmail(env.EMAIL, {
				to: env.ECS_ENERGYCOSTSCRAPER_MAIL_TO || DEFAULTS.mailTo,
				from: env.ECS_ENERGYCOSTSCRAPER_MAIL_FROM || DEFAULTS.mailFrom,
				energyType: "pun",
				entry: { date: "2026-01", cost: 0.1 },
				referenceCost: parseNumberEnv(
					env.ECS_ENERGYCOSTSCRAPER_PUN_REFERENCE_COST,
					DEFAULTS.punReferenceCost,
				),
			});
			return Response.json({ ok: true, message: "Test email sent" });
		}

		return new Response("Not Found", { status: 404 });
	},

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
```

#### 3. Test the endpoints

Locally (with `npm run dev`):

```bash
# Health check
curl http://localhost:8787/health

# Run the scraper manually
curl http://localhost:8787/run

# Send a test alert email
curl http://localhost:8787/test-email
```

Or against your deployed Worker after running `npm run deploy`:

```bash
curl https://cf-energy-cost-scraper.<your-subdomain>.workers.dev/health
curl https://cf-energy-cost-scraper.<your-subdomain>.workers.dev/run
curl https://cf-energy-cost-scraper.<your-subdomain>.workers.dev/test-email
```

#### 4. Switching back to Scheduler-Only Mode

Once you finish testing:

1. Remove the `fetch` handler from `src/index.ts`.
2. Set `workersDev: false` in `cloudflare.config.ts`.
3. Redeploy with `npm run deploy`.
