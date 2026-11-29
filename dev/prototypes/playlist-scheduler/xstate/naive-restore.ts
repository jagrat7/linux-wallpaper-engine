/**
 * What XState's own persistence keeps across a restart, without our SQLite row.
 * Persists `getPersistedSnapshot()` through JSON, as a crash would force, then
 * restores it into a new actor, as the next launch would.
 *
 *   ./run.sh --case none && node .build/xstate-naive-restore.mjs > results/xstate/naive-restore.txt
 */
import { createActor, createMachine, fromPromise, setup } from 'xstate'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const log = (line: string) => console.log(line)

async function delayedTransition() {
  const machine = createMachine({
    initial: 'waiting',
    states: { waiting: { after: { 3000: 'switched' } }, switched: {} },
  })
  const t0 = Date.now()
  const first = createActor(machine).start()
  await sleep(1000)
  const persisted = JSON.stringify(first.getPersistedSnapshot())
  first.stop()
  log(`persisted at +1000ms (deadline +3000ms): ${persisted}`)
  log(`  mentions a scheduled event: ${/after|scheduled|delay/i.test(persisted)}`)
  await sleep(500)
  const restored = createActor(machine, { snapshot: JSON.parse(persisted) })
  const restoredAt = Date.now() - t0
  const switched = new Promise<number>((resolve) =>
    restored.subscribe((s) => s.matches('switched') && resolve(Date.now() - t0)),
  )
  restored.start()
  const result = await Promise.race([switched, sleep(6000).then(() => -1)])
  log(`restored at +${restoredAt}ms; switched at ${result === -1 ? 'never (6s)' : `+${result}ms`}`)
  log(`  a deadline-preserving restore would switch at +3000ms`)
  restored.stop()
}

async function invokedPromise() {
  let calls = 0
  const machine = setup({
    actors: {
      apply: fromPromise(async () => {
        calls++
        await sleep(1000)
        return 'done'
      }),
    },
  }).createMachine({
    initial: 'applying',
    states: { applying: { invoke: { src: 'apply', onDone: 'waiting' } }, waiting: {} },
  })
  const first = createActor(machine).start()
  await sleep(300)
  const persisted = JSON.stringify(first.getPersistedSnapshot())
  first.stop()
  log(`persisted mid-apply: ${persisted}`)
  const restored = createActor(machine, { snapshot: JSON.parse(persisted) })
  const done = new Promise<string>((resolve) =>
    restored.subscribe((s) => s.matches('waiting') && resolve('reached waiting')),
  )
  restored.start()
  const result = await Promise.race([done, sleep(3000).then(() => 'still applying after 3s')])
  log(`restored mid-apply: ${result}; apply ran ${calls} time(s) in total`)
  restored.stop()
}

log(`xstate naive restore, ${new Date().toISOString()}, node ${process.version}`)
log('--- 1. a delayed transition (after: 3000) ---')
await delayedTransition()
log('--- 2. an invoked promise (the apply) ---')
await invokedPromise()
