/**
 * `@xuanshu/cli` 统一结构化输出信封与退出码契约（ADR-0019 / Spec #113）。
 */

export const CLI_SCHEMA = 'xuanshu/cli-result@1'

export const EXIT_CODES = Object.freeze({
  OK: 0,
  RUNTIME_ERROR: 1,
  VALIDATION_OR_POLICY: 2,
})

export const DEFAULT_PERSPECTIVE = Object.freeze({
  id: 'self',
  autoReset: true,
  targetId: 'self',
})

export class CliError extends Error {
  /**
   * @param {{
   *   code: string,
   *   message: string,
   *   exitCode?: number,
   *   details?: unknown,
   *   recoveryHint?: string | null,
   *   clarification?: unknown,
   *   perspective?: { id?: string, autoReset?: boolean, targetId?: string } | null,
   * }} options
   */
  constructor({
    code,
    message,
    exitCode = EXIT_CODES.VALIDATION_OR_POLICY,
    details = null,
    recoveryHint = null,
    clarification = null,
    perspective = null,
  }) {
    super(message)
    this.name = 'CliError'
    this.code = code
    this.exitCode = exitCode
    this.details = details
    this.recoveryHint = recoveryHint
    this.clarification = clarification
    this.perspective = perspective
  }
}

export function defaultRenderHint(responseStyle = 'four-part') {
  if (responseStyle === 'receipt') {
    return {
      sections: ['receipt'],
      maxActions: 1,
      separateFactsFromInference: true,
      note: '简单查讯或回执收敛为 2～3 行，严格区分客观事实与推断。',
    }
  }
  return {
    sections: ['conclusion', 'evidence', 'gapsAndDivergence', 'actions'],
    maxActions: 3,
    separateFactsFromInference: true,
    note: '默认按「一句话结论 / 依据 / 缺口与分歧 / 行动建议（1～3 条）」四段式呈现，严格区分客观事实与 AI 推断。',
  }
}

export function createEnvelope({
  ok,
  command,
  mode = 'deterministic',
  perspective = DEFAULT_PERSPECTIVE,
  responseStyle = 'four-part',
  data = null,
  facts = [],
  evidence = [],
  clarification = null,
  renderHint,
  nextActions = [],
  confirmation = null,
  error = null,
}) {
  return {
    schema: CLI_SCHEMA,
    ok: Boolean(ok),
    command: String(command ?? 'unknown'),
    mode,
    perspective: {
      id: perspective?.id ?? 'self',
      autoReset: perspective?.autoReset ?? true,
      targetId: perspective?.targetId ?? 'self',
    },
    responseStyle,
    data,
    facts,
    evidence,
    clarification,
    renderHint: renderHint ?? defaultRenderHint(responseStyle),
    nextActions,
    confirmation,
    error,
  }
}

export function createOkEnvelope(fields) {
  return createEnvelope({ ...fields, ok: true, error: null })
}

export function createErrorEnvelope({ command, error, responseStyle = 'receipt', ...rest }) {
  return createEnvelope({
    ...rest,
    command,
    responseStyle,
    ok: false,
    error: {
      code: error.code || 'RUNTIME_ERROR',
      message: error.message || String(error),
      details: error.details ?? null,
      recoveryHint: error.recoveryHint ?? null,
    },
  })
}
