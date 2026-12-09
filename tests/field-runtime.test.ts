import test from 'node:test'
import assert from 'node:assert/strict'
import { AttentionRuntime } from '../attention/runtime.ts'
import { AttentionFields } from '../attention/attention-fields.ts'
import { replaySource, validRecording } from '../attention/adapters/sources.ts'
import type { Observation } from '../attention/engine.ts'

test('the runtime records and replays calibrated samples while sharing one clock with the legacy engine', t => {
  let now = 0
  let frame: FrameRequestCallback = () => {}
  t.mock.method(performance, 'now', () => now)
  const raf = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame')
  const cancel = Object.getOwnPropertyDescriptor(globalThis, 'cancelAnimationFrame')
  Object.defineProperty(globalThis, 'requestAnimationFrame', { configurable: true, value: (callback: FrameRequestCallback) => {
    frame = callback
    return 1
  } })
  Object.defineProperty(globalThis, 'cancelAnimationFrame', { configurable: true, value: () => {} })
  t.after(() => {
    if (raf) Object.defineProperty(globalThis, 'requestAnimationFrame', raf)
    else Reflect.deleteProperty(globalThis, 'requestAnimationFrame')
    if (cancel) Object.defineProperty(globalThis, 'cancelAnimationFrame', cancel)
    else Reflect.deleteProperty(globalThis, 'cancelAnimationFrame')
  })

  const runtime = new AttentionRuntime()
  const fields = new AttentionFields()
  runtime.fields = fields
  runtime.excludeSample = sample => (sample.point?.x ?? 0) > .9
  const take: Observation[] = Array.from({ length: 36 }, (_, i) => ({
    t: i * 20, quality: 1, eye: 'open', point: { x: i === 8 ? .98 : i < 20 ? .25 : .75, y: .5 },
  }))
  runtime.use(replaySource(take))
  runtime.startRecording()
  const step = (time: number) => { now = time; frame(time) }
  step(150)
  assert.ok(fields.inference.active)
  step(160)
  assert.equal(runtime.engine.state.raw?.x, .98)
  assert.equal(fields.inference.candidate, null)
  step(700)
  assert.equal(fields.inference.confirmed, 2)
  assert.equal(runtime.clip.length, 35)
  assert.ok(validRecording(runtime.clip))
  assert.ok(runtime.clip.every(sample => sample.point?.x !== .98))
  const firstGeometry = fields.dynamics.fields.map(f => [f.center.x, f.opacity])
  runtime.use(replaySource(runtime.clip))
  assert.equal(fields.dynamics.fields.length, 0)
  assert.equal(runtime.recording, false)
  step(1400)
  assert.deepEqual(fields.dynamics.fields.map(f => [f.center.x, f.opacity]), firstGeometry)
  runtime.use(replaySource(runtime.clip), 700)
  step(1400)
  assert.deepEqual(fields.dynamics.fields.map(f => [f.center.x, f.opacity]), firstGeometry)
  runtime.destroy()
})
