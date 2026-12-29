// Collects the licenses of every package the app ships, for Settings → About → Open source licenses.
// The renderer imports them from `virtual:licenses`, which licensesPlugin() serves in dev and bundles
// into its own chunk in a build.
import fs from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite-plus'
import type { OpenSourceLicense } from '@wallpaperx/contracts/app'

const VIRTUAL_ID = 'virtual:licenses'
const RESOLVED_ID = `\0${VIRTUAL_ID}`
const LICENSE_FILE = /^(licen[cs]e|copying)([.-][\w.-]+)?$/i

interface PackageJson {
  name?: string
  version?: string
  private?: boolean
  license?: string | { type?: string }
  licenses?: { type?: string }[]
  repository?: string | { url?: string }
  homepage?: string
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
}

/** Data the app ships that no package brings. */
const DATA: OpenSourceLicense[] = [
  {
    name: 'GeoNames cities',
    version: '2026-12-29',
    license: 'CC-BY-4.0',
    text: 'City names and places from GeoNames (https://www.geonames.org), shortened and reordered. Licensed under Creative Commons Attribution 4.0: https://creativecommons.org/licenses/by/4.0/',
    url: 'https://www.geonames.org',
  },
]

const readJson = (file: string): PackageJson => JSON.parse(fs.readFileSync(file, 'utf8'))

/** Finds `name` the way Node does: in node_modules of `fromDir` or any parent */
const findPackageDir = (name: string, fromDir: string): string | null => {
  for (let dir = fromDir; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'node_modules', name)
    if (fs.existsSync(path.join(candidate, 'package.json'))) return fs.realpathSync(candidate)
    if (path.dirname(dir) === dir) return null
  }
}

const licenseOf = (pkg: PackageJson) => {
  if (typeof pkg.license === 'string') return pkg.license
  if (pkg.license?.type) return pkg.license.type
  const types = pkg.licenses?.flatMap((l) => (l.type ? [l.type] : []))
  return types?.length ? types.join(' OR ') : 'Unknown'
}

const urlOf = (pkg: PackageJson) => {
  const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url
  if (repo) {
    const url = repo.replace(/^git\+/, '').replace(/\.git$/, '')
    if (url.startsWith('https://') || url.startsWith('http://')) return url
    const github = url.match(/^(?:github:)?([\w.-]+\/[\w.-]+)$/)
    if (github) return `https://github.com/${github[1]}`
    const ssh = url.match(/^(?:ssh:\/\/)?git@github\.com[:/](.+)$/)
    if (ssh) return `https://github.com/${ssh[1]}`
  }
  return pkg.homepage ?? null
}

const licenseText = (dir: string) => {
  const file = fs.readdirSync(dir).find((name) => LICENSE_FILE.test(name))
  return file ? fs.readFileSync(path.join(dir, file), 'utf8').trim() : null
}

/**
 * Walks the production dependencies of the app at `root`, plus Electron, which ships as the runtime.
 * Workspace packages are the app's own code, so they are walked through but not listed.
 */
export const collectLicenses = (root: string): OpenSourceLicense[] => {
  const workspaces = path.join(fs.realpathSync(root), 'packages') + path.sep
  const seen = new Set<string>()
  const licenses: OpenSourceLicense[] = []

  const visit = (dir: string, walkDependencies = true) => {
    if (seen.has(dir)) return
    seen.add(dir)
    const pkg = readJson(path.join(dir, 'package.json'))
    if (!dir.startsWith(workspaces) && pkg.name && pkg.version) {
      licenses.push({
        name: pkg.name,
        version: pkg.version,
        license: licenseOf(pkg),
        text: licenseText(dir),
        url: urlOf(pkg),
      })
    }
    if (!walkDependencies) return
    for (const name of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) {
      const depDir = findPackageDir(name, dir)
      if (depDir) visit(depDir)
    }
  }

  const app = readJson(path.join(root, 'package.json'))
  for (const name of Object.keys(app.dependencies ?? {})) {
    const dir = findPackageDir(name, root)
    if (dir) visit(dir)
  }
  // Electron's own dependencies only download its binary, so they don't ship
  const electron = findPackageDir('electron', root)
  if (electron) visit(electron, false)

  return licenses.toSorted(
    (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
  )
}

/** Lovely, the engine in every package (engine.json). Its license ships in resources/assets too. */
const engineLicense = (root: string): OpenSourceLicense => {
  const { repo, version } = JSON.parse(fs.readFileSync(path.join(root, 'engine.json'), 'utf8'))
  return {
    name: 'Lovely',
    version,
    license: 'GPL-3.0-only',
    text: fs.readFileSync(path.join(root, 'assets/lovely-license.txt'), 'utf8').trim(),
    url: `https://github.com/${repo}`,
  }
}

/** Serves `virtual:licenses`: the default export is Lovely, then `collectLicenses(root)` */
export const licensesPlugin = (root: string): Plugin => ({
  name: 'licenses',
  resolveId: (id) => (id === VIRTUAL_ID ? RESOLVED_ID : null),
  load: (id) =>
    id === RESOLVED_ID
      ? `export default ${JSON.stringify([engineLicense(root), ...collectLicenses(root), ...DATA])}`
      : null,
})
