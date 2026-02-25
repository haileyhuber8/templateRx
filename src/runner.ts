/**
 * Check runner — loads and executes all registered checks against a template.
 *
 * The runner builds a TemplateContext from a template directory, discovers
 * all Bicep files, parses them, and runs each registered CheckDefinition
 * against the context.
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { glob } from 'fast-glob';
import type {
  BicepModule,
  CheckDefinition,
  CheckResult,
  Finding,
  Fix,
  RoleAssignment,
  TemplateContext,
} from './types/index.js';
import { parseBicepModules, parseRoleAssignments } from './utils/bicep-parser.js';

/** Global registry of available checks. */
const registry: CheckDefinition[] = [];

/**
 * Register a check so the runner knows about it.
 * Called at module load time by each check file.
 */
export function registerCheck(check: CheckDefinition): void {
  registry.push(check);
}

/**
 * Return a read-only copy of all registered checks.
 */
export function getRegisteredChecks(): readonly CheckDefinition[] {
  return Object.freeze([...registry]);
}

/**
 * Build a TemplateContext by scanning the given directory for Bicep files,
 * parsing modules and role assignments, and detecting azure.yaml.
 */
export async function buildContext(templateRoot: string): Promise<TemplateContext> {
  // Resolve to absolute
  const root = path.resolve(templateRoot);

  // Discover Bicep files
  const bicepGlobs = await glob('**/*.bicep', {
    cwd: root,
    absolute: true,
    ignore: ['**/node_modules/**', '**/.git/**'],
  });

  const bicepFiles = bicepGlobs.sort();

  const allModules: BicepModule[] = [];
  const allRoles: RoleAssignment[] = [];

  for (const filePath of bicepFiles) {
    const content = await fs.readFile(filePath, 'utf-8');
    const relPath = path.relative(root, filePath);

    const modules = parseBicepModules(content, relPath);
    allModules.push(...modules);

    const roles = parseRoleAssignments(content);
    allRoles.push(...roles);
  }

  // Detect azure.yaml
  let azureYaml: string | undefined;
  try {
    azureYaml = await fs.readFile(path.join(root, 'azure.yaml'), 'utf-8');
  } catch {
    // no azure.yaml — that's fine
  }

  return {
    templateRoot: root,
    bicepFiles,
    modules: allModules,
    roleAssignments: allRoles,
    azureYaml,
  };
}

/**
 * Run all registered checks (or a filtered subset) against a template.
 *
 * @param templateRoot - Path to the template directory.
 * @param checkFilter  - Optional list of check IDs to run. If omitted, runs all.
 * @returns Aggregated findings and fixes from all checks.
 */
export async function runChecks(
  templateRoot: string,
  checkFilter?: string[]
): Promise<{ findings: Finding[]; fixes: Fix[] }> {
  const ctx = await buildContext(templateRoot);

  const checksToRun = checkFilter
    ? registry.filter((c) => checkFilter.includes(c.id))
    : registry;

  const allFindings: Finding[] = [];
  const allFixes: Fix[] = [];

  for (const check of checksToRun) {
    const result: CheckResult = await check.run(ctx);
    allFindings.push(...result.findings);
    allFixes.push(...result.fixes);
  }

  return { findings: allFindings, fixes: allFixes };
}
