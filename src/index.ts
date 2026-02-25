/**
 * templateRx — public API surface.
 *
 * Consumers can use this module to run checks programmatically
 * without going through the CLI.
 */

// Re-export the runner API
export { registerCheck, getRegisteredChecks, buildContext, runChecks } from './runner.js';

// Re-export types
export type {
  Severity,
  Finding,
  Fix,
  CheckResult,
  BicepModule,
  RoleAssignment,
  TemplateContext,
  CheckFn,
  CheckDefinition,
} from './types/index.js';

// Re-export parser utilities
export {
  parseBicepModules,
  parseRoleAssignments,
  isCognitiveServicesModule,
  findBackendRoleAssignmentsForScope,
  COGNITIVE_SERVICE_KINDS,
  COGNITIVE_ROLE_IDS,
} from './utils/bicep-parser.js';

// Import checks so they self-register when the library is loaded
import './checks/disable-local-auth.js';
