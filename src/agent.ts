import { execSync, spawn, spawnSync } from "node:child_process";
import {
	appendFileSync,
	existsSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import {
	type Feature,
	featureExists,
	featureListPath,
	featurePath,
	getLogsDir,
	readVerdict,
	writeStatus,
} from "./progress.js";
import { loadPrompt, loadSpec, renderTemplate } from "./prompts.js";

// ── Master run log ────────────────────────────────────────────────────────────

let _masterLogPath: string | null = null;

export function setMasterLog(path: string): void {
	_masterLogPath = path;
	writeFileSync(
		path,
		`# Loop Lab run — ${new Date().toISOString()}\n\n`,
		"utf-8",
	);
}

function logLine(plain: string): void {
	if (_masterLogPath) appendFileSync(_masterLogPath, plain + "\n");
}

// ── Colors ───────────────────────────────────────────────────────────────────
const C = {
	reset: "\x1b[0m",
	bold: "\x1b[1m",
	red: "\x1b[31m",
	green: "\x1b[32m",
	yellow: "\x1b[33m",
	blue: "\x1b[34m",
	cyan: "\x1b[36m",
};
const banner = (fid: string, fname: string) => {
	const line = `${"━".repeat(52)}`;
	console.log(`\n${C.bold}${C.cyan}${line}${C.reset}`);
	console.log(`${C.bold}${C.cyan}  ${fid}: ${fname}${C.reset}`);
	console.log(`${C.cyan}${line}${C.reset}\n`);
	logLine(`\n${line}\n  ${fid}: ${fname}\n${line}\n`);
};
const step = (s: string) => {
	console.log(`\n${C.bold}${C.blue}  ▶ ${s}${C.reset}\n`);
	logLine(`\n  ▶ ${s}\n`);
};
const ok = (s: string) => {
	console.log(`${C.green}✓ ${s}${C.reset}`);
	logLine(`✓ ${s}`);
};
const warn = (s: string) => {
	console.warn(`${C.yellow}⚠ ${s}${C.reset}`);
	logLine(`⚠ ${s}`);
};
const err = (s: string) => {
	console.error(`${C.red}✗ ${s}${C.reset}`);
	logLine(`✗ ${s}`);
};
const info = (s: string) => {
	console.log(`${C.blue}→ ${s}${C.reset}`);
	logLine(`→ ${s}`);
};

// ── stream-json message types (subset we care about) ─────────────────────────
interface AssistantMsg {
	type: "assistant";
	message: {
		content: Array<
			| { type: "text"; text: string }
			| { type: "tool_use"; name: string; input: Record<string, unknown> }
		>;
	};
}
interface ResultMsg {
	type: "result";
	subtype: string;
	is_error: boolean;
	total_cost_usd?: number;
}
type StreamMsg = AssistantMsg | ResultMsg | { type: string };

// ── Session runner — spawns `claude` CLI ─────────────────────────────────────

const ALLOWED_TOOLS = [
	"Bash",
	"Read",
	"Write",
	"Edit",
	"MultiEdit",
	"Glob",
	"Grep",
	"LS",
	"WebFetch",
].join(",");

interface RunSessionOpts {
	label: string;
	prompt: string;
	logPath: string;
	projectDir: string;
	model: string;
	maxBudgetUsd: number;
}

/** Returns the cost in USD for this session. */
export async function runSession(opts: RunSessionOpts): Promise<number> {
	info(`Session : ${opts.label}  (budget: $${opts.maxBudgetUsd})`);

	writeFileSync(opts.logPath, "", "utf-8");
	const log = (s: string) => appendFileSync(opts.logPath, s + "\n");

	const args = [
		"--dangerously-skip-permissions",
		"--model",
		opts.model,
		"--max-budget-usd",
		String(opts.maxBudgetUsd),
		"--output-format",
		"stream-json",
		"--allowedTools",
		ALLOWED_TOOLS,
		"--add-dir",
		opts.projectDir,
		"-p",
		opts.prompt,
		"--verbose",
	];

	const proc = spawn("claude", args, {
		cwd: opts.projectDir,
		env: process.env,
		stdio: ["ignore", "pipe", "pipe"],
	});

	proc.stderr.on("data", (chunk: Buffer) =>
		log(`[stderr] ${chunk.toString()}`),
	);

	const rl = createInterface({ input: proc.stdout, crlfDelay: Infinity });
	let sessionCost = 0;

	for await (const line of rl) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		log(trimmed);

		let msg: StreamMsg;
		try {
			msg = JSON.parse(trimmed) as StreamMsg;
		} catch {
			process.stdout.write(trimmed + "\n");
			continue;
		}

		printMessage(msg);

		if (msg.type === "result") {
			const r = msg as ResultMsg;
			if (r.total_cost_usd !== undefined) sessionCost += r.total_cost_usd;
			if (r.is_error) {
				err(`Session failed: ${r.subtype}`);
				proc.kill();
				throw new Error(`Session '${opts.label}' failed: ${r.subtype}`);
			}
		}
	}

	await new Promise<void>((resolve, reject) => {
		proc.on("close", (code) => {
			if (code !== 0 && code !== null) {
				reject(new Error(`claude exited with code ${code}`));
			} else {
				resolve();
			}
		});
	});

	ok(`Session '${opts.label}' complete  ($${sessionCost.toFixed(4)})`);
	return sessionCost;
}

