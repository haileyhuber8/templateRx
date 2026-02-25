/**
 * Tests for the Bicep parser and disable-local-auth check.
 *
 * Uses inline Bicep snippets as fixtures — these are derived from the real
 * azure-search-openai-demo main.bicep that we validated with azd up.
 */

import { describe, it, expect } from 'vitest';
import {
  parseBicepModules,
  parseRoleAssignments,
  isCognitiveServicesModule,
  findBackendRoleAssignmentsForScope,
} from '../src/utils/bicep-parser.js';
import type { BicepModule, RoleAssignment, TemplateContext } from '../src/types/index.js';

// Import the check so it self-registers
import '../src/checks/disable-local-auth.js';
import { getRegisteredChecks, registerCheck } from '../src/runner.js';

// ─── Bicep Parser Tests ───────────────────────────────────────────────

describe('parseBicepModules', () => {
  it('extracts a standard module with kind and disableLocalAuth', () => {
    const bicep = `
module vision 'br/public:avm/res/cognitive-services/account:0.9.1' = {
  name: 'vision'
  scope: resourceGroup
  params: {
    name: visionName
    kind: 'ComputerVision'
    disableLocalAuth: true
    sku: { name: 'S1' }
  }
}
`;
    const modules = parseBicepModules(bicep, 'infra/main.bicep');
    expect(modules).toHaveLength(1);
    expect(modules[0].name).toBe('vision');
    expect(modules[0].source).toContain('cognitive-services/account');
    expect(modules[0].kind).toBe('ComputerVision');
    expect(modules[0].disableLocalAuth).toBe(true);
  });

  it('extracts a conditional module', () => {
    const bicep = `
module speech 'br/public:avm/res/cognitive-services/account:0.9.1' = if (useSpeech) {
  name: 'speech'
  scope: resourceGroup
  params: {
    name: speechName
    kind: 'SpeechServices'
  }
}
`;
    const modules = parseBicepModules(bicep, 'infra/main.bicep');
    expect(modules).toHaveLength(1);
    expect(modules[0].name).toBe('speech');
    expect(modules[0].condition).toBe('useSpeech');
    expect(modules[0].disableLocalAuth).toBeUndefined();
  });

  it('detects disableLocalAuth: false', () => {
    const bicep = `
module cogServices 'br/public:avm/res/cognitive-services/account:0.9.1' = {
  name: 'cogServices'
  params: {
    kind: 'AIServices'
    disableLocalAuth: false
  }
}
`;
    const modules = parseBicepModules(bicep, 'test.bicep');
    expect(modules[0].disableLocalAuth).toBe(false);
  });

  it('returns empty array for non-module content', () => {
    const bicep = `
param location string = 'eastus'
var resourceGroupName = 'rg-test'
`;
    const modules = parseBicepModules(bicep, 'test.bicep');
    expect(modules).toHaveLength(0);
  });
});

describe('parseRoleAssignments', () => {
  it('extracts a role assignment with all fields', () => {
    const bicep = `
module visionRoleBackend 'core/security/role.bicep' = {
  scope: resourceGroup
  name: 'vision-role-backend'
  params: {
    principalId: backend.outputs.identityPrincipalId
    roleDefinitionId: 'a97b65f3-24c7-4388-baec-2e87135dc908'
    principalType: 'ServicePrincipal'
  }
}
`;
    const roles = parseRoleAssignments(bicep);
    expect(roles).toHaveLength(1);
    expect(roles[0].name).toBe('visionRoleBackend');
    expect(roles[0].roleDefinitionId).toBe('a97b65f3-24c7-4388-baec-2e87135dc908');
    expect(roles[0].principalType).toBe('ServicePrincipal');
    expect(roles[0].isBackendAssignment).toBe(true);
  });
});

// ─── isCognitiveServicesModule ────────────────────────────────────────

describe('isCognitiveServicesModule', () => {
  it('matches by source', () => {
    const mod: BicepModule = {
      name: 'vision',
      source: 'br/public:avm/res/cognitive-services/account:0.9.1',
      startLine: 1,
      endLine: 10,
      rawParams: '',
      rawText: '',
    };
    expect(isCognitiveServicesModule(mod)).toBe(true);
  });

  it('matches by kind', () => {
    const mod: BicepModule = {
      name: 'speech',
      source: 'some/custom/module',
      kind: 'SpeechServices',
      startLine: 1,
      endLine: 10,
      rawParams: '',
      rawText: '',
    };
    expect(isCognitiveServicesModule(mod)).toBe(true);
  });

  it('does not match non-cognitive modules', () => {
    const mod: BicepModule = {
      name: 'storage',
      source: 'br/public:avm/res/storage/storage-account:0.5.0',
      kind: 'StorageV2',
      startLine: 1,
      endLine: 10,
      rawParams: '',
      rawText: '',
    };
    expect(isCognitiveServicesModule(mod)).toBe(false);
  });
});

// ─── findBackendRoleAssignmentsForScope ───────────────────────────────

