/**
 * Core types for the templateRx check framework.
 *
 * Every check operates on a TemplateContext (the parsed state of a template's
 * infra files) and produces CheckFindings (issues found + optional fixes).
 */

/** Severity levels for findings — mirrors Azure best practices tiers. */
export type Severity = 'error' | 'warning' | 'info';

/** A single issue found by a check. */
export interface Finding {
  /** Unique check ID, e.g. "provisioning/disable-local-auth" */
  checkId: string;
  /** Severity of the finding */
  severity: Severity;
  /** Human-readable message explaining the issue */
  message: string;
  /** Relative file path where the issue was found */
  file: string;
  /** Line number (1-based) if determinable, undefined otherwise */
  line?: number;
  /** The specific resource/module name affected */
  resource?: string;
  /** Detailed explanation or structured data about the issue */
  details?: Record<string, unknown>;
  /** Whether an auto-fix is available for this finding */
  fixable: boolean;
}

/** An auto-fix that a check can propose. */
export interface Fix {
  /** The finding this fix addresses */
  findingCheckId: string;
  /** Relative file path to modify */
  file: string;
  /** Description of what the fix does */
  description: string;
  /** The exact old text to replace (for targeted replacement) */
  oldText: string;
  /** The replacement text */
  newText: string;
}

/** Result of running a single check. */
export interface CheckResult {
  /** Findings (issues) discovered */
  findings: Finding[];
  /** Proposed auto-fixes */
  fixes: Fix[];
}

/** Represents a parsed Bicep module/resource block. */
export interface BicepModule {
  /** Module name (the Bicep identifier, e.g. "vision", "speech") */
  name: string;
  /** Module source (e.g. "br/public:avm/res/cognitive-services/account:0.7.2") */
  source: string;
  /** The 'kind' param value if present (e.g. "CognitiveServices", "SpeechServices") */
  kind?: string;
  /** The 'scope' value (e.g. "visionResourceGroup") */
  scope?: string;
  /** Whether disableLocalAuth is set and its value */
  disableLocalAuth?: boolean;
  /** Line number where the module starts (1-based) */
  startLine: number;
  /** Line number where the module ends (1-based) */
  endLine: number;
  /** The conditional expression if any (e.g. "useMultimodal") */
  condition?: string;
  /** Raw params block text for detailed inspection */
  rawParams: string;
  /** Full raw text of the module block */
  rawText: string;
}

/** Represents a parsed role assignment module. */
export interface RoleAssignment {
  /** Module name (e.g. "visionRoleBackend") */
  name: string;
  /** The scope resource group variable (e.g. "visionResourceGroup") */
  scope: string;
  /** The principalId expression */
  principalId: string;
  /** Role definition GUID */
  roleDefinitionId: string;
  /** Principal type (e.g. "ServicePrincipal", "User") */
  principalType: string;
  /** Line number where the assignment starts */
  startLine: number;
  /** Whether this is a backend (ServicePrincipal) assignment */
  isBackendAssignment: boolean;
}

/** Parsed state of an azd template's infrastructure. */
export interface TemplateContext {
  /** Absolute path to the template root directory */
  templateRoot: string;
  /** All .bicep file absolute paths found */
  bicepFiles: string[];
  /** Parsed Bicep modules (resource deployments) */
  modules: BicepModule[];
  /** Parsed role assignments */
  roleAssignments: RoleAssignment[];
  /** azure.yaml content (raw text) */
  azureYaml?: string;
  /** azure.yaml parsed fields */
  azureYamlParsed?: Record<string, unknown>;
}

/** A check function signature — stateless, pure, testable. */
export type CheckFn = (ctx: TemplateContext) => Promise<CheckResult>;

/** Check metadata for registration and filtering. */
export interface CheckDefinition {
  /** Unique check ID (e.g. "provisioning/disable-local-auth") */
  id: string;
  /** Human-readable name */
  name: string;
  /** Category (e.g. "provisioning", "security", "deployment") */
  category: string;
  /** Brief description of what this check validates */
  description: string;
  /** The check function */
  run: CheckFn;
}