function printMessage(msg: StreamMsg): void {
	if (msg.type !== "assistant") return;
	const a = msg as AssistantMsg;
	const parts: string[] = [];
	for (const block of a.message.content) {
		if (block.type === "text") {
			process.stdout.write(block.text);
			parts.push(block.text);
		} else if (block.type === "tool_use") {
			const summary = String(
				block.input.command ??
					block.input.file_path ??
					block.input.pattern ??
					"",
			).slice(0, 120);
			const line = `\n  [${block.name}] ${summary}`;
			process.stdout.write(line);
			parts.push(line);
		}
	}
	process.stdout.write("\n");
	if (parts.length) logLine(parts.join(""));
}

// ── Initializer ──────────────────────────────────────────────────────────────

interface InitializerOpts {
	projectDir: string;
	specPath: string;
	model: string;
	budget: number;
	existingFeatures?: string;
}

/** Run the initializer agent to generate features/feature_list.json from SPEC.md */
export async function runInitializer(opts: InitializerOpts): Promise<void> {
	const runId = new Date().toISOString().replace(/[:.]/g, "-");

	const existingBlock = opts.existingFeatures
		? [
				"## Existing feature_list.json (DO NOT CHANGE THESE ENTRIES)",
				"The entries below are already in production. You MUST output them first,",
				"verbatim and in the same order, then append any new features from the spec",
				"that are not yet covered. Never remove or reword existing entries.",
				"```json",
				opts.existingFeatures,
				"```",
				"---",
			].join("\n")
		: "";

	const prompt = [
		loadSpec(opts.specPath),
		existingBlock,
		loadPrompt("initializer.md"),
	]
		.filter(Boolean)
		.join("\n\n");

	await runSession({
		label: "INIT",
		prompt,
		logPath: join(getLogsDir(), `${runId}-init.log`),
		projectDir: opts.projectDir,
		model: opts.model,
		maxBudgetUsd: opts.budget,
	});

	if (!existsSync(featureListPath(opts.projectDir))) {
		throw new Error(
			`Initializer did not create feature_list.json in ${opts.projectDir}`,
		);
	}
}

// ── Context builder ──────────────────────────────────────────────────────────

function buildContext(specPath: string, extraFiles: string[]): string {
	const parts: string[] = [loadSpec(specPath), "---"];

	for (const f of extraFiles) {
		if (!existsSync(f)) continue;
		const name = f.split("/").at(-1) ?? f;
		parts.push(`## ${name}`, readFileSync(f, "utf-8"), "---");
	}

	return parts.join("\n\n");
}

// ── Three-agent phases ────────────────────────────────────────────────────────

function featureTemplateVars(
	feature: Feature,
	extra?: Record<string, string>,
): Record<string, string> {
	return {
		FEATURE_ID: feature.id,
		FEATURE_DESCRIPTION: feature.description,
		...extra,
	};
}

async function runPlanner(
	feature: Feature,
	runId: string,
	model: string,
	budget: number,
	projectDir: string,
	specPath: string,
): Promise<number> {
	const { id: fid } = feature;
	if (featureExists(fid, "plan")) {
		info(`SKIP PLAN (${fid}) — already exists`);
		return 0;
	}

	step(`PLAN — ${fid}: ${feature.description}`);
	writeStatus("PLAN", `${fid} — ${feature.description}`);
	const prompt =
		buildContext(specPath, []) +
		"\n\n" +
		renderTemplate("planner.md", featureTemplateVars(feature));

	const cost = await runSession({
		label: `PLAN:${fid}`,
		prompt,
		logPath: join(getLogsDir(), `${runId}-${fid}-plan.log`),
		projectDir,
		model,
		maxBudgetUsd: budget,
	});

	if (!featureExists(fid, "plan"))
		warn(`Expected plan not created: ${featurePath(fid, "plan")}`);
	return cost;
}