describe('findBackendRoleAssignmentsForScope', () => {
  const roles: RoleAssignment[] = [
    {
      name: 'visionRole',
      scope: 'resourceGroup',
      principalId: 'backend.outputs.id',
      roleDefinitionId: 'a97b65f3-24c7-4388-baec-2e87135dc908',
      principalType: 'ServicePrincipal',
      startLine: 50,
      isBackendAssignment: true,
    },
    {
      name: 'userRole',
      scope: 'resourceGroup',
      principalId: 'user.id',
      roleDefinitionId: 'a97b65f3-24c7-4388-baec-2e87135dc908',
      principalType: 'User',
      startLine: 70,
      isBackendAssignment: false,
    },
  ];

  it('finds backend assignments for scope', () => {
    const result = findBackendRoleAssignmentsForScope(roles, 'resourceGroup');
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('visionRole');
  });

  it('returns empty for unmatched scope', () => {
    const result = findBackendRoleAssignmentsForScope(roles, 'otherScope');
    expect(result).toHaveLength(0);
  });
});

// ─── Check Registration ──────────────────────────────────────────────

describe('disable-local-auth check registration', () => {
  it('is registered in the check registry', () => {
    const checks = getRegisteredChecks();
    const dlac = checks.find((c) => c.id === 'disable-local-auth');
    expect(dlac).toBeDefined();
    expect(dlac!.category).toBe('security');
  });
});

// ─── Check Execution ─────────────────────────────────────────────────

describe('disable-local-auth check', () => {
  it('reports error when disableLocalAuth is missing', async () => {
    const checks = getRegisteredChecks();
    const check = checks.find((c) => c.id === 'disable-local-auth')!;

    const ctx: TemplateContext = {
      templateRoot: '/test',
      bicepFiles: ['infra/main.bicep'],
      modules: [
        {
          name: 'vision',
          source: 'br/public:avm/res/cognitive-services/account:0.9.1',
          kind: 'ComputerVision',
          scope: 'resourceGroup',
          startLine: 10,
          endLine: 20,
          rawParams: '',
          rawText: '',
        },
      ],
      roleAssignments: [],
    };

    const result = await check.run(ctx);

    // Should report both: disableLocalAuth missing AND no role assignment
    expect(result.findings.length).toBeGreaterThanOrEqual(2);

    const authFinding = result.findings.find((f) =>
      f.message.includes('does not set disableLocalAuth')
    );
    expect(authFinding).toBeDefined();
    expect(authFinding!.severity).toBe('error');

    const roleFinding = result.findings.find((f) =>
      f.message.includes('no backend role assignment')
    );
    expect(roleFinding).toBeDefined();
    expect(roleFinding!.severity).toBe('error');
  });

  it('passes when disableLocalAuth is true and role assignment exists', async () => {
    const checks = getRegisteredChecks();
    const check = checks.find((c) => c.id === 'disable-local-auth')!;

    const ctx: TemplateContext = {
      templateRoot: '/test',
      bicepFiles: ['infra/main.bicep'],
      modules: [
        {
          name: 'vision',
          source: 'br/public:avm/res/cognitive-services/account:0.9.1',
          kind: 'ComputerVision',
          scope: 'resourceGroup',
          disableLocalAuth: true,
          startLine: 10,
          endLine: 20,
          rawParams: '',
          rawText: '',
        },
      ],
      roleAssignments: [
        {
          name: 'visionRoleBackend',
          scope: 'resourceGroup',
          principalId: 'backend.outputs.id',
          roleDefinitionId: 'a97b65f3-24c7-4388-baec-2e87135dc908',
          principalType: 'ServicePrincipal',
          startLine: 50,
          isBackendAssignment: true,
        },
      ],
    };

    const result = await check.run(ctx);
    expect(result.findings).toHaveLength(0);
    expect(result.fixes).toHaveLength(0);
  });

  it('reports error when disableLocalAuth is explicitly false', async () => {
    const checks = getRegisteredChecks();
    const check = checks.find((c) => c.id === 'disable-local-auth')!;

    const ctx: TemplateContext = {
      templateRoot: '/test',
      bicepFiles: ['infra/main.bicep'],
      modules: [
        {
          name: 'cogServices',
          source: 'br/public:avm/res/cognitive-services/account:0.9.1',
          kind: 'AIServices',
          scope: 'resourceGroup',
          disableLocalAuth: false,
          startLine: 5,
          endLine: 15,
          rawParams: '',
          rawText: '',
        },
      ],
      roleAssignments: [
        {
          name: 'cogRoleBackend',
          scope: 'resourceGroup',
          principalId: 'backend.outputs.id',
          roleDefinitionId: 'a97b65f3-24c7-4388-baec-2e87135dc908',
          principalType: 'ServicePrincipal',
          startLine: 50,
          isBackendAssignment: true,
        },
      ],
    };

    const result = await check.run(ctx);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].message).toContain('explicitly sets disableLocalAuth: false');
    expect(result.fixes).toHaveLength(1);
    expect(result.fixes[0].oldText).toBe('disableLocalAuth: false');
    expect(result.fixes[0].newText).toBe('disableLocalAuth: true');
  });
});
