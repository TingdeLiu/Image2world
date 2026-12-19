// Read the Git index, including force-added files. Do not log paths or secrets.
import { execFileSync, spawnSync } from 'node:child_process'

const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)
const samples = /^public\/worlds\/(?:\.gitkeep$|(?:demo-office|reference-rooms)\/)/
const localOnly = /(^|\/)(?:\.private-worlds|\.artifacts|\.env(?:\.(?!example$)[^/]*)?|atlas\.env|scan-checksums\.csv)(?:\/|$)|\.(?:pcd|las|laz|e57|bag|mcap|npz)$/i
const internal = /^(?:\.claude\/|docs\/research\/|(?:agents|claude|project_report|project_roadmap|architecture)\.md$)/i
const blocked = tracked.filter(file =>
  internal.test(file) ||
  localOnly.test(file) ||
  (file.startsWith('public/worlds/') && !samples.test(file))
)
const result = spawnSync('git', [
  'grep', '--cached', '-I', '-q', '-E', '-e', 'wl_live_[A-Za-z0-9_-]{20,}',
  '-e', '[A-Za-z]:[/\\\\]+Users[/\\\\]+[A-Za-z0-9_-]+[/\\\\]+',
  '-e', '"(usd|navmap_png|navmap_yaml)"[[:space:]]*:[[:space:]]*"([A-Za-z]:|/)', '--',
], { stdio: 'ignore' })

if (blocked.length || result.status !== 1) {
  if (blocked.length) console.error('Git includes %d local data or unexpected world file(s). Review git status locally.', blocked.length)
  if (result.status === 0) console.error('Check the Git index for local paths or World Labs live keys. Remove private data and rotate exposed keys.')
  if (result.status !== 0 && result.status !== 1) console.error('Could not inspect the Git index.')
  process.exitCode = 1
} else {
  console.log('Git index passed the local data, path, world directory and World Labs key checks.')
}
