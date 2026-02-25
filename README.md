# templateRx

CLI tool to scan and fix [Azure Developer CLI (azd)](https://learn.microsoft.com/azure/developer/azure-developer-cli/) templates for provisioning and deployment issues.

## Why

`azd up` failures run at ~52% across the template ecosystem. Many failures are preventable with static analysis—misconfigured auth, missing role assignments, unsafe defaults. **templateRx** codifies the fixes we've validated on real templates into automated checks.

## Quick Start

```bash
npm install -g templaterx   # or npx templaterx

# Scan a template
templaterx check ./my-template

# Scan and auto-fix
templaterx check ./my-template --fix

# JSON output for CI
templaterx check ./my-template --json
```

## Checks

| ID | Category | Description |
|----|----------|-------------|
| `disable-local-auth` | security | Validates Cognitive Services modules disable API-key auth and have proper RBAC role assignments |

More checks coming — each one is validated against real templates before shipping.

## How It Works

1. **Discover** — Finds all `.bicep` files in the template
2. **Parse** — Extracts module declarations, role assignments, and parameters
3. **Check** — Runs registered checks against the parsed context
4. **Report** — Outputs findings with severity, location, and fix suggestions
5. **Fix** (optional) — Applies auto-fixes for supported findings

## Development

```bash
git clone https://github.com/haileyhuber8/templateRx.git
cd templateRx
npm install
npm run build
npm test

# Run locally against a template
npx tsx src/cli.ts check ../test-azure-search-openai-demo
```

## Check Framework

Each check is a self-registering module that implements `CheckDefinition`:

```typescript
import { registerCheck } from '../runner.js';
import type { CheckDefinition, TemplateContext, CheckResult } from '../types/index.js';

const myCheck: CheckDefinition = {
  id: 'my-check-id',
  name: 'My Check',
  category: 'security',
  description: 'What this check validates.',
  async run(ctx: TemplateContext): Promise<CheckResult> {
    // Analyze ctx.modules, ctx.roleAssignments, etc.
    return { findings: [], fixes: [] };
  },
};

registerCheck(myCheck);
export default myCheck;
```

## Validated Patterns

Every check in templateRx is validated on real templates before shipping:

- **disable-local-auth** — Validated on `azure-search-openai-demo`. Found 3 Cognitive Services modules missing `disableLocalAuth: true` and 1 missing backend role assignment (Content Understanding). After fixes, `azd up` succeeded end-to-end.

## License

MIT
