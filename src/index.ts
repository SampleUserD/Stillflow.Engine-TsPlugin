interface TsDiagnostic {
  readonly start?: number
  readonly length?: number
  readonly messageText: string | object
  readonly category: number
  readonly code: number
  readonly file?: unknown
}

interface TsScriptSnapshot {
  getText(start: number, end: number): string
  getLength(): number
}

interface TsLanguageService {
  getSemanticDiagnostics(fileName: string): TsDiagnostic[]
  [method: string]: unknown
}

interface TsPluginCreateInfo {
  readonly project: {
    readonly projectService: {
      readonly logger: { info(msg: string): void }
    }
  }
  readonly languageService: TsLanguageService
  readonly languageServiceHost: {
    getScriptSnapshot(fileName: string): TsScriptSnapshot | undefined
  }
}

interface TsModule {
  readonly ScriptSnapshot: {
    fromString(text: string): TsScriptSnapshot
  }
}

const VIRTUAL_PRELUDE = `
import type { InferItem as __SfInferItem } from '@stillflow/compiler/jsx-runtime';
declare const $root: unique symbol;
declare const $self: unique symbol;
declare function $(el: any): void;
declare function mount_app(parent: Element | DocumentFragment | null): ((dirty?: number) => void) & { unmount?: () => void };
declare function __sfFor<C>(each: C, fn: (item: __SfInferItem<C>, index: number) => any): any;
`

interface MacroRange {
  readonly start: number
  readonly end: number
}

function rewriteDefineCalls(src: string, ranges: MacroRange[]): string {
  const re = /\$define\s*\(\s*\$(?:root|self)\s*,\s*([A-Za-z_$][\w$]*)\s*,/g
  let result = ''
  let lastIdx = 0
  let match: RegExpExecArray | null

  while ((match = re.exec(src)) !== null) {
    result += src.slice(lastIdx, match.index)
    const varName = match[1]
    const initStart = re.lastIndex

    ranges.push({ start: match.index, end: initStart })

    let depth = 1
    let i = initStart
    let inStr: string | null = null

    while (i < src.length && depth > 0) {
      const ch = src[i]
      if (inStr) {
        if (ch === '\\') {
          i += 2
          continue
        }
        if (ch === inStr) inStr = null
      } else {
        if (ch === '"' || ch === "'" || ch === '`') inStr = ch
        else if (ch === '(') depth++
        else if (ch === ')') depth--
      }
      i++
    }

    const prefixLen = initStart - match.index
    const pad = Math.max(1, prefixLen - (7 + varName.length))
    const prefixRepl = `let ${varName} =${' '.repeat(pad)}(`
    const rawInit = src.slice(initStart, i - 1)

    result += `${prefixRepl}${rawInit})`
    lastIdx = i
    re.lastIndex = i
  }

  result += src.slice(lastIdx)

  return result
}

function rewriteForTags(src: string, ranges: MacroRange[]): string {
  let out = src.replace(
    /<for\b([^>]*)>/g,
    (fullMatch: string, attrs: string, offset: number) => {
      const eachMatch = attrs.match(/\beach=\{([^}]+)\}/)
      const asMatch = attrs.match(/\bas=\{([A-Za-z_$][\w$]*)\}/)
      const idxMatch = attrs.match(/\bindex=\{([A-Za-z_$][\w$]*)\}/)

      if (!eachMatch || !asMatch) return fullMatch

      ranges.push({ start: offset, end: offset + fullMatch.length })

      const eachExpr = eachMatch[1]
      const itemName = asMatch[1]
      const idxName = idxMatch ? idxMatch[1] : '_idx'

      const replacement = `{__sfFor(${eachExpr}, (${itemName}, ${idxName}) => (<>`

      return replacement.length <= fullMatch.length
        ? replacement.padEnd(fullMatch.length, ' ')
        : replacement
    }
  )

  out = out.replace(/<\/for\s*>/g, (fullMatch: string, offset: number) => {
    ranges.push({ start: offset, end: offset + fullMatch.length })
    return '</>))}'.padEnd(fullMatch.length, ' ')
  })

  return out
}

