import { readFileSync } from "node:fs";
import { join } from "node:path";

const HARNESS_DIR = new URL("..", import.meta.url).pathname;
const PROMPTS_DIR = join(HARNESS_DIR, "prompts");

export function loadPrompt(name: string): string {
	return readFileSync(join(PROMPTS_DIR, name), "utf-8");
}

export function renderTemplate(
	name: string,
	vars: Record<string, string>,
): string {
	let text = loadPrompt(name);
	for (const [key, value] of Object.entries(vars)) {
		text = text.replaceAll(`{{${key}}}`, value);
	}
	return text;
}

export function loadSpec(specPath: string): string {
	return readFileSync(specPath, "utf-8");
}
