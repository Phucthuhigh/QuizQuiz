/** Turns Word equations (OMML) into LaTeX. */
const accents: Record<string, string> = { '⃗': 'vec', '→': 'overrightarrow', '̅': 'overline', '¯': 'overline', '̂': 'widehat', '̃': 'tilde', '̇': 'dot', '̈': 'ddot' }
const naries: Record<string, string> = { '∫': '\\int', '∬': '\\iint', '∭': '\\iiint', '∑': '\\sum', '∏': '\\prod', '⋃': '\\bigcup', '⋂': '\\bigcap' }
const functions = new Set(['sin', 'cos', 'tan', 'cot', 'log', 'ln', 'lim', 'max', 'min', 'exp'])

const child = (el: Element | undefined, name: string) => [...(el?.children ?? [])].find((c) => c.localName === name)
const property = (el: Element, props: string, name: string) => child(child(el, props), name)?.getAttribute('m:val') ?? undefined
const inner = (el: Element, name: string) => ommlToLatex(child(el, name))

function escapeText(text: string): string {
  return text.replace(/[\\{}%#&_$]/g, (c) => (c === '\\' ? '\\backslash ' : `\\${c}`))
}

function delimiter(char: string): string {
  if (char === '') return '.'
  return { '{': '\\{', '}': '\\}', '|': '|', '‖': '\\|', '⟨': '\\langle ', '⟩': '\\rangle ' }[char] ?? char
}

export function ommlToLatex(node: Element | undefined): string {
  if (!node) return ''
  switch (node.localName) {
    case 'r': {
      const text = [...node.children].filter((c) => c.localName === 't').map((t) => t.textContent ?? '').join('')
      return functions.has(text.trim()) ? `\\${text.trim()} ` : escapeText(text)
    }
    case 'f':
      return `\\dfrac{${inner(node, 'num')}}{${inner(node, 'den')}}`
    case 'rad': {
      const degree = inner(node, 'deg')
      return `\\sqrt${degree && `[${degree}]`}{${inner(node, 'e')}}`
    }
    case 'sSup':
      return `{${inner(node, 'e')}}^{${inner(node, 'sup')}}`
    case 'sSub':
      return `{${inner(node, 'e')}}_{${inner(node, 'sub')}}`
    case 'sSubSup':
      return `{${inner(node, 'e')}}_{${inner(node, 'sub')}}^{${inner(node, 'sup')}}`
    case 'd': {
      const open = property(node, 'dPr', 'begChr') ?? '('
      const close = property(node, 'dPr', 'endChr') ?? ')'
      const parts = [...node.children].filter((c) => c.localName === 'e').map(ommlToLatex)
      return `\\left${delimiter(open)}${parts.join(delimiter(property(node, 'dPr', 'sepChr') ?? '|'))}\\right${delimiter(close)}`
    }
    case 'nary': {
      const sign = property(node, 'naryPr', 'chr') ?? '∫'
      const sub = inner(node, 'sub')
      const sup = inner(node, 'sup')
      return `${naries[sign] ?? sign}${sub && `_{${sub}}`}${sup && `^{${sup}}`}{${inner(node, 'e')}}`
    }
    case 'func':
      return `${inner(node, 'fName')}{${inner(node, 'e')}}`
    case 'limLow':
      return `${inner(node, 'e')}_{${inner(node, 'lim')}}`
    case 'limUpp':
      return `${inner(node, 'e')}^{${inner(node, 'lim')}}`
    case 'acc':
      return `\\${accents[property(node, 'accPr', 'chr') ?? '̂'] ?? 'hat'}{${inner(node, 'e')}}`
    case 'bar':
      return `\\${property(node, 'barPr', 'pos') === 'top' ? 'overline' : 'underline'}{${inner(node, 'e')}}`
    case 'm':
      return `\\begin{matrix}${[...node.children]
        .filter((c) => c.localName === 'mr')
        .map((row) => [...row.children].map(ommlToLatex).join('&'))
        .join('\\\\')}\\end{matrix}`
    case 'eqArr':
      return `\\begin{aligned}${[...node.children].filter((c) => c.localName === 'e').map((e) => `&${ommlToLatex(e)}`).join('\\\\')}\\end{aligned}`
    default:
      return node.localName.endsWith('Pr') ? '' : [...node.children].map(ommlToLatex).join('')
  }
}
