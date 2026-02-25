#!/usr/bin/env node

/**
 * templateRx CLI — scan and fix Azure Developer CLI (azd) templates.
 *
 * Usage:
 *   templaterx check <path>          Scan a template directory for issues
 *   templaterx check <path> --fix    Scan and apply auto-fixes
 *   templaterx check <path> --json   Output findings as JSON
 *
 * Options:
 *   --checks <ids>   Comma-separated list of check IDs to run (default: all)
 *   --fix            Apply auto-fixes for fixable findings
 *   --json           Output machine-readable JSON instead of human-readable text
 *   -v, --verbose    Show detailed output including module info
 *   -h, --help       Show help
 *   -V, --version    Show version
 */

import { Command } from 'commander';
import chalk from 'chalk';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { Finding, Fix } from './types/index.js';
import { runChecks, getRegisteredChecks } from './runner.js';

// Import all checks so they self-register
import './checks/disable-local-auth.js';

const program = new Command();

program
  .name('templaterx')
  .description('Scan and fix Azure Developer CLI (azd) templates')
  .version('0.1.0');

program
  .command('check')
  .description('Scan a template directory for provisioning and deployment issues')
  .argument('<path>', 'Path to the template root directory')
  .option('--checks <ids>', 'Comma-separated list of check IDs to run')
  .option('--fix', 'Apply auto-fixes for fixable findings')
  .option('--json', 'Output findings as JSON')
  .option('-v, --verbose', 'Verbose output')
  .action(async (templatePath: string, options: CheckOptions) => {
    try {
      await runCheckCommand(templatePath, options);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(chalk.red(`Error: ${message}`));
      process.exit(1);
    }
  });

program
  .command('list-checks')
  .description('List all available checks')
  .action(() => {
    const checks = getRegisteredChecks();
    if (checks.length === 0) {
      console.log(chalk.yellow('No checks registered.'));
      return;
    }
    console.log(chalk.bold('\nAvailable checks:\n'));
    for (const check of checks) {
      console.log(
        `  ${chalk.cyan(check.id.padEnd(25))} ${chalk.dim(check.category.padEnd(12))} ${check.name}`
      );
      console.log(`  ${''.padEnd(25)} ${chalk.dim(check.description)}`);
      console.log();
    }
  });

interface CheckOptions {
  checks?: string;
  fix?: boolean;
  json?: boolean;
  verbose?: boolean;
}

async function runCheckCommand(
  templatePath: string,
  options: CheckOptions
): Promise<void> {
  const resolvedPath = path.resolve(templatePath);

  // Verify the path exists
  try {
    await fs.access(resolvedPath);
  } catch {
    throw new Error(`Template directory not found: ${resolvedPath}`);
  }

  const checkFilter = options.checks?.split(',').map((s) => s.trim());

  if (!options.json) {
    console.log(
      chalk.bold(`\n🔍 Scanning template: ${chalk.cyan(resolvedPath)}\n`)
    );
  }

  const { findings, fixes } = await runChecks(resolvedPath, checkFilter);

  // Apply fixes if requested
  if (options.fix && fixes.length > 0) {
    await applyFixes(resolvedPath, fixes, options);
  }

  // Output results
  if (options.json) {
    console.log(JSON.stringify({ findings, fixes, summary: buildSummary(findings) }, null, 2));
  } else {
    printFindings(findings, options);
    printSummary(findings, fixes, options);
  }

  // Exit with non-zero if there are errors
  const hasErrors = findings.some((f) => f.severity === 'error');
  if (hasErrors && !options.fix) {
    process.exit(1);
  }
}

function printFindings(findings: Finding[], options: CheckOptions): void {
  if (findings.length === 0) {
    console.log(chalk.green('  ✅ No issues found!\n'));
    return;
  }

  for (const finding of findings) {
    const icon = finding.severity === 'error' ? '❌' : '⚠️';
    const color = finding.severity === 'error' ? chalk.red : chalk.yellow;

    console.log(
      `  ${icon} ${color(finding.severity.toUpperCase())} ${chalk.dim(`[${finding.checkId}]`)} ` +
        `${finding.message}`
    );

    if (finding.file) {
      const loc = finding.line
        ? `${finding.file}:${finding.line}`
        : finding.file;
      console.log(`     ${chalk.dim('at')} ${chalk.underline(loc)}`);
    }

    if (finding.resource) {
      console.log(`     ${chalk.dim('resource:')} ${finding.resource}`);
    }

    if (finding.fixable) {
      console.log(
        `     ${chalk.green('💡 Auto-fixable')} — run with ${chalk.bold('--fix')} to apply`
      );
    }

    if (options.verbose && finding.details) {
      console.log(
        `     ${chalk.dim('details:')} ${JSON.stringify(finding.details)}`
      );
    }

    console.log();
  }
}

function buildSummary(findings: Finding[]): {
  total: number;
  errors: number;
  warnings: number;
  info: number;
  fixable: number;
} {
  return {
    total: findings.length,
    errors: findings.filter((f) => f.severity === 'error').length,
    warnings: findings.filter((f) => f.severity === 'warning').length,
    info: findings.filter((f) => f.severity === 'info').length,
    fixable: findings.filter((f) => f.fixable).length,
  };
}

function printSummary(
  findings: Finding[],
  fixes: Fix[],
  _options: CheckOptions
): void {
  const summary = buildSummary(findings);

  console.log(chalk.bold('─'.repeat(60)));
  console.log(
    chalk.bold(`  Summary: `) +
      `${summary.errors} error(s), ${summary.warnings} warning(s), ${summary.info} info`
  );

  if (summary.fixable > 0) {
    console.log(
      `  ${chalk.green(`${summary.fixable} issue(s) auto-fixable`)} — ` +
        `run with ${chalk.bold('--fix')} to apply`
    );
  }

  console.log(chalk.bold('─'.repeat(60)));
  console.log();
}

/**
 * Apply auto-fixes to the template files.
 * Only applies fixes where oldText is non-empty (text replacement).
 * Fixes with empty oldText are insertion suggestions logged but not applied.
 */
async function applyFixes(
  templateRoot: string,
  fixes: Fix[],
  options: CheckOptions
): Promise<void> {
  if (!options.json) {
    console.log(chalk.bold(`\n🔧 Applying ${fixes.length} fix(es)...\n`));
  }

  for (const fix of fixes) {
    const filePath = path.resolve(templateRoot, fix.file);

    if (!fix.oldText) {
      // Insertion fix — log as suggestion, don't auto-apply
      if (!options.json) {
        console.log(
          `  ${chalk.yellow('⚠')} ${fix.description} — ` +
            chalk.dim('manual insertion needed')
        );
      }
      continue;
    }

    try {
      let content = await fs.readFile(filePath, 'utf-8');

      if (!content.includes(fix.oldText)) {
        if (!options.json) {
          console.log(
            `  ${chalk.yellow('⚠')} ${fix.description} — ` +
              chalk.dim('old text not found, skipping')
          );
        }
        continue;
      }

      content = content.replace(fix.oldText, fix.newText);
      await fs.writeFile(filePath, content, 'utf-8');

      if (!options.json) {
        console.log(`  ${chalk.green('✅')} ${fix.description}`);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      if (!options.json) {
        console.log(
          `  ${chalk.red('❌')} ${fix.description} — ${chalk.dim(message)}`
        );
      }
    }
  }

  if (!options.json) {
    console.log();
  }
}

// Parse and execute
program.parse();