async function runTestWriter(
	feature: Feature,
	sprint: number,
	runId: string,
	model: string,
	budget: number,
	projectDir: string,
	specPath: string,
): Promise<number> {
	const { id: fid } = feature;
	if (featureExists(fid, `tests-${sprint}`)) {
		info(`SKIP TEST-WRITE (${fid} sprint ${sprint}) — already exists`);
		return 0;
	}

	step(`TEST-WRITE — ${fid} sprint ${sprint}: ${feature.description}`);
	writeStatus("TEST-WRITE", `${fid} sprint ${sprint} — ${feature.description}`);

	const prompt =
		buildContext(specPath, [featurePath(fid, "plan")]) +
		"\n\n" +
		renderTemplate(
			"test-writer.md",
			featureTemplateVars(feature, { SPRINT_NUM: String(sprint) }),
		);

	const cost = await runSession({
		label: `TEST:${fid}:${sprint}`,
		prompt,
		logPath: join(getLogsDir(), `${runId}-${fid}-test-${sprint}.log`),
		projectDir,
		model,
		maxBudgetUsd: budget,
	});

	if (!featureExists(fid, `tests-${sprint}`)) {
		warn(
			`Expected test handoff not created: ${featurePath(fid, `tests-${sprint}`)}`,
		);
	}
	return cost;
}

async function runGenerator(
	feature: Feature,
	sprint: number,
	runId: string,
	model: string,
	budget: number,
	projectDir: string,
	specPath: string,
): Promise<number> {
	const { id: fid } = feature;
	if (featureExists(fid, `draft-${sprint}`)) {
		info(`SKIP GENERATE (${fid} sprint ${sprint}) — already exists`);
		return 0;
	}

	step(`GENERATE — ${fid} sprint ${sprint}: ${feature.description}`);
	writeStatus("GENERATE", `${fid} sprint ${sprint} — ${feature.description}`);
	const evalFile = sprint > 1 ? featurePath(fid, `eval-${sprint - 1}`) : null;

	const prompt =
		buildContext(specPath, [
			featurePath(fid, "plan"),
			featurePath(fid, `tests-${sprint}`),
			...(evalFile ? [evalFile] : []),
		]) +
		"\n\n" +
		renderTemplate(
			"generator.md",
			featureTemplateVars(feature, {
				SPRINT_NUM: String(sprint),
				PREV_SPRINT_NUM: String(sprint - 1),
			}),
		);

	const cost = await runSession({
		label: `GEN:${fid}:${sprint}`,
		prompt,
		logPath: join(getLogsDir(), `${runId}-${fid}-gen-${sprint}.log`),
		projectDir,
		model,
		maxBudgetUsd: budget,
	});

	if (!featureExists(fid, `draft-${sprint}`)) {
		warn(`Expected draft not created: ${featurePath(fid, `draft-${sprint}`)}`);
	}
	return cost;
}

async function runEvaluator(
	feature: Feature,
	sprint: number,
	runId: string,
	model: string,
	budget: number,
	projectDir: string,
	specPath: string,
): Promise<{ verdict: "APPROVED" | "NEEDS_WORK"; cost: number }> {
	const { id: fid } = feature;
	const existing = readVerdict(fid, sprint);
	if (existing !== null) {
		info(`SKIP EVAL (${fid} sprint ${sprint}) — verdict: ${existing}`);
		return { verdict: existing, cost: 0 };
	}

	step(`EVALUATE — ${fid} sprint ${sprint}: ${feature.description}`);
	writeStatus("EVALUATE", `${fid} sprint ${sprint} — ${feature.description}`);
	const prompt =
		buildContext(specPath, [
			featurePath(fid, "plan"),
			featurePath(fid, `tests-${sprint}`),
			featurePath(fid, `draft-${sprint}`),
		]) +
		"\n\n" +
		renderTemplate(
			"evaluator.md",
			featureTemplateVars(feature, { SPRINT_NUM: String(sprint) }),
		);

	const cost = await runSession({
		label: `EVAL:${fid}:${sprint}`,
		prompt,
		logPath: join(getLogsDir(), `${runId}-${fid}-eval-${sprint}.log`),
		projectDir,
		model,
		maxBudgetUsd: budget,
	});

	const verdict = readVerdict(fid, sprint);
	if (!verdict)
		warn(
			`No verdict found for ${fid} sprint ${sprint} — treating as NEEDS_WORK`,
		);
	return { verdict: verdict ?? "NEEDS_WORK", cost };
}

// ── Dev-server cleanup ────────────────────────────────────────────────────────

/** Kill any processes still listening on common dev-server ports. */
function killDevServers(): void {
	const ports = [3000, 3001, 4000, 4321, 5173, 5174, 8000, 8080, 8888];
	for (const port of ports) {
		try {
			execSync(
				`lsof -ti tcp:${port} | xargs kill -9 2>/dev/null || true`,
				{ stdio: "ignore" },
			);
		} catch {
			// best-effort — ignore errors
		}
	}
}

// ── Git commit ────────────────────────────────────────────────────────────────

