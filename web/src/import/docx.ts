import { ommlToLatex } from './omml.ts'
import { pictureMark } from './parse.ts'

/** Reads one entry of a zip file. A .docx is a zip, and the browser can already inflate. */
function openZip(data: ArrayBuffer) {
  const view = new DataView(data)
  let end = data.byteLength - 22
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('not a zip')
  const entries = new Map<string, { method: number; size: number; at: number }>()
  let at = view.getUint32(end + 16, true)
  for (let i = view.getUint16(end + 10, true); i > 0; i--) {
    const nameLength = view.getUint16(at + 28, true)
    const name = new TextDecoder().decode(new Uint8Array(data, at + 46, nameLength))
    entries.set(name, { method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), at: view.getUint32(at + 42, true) })
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
  }
  return async (name: string): Promise<Blob | null> => {
    const entry = entries.get(name)
    if (!entry) return null
    const start = entry.at + 30 + view.getUint16(entry.at + 26, true) + view.getUint16(entry.at + 28, true)
    const packed = new Blob([new Uint8Array(data, start, entry.size)])
    if (entry.method === 0) return packed
    return new Response(packed.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob()
  }
}

const parseXml = async (blob: Blob | null) => new DOMParser().parseFromString(blob ? await blob.text() : '<x/>', 'application/xml')

const imageTypes: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' }

/** Extracts text, equations (as $LaTeX$) and pictures. An underlined option label becomes "*A.". */
export async function readDocx(file: File): Promise<{ text: string; pictures: File[]; warnings: string[] }> {
  const read = openZip(await file.arrayBuffer())
  const main = await read('word/document.xml')
  if (!main) throw new Error('not a docx')
  const xml = await parseXml(main)
  const relations = new Map(
    [...(await parseXml(await read('word/_rels/document.xml.rels'))).getElementsByTagName('Relationship')].map((r) => [
      r.getAttribute('Id'),
      r.getAttribute('Target') ?? '',
    ]),
  )
  const targets: string[] = []
  const warnings: string[] = []

  function runText(run: Element): string {
    let text = ''
    for (const el of run.children) {
      if (el.localName === 't') text += el.textContent
      else if (el.localName === 'tab') text += '\t'
      else if (el.localName === 'br') text += '\n'
      else if (el.localName === 'drawing' || el.localName === 'pict' || el.localName === 'AlternateContent') {
        const picture = [...el.getElementsByTagName('*')].find((e) => e.localName === 'blip' || e.localName === 'imagedata')
        const target = relations.get(picture?.getAttribute('r:embed') ?? picture?.getAttribute('r:id') ?? '')
        if (target && imageTypes[target.split('.').pop()!.toLowerCase()]) text += pictureMark(targets.push(target) - 1)
        else warnings.push('Có hình không phải PNG hoặc JPG nên bị bỏ qua, hãy thêm lại bằng tay')
      } else if (el.localName === 'object') warnings.push('Có công thức MathType nên bị bỏ qua, hãy đổi sang công thức Word hoặc gõ lại')
    }
    return text
  }

  function paragraphText(paragraph: Element): string {
    let text = ''
    let underlined = ''
    const flush = () => {
      const label = /^\s*[A-Fa-d][.)]?(\s|$)/.test(underlined)
      text += label ? underlined.replace(/[A-Fa-d]/, '*$&') : underlined
      underlined = ''
    }
    const visit = (parent: Element) => {
      for (const el of parent.children) {
        if (el.localName === 'r') {
          const line = [...el.children].find((c) => c.localName === 'rPr')?.getElementsByTagName('w:u')[0]?.getAttribute('w:val')
          if (line && line !== 'none') underlined += runText(el)
          else {
            flush()
            text += runText(el)
          }
        } else if (el.localName === 'oMath') {
          flush()
          text += `$${ommlToLatex(el).trim()}$`
        } else if (['oMathPara', 'hyperlink', 'ins', 'smartTag', 'sdt', 'sdtContent'].includes(el.localName)) visit(el)
      }
    }
    visit(paragraph)
    flush()
    return text
  }

  const lines: string[] = []
  const visitBlock = (parent: Element) => {
    for (const el of parent.children) {
      if (el.localName === 'p') lines.push(paragraphText(el))
      else if (el.localName === 'tbl') {
        for (const row of [...el.children].filter((c) => c.localName === 'tr')) {
          const cells = [...row.children].filter((c) => c.localName === 'tc')
          lines.push(cells.map((cell) => [...cell.children].filter((c) => c.localName === 'p').map(paragraphText).join('\n')).join('\t'))
        }
      } else if (el.localName === 'sdt' || el.localName === 'sdtContent') visitBlock(el)
    }
  }
  visitBlock(xml.getElementsByTagName('w:body')[0]!)

  const pictures = await Promise.all(
    targets.map(async (target) => {
      const name = target.split('/').pop()!
      const blob = await read(target.startsWith('/') ? target.slice(1) : `word/${target}`)
      return new File(blob ? [blob] : [], name, { type: imageTypes[name.split('.').pop()!.toLowerCase()] })
    }),
  )
  return { text: lines.join('\n'), pictures, warnings: [...new Set(warnings)] }
}
