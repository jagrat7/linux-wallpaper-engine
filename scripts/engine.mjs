#!/usr/bin/env node
// Puts Lovely, the engine that draws the wallpapers, in engine/, where `bun dev` runs it
// and electron-builder.yml packs it into every package (docs/adr/0020-lovely-ships-with-the-app.md).
//
//   node scripts/engine.mjs
//
// engine.json says which release of our fork, and its SHA-256. The archive is kept in
// .cache/engine/, so nothing is downloaded or unpacked again until engine.json changes.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const root = path.resolve(import.meta.dirname, '..')
const { repo, version, sha256 } = JSON.parse(
  fs.readFileSync(path.join(root, 'engine.json'), 'utf8'),
)
const name = `lovely-${version}-linux-x86_64`
const engine = path.join(root, 'engine')
const unpacked = path.join(engine, '.sha256')
const cache = path.join(root, '.cache/engine')
const archive = path.join(cache, `${name}.tar.gz`)

const hashOf = async (file) => {
  const hash = createHash('sha256')
  await pipeline(fs.createReadStream(file), hash)
  return hash.digest('hex')
}

if (fs.existsSync(unpacked) && fs.readFileSync(unpacked, 'utf8') === sha256) process.exit(0)

fs.mkdirSync(cache, { recursive: true })
if (!fs.existsSync(archive) || (await hashOf(archive)) !== sha256) {
  const url = `https://github.com/${repo}/releases/download/v${version}/${name}.tar.gz`
  console.log(`Downloading ${url}`)
  const answer = await fetch(url)
  if (!answer.ok) throw new Error(`${url} answered HTTP ${answer.status}`)
  await pipeline(Readable.fromWeb(answer.body), fs.createWriteStream(archive))
  const got = await hashOf(archive)
  if (got !== sha256) {
    fs.rmSync(archive)
    throw new Error(`${name}.tar.gz has SHA-256 ${got}, but engine.json says ${sha256}`)
  }
}

// Unpacked beside it first, so engine/ is never half a build
const staging = path.join(cache, 'unpacking')
fs.rmSync(staging, { recursive: true, force: true })
fs.mkdirSync(staging)
execFileSync('tar', ['-xzf', archive, '-C', staging, '--strip-components=1'])
fs.writeFileSync(path.join(staging, '.sha256'), sha256)
fs.rmSync(engine, { recursive: true, force: true })
fs.renameSync(staging, engine)
console.log(`Lovely ${version} is in engine/`)
