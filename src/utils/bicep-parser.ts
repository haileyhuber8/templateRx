/**
 * Bicep parser utilities.
 *
 * Extracts module blocks, role assignments, and properties from Bicep files
 * using regex-based parsing. This is intentionally NOT a full Bicep AST parser —
 * it targets the specific patterns we need to validate (module declarations,
 * params blocks, role assignments) with high accuracy on real-world templates.
 *
 * Validated against: azure-search-openai-demo, deploy-your-ai-app-in-production
 */

import type { BicepModule, RoleAssignment } from '../types/index.js';

/**
 * Cognitive Services kind values that should have disableLocalAuth.
 * These are the 'kind' parameter values in AVM cognitive-services/account modules.
 */
export const COGNITIVE_SERVICE_KINDS = new Set([
  'CognitiveServices',
  'AIServices',
  'SpeechServices',
  'OpenAI',
  'FormRecognizer',
  'TextAnalytics',
  'ComputerVision',
  'ContentModerator',
  'Face',
  'TextTranslation',
]);

/**
 * Known Cognitive Services module source patterns.
 * Matches AVM module references for cognitive-services/account.
 */
const COGNITIVE_SERVICES_MODULE_PATTERN =
  /cognitive-services\/account|Microsoft\.CognitiveServices\/accounts/i;

/**
 * Role definition IDs commonly used for Cognitive Services RBAC.
 */
export const COGNITIVE_ROLE_IDS: Record<string, string> = {
  'a97b65f3-24c7-4388-baec-2e87135dc908': 'Cognitive Services User',
  'f2dc8367-1007-4938-bd23-fe263f013447': 'Cognitive Services Speech User',
  '25fbc0a9-bd7c-42a3-aa1a-3b75d497ee68': 'Cognitive Services Contributor',
  '5e0bd9bd-7b93-4f28-af87-19fc36ad61bd': 'Cognitive Services OpenAI User',
  'a001fd3d-188f-4b5d-821b-7da978bf7442': 'Cognitive Services OpenAI Contributor',
};

/**
 * Extract all module blocks from a Bicep file.
 * Handles conditional modules (= if (...) { ... }) and standard modules (= { ... }).
 */
export function parseBicepModules(content: string, filePath: string): BicepModule[] {
  const modules: BicepModule[] = [];
  const lines = content.split('\n');

  // Match module declarations: module <name> '<source>' = [if (<condition>)] {
  const moduleStartPattern =
    /^module\s+(\w+)\s+'([^']+)'\s*=\s*(?:if\s*\(([^)]+)\)\s*)?\{/;

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(moduleStartPattern);
    if (!match) continue;

    const [, name, source, condition] = match;
    const startLine = i + 1; // 1-based

    // Find the matching closing brace (track nesting)
    let depth = 1;
    let j = i + 1;
    while (j < lines.length && depth > 0) {
      const line = lines[j];
      // Count braces (simple — doesn't handle braces in strings, but Bicep
      // modules rarely have string literals with braces in param blocks)
      for (const ch of line) {
        if (ch === '{') depth++;
        if (ch === '}') depth--;
        if (depth === 0) break;
      }
      j++;
    }
    const endLine = j; // 1-based (j is already past the closing brace line)

    const rawText = lines.slice(i, j).join('\n');

    // Extract params block
    const paramsMatch = rawText.match(/params\s*:\s*\{([\s\S]*?)\n\s*\}/);
    const rawParams = paramsMatch ? paramsMatch[1] : '';

    // Extract kind
    const kindMatch = rawParams.match(/kind\s*:\s*'([^']+)'/);
    const kind = kindMatch ? kindMatch[1] : undefined;

    // Extract scope
    const scopeMatch = rawText.match(/scope\s*:\s*(\w+)/);
    const scope = scopeMatch ? scopeMatch[1] : undefined;

    // Extract disableLocalAuth
    const disableLocalAuthMatch = rawParams.match(
      /disableLocalAuth\s*:\s*(true|false)/
    );
    const disableLocalAuth = disableLocalAuthMatch
      ? disableLocalAuthMatch[1] === 'true'
      : undefined;

    modules.push({
      name,
      source,
      kind,
      scope,
      disableLocalAuth,
      startLine,
      endLine,
      condition,
      rawParams,
      rawText,
    });
  }

  return modules;
}

/**
 * Extract role assignment modules from a Bicep file.
 * Targets the common pattern: module <name> '<security/role.bicep path>' = { ... }
 */
export function parseRoleAssignments(content: string): RoleAssignment[] {
  const assignments: RoleAssignment[] = [];
  const lines = content.split('\n');

  // Match role assignment modules (usually reference a role.bicep or similar)
  const roleModulePattern = /^module\s+(\w+)\s+'([^']*role[^']*)'\s*=\s*(?:if\s*\([^)]*\)\s*)?\{/i;

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(roleModulePattern);
    if (!match) continue;

    const [, name] = match;
    const startLine = i + 1;

    // Collect the full block
    let depth = 1;
    let j = i + 1;
    while (j < lines.length && depth > 0) {
      for (const ch of lines[j]) {
        if (ch === '{') depth++;
        if (ch === '}') depth--;
        if (depth === 0) break;
      }
      j++;
    }

    const rawText = lines.slice(i, j).join('\n');

    // Extract scope
    const scopeMatch = rawText.match(/scope\s*:\s*(\w+)/);
    const scope = scopeMatch ? scopeMatch[1] : 'unknown';

    // Extract principalId
    const principalIdMatch = rawText.match(/principalId\s*:\s*(.+)/);
    const principalId = principalIdMatch ? principalIdMatch[1].trim() : 'unknown';

    // Extract roleDefinitionId
    const roleDefMatch = rawText.match(
      /roleDefinitionId\s*:\s*'([a-f0-9-]+)'/i
    );
    const roleDefinitionId = roleDefMatch ? roleDefMatch[1] : 'unknown';

    // Extract principalType
    const principalTypeMatch = rawText.match(
      /principalType\s*:\s*'(\w+)'/
    );
    const principalType = principalTypeMatch ? principalTypeMatch[1] : 'unknown';

    const isBackendAssignment = principalType === 'ServicePrincipal';

    assignments.push({
      name,
      scope,
      principalId,
      roleDefinitionId,
      principalType,
      startLine,
      isBackendAssignment,
    });
  }

  return assignments;
}

/**
 * Determine if a module is a Cognitive Services resource that should have
 * disableLocalAuth: true.
 */
export function isCognitiveServicesModule(mod: BicepModule): boolean {
  // Check by module source
  if (COGNITIVE_SERVICES_MODULE_PATTERN.test(mod.source)) {
    return true;
  }
  // Check by kind (some modules use inline resource definitions)
  if (mod.kind && COGNITIVE_SERVICE_KINDS.has(mod.kind)) {
    return true;
  }
  return false;
}

/**
 * Find backend role assignments that grant access to a specific resource group scope.
 * This is the critical check that prevents the Content Understanding problem —
 * you can't enable disableLocalAuth if the backend doesn't have a role assignment.
 */
export function findBackendRoleAssignmentsForScope(
  assignments: RoleAssignment[],
  scope: string
): RoleAssignment[] {
  return assignments.filter(
    (a) => a.isBackendAssignment && a.scope === scope
  );
}
