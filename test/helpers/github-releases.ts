import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as http from 'node:http'
import type { Socket } from 'node:net'
import * as os from 'node:os'
import * as path from 'node:path'
import { vi } from 'vite-plus/test'
import { HOST_PROGRAM_HELP, printText } from './fake-commands'

// A fake GitHub for the host programs the app downloads from a release
// (`HostProgram.packages.release`): `api.github.com/repos/<repo>/releases/latest` and the
// release's assets on github.com, served on 127.0.0.1. `fetch` is stubbed in the
// test process so these two hosts reach it and every other host is refused.

const HOSTS = ['api.github.com', 'github.com']

/** What a published release's archive holds, under its one top folder. */
export interface FakeBuild {
  /** The program's bash body; by default it prints the real help and exits, as the real one does. */
  body?: string
  /** More files beside it, by path. */
  files?: Record<string, string>
}

/** The `latest` release a fake repository has. */
export interface FakeRelease {
  tag: string
  /** `<command>-<version>-linux-x86_64.tar.gz` and its `.sha256`, unless the release lacks them. */
  archive?: boolean
  checksum?: 'right' | 'wrong' | 'missing'
}

export interface FakeReleases {
  /** Publishes `build` of `command` as the latest release of `repo`. */
  publish(repo: string, command: string, release: FakeRelease, build?: FakeBuild): void
  /** Takes every release of `repo` down, so the API answers 404. */
  unpublish(repo: string): void
  /** Holds every archive download after its first bytes until `release()`. */
  hold(): void
  release(): void
  /** The paths asked for, oldest first, such as `/api.github.com/repos/<repo>/releases/latest`. */
  readonly requests: string[]
  /** Stops the server and puts `fetch` back. */
  close(): Promise<void>
}

/** Starts the fake GitHub and points the test process's `fetch` at it. */
export const startFakeReleases = async (): Promise<FakeReleases> => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-releases-'))
  // By path on the fake, `/<host><path>`: the body and its type
  const routes = new Map<string, { body: Buffer | string; type: string }>()
  const requests: string[] = []
  let held: (() => void)[] | null = null
  const sockets = new Set<Socket>()

  const fake: FakeReleases = {
    publish(repo, command, release, build = {}) {
      fake.unpublish(repo)
      const version = release.tag.replace(/^v/, '')
      const name = `${command}-${version}-linux-x86_64.tar.gz`
      const top = name.replace(/\.tar\.gz$/, '')
      const work = fs.mkdtempSync(path.join(root, 'build-'))
      fs.mkdirSync(path.join(work, top))
      const program = path.join(work, top, command)
      const body = build.body ?? `${printText(HOST_PROGRAM_HELP.engine)}\nexit 0`
      fs.writeFileSync(program, `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 })
      for (const [file, text] of Object.entries(build.files ?? {})) {
        fs.mkdirSync(path.dirname(path.join(work, top, file)), { recursive: true })
        fs.writeFileSync(path.join(work, top, file), text)
      }
      const archive = path.join(work, name)
      execFileSync('tar', ['-czf', archive, '-C', work, top])
      const bytes = fs.readFileSync(archive)
      const sum = createHash('sha256').update(bytes).digest('hex')
      const download = `/github.com/${repo}/releases/download/${release.tag}`
      const assets: unknown[] = []
      if (release.archive !== false) {
        routes.set(`${download}/${name}`, { body: bytes, type: 'application/gzip' })
        assets.push({
          name,
          size: bytes.length,
          browser_download_url: `https://github.com/${repo}/releases/download/${release.tag}/${name}`,
        })
      }
      if (release.checksum !== 'missing') {
        const listed = release.checksum === 'wrong' ? '0'.repeat(64) : sum
        routes.set(`${download}/${name}.sha256`, {
          body: `${listed}  ${name}\n`,
          type: 'text/plain',
        })
        assets.push({
          name: `${name}.sha256`,
          browser_download_url: `https://github.com/${repo}/releases/download/${release.tag}/${name}.sha256`,
        })
      }
      routes.set(`/api.github.com/repos/${repo}/releases/latest`, {
        body: JSON.stringify({ tag_name: release.tag, assets }),
        type: 'application/json',
      })
    },
    unpublish(repo) {
      for (const key of routes.keys()) {
        if (key.includes(`/repos/${repo}/`) || key.startsWith(`/github.com/${repo}/`)) {
          routes.delete(key)
        }
      }
    },
    hold() {
      held ??= []
    },
    release() {
      const waiting = held ?? []
      held = null
      for (const resume of waiting) resume()
    },
    requests,
    async close() {
      vi.unstubAllGlobals()
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      fs.rmSync(root, { recursive: true, force: true })
    },
  }

  const server = http.createServer((req, res) => {
    const url = req.url ?? '/'
    requests.push(url)
    const route = routes.get(url)
    if (!route) {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end('{"message":"Not Found"}')
      return
    }
    const body = typeof route.body === 'string' ? Buffer.from(route.body) : route.body
    res.writeHead(200, { 'content-type': route.type, 'content-length': body.length })
    if (route.type !== 'application/gzip' || !held) {
      res.end(body)
      return
    }
    // A held download sends its first bytes, then waits
    const half = Math.floor(body.length / 2)
    res.write(body.subarray(0, half))
    held.push(() => res.end(body.subarray(half)))
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('The fake GitHub did not listen')
  const { port } = address

  const realFetch = globalThis.fetch
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input : input.url,
    )
    if (url.protocol !== 'https:' || !HOSTS.includes(url.hostname)) {
      return Promise.reject(
        new TypeError(`fetch failed: ${url.hostname} is not reachable in tests`),
      )
    }
    return realFetch(`http://127.0.0.1:${port}/${url.hostname}${url.pathname}${url.search}`, init)
  })
  return fake
}
