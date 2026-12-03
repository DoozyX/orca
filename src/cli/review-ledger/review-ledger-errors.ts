export class ReviewLedgerRefusedError extends Error {
  constructor(
    readonly unit: string,
    reason: string
  ) {
    super(`Ledger refused for unit ${unit}: ${reason}`)
    this.name = 'ReviewLedgerRefusedError'
  }
}

export class ReviewFindingsRefusedError extends ReviewLedgerRefusedError {
  constructor(
    unit: string,
    readonly problems: readonly string[]
  ) {
    super(
      unit,
      [
        'the findings file cannot be counted and the row stays reserved; correct the file and settle again, or settle --outcome invalid',
        ...problems.map((problem) => `  ${problem}`)
      ].join('\n')
    )
    this.name = 'ReviewFindingsRefusedError'
  }
}

export class ReviewLedgerFileError extends Error {
  constructor(
    readonly path: string,
    reason: string
  ) {
    super(`${path}: ${reason}`)
    this.name = 'ReviewLedgerFileError'
  }
}
