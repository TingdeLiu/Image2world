// Check repository-local links against the files Git will publish, including
// case on Windows. Network URLs are intentionally outside this offline test.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { posix as path } from 'node:path'

const files = new Set(execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean))
const docs = new Map()
const headings = new Map()
for (const file of files) {
  if (!file.endsWith('.md')) continue
  const lines = readFileSync(file, 'utf8').split(/\r?\n/)
  const ids = new Set()
  let fence = ''
  const prose = lines.map(line => {
    const marker = line.match(/^ {0,3}(\x60{3,}|~{3,})/)?.[1]
    if (marker) {
      if (!fence) fence = marker
      else if (marker.startsWith(fence)) fence = ''
      return ''
    }
    if (fence) return ''
    const title = line.match(/^#{1,6}\s+(.+)/)?.[1]
    if (title) {
      const slug = title.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M} _-]/gu, '').replaceAll(' ', '-')
      let id = slug
      for (let i = 1; ids.has(id); i++) id = slug + '-' + i
      ids.add(id)
    }
    return line
  })
  docs.set(file, prose)
  headings.set(file, ids)
}

let count = 0
for (const [file, lines] of docs) {
  lines.forEach((line, index) => {
    for (const match of line.matchAll(/\]\(([^)\s]+)|\b(?:href|src)="([^"]+)"/g)) {
      const url = match[1] ?? match[2]
      if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(url)) continue
      const [name, fragment] = url.split('#')
      const target = name ? path.normalize(path.join(name.startsWith('/') ? '.' : path.dirname(file),
        decodeURIComponent(name.split('?')[0]))).replace(/\/$/, '') : file
      count++
      const exists = files.has(target) || [...files].some(entry => entry.startsWith(target + '/'))
      if (!exists || (fragment && headings.has(target) && !headings.get(target).has(decodeURIComponent(fragment)))) {
        console.error(file + ':' + (index + 1) + ' — unresolved local link ' + url)
        process.exitCode = 1
      }
    }
  })
}
console.log('Checked %d local links across %d Markdown files.', count, docs.size)
