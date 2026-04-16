import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

// ── Path state — set once via initPaths() ────────────────────────────────────

let _featuresDir = "";
let _logsDir = "";

export function initPaths(projectDir: string): void {
	_featuresDir = join(projectDir, "features");
	_logsDir = join(projectDir, "logs");
}

export function getLogsDir(): string {
	return _logsDir;
}
export function getFeaturesDir(): string {
	return _featuresDir;
}

// ── Feature list ─────────────────────────────────────────────────────────────

export function featureListPath(projectDir: string): string {
	return join(projectDir, "features", "feature_list.json");
}

export interface Feature {
	id: string; // "F1", "F2", ... — generated from array index
	description: string;
}

export function loadFeatures(projectDir: string): Feature[] {
	const raw = JSON.parse(
		readFileSync(featureListPath(projectDir), "utf-8"),
	) as Array<{
		description: string;
	}>;
	return raw.map((item, i) => ({
		id: `F${i + 1}`,
		description: item.description,
	}));
}

export function featureListExists(projectDir: string): boolean {
	return existsSync(featureListPath(projectDir));
}

// ── Directory helpers ─────────────────────────────────────────────────────────

export function ensureDirs(): void {
	mkdirSync(_featuresDir, { recursive: true });
	mkdirSync(_logsDir, { recursive: true });
}

// ── Feature files ─────────────────────────────────────────────────────────────

export function featurePath(fid: string, suffix: string): string {
	return join(_featuresDir, `${fid}-${suffix}.md`);
}

export function featureExists(fid: string, suffix: string): boolean {
	return existsSync(featurePath(fid, suffix));
}

/** Delete all generated files for a feature so it runs from scratch. */
export function resetFeature(fid: string): string[] {
	const deleted: string[] = [];
	for (const entry of readdirSync(_featuresDir)) {
		if (entry.startsWith(`${fid}-`) && entry.endsWith(".md")) {
			rmSync(join(_featuresDir, entry));
			deleted.push(entry);
		}
	}
	return deleted;
}

export function readVerdict(
	fid: string,
	sprint: number,
): "APPROVED" | "NEEDS_WORK" | null {
	const path = featurePath(fid, `eval-${sprint}`);
	if (!existsSync(path)) return null;
	const text = readFileSync(path, "utf-8");
	if (/Verdict:\s*APPROVED\b/i.test(text)) return "APPROVED";
	if (/Verdict:\s*NEEDS_WORK\b/i.test(text)) return "NEEDS_WORK";
	return null;
}

// ── Live status ───────────────────────────────────────────────────────────────

export function writeStatus(phase: string, detail: string): void {
	const statusPath = join(_featuresDir, "status.md");
	const timestamp = new Date().toISOString();
	const newEntry = `- \`${timestamp}\` **${phase}** — ${detail}\n`;

	let existingEntries = "";
	if (existsSync(statusPath)) {
		const content = readFileSync(statusPath, "utf-8");
		const firstEntry = content.indexOf("\n- `");
		if (firstEntry !== -1) {
			existingEntries = content.slice(firstEntry + 1);
		}
	}

	writeFileSync(
		statusPath,
		`# Loop Lab — Status Timeline\n\n${newEntry}${existingEntries}`,
		"utf-8",
	);
}

// ── Summary ──────────────────────────────────────────────────────────────────

export function printSummary(features: Feature[]): void {
	const done = features.filter((f) => featureExists(f.id, "done")).length;
	const pct =
		features.length > 0 ? Math.round((done / features.length) * 100) : 0;
	console.log(
		`\n  Progress: ${done}/${features.length} features approved (${pct}%)\n`,
	);
}
