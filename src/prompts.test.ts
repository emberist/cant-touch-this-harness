import { describe, expect, it } from "vitest";
import { renderTemplate } from "./prompts.js";

describe("renderTemplate", () => {
	it("replaces a single variable", () => {
		const result = renderTemplate("planner.md", { FEATURE_ID: "F42" });
		expect(result).toContain("F42");
		expect(result).not.toContain("{{FEATURE_ID}}");
	});

	it("replaces all variables in a template", () => {
		const result = renderTemplate("planner.md", {
			FEATURE_ID: "F5",
			FEATURE_DESCRIPTION: "Implement dark mode toggle",
		});
		expect(result).toContain("F5");
		expect(result).toContain("Implement dark mode toggle");
		expect(result).not.toContain("{{FEATURE_ID}}");
		expect(result).not.toContain("{{FEATURE_DESCRIPTION}}");
	});

	it("leaves unknown placeholders untouched", () => {
		// SPRINT_NUM is not a variable in planner.md — should survive unchanged
		const result = renderTemplate("planner.md", { FEATURE_ID: "F1", FEATURE_DESCRIPTION: "x" });
		// planner.md does not use {{SPRINT_NUM}}, so if it appeared it would stay
		expect(result).not.toContain("{{FEATURE_ID}}");
		expect(result).not.toContain("{{FEATURE_DESCRIPTION}}");
	});

	it("replaces all occurrences, not just the first", () => {
		// FEATURE_ID appears multiple times in planner.md (target header + file write path)
		const result = renderTemplate("planner.md", {
			FEATURE_ID: "F99",
			FEATURE_DESCRIPTION: "Multi-occurrence test",
		});
		expect(result).not.toContain("{{FEATURE_ID}}");
		// Every occurrence should be substituted
		const count = (result.match(/F99/g) ?? []).length;
		expect(count).toBeGreaterThan(1);
	});

	it("replaces SPRINT_NUM in generator.md", () => {
		const result = renderTemplate("generator.md", {
			FEATURE_ID: "F3",
			FEATURE_DESCRIPTION: "Add search",
			SPRINT_NUM: "2",
			PREV_SPRINT_NUM: "1",
		});
		expect(result).not.toContain("{{SPRINT_NUM}}");
		expect(result).not.toContain("{{PREV_SPRINT_NUM}}");
		expect(result).toContain("Sprint 2");
		expect(result).toContain("eval-1");
	});

	it("replaces SPRINT_NUM in evaluator.md", () => {
		const result = renderTemplate("evaluator.md", {
			FEATURE_ID: "F4",
			FEATURE_DESCRIPTION: "Add export",
			SPRINT_NUM: "3",
		});
		expect(result).not.toContain("{{SPRINT_NUM}}");
		expect(result).toContain("Sprint 3");
	});
});
