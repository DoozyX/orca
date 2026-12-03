import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ORCHESTRATION_HANDLERS } from '../orchestration/orchestration-handlers'
import { ReviewFindingsRefusedError, ReviewLedgerRefusedError } from './review-ledger-errors'

const FIX_NEEDED = [
  '## Merged findings',
  'R1.1. a.ts:3 - major - [patch] - [Edge] - null user reaches the read; return early',
  '   class: missing null guard | sweep: `rg "user\\."` -> 1 sites',
  '   evidence: `user.id` at a.ts:3 with user null',
  'Checked: tests full cmd=pnpm test exit=0 duration=41',
  'VERDICT: fix-needed patch=1 decision-needed=0 nit=0 defer=0',
  ''
].join('\n')

const CLEAN = [
  '## Merged findings',
  'Checked: tests full cmd=pnpm test exit=0 duration=41',
  'VERDICT: clean',
  ''
].join('\n')

const SUITE_LINE = 'Checked: tests full cmd=pnpm test exit=0 duration=41\n'

const NITS_FIX_NEEDED = [
  '## Merged findings',
  'R1.1. a.ts:3 - minor - [nit] - [Edge] - rename the local',
  'R1.2. b.ts:9 - minor - [defer] - [Edge] - pre-existing typo',
  'Checked: tests full cmd=pnpm test exit=0 duration=41',
  'VERDICT: fix-needed patch=0 decision-needed=0 nit=1 defer=1',
  ''
].join('\n')

const NITS_CLEAN = NITS_FIX_NEEDED.replace('VERDICT: fix-needed', 'VERDICT: clean')