function transformStillflowForTs(sourceText: string): {
  code: string
  offsetDelta: number
  ranges: MacroRange[]
} {
  const ranges: MacroRange[] = []
  const withVars = rewriteDefineCalls(sourceText, ranges)
  const withLoops = rewriteForTags(withVars, ranges)
  const code = `${VIRTUAL_PRELUDE}\n${withLoops}`
  return { code, offsetDelta: VIRTUAL_PRELUDE.length + 1, ranges }
}

function init(modules: { typescript: TsModule }) {
  const ts = modules.typescript

  function create(info: TsPluginCreateInfo): TsLanguageService {
    const metaByFile = new Map<string, { offsetDelta: number; ranges: MacroRange[] }>()

    info.project.projectService.logger.info('[Stillflow TS Plugin] Initialized')

    const origGetScriptSnapshot = info.languageServiceHost.getScriptSnapshot.bind(
      info.languageServiceHost
    )

    const deltaByFile = new Map<string, number>()

    info.languageServiceHost.getScriptSnapshot = (fileName: string) => {
      const snapshot = origGetScriptSnapshot(fileName)

      if (!snapshot || (!fileName.endsWith('.tsx') && !fileName.endsWith('.sf.tsx'))) {
        return snapshot
      }

      const text = snapshot.getText(0, snapshot.getLength())

      if (!text.includes('$define') && !text.includes('<for') && !text.includes('$(')) {
        deltaByFile.delete(fileName)
        metaByFile.delete(fileName)
        return snapshot
      }

      const { code, offsetDelta, ranges } = transformStillflowForTs(text)
      deltaByFile.set(fileName, offsetDelta)
      metaByFile.set(fileName, { offsetDelta, ranges })

      return ts.ScriptSnapshot.fromString(code)
    }

    const proxy: TsLanguageService = Object.create(null)

    for (const k of Object.keys(info.languageService)) {
      const fn = info.languageService[k]

      if (typeof fn === 'function') {
        proxy[k] = (...args: unknown[]) => fn.apply(info.languageService, args)
      }
    }

    proxy.getSemanticDiagnostics = (fileName: string) => {
      const diagnostics = info.languageService.getSemanticDiagnostics(fileName)
      const delta = deltaByFile.get(fileName)
      if (!delta) return diagnostics

      return diagnostics
        .filter((d) => d.start === undefined || d.start >= delta)
        .map((d) => ({
          ...d,
          start: d.start !== undefined ? d.start - delta : undefined,
        }))
    }

    proxy.getEncodedSemanticClassifications = (
      fileName: string,
      span: { start: number; length: number },
      format?: unknown
    ) => {
      const delta = deltaByFile.get(fileName) ?? 0
      const shiftedSpan = { start: span.start + delta, length: span.length }
      const res = (info.languageService.getEncodedSemanticClassifications as Function).call(
        info.languageService,
        fileName,
        shiftedSpan,
        format
      ) as { spans: number[]; endOfLineState: number }

      const meta = metaByFile.get(fileName)

      if (!meta || !res?.spans) return res

      const adjusted: number[] = []

      for (let i = 0; i < res.spans.length; i += 3) {
        const rawStart = res.spans[i]
        const len = res.spans[i + 1]
        const cls = res.spans[i + 2]

        if (rawStart < meta.offsetDelta) continue

        const start = rawStart - meta.offsetDelta
        const end = start + len
        const overlapsMacro = meta.ranges.some((r) => start < r.end && end > r.start)

        if (!overlapsMacro) {
          adjusted.push(start, len, cls)
        }
      }

      return { spans: adjusted, endOfLineState: res.endOfLineState }
    }

    proxy.getQuickInfoAtPosition = (fileName: string, position: number) => {
      const delta = deltaByFile.get(fileName) ?? 0
      const infoRes = (info.languageService.getQuickInfoAtPosition as Function).call(
        info.languageService,
        fileName,
        position + delta
      ) as { textSpan?: { start: number; length: number } } | undefined

      if (infoRes?.textSpan && delta) {
        infoRes.textSpan = {
          start: Math.max(0, infoRes.textSpan.start - delta),
          length: infoRes.textSpan.length,
        }
      }

      return infoRes
    }

    proxy.getCompletionsAtPosition = (fileName: string, position: number, options?: unknown) => {
      const delta = deltaByFile.get(fileName) ?? 0
      return (info.languageService.getCompletionsAtPosition as Function).call(
        info.languageService,
        fileName,
        position + delta,
        options
      )
    }

    return proxy
  }

  return { create }
}

export = init
