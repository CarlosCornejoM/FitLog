import type { ReactNode } from 'react'
/** Markdown básico como elementos React (el texto de la IA nunca se inserta como HTML). */
const inline = (s: string): ReactNode[] => s.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/).map((p, i) => {
  if (p.startsWith('**') && p.length > 4) return <b key={i}>{p.slice(2, -2)}</b>
  if (/^\*[^*]+\*$/.test(p)) return <em key={i}>{p.slice(1, -1)}</em>
  if (/^`.+`$/.test(p)) return <code key={i}>{p.slice(1, -1)}</code>
  const l = /^\[([^\]]+)\]\((https?:[^)]+)\)$/.exec(p)
  return l ? <a key={i} href={l[2]} target="_blank" rel="noreferrer">{l[1]}</a> : p
})
export function Markdown({ text }: { text: string }) {
  const lines = text.split('\n'), out: ReactNode[] = []
  for (let i = 0; i < lines.length;) {
    const l = lines[i], h = /^(#{1,6})\s+(.*)/.exec(l)
    const take = (re: RegExp) => { const a: string[] = []; while (i < lines.length && re.test(lines[i])) a.push(lines[i++].replace(re, '')); return a }
    if (!l.trim() || /^\s*(-{3,}|\*{3,})\s*$/.test(l)) i++
    else if (h) { const T = h[1].length === 1 ? 'h1' : h[1].length === 2 ? 'h2' : 'h3'; out.push(<T key={i}>{inline(h[2])}</T>); i++ }
    else if (/^\s*\|/.test(l)) {
      const k = i, rows: string[][] = []
      while (i < lines.length && /^\s*\|/.test(lines[i])) { const c = lines[i++].trim().replace(/^\||\|$/g, '').split('|').map(x => x.trim()); if (!c.every(x => /^:?-+:?$/.test(x))) rows.push(c) }
      out.push(<div key={k} className="scroll" style={{ marginBottom: 12 }}><table className="table"><thead><tr>{rows[0]?.map((c, j) => <th key={j}>{inline(c)}</th>)}</tr></thead><tbody>{rows.slice(1).map((r, j) => <tr key={j}>{r.map((c, n) => <td key={n}>{inline(c)}</td>)}</tr>)}</tbody></table></div>)
    } else if (/^\s*[-*+]\s+/.test(l)) { const k = i; out.push(<ul key={k}>{take(/^\s*[-*+]\s+/).map((x, j) => <li key={j}>{inline(x)}</li>)}</ul>) }
    else if (/^\s*\d+[.)]\s+/.test(l)) { const k = i; out.push(<ol key={k}>{take(/^\s*\d+[.)]\s+/).map((x, j) => <li key={j}>{inline(x)}</li>)}</ol>) }
    else if (/^>\s?/.test(l)) { const k = i; out.push(<blockquote key={k}>{inline(take(/^>\s?/).join(' '))}</blockquote>) }
    else { const a: string[] = [], k = i; do a.push(lines[i++]); while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*\||\s*[-*+]\s|\s*\d+[.)]\s|>)/.test(lines[i])); out.push(<p key={k}>{inline(a.join(' '))}</p>) }
  }
  return <div className="md">{out}</div>
}