describe('review ledger commands', () => {
  let root: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'orca-review-ledger-'))
    mkdirSync(join(root, 'orchestrate'))
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(root, { recursive: true, force: true })
  })

  async function run(command: string, flags: Record<string, string | boolean>): Promise<void> {
    await ORCHESTRATION_HANDLERS[`orchestration ${command}`]({
      flags: new Map<string, string | boolean>([
        ['run', root],
        ['unit', 'u1'],
        ...Object.entries(flags)
      ]),
      get client(): never {
        throw new Error('ledger commands must not touch the runtime client')
      },
      cwd: root,
      json: false
    })
  }

  async function reserve(kind: string, head: string): Promise<void> {
    await run('ledger-reserve', { kind, base: 'b0', head })
  }

  async function settle(text: string): Promise<void> {
    writeFileSync(join(root, 'findings.md'), text)
    await run('ledger-settle', { findings: 'findings.md' })
  }

  async function review(kind: string, head: string, text: string): Promise<void> {
    await reserve(kind, head)
    await settle(text)
  }

  async function fix(head: string, result: string): Promise<void> {
    await run('ledger-reserve', { kind: 'fix', base: 'b0', head })
    await run('ledger-settle', { outcome: 'done', 'result-sha': result })
  }

  function ledgerText(): string {
    return readFileSync(join(root, 'orchestrate/budget.md'), 'utf8')
  }

  function outcomes(): string[] {
    return ledgerText()
      .split('\n')
      .filter((line) => line.startsWith('| u1 '))
      .map((line) => {
        const cells = line.split('|').map((cell) => cell.trim())
        return `${cells[2]} ${cells[3]}/${cells[4]} ${cells[9]}`
      })
  }

  it('stops a unit after three reviews and two fixes', async () => {
    await review('review-full', 'h1', FIX_NEEDED)
    await fix('h1', 'h2')
    await review('review-round', 'h2', FIX_NEEDED)
    await fix('h2', 'h3')
    await review('review-round', 'h3', FIX_NEEDED)

    await expect(run('ledger-reserve', { kind: 'fix', base: 'b0', head: 'h3' })).rejects.toThrow(
      ReviewLedgerRefusedError
    )
    await expect(
      run('ledger-reserve', { kind: 'review-round', base: 'b0', head: 'h3' })
    ).rejects.toThrow(ReviewLedgerRefusedError)
    expect(outcomes()).toEqual([
      'review-full 1/- fix-needed',
      'fix -/1 done',
      'review-round 2/- fix-needed',
      'fix -/2 done',
      'review-round 3/- fix-needed'
    ])
  })

  it('lets a recorded decision continue past the budget', async () => {
    await review('review-full', 'h1', FIX_NEEDED)
    await fix('h1', 'h2')
    await review('review-round', 'h2', FIX_NEEDED)
    await fix('h2', 'h3')
    await review('review-round', 'h3', FIX_NEEDED)

    await run('ledger-reserve', {
      kind: 'fix-override',
      base: 'b0',
      head: 'h3',
      reason: 'decision D2: user approved a third fix'
    })
    expect(outcomes().at(-1)).toBe('fix-override -/3 reserved')
  })

  it('refuses a review of a head the last fix did not produce', async () => {
    await review('review-full', 'h1', FIX_NEEDED)
    await fix('h1', 'h2')

    await expect(
      run('ledger-reserve', { kind: 'review-round', base: 'b0', head: 'h9' })
    ).rejects.toThrow('stale HEAD')
  })

  it('refuses a second review once the same base and head are clean', async () => {
    await review('review-full', 'h1', CLEAN)

    await expect(
      run('ledger-reserve', { kind: 'review-round', base: 'b0', head: 'h1' })
    ).rejects.toThrow('already clean')
  })

  it.each([
    [
      'a verdict count that disagrees with the list',
      FIX_NEEDED.replace('patch=1', 'patch=2'),
      'VERDICT patch=2 but the merged list has 1'
    ],
    [
      'a clean count that disagrees with the list',
      NITS_CLEAN.replace('nit=1', 'nit=0'),
      'VERDICT nit=0 but the merged list has 1'
    ],
    [
      'a clean verdict over a patch',
      FIX_NEEDED.replace(/VERDICT: .*/, 'VERDICT: clean'),
      'write "VERDICT: fix-needed patch=1 decision-needed=0 nit=0 defer=0"'
    ],
    [
      'fix-needed listing only nits and defers',
      NITS_FIX_NEEDED,
      'write "VERDICT: clean" and leave the nit and defer findings listed'
    ],
    ['a malformed VERDICT line', CLEAN.replace('VERDICT: clean', 'VERDICT: clean.'), 'malformed'],
    [
      'a patch without its evidence line',
      FIX_NEEDED.replace(/ {3}evidence: .*\n/, ''),
      'R1.1: a patch needs'
    ]
  ])('refuses %s without writing the ledger', async (_case, text, problem) => {
    await reserve('review-full', 'h1')
    const reserved = ledgerText()

    await expect(settle(text)).rejects.toThrow(ReviewFindingsRefusedError)
    await expect(settle(text)).rejects.toThrow(problem)
    expect(ledgerText()).toBe(reserved)
  })

  it('settles a twice-refused row from the corrected file', async () => {
    await reserve('review-full', 'h1')
    await expect(settle(NITS_FIX_NEEDED)).rejects.toThrow('the row stays reserved')
    await expect(settle(NITS_FIX_NEEDED)).rejects.toThrow('settle --outcome invalid')

    await settle(NITS_CLEAN)
    expect(outcomes()).toEqual(['review-full 1/- clean'])
  })

  it.each([
    ['no "## Merged findings" anchor', 'VERDICT: clean\n'],
    ['no VERDICT line', CLEAN.replace('VERDICT: clean\n', '')],
    ['no full-suite line', CLEAN.replace(SUITE_LINE, '')],
    [
      'no full-suite line beside a format problem',
      FIX_NEEDED.replace(SUITE_LINE, '').replace('patch=1', 'patch=2')
    ]
  ])('records a review with %s as invalid and locks on the second', async (_case, text) => {
    await review('review-full', 'h1', text)
    await review('review-full', 'h1', text)

    expect(outcomes()).toEqual(['review-full 1/- invalid', 'review-full 1/- invalid'])
    await expect(reserve('review-full', 'h1')).rejects.toThrow('two invalid results in a row')
  })

  it('records a review that wrote no findings file as invalid', async () => {
    await reserve('review-full', 'h1')
    await run('ledger-settle', { findings: 'absent.md' })

    expect(outcomes()).toEqual(['review-full 1/- invalid'])
  })

  it('accepts a review without a full-suite line only with --no-full-suite', async () => {
    const noSuite = CLEAN.replace(SUITE_LINE, '')
    await review('review-full', 'h1', noSuite)
    expect(outcomes()).toEqual(['review-full 1/- invalid'])

    await run('ledger-reserve', { kind: 'review-full', base: 'b0', head: 'h1' })
    writeFileSync(join(root, 'findings.md'), noSuite)
    await run('ledger-settle', { findings: 'findings.md', 'no-full-suite': true })
    expect(outcomes().at(-1)).toBe('review-full 1/- clean')
  })
})