function commitFeature(
	feature: Feature,
	projectDir: string,
	sprint: number,
): void {
	try {
		const status = execSync("git status --porcelain", { cwd: projectDir })
			.toString()
			.trim();
		if (!status) {
			info(`No changes to commit for ${feature.id}`);
			return;
		}

		execSync("git add -A", { cwd: projectDir });
		spawnSync(
			"git",
			[
				"commit",
				"-m",
				`feat(${feature.id}): ${feature.description}`,
				"-m",
				`[harness] approved at sprint ${sprint}`,
			],
			{ cwd: projectDir, stdio: "inherit" },
		);
		ok(`Git commit created for ${feature.id}`);
	} catch (e) {
		warn(`Git commit failed for ${feature.id}: ${String(e)}`);
	}
}

// ── Feature loop ──────────────────────────────────────────────────────────────

const MAX_SPRINTS = 5;

/** Returns total cost in USD for this feature (all phases + sprints). */
async function runFeature(
	feature: Feature,
	runId: string,
	opts: LoopLabOptions,
): Promise<number> {
	const { id: fid } = feature;
	let featureCost = 0;

	featureCost += await runPlanner(
		feature,
		runId,
		opts.planModel,
		opts.budgets.plan,
		opts.projectDir,
		opts.specPath,
	);

	for (let sprint = 1; sprint <= MAX_SPRINTS; sprint++) {
		featureCost += await runTestWriter(
			feature,
			sprint,
			runId,
			opts.model,
			opts.budgets.test,
			opts.projectDir,
			opts.specPath,
		);
		featureCost += await runGenerator(
			feature,
			sprint,
			runId,
			opts.model,
			opts.budgets.generate,
			opts.projectDir,
			opts.specPath,
		);
		killDevServers();
		const { verdict, cost } = await runEvaluator(
			feature,
			sprint,
			runId,
			opts.model,
			opts.budgets.evaluate,
			opts.projectDir,
			opts.specPath,
		);
		killDevServers();
		featureCost += cost;

		if (verdict === "APPROVED") {
			writeFileSync(featurePath(fid, "done"), `approved at sprint ${sprint}\n`);
			ok(
				`Feature ${fid} approved after ${sprint} sprint(s) ✅  ($${featureCost.toFixed(4)})`,
			);
			commitFeature(feature, opts.projectDir, sprint);
			return featureCost;
		}

		if (sprint === MAX_SPRINTS) {
			err(
				`Feature ${fid} did not pass after ${MAX_SPRINTS} sprints — skipping`,
			);
			return featureCost;
		}

		warn(`Sprint ${sprint} NEEDS_WORK — starting sprint ${sprint + 1}`);
	}

	return featureCost;
}

// ── Public API ────────────────────────────────────────────────────────────────

export interface LoopLabOptions {
	projectDir: string;
	specPath: string;
	model: string;
	planModel: string;
	startFeature: number;
	budgets: { plan: number; test: number; generate: number; evaluate: number };
}

export async function runLoop(
	features: Feature[],
	opts: LoopLabOptions,
): Promise<void> {
	const runId = new Date().toISOString().replace(/[:.]/g, "-");
	const start = Date.now();
	const costs = new Map<string, number>();

	for (const [i, feature] of features.entries()) {
		if (i + 1 < opts.startFeature) {
			info(`Skip ${feature.id} — START_FEATURE=${opts.startFeature}`);
			continue;
		}
		if (featureExists(feature.id, "done")) {
			info(`Skip ${feature.id} — already approved`);
			continue;
		}
		banner(feature.id, feature.description);
		const featureCost = await runFeature(feature, runId, opts);
		costs.set(feature.id, featureCost);
	}

	writeStatus("DONE", "all features processed");
	const e = ((Date.now() - start) / 1000) | 0;
	const line = "━".repeat(52);

	console.log(`\n${C.bold}${C.green}${line}${C.reset}`);
	console.log(
		`${C.bold}${C.green}  ALL DONE — ${(e / 3600) | 0}h ${((e % 3600) / 60) | 0}m ${e % 60}s${C.reset}`,
	);
	console.log(`${C.bold}${C.green}${line}${C.reset}\n`);

	// ── Cost summary ──────────────────────────────────────────────────────────
	console.log(`${C.bold}  Cost summary${C.reset}`);
	logLine("\n  Cost summary");
	let total = 0;
	for (const [fid, cost] of costs) {
		const desc = features.find((f) => f.id === fid)?.description ?? "";
		const row = `  ${fid.padEnd(4)} $${cost.toFixed(4).padStart(8)}  ${desc.slice(0, 44)}`;
		console.log(row);
		logLine(row);
		total += cost;
	}
	const totalRow = `  ${"─".repeat(50)}\n  TOTAL $${total.toFixed(4)}`;
	console.log(totalRow);
	logLine(totalRow);
}
