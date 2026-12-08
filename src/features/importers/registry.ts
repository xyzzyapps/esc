/**
 * Importer registry: target id → importer factory. The import-side mirror of
 * the emitter registry: only targets with a tree-sitter grammar and a concept
 * mapping are registered.
 */
import type { TargetImporter } from "./base.js";
import { GoImporter } from "./go.js";
import { JavaScriptImporter } from "./javascript.js";
import { PythonImporter } from "./python.js";

export type ImportTarget = "python" | "javascript" | "go";

const factories: Record<ImportTarget, () => TargetImporter> = {
  python: () => new PythonImporter(),
  javascript: () => new JavaScriptImporter(),
  go: () => new GoImporter(),
};

export const importTargets: ImportTarget[] = Object.keys(factories) as ImportTarget[];

export function getImporter(target: string): TargetImporter {
  const f = factories[target as ImportTarget];
  if (!f) {
    throw new Error(`no importer for target '${target}'; available: ${importTargets.join(", ")}`);
  }
  return f();
}
