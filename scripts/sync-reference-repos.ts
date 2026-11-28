import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()

type ReferenceRepo = {
  id: string
  prefix: string
  repository: string
  dependency: string
  tagPrefix: string
}

const repos: ReferenceRepo[] = [
  {
    id: 'effect',
    prefix: '.repos/effect',
    repository: 'https://github.com/Effect-TS/effect.git',
    dependency: 'effect',
    tagPrefix: 'effect@',
  },
]

const root = join(import.meta.dirname, '..')
const { dependencies } = z
  .object({ dependencies: z.record(z.string(), z.string()) })
  .parse(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')))

for (const repo of repos) {
  const version = dependencies[repo.dependency]?.replace(/^[\^~]/, '')
  if (!version) throw new Error(`package.json has no ${repo.dependency} dependency`)
  const ref = `${repo.tagPrefix}${version}`
  const target = join(root, repo.prefix)

  console.log(`Syncing ${repo.id} from ${ref} (shallow clone, no history)...`)
  mkdirSync(dirname(target), { recursive: true })
  const tempDir = mkdtempSync(join(dirname(target), `.sync-${repo.id}-`))
  try {
    const checkout = join(tempDir, 'checkout')
    git(
      '-c',
      'advice.detachedHead=false',
      'clone',
      '--quiet',
      '--depth=1',
      '--no-tags',
      `--branch=${ref}`,
      repo.repository,
      checkout,
    )
    const commit = git('-C', checkout, 'rev-parse', 'HEAD')
    rmSync(join(checkout, '.git'), { recursive: true, force: true })
    // oxlint loads nested configs, and the upstream one asks for plugins we don't install
    rmSync(join(checkout, '.oxlintrc.json'), { force: true })
    rmSync(target, { recursive: true, force: true })
    renameSync(checkout, target)

    git('-C', root, 'add', '--all', '--', repo.prefix)
    const status = git('-C', root, 'status', '--porcelain', '--', repo.prefix)
    if (status.length === 0) {
      console.log(`${repo.id} is already at ${ref}.`)
      continue
    }
    const message = `Sync .repos/${repo.id} to ${ref}\n\nUpstream: ${repo.repository} ${commit}`
    git('-C', root, 'commit', '--quiet', '--message', message, '--', repo.prefix)
    console.log(`Committed ${repo.prefix} at ${ref} (${commit.slice(0, 12)}).`)
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
}
