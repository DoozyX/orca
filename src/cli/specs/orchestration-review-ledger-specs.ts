import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

const RUN_NOTE =
  'Writes orchestrate/budget.md only and needs no running Orca; --run is a run-directory path here, not a Run id.'

export const ORCHESTRATION_REVIEW_LEDGER_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['orchestration', 'ledger-reserve'],
    summary: 'Reserve a review or fix row in a run ledger, or refuse it under the review budget',
    usage:
      'orca orchestration ledger-reserve --run <dir> --unit <slug> --kind <review-full|review-round|review-integration|review-override|fix|fix-override|nit-fix> --base <sha> --head <sha> [--dispatch <id>] [--reason <text>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'run', 'unit', 'kind', 'base', 'head', 'dispatch', 'reason'],
    notes: [
      RUN_NOTE,
      'Budget per unit: three counted reviews, two counted fixes, one integration review. An override kind needs --reason "decision D<n> ...".',
      "review-full is review #1. review-round and review-override keep its --base, and after a fix take that fix's --result-sha as --head.",
      'review-integration needs --reason naming the material integration change, and a clean review on a different base sha.',
      'A fix whose --reason starts with "ci:" follows a clean review; any other fix follows a fix-needed review at the same head. nit-fix follows a clean review.',
      'A reserved row is settled before the next one. Two invalid results, or three startup failures, in a row of one kind make the unit needs-attention.'
    ]
  },
  {
    path: ['orchestration', 'ledger-settle'],
    summary: "Settle a unit's reserved ledger row from a findings file or an explicit outcome",
    usage:
      'orca orchestration ledger-settle --run <dir> --unit <slug> (--findings <file> | --outcome <done|invalid|startup-failed>) [--result-sha <sha>] [--dispatch <id>] [--reason <text>] [--no-full-suite] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'run',
      'unit',
      'findings',
      'outcome',
      'result-sha',
      'dispatch',
      'reason',
      'no-full-suite'
    ],
    notes: [
      RUN_NOTE,
      '--findings validates the review file and records clean or fix-needed. A missing file, "## Merged findings" anchor, VERDICT line or required "Checked: tests full" line records invalid, with each problem printed.',
      'Any other problem in the file is refused with each problem printed and the row stays reserved: correct the file and settle again, or settle --outcome invalid.',
      'A review takes --findings or --outcome invalid|startup-failed; a fix takes --outcome, and done needs --result-sha.',
      '--no-full-suite accepts a review without a "Checked: tests full" line, for a run whose verification contract gives the full suite to CI.'
    ]
  }
]
