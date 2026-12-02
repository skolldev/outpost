import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { add } from './add.ts';
import { releaseNotes } from './changelog.ts';
import { check } from './check.ts';
import { CHANGE_TYPES, CHANGELOG_PATH } from './config.ts';
import { CliError } from './errors.ts';
import { generate, today } from './generate.ts';
import { isPublished } from './git.ts';
import { openPullRequest } from './github.ts';
import { release } from './release.ts';
import { BUILD_FILE, isVersion } from './version.ts';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

const HELP = `Usage: pnpm changelog [command] [options]   (run from ui/)

Commands:
  add (default)       Create a pending entry in .changelog/
    -t, --type <type>   ${CHANGE_TYPES.join(', ')}
    -m, --message <msg> One-line summary, written for Outpost users
    --empty             Record that this change needs no changelog entry
    Missing values are asked for interactively.

  generate            Merge pending entries into ${CHANGELOG_PATH} and delete them
    --version <X.Y.Z>   Outpost Version of the section (default: the next version after
                        ${BUILD_FILE}: minor if anything was added, changed, deprecated or
                        removed, else patch). An unpublished previous version is folded in.
    --date <YYYY-MM-DD> Section date (default: today)
    --dry-run           Print the result without writing or deleting anything

  release             Open a "Release X.Y.Z" PR from origin/main (also: pnpm release)
                      Runs generate, writes the version into ${BUILD_FILE}, pushes
                      release/X.Y.Z and opens the PR with gh. Needs a clean working tree.
    --version <X.Y.Z>   Override the computed version (as for generate)
    --date <YYYY-MM-DD> Section date (default: today)

  notes <X.Y.Z>       Print that version's section of ${CHANGELOG_PATH} (the GitHub Release body)

  check               Fail unless this branch adds an entry (or releases them) and all entries are valid (for CI)
    --base <ref>        Branch to compare against (default: origin/main)
`;

async function main(argv: string[]): Promise<void> {
  const command = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'add';
  const rest = command === argv[0] ? argv.slice(1) : argv;

  switch (command) {
    case 'add': {
      const { values } = parseArgs({
        args: rest,
        options: {
          type: { type: 'string', short: 't' },
          message: { type: 'string', short: 'm' },
          empty: { type: 'boolean', default: false },
          help: { type: 'boolean', short: 'h' },
        },
      });
      if (values.help) return void console.log(HELP);
      const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
      const path = await add(ROOT, values, interactive);
      if (!path) process.exitCode = 1;
      return;
    }

    case 'generate': {
      const { values } = parseArgs({
        args: rest,
        options: {
          version: { type: 'string' },
          date: { type: 'string', default: today() },
          'dry-run': { type: 'boolean', default: false },
          help: { type: 'boolean', short: 'h' },
        },
      });
      if (values.help) return void console.log(HELP);
      checkDate(values.date);
      checkVersion(values.version);

      const dryRun = values['dry-run'];
      const result = await generate(ROOT, {
        date: values.date,
        dryRun,
        version: values.version,
        isPublished: (version) => isPublished(ROOT, version),
      });
      if (result.consumed.length === 0) return void console.log('No pending changelog entries.');

      if (result.changelog) {
        const { path, content } = result.changelog;
        console.log(dryRun ? `--- ${path} (dry run) ---\n${content}` : `Updated ${path}`);
        if (result.folded)
          console.log(`Folded unpublished ${result.folded} into ${result.version}.`);
        console.log(`Version: ${result.version}`);
      }
      console.log(
        `${dryRun ? 'Would remove' : 'Removed'} ${result.consumed.length} entry file(s) from .changelog/.`,
      );
      return;
    }

    case 'release': {
      const { values } = parseArgs({
        args: rest,
        options: {
          version: { type: 'string' },
          date: { type: 'string', default: today() },
          help: { type: 'boolean', short: 'h' },
        },
      });
      if (values.help) return void console.log(HELP);
      checkDate(values.date);
      checkVersion(values.version);

      const result = await release(ROOT, {
        date: values.date,
        version: values.version,
        isPublished: (version) => isPublished(ROOT, version),
        openPullRequest: (pr) => openPullRequest(ROOT, pr),
      });
      console.log(`Opened ${result.url} for ${result.version} from ${result.branch}.`);
      return;
    }

    case 'notes': {
      const { values, positionals } = parseArgs({
        args: rest,
        allowPositionals: true,
        options: { help: { type: 'boolean', short: 'h' } },
      });
      if (values.help) return void console.log(HELP);
      const [version] = positionals;
      if (version === undefined || !isVersion(version))
        throw new CliError(`Usage: pnpm changelog notes <X.Y.Z>, got "${version ?? ''}".`);
      process.stdout.write(releaseNotes(readFileSync(join(ROOT, CHANGELOG_PATH), 'utf8'), version));
      return;
    }

    case 'check': {
      const { values } = parseArgs({
        args: rest,
        options: {
          base: { type: 'string', default: 'origin/main' },
          help: { type: 'boolean', short: 'h' },
        },
      });
      if (values.help) return void console.log(HELP);

      const problems = check(ROOT, values.base);
      if (problems.length > 0) throw new CliError(problems.join('\n'));
      console.log('Changelog check passed.');
      return;
    }

    case 'help':
      return void console.log(HELP);

    default:
      throw new CliError(`Unknown command "${command}".\n\n${HELP}`);
  }
}

function checkDate(date: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
    throw new CliError(`--date must be YYYY-MM-DD, got "${date}".`);
}

function checkVersion(version: string | undefined): void {
  if (version !== undefined && !isVersion(version))
    throw new CliError(`--version must be X.Y.Z, got "${version}".`);
}

main(process.argv.slice(2)).catch((error: unknown) => {
  if (
    error instanceof CliError ||
    (error instanceof Error && 'code' in error && /^ERR_PARSE_ARGS/.test(String(error.code)))
  ) {
    console.error(error.message);
  } else {
    console.error(error);
  }
  process.exitCode = 1;
});
