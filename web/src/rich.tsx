import katex from 'katex'
import 'katex/dist/katex.min.css'
import { useLayoutEffect, useRef } from 'react'

function Formula({ source, display }: { source: string; display: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  // katex.render builds DOM nodes itself, so no HTML string from a teacher ever reaches the page.
  useLayoutEffect(() => {
    katex.render(source, ref.current!, { displayMode: display, throwOnError: false, strict: false, trust: false, maxExpand: 200, maxSize: 20 })
    // KaTeX sizes a few symbols (the arrow of \vec) with a style attribute, which our CSP ignores. Setting it through the DOM is allowed.
    for (const node of ref.current!.querySelectorAll<SVGElement>('svg[style]')) node.style.cssText = node.getAttribute('style')!
  }, [source, display])
  return <span ref={ref} />
}

/** Text with $formula$, $$display formula$$ and **bold**. Everything else is shown exactly as typed. */
export function Rich({ text }: { text: string }) {
  const parts = text.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$|\*\*[^*\n]+?\*\*)/)
  return (
    <span className="pre">
      {parts.map((part, i) => {
        if (i % 2 === 0) return part
        if (part.startsWith('$$')) return <Formula key={i} source={part.slice(2, -2)} display />
        if (part.startsWith('$')) return <Formula key={i} source={part.slice(1, -1)} display={false} />
        return <b key={i}>{part.slice(2, -2)}</b>
      })}
    </span>
  )
}
