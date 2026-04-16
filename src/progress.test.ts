import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	featurePath,
	initPaths,
	loadFeatures,
	readVerdict,
	resetFeature,
	writeStatus,
} from "./progress.js";

// ── Helpers ───────────────────────────────────────────────────────────────────

let testDir: string;

beforeEach(() => {
	testDir = join(tmpdir(), `loop-lab-test-${Date.now()}`);
	mkdirSync(join(testDir, "features"), { recursive: true });
	initPaths(testDir);
});

afterEach(() => {
	rmSync(testDir, { recursive: true, force: true });
});

function featuresDir(): string {
	return join(testDir, "features");
}

function writeEval(fid: string, sprint: number, content: string): void {
	writeFileSync(join(featuresDir(), `${fid}-eval-${sprint}.md`), content, "utf-8");
}

function touch(filename: string): void {
	writeFileSync(join(featuresDir(), filename), "", "utf-8");
}

function writeFeatureList(items: Array<{ description: string }>): void {
	writeFileSync(
		join(testDir, "features", "feature_list.json"),
		JSON.stringify(items),
		"utf-8",
	);
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("readVerdict", () => {
	it("returns null when the eval file does not exist", () => {
		expect(readVerdict("F1", 1)).toBeNull();
	});

	it("returns APPROVED for a standard evaluator output", () => {
		writeEval("F1", 1, "## Score: 9/10\n\n## Verdict: APPROVED\n");
		expect(readVerdict("F1", 1)).toBe("APPROVED");
	});

	it("returns NEEDS_WORK for a standard evaluator output", () => {
		writeEval("F1", 1, "## Score: 5/10\n\n## Verdict: NEEDS_WORK\n");
		expect(readVerdict("F1", 1)).toBe("NEEDS_WORK");
	});

	it("returns APPROVED when Verdict line has extra whitespace", () => {
		writeEval("F1", 1, "## Verdict:   APPROVED\n");
		expect(readVerdict("F1", 1)).toBe("APPROVED");
	});

	it("returns APPROVED regardless of Verdict line casing", () => {
		writeEval("F1", 1, "## verdict: approved\n");
		expect(readVerdict("F1", 1)).toBe("APPROVED");
	});

	// Regression: old code (text.includes) would have returned APPROVED here
	it("does NOT false-positive on 'APPROVED' in feedback body", () => {
		writeEval(
			"F1",
			1,
			[
				"## Score: 4/10",
				"",
				"## Verdict: NEEDS_WORK",
				"",
				"## Feedback for next sprint",
				"- Criterion X would have been APPROVED if the file existed.",
				"- Previously APPROVED in sprint 0 (different feature).",
			].join("\n"),
		);
		expect(readVerdict("F1", 1)).toBe("NEEDS_WORK");
	});

	// Regression: old code would have returned APPROVED here
	it("does NOT false-positive on 'NEEDS_WORK' in feedback body", () => {
		writeEval(
			"F1",
			1,
			[
				"## Score: 9/10",
				"",
				"## Verdict: APPROVED",
				"",
				"## Notes",
				"- Previous sprint was NEEDS_WORK but generator fixed everything.",
			].join("\n"),
		);
		expect(readVerdict("F1", 1)).toBe("APPROVED");
	});

	it("returns null when file exists but contains no recognisable verdict", () => {
		writeEval("F1", 1, "Something went wrong — the evaluator crashed.\n");
		expect(readVerdict("F1", 1)).toBeNull();
	});

	it("reads the correct sprint number", () => {
		writeEval("F2", 1, "## Verdict: NEEDS_WORK\n");
		writeEval("F2", 2, "## Verdict: APPROVED\n");
		expect(readVerdict("F2", 1)).toBe("NEEDS_WORK");
		expect(readVerdict("F2", 2)).toBe("APPROVED");
	});

	it("reads the correct feature id", () => {
		writeEval("F1", 1, "## Verdict: APPROVED\n");
		writeEval("F2", 1, "## Verdict: NEEDS_WORK\n");
		expect(readVerdict("F1", 1)).toBe("APPROVED");
		expect(readVerdict("F2", 1)).toBe("NEEDS_WORK");
	});
});

describe("featurePath", () => {
	it("builds the correct path for a plan file", () => {
		expect(featurePath("F1", "plan")).toBe(join(testDir, "features", "F1-plan.md"));
	});

	it("builds the correct path for a draft file", () => {
		expect(featurePath("F3", "draft-2")).toBe(join(testDir, "features", "F3-draft-2.md"));
	});

	it("builds the correct path for the done sentinel", () => {
		expect(featurePath("F7", "done")).toBe(join(testDir, "features", "F7-done.md"));
	});
});

describe("loadFeatures", () => {
	it("assigns sequential ids starting at F1", () => {
		writeFeatureList([
			{ description: "Add login page" },
			{ description: "Add dashboard" },
			{ description: "Add settings" },
		]);
		const features = loadFeatures(testDir);
		expect(features.map((f) => f.id)).toEqual(["F1", "F2", "F3"]);
	});

	it("preserves descriptions verbatim", () => {
		writeFeatureList([{ description: "Implement OAuth2 with PKCE" }]);
		const features = loadFeatures(testDir);
		expect(features[0]?.description).toBe("Implement OAuth2 with PKCE");
	});

	it("returns an empty array for an empty list", () => {
		writeFeatureList([]);
		expect(loadFeatures(testDir)).toEqual([]);
	});
});

describe("resetFeature", () => {
	it("deletes all .md files for the given feature", () => {
		touch("F2-plan.md");
		touch("F2-draft-1.md");
		touch("F2-eval-1.md");
		touch("F2-done.md");

		const deleted = resetFeature("F2");

		expect(deleted.sort()).toEqual(
			["F2-done.md", "F2-draft-1.md", "F2-eval-1.md", "F2-plan.md"].sort(),
		);
		for (const name of deleted) {
			expect(existsSync(join(featuresDir(), name))).toBe(false);
		}
	});

	it("does NOT delete files belonging to a feature with a longer id (F1 vs F10)", () => {
		touch("F1-plan.md");
		touch("F10-plan.md");
		touch("F11-plan.md");

		resetFeature("F1");

		expect(existsSync(join(featuresDir(), "F1-plan.md"))).toBe(false);
		expect(existsSync(join(featuresDir(), "F10-plan.md"))).toBe(true);
		expect(existsSync(join(featuresDir(), "F11-plan.md"))).toBe(true);
	});

	it("returns an empty array when no files exist for the feature", () => {
		expect(resetFeature("F99")).toEqual([]);
	});
});

describe("writeStatus", () => {
	it("creates the status file on first call", () => {
		writeStatus("PLAN", "F1 — add login");
		const statusPath = join(featuresDir(), "status.md");
		expect(existsSync(statusPath)).toBe(true);
	});

	it("includes the phase and detail in the entry", () => {
		writeStatus("GENERATE", "F2 sprint 1 — add dashboard");
		const content = readFileSync(join(featuresDir(), "status.md"), "utf-8");
		expect(content).toContain("**GENERATE**");
		expect(content).toContain("F2 sprint 1 — add dashboard");
	});

	it("prepends new entries so the latest is at the top", () => {
		writeStatus("PLAN", "F1");
		writeStatus("GENERATE", "F2");
		writeStatus("EVALUATE", "F3");

		const content = readFileSync(join(featuresDir(), "status.md"), "utf-8");
		const planIdx = content.indexOf("PLAN");
		const generateIdx = content.indexOf("GENERATE");
		const evaluateIdx = content.indexOf("EVALUATE");

		expect(evaluateIdx).toBeLessThan(generateIdx);
		expect(generateIdx).toBeLessThan(planIdx);
	});

	it("retains all previous entries across multiple calls", () => {
		writeStatus("PLAN", "F1");
		writeStatus("GENERATE", "F1");
		writeStatus("EVALUATE", "F1");

		const content = readFileSync(join(featuresDir(), "status.md"), "utf-8");
		expect(content).toContain("PLAN");
		expect(content).toContain("GENERATE");
		expect(content).toContain("EVALUATE");
	});
});
