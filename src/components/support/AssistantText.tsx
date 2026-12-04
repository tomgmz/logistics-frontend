import { Fragment, type ReactNode } from 'react'

/**
 * The help assistant's answer text, with steps shown as lists (user
 * 2026-12-04: "if the message contains steps … can it be bulleted or numbers").
 * Lines starting "1. " become a numbered list, lines starting "- " or "• " a
 * bulleted one; any other line is a paragraph. Plain text only: no HTML, no
 * links, so an AI answer can't inject markup.
 */

type Block =
  | { kind: 'p';  text: string }
  | { kind: 'ol' | 'ul'; items: string[] }

const NUMBERED = /^\s*\d+[.)]\s+/
const BULLET   = /^\s*[-•*]\s+/

/**
 * The AI sometimes writes steps in one line ("To reset: 1. Open … 2. Choose …").
 * Put each step on its own line, but only for a run that counts 1, 2, 3 … in
 * order, so a number in an ordinary sentence is left alone.
 */
function splitInlineSteps(text: string): string {
  if (!/(^|\s)1\.\s/.test(text) || !/\s2\.\s/.test(text)) return text
  let out = text
  let from = 0
  let found = 0
  for (let n = 1; ; n++) {
    const re = new RegExp(`(^|[ \\t])${n}\\.\\s`, 'g')
    re.lastIndex = from
    const m = re.exec(out)
    if (!m) break
    const at = m.index + m[1].length
    const before = out.slice(0, at).replace(/[ \t]+$/, '')
    const sep = before === '' || before.endsWith('\n') ? '' : '\n'
    out = `${before}${sep}${out.slice(at)}`
    from = before.length + sep.length + String(n).length + 1
    found = n
  }
  // A lone "1." is not a list.
  return found >= 2 ? out : text
}

function toBlocks(text: string): Block[] {
  const blocks: Block[] = []
  for (const raw of splitInlineSteps(text).split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const kind = NUMBERED.test(line) ? 'ol' : BULLET.test(line) ? 'ul' : 'p'
    if (kind === 'p') { blocks.push({ kind, text: line }); continue }
    const item = line.replace(kind === 'ol' ? NUMBERED : BULLET, '')
    const last = blocks[blocks.length - 1]
    if (last && last.kind === kind) last.items.push(item)
    else blocks.push({ kind, items: [item] })
  }
  return blocks
}

export default function AssistantText({ text }: { text: string }): ReactNode {
  const blocks = toBlocks(text)
  // One plain paragraph: no wrapper, as before.
  if (blocks.length === 1 && blocks[0].kind === 'p') return blocks[0].text
  return (
    <span className="block space-y-1.5 whitespace-normal">
      {blocks.map((b, i) => (
        <Fragment key={i}>
          {b.kind === 'p' && <span className="block">{b.text}</span>}
          {b.kind === 'ol' && (
            <ol className="list-decimal space-y-1 pl-5 marker:text-white/55">
              {b.items.map((item, j) => <li key={j}>{item}</li>)}
            </ol>
          )}
          {b.kind === 'ul' && (
            <ul className="list-disc space-y-1 pl-5 marker:text-white/55">
              {b.items.map((item, j) => <li key={j}>{item}</li>)}
            </ul>
          )}
        </Fragment>
      ))}
    </span>
  )
}
