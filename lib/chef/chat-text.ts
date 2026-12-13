// The little formatting the studio's AI may use in a reply: paragraphs, "- " bullet lists, "1. " numbered lists and
// **bold**. Parsed into plain data and rendered as React elements, never as HTML, so nothing in a reply can inject
// markup. Anything else (headings, links, tables) simply shows as text.

export type Block = { type: 'p'; lines: string[] } | { type: 'ul' | 'ol'; items: string[] }

const BULLET = /^\s*[-*•]\s+(.*)$/
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/

/** Splits a reply into paragraphs and lists. */
export function chatBlocks(text: string): Block[] {
  const blocks: Block[] = []
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd()
    const last = blocks.at(-1)
    const bullet = BULLET.exec(line)?.[1]
    const numbered = bullet === undefined ? NUMBERED.exec(line)?.[1] : undefined
    if (bullet !== undefined || numbered !== undefined) {
      const type = bullet !== undefined ? 'ul' : 'ol'
      const item = (bullet ?? numbered) as string
      if (last?.type === type) last.items.push(item)
      else blocks.push({ type, items: [item] })
    } else if (!line.trim()) {
      // A blank line ends the paragraph or list; the next line starts a new block.
      if (last && !(last.type === 'p' && last.lines.length === 0)) blocks.push({ type: 'p', lines: [] })
    } else if (last?.type === 'p') {
      last.lines.push(line.trim())
    } else {
      blocks.push({ type: 'p', lines: [line.trim()] })
    }
  }
  return blocks.filter((b) => (b.type === 'p' ? b.lines.length > 0 : b.items.length > 0))
}

/** Splits a line into plain and **bold** runs. An unclosed ** stays as written. */
export function boldRuns(line: string): Array<{ text: string; bold: boolean }> {
  return line
    .split(/(\*\*[^*]+\*\*)/)
    .filter(Boolean)
    .map((part) => (/^\*\*[^*]+\*\*$/.test(part) ? { text: part.slice(2, -2), bold: true } : { text: part, bold: false }))
}
