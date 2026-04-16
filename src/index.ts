import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
	type LoopLabOptions,
	runInitializer,
	runLoop,
	setMasterLog,
} from "./agent.js";
import {
	ensureDirs,
	featureListExists,
	getLogsDir,
	initPaths,
	loadFeatures,
	printSummary,
	resetFeature,
} from "./progress.js";

function printUsage(): void {
	console.log(`
Usage: pnpm dev [options]

Options:
  --project-dir <path>    Target project directory (required)
  --spec <path>           Path to spec file (default: SPEC.md inside --project-dir)
  --redo <id>             Reset a feature and re-run it (e.g. --redo F2 or --redo 2)
  --reinit                Regenerate feature_list.json from the spec (use when spec changes)
  --model <alias>         sonnet | opus | haiku  (default: sonnet)  — generator + evaluator
  --plan-model <alias>    sonnet | opus | haiku  (default: opus)   — planner only
  --start-feature <n>     Resume from feature N, 1-based (default: 1)
  --plan-budget <$>       Max USD per planner session    (default: 20)
  --test-budget <$>       Max USD per test-writer sprint (default: 10)
  --generate-budget <$>   Max USD per generator sprint   (default: 30)
  --evaluate-budget <$>   Max USD per evaluator session  (default: 10)
  --help                  Show this help

Architecture (Planner → Test-Writer → Generator ⇄ Evaluator):
  Each feature goes through:
    1. PLAN       — planner writes spec + sprint contract (once)
    2. TEST-WRITE — test-writer writes unit tests before implementation
    3. GENERATE   — generator implements the sprint against pre-written tests
    4. EVALUATE   — evaluator verifies unit tests pass + adds integration checks
    5. Repeat TEST-WRITE/GENERATE/EVALUATE up to 5 times until approved
`);
}

const { values } = parseArgs({
	options: {
		"project-dir": { type: "string" },
		spec: { type: "string" },
		redo: { type: "string" },
		reinit: { type: "boolean", default: false },
		model: { type: "string", default: "sonnet" },
		"plan-model": { type: "string", default: "opus" },
		"start-feature": { type: "string", default: "1" },
		"plan-budget": { type: "string", default: "20" },
		"test-budget": { type: "string", default: "10" },
		"generate-budget": { type: "string", default: "30" },
		"evaluate-budget": { type: "string", default: "10" },
		help: { type: "boolean", default: false },
	},
	strict: true,
});

if (values.help) {
	printUsage();
	process.exit(0);
}

const projectDir = values["project-dir"];
if (!projectDir) {
	console.error("✗ --project-dir is required");
	printUsage();
	process.exit(1);
}

const specPath = values.spec
	? resolve(values.spec)
	: join(resolve(projectDir), "SPEC.md");

initPaths(projectDir);
ensureDirs();

const runId = new Date().toISOString().replace(/[:.]/g, "-");
setMasterLog(join(getLogsDir(), `${runId}-run.log`));

// ── --redo: normalise "2" → "F2", reset files, then override startFeature ────
let redoFeatureIndex: number | undefined;
if (values.redo) {
	const raw = values.redo.trim().toUpperCase();
	const fid = raw.startsWith("F") ? raw : `F${raw}`;
	const numMatch = fid.match(/^F(\d+)$/);
	if (!numMatch) {
		console.error(
			`✗ Invalid --redo value: ${values.redo}  (expected e.g. F2 or 2)`,
		);
		process.exit(1);
	}
	if (!featureListExists(projectDir)) {
		console.error(
			"✗ --redo requires feature_list.json to exist — run without --redo first",
		);
		process.exit(1);
	}
	const deleted = resetFeature(fid);
	if (deleted.length === 0) {
		console.log(`→ No files found for ${fid} — nothing to reset`);
	} else {
		console.log(`✓ Reset ${fid}: deleted ${deleted.join(", ")}`);
	}
	redoFeatureIndex = parseInt(fid.slice(1), 10);
}

const listPath = join(resolve(projectDir), "features", "feature_list.json");
const existingFeatures =
	values.reinit && existsSync(listPath)
		? readFileSync(listPath, "utf-8")
		: undefined;

if (!featureListExists(projectDir) || values.reinit) {
	console.log(
		values.reinit
			? "→ Re-running initializer to append new features from spec (existing entries preserved)"
			: "→ feature_list.json not found — running initializer to generate it from SPEC.md",
	);
	await runInitializer({
		projectDir,
		specPath,
		model: values["plan-model"],
		budget: parseFloat(values["plan-budget"]),
		existingFeatures,
	});
}

const features = loadFeatures(projectDir);

if (features.length === 0) {
	console.error(
		`✗ No features found in ${values["project-dir"]}/feature_list.json`,
	);
	process.exit(1);
}

const opts: LoopLabOptions = {
	projectDir,
	specPath,
	model: values.model,
	planModel: values["plan-model"],
	startFeature: redoFeatureIndex ?? parseInt(values["start-feature"], 10),
	budgets: {
		plan: parseFloat(values["plan-budget"]),
		test: parseFloat(values["test-budget"]),
		generate: parseFloat(values["generate-budget"]),
		evaluate: parseFloat(values["evaluate-budget"]),
	},
};

console.log("Loop Lab — Planner / Generator / Evaluator");
console.log(`Features  : ${features.length}  (start: #${opts.startFeature})`);
console.log(`Plan model: ${opts.planModel}  |  Sprint model: ${opts.model}`);
console.log(
	`Budgets   : PLAN=$${opts.budgets.plan}  TEST=$${opts.budgets.test}  GEN=$${opts.budgets.generate}  EVAL=$${opts.budgets.evaluate}`,
);
console.log(`Project   : ${opts.projectDir}`);
console.log(`Max sprints per feature: 5`);
console.log("");

printSummary(features);

await runLoop(features, opts);

printSummary(features);
