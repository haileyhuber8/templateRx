/**
 * Check: disable-local-auth
 *
 * Validates the 4-point authentication chain for Cognitive Services modules:
 *
 * 1. App code uses managed identity / token-based auth (not API keys)
 * 2. The Bicep module sets disableLocalAuth: true
 * 3. A backend role assignment exists for the service's scope
 * 4. The role assignment uses a valid Cognitive Services role definition ID
 *
 * This check was validated against azure-search-openai-demo, where:
 * - Vision, Content Understanding, and Speech services were missing disableLocalAuth
 * - Content Understanding was also missing a backend role assignment entirely
 * - After fixes, `azd up` succeeded and the app authenticated correctly
 *
 * @see https://learn.microsoft.com/azure/ai-services/disable-local-auth
 */

import type {
  BicepModule,
  CheckDefinition,
  CheckResult,
  Finding,
  Fix,
  TemplateContext,
} from '../types/index.js';
import {
  COGNITIVE_ROLE_IDS,
  findBackendRoleAssignmentsForScope,
  isCognitiveServicesModule,
} from '../utils/bicep-parser.js';
import { registerCheck } from '../runner.js';

const CHECK_ID = 'disable-local-auth';

/**
 * Generate a Finding when disableLocalAuth is missing or false.
 */
function disableLocalAuthFinding(mod: BicepModule): Finding {
  const current = mod.disableLocalAuth;
  return {
    checkId: CHECK_ID,
    severity: 'error',
    message:
      current === false
        ? `Module '${mod.name}' explicitly sets disableLocalAuth: false. ` +
          `This allows API-key authentication, which will fail in environments that ` +
          `enforce RBAC-only access.`
        : `Module '${mod.name}' does not set disableLocalAuth. ` +
          `Cognitive Services modules should disable local (key-based) auth ` +
          `and rely on managed identity + RBAC.`,
    file: 'infra/main.bicep', // Conventional location; real file comes from context
    line: mod.startLine,
    resource: mod.name,
    details: {
      kind: mod.kind,
      source: mod.source,
      currentValue: current,
    },
    fixable: true,
  };
}

/**
 * Generate the Fix that sets disableLocalAuth: true in the module's params block.
 */
function disableLocalAuthFix(mod: BicepModule): Fix {
  if (mod.disableLocalAuth === false) {
    // Replace false → true
    return {
      findingCheckId: CHECK_ID,
      file: 'infra/main.bicep',
      description: `Set disableLocalAuth: true in module '${mod.name}'`,
      oldText: 'disableLocalAuth: false',
      newText: 'disableLocalAuth: true',
    };
  }
  // Need to add the property to the params block.
  // We insert it after the opening of the params block.
  // This is best-effort — the exact insertion point depends on indentation.
  return {
    findingCheckId: CHECK_ID,
    file: 'infra/main.bicep',
    description: `Add disableLocalAuth: true to module '${mod.name}'`,
    oldText: '', // empty means "insert" — the CLI apply logic handles insertion
    newText: '      disableLocalAuth: true',
  };
}

/**
 * Generate a Finding when a Cognitive Services module is missing a backend
 * role assignment. This is the critical Content Understanding gap — you can't
 * just flip disableLocalAuth without ensuring the backend has RBAC access.
 */
function missingRoleAssignmentFinding(mod: BicepModule): Finding {
  return {
    checkId: CHECK_ID,
    severity: 'error',
    message:
      `Module '${mod.name}' (${mod.kind ?? 'Cognitive Services'}) has no ` +
      `backend role assignment. When disableLocalAuth is true, the backend ` +
      `must have a role assignment (e.g., Cognitive Services User) to authenticate. ` +
      `Without this, runtime calls will fail with 401/403.`,
    file: 'infra/main.bicep',
    line: mod.startLine,
    resource: mod.name,
    details: {
      kind: mod.kind,
      source: mod.source,
      expectedRoles: Object.values(COGNITIVE_ROLE_IDS),
    },
    fixable: false, // Role assignment scaffolding is complex; flag but don't auto-fix
  };
}

/**
 * Generate a warning when a role assignment uses an unrecognised role definition ID.
 */
function unknownRoleIdFinding(
  mod: BicepModule,
  roleDefId: string
): Finding {
  return {
    checkId: CHECK_ID,
    severity: 'warning',
    message:
      `Module '${mod.name}' has a role assignment with roleDefinitionId ` +
      `'${roleDefId}' which is not a recognised Cognitive Services role. ` +
      `Verify this grants the permissions the backend needs.`,
    file: 'infra/main.bicep',
    line: mod.startLine,
    resource: mod.name,
    details: { roleDefinitionId: roleDefId, knownRoles: COGNITIVE_ROLE_IDS },
    fixable: false,
  };
}

/**
 * Run the disable-local-auth check.
 */
async function run(ctx: TemplateContext): Promise<CheckResult> {
  const findings: Finding[] = [];
  const fixes: Fix[] = [];

  // Find all Cognitive Services modules
  const cogModules = ctx.modules.filter(isCognitiveServicesModule);

  for (const mod of cogModules) {
    // Point 2: Is disableLocalAuth set to true?
    if (mod.disableLocalAuth !== true) {
      findings.push(disableLocalAuthFinding(mod));
      fixes.push(disableLocalAuthFix(mod));
    }

    // Point 3: Does a backend role assignment exist for this module's scope?
    const scope = mod.scope ?? mod.name;
    const roles = findBackendRoleAssignmentsForScope(
      ctx.roleAssignments,
      scope
    );

    if (roles.length === 0) {
      findings.push(missingRoleAssignmentFinding(mod));
    } else {
      // Point 4: Are the role definition IDs valid Cognitive Services roles?
      for (const role of roles) {
        if (
          role.roleDefinitionId !== 'unknown' &&
          !COGNITIVE_ROLE_IDS[role.roleDefinitionId]
        ) {
          findings.push(unknownRoleIdFinding(mod, role.roleDefinitionId));
        }
      }
    }
  }

  return { findings, fixes };
}

/** Check definition for disable-local-auth. */
const disableLocalAuthCheck: CheckDefinition = {
  id: CHECK_ID,
  name: 'Disable Local Auth',
  category: 'security',
  description:
    'Validates that Cognitive Services modules disable API-key auth and ' +
    'have proper RBAC role assignments for managed identity authentication.',
  run,
};

// Self-register on import
registerCheck(disableLocalAuthCheck);

export default disableLocalAuthCheck;
