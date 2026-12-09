import test from 'node:test'
import assert from 'node:assert/strict'
import { confirmationRates, EpisodeInference, episodeDefaults } from '../attention/episodes.ts'
import { AttentionFields } from '../attention/attention-fields.ts'
import { replaySource, syntheticSample } from '../attention/adapters/sources.ts'
import type { Observation } from '../attention/engine.ts'

const gaze = (t: number, x = .25, y = .5, quality = 1): Observation =>
  ({ t, point: { x, y }, quality, eye: 'open' })

function send(manager: EpisodeInference, start: number, end: number, x: number) {
  for (let t = start; t <= end; t += 20) manager.observe(gaze(t, x), 1.6)
}

test('stationary anisotropic and isotropic noise each form a single bounded episode', () => {
  for (const yNoise of [.026, .006]) {
    const manager = new EpisodeInference()
    for (let i = 0; i < 3000; i++) {
      manager.observe(gaze(i * 20, .5 + .026 * Math.sin(i * 1.71) / 1.6,
        .5 + yNoise * Math.cos(i * 2.37), .8), 1.6)
    }
    assert.equal(manager.confirmed, 1)
    assert.equal(manager.candidate, null)
    const { centroid, dispersion: { xx, xy, yy } } = manager.active!
    assert.ok(Math.hypot(centroid.x - .8, centroid.y - .5) < .002)
    assert.ok(xx * yy > xy * xy && xx < .002 && yy < .002)
    if (yNoise === .006) assert.ok(xx > yy * 1.5)
  }
})

test('one outlier cannot move or retire an episode; distant support confirms in place', () => {
  const retired: unknown[] = []
  const manager = new EpisodeInference(undefined, e => {
    if (e.phase === 'retired') retired.push(structuredClone(e))
  })
  send(manager, 0, 800, .25)
  const first = manager.active!, before = structuredClone(first)
  manager.observe(gaze(820, .87, .12), 1.6)
  assert.deepEqual(first, before)
  send(manager, 840, 1000, .25)
  assert.equal(manager.candidate, null)
  assert.equal(manager.active, first)
  // A transition sample does not garner enough support to become an intermediate episode.
  manager.observe(gaze(1020, .54), 1.6)
  send(manager, 1040, 1200, .75)
  assert.equal(manager.confirmed, 2)
  assert.ok(Math.abs(manager.active!.centroid.x - 1.2) < 1e-10)
  assert.equal(first.centroid.x, .4)
  assert.equal(first.retiredAt, 1200)
  send(manager, 1220, 1700, .70)
  assert.deepEqual(first, retired[0])
})

test('local motion refines a single episode but a sustained sweep cannot drag its anchor', () => {
  const manager = new EpisodeInference()
  for (let t = 0; t <= 1600; t += 20) manager.observe(gaze(t, .25 + .045 * t / 1600), 1)
  const first = manager.active!
  assert.equal(manager.confirmed, 1)
  assert.ok(first.centroid.x > .265)
  for (let t = 1620; t <= 5000; t += 20) manager.observe(gaze(t, .295 + .45 * (t - 1600) / 3400), 1)
  assert.ok(manager.confirmed > 1)
  assert.ok(first.centroid.x <= first.anchor.x + .0750000001)
  assert.ok(first.retiredAt)
})

test('capture is isotropic across orientations; resize starts a new coordinate epoch', () => {
  for (const aspect of [.6, 2.5]) {
    for (const horizontal of [false, true]) {
      const lab = new AttentionFields()
      lab.aspect = aspect
      for (let t = 0; t < 500; t += 20) lab.observe(gaze(t, .5, .5))
      const first = lab.inference.active!.id
      for (let t = 500; t < 1000; t += 20)
        lab.observe(gaze(t, .5 + (horizontal ? .17 / aspect : 0), .5 + (horizontal ? 0 : .17)))
      assert.equal(lab.inference.confirmed, 2)
      lab.reset(1000)
      lab.aspect = 1 / aspect
      assert.equal(lab.observe(gaze(999)), false)
      assert.equal(lab.dynamics.fields.length, 0)
      for (let t = 1020; t < 1340; t += 20) lab.observe(gaze(t, .5, .5))
      assert.notEqual(lab.inference.active!.id, first)
      assert.equal(lab.inference.active!.centroid.x, .5 / aspect)
    }
  }
})

test('candidate requires distinct, timely, high-quality evidence and finite coordinates', () => {
  const manager = new EpisodeInference()
  assert.ok(manager.observe(gaze(0), 1.6))
  assert.equal(manager.observe(gaze(0), 1.6), false)
  manager.advance(500)
  assert.equal(manager.candidate, null)
  assert.equal(manager.observe(gaze(2), 1.6), false)
  for (let t = 510; t <= 1000; t += 10)
    manager.observe(gaze(t, t % 20 ? Infinity : .5, .5, .1), 1.6)
  assert.equal(manager.active, null)
  for (let t = 1010; t <= 1500; t += 10)
    manager.observe(gaze(t, .5, .5, .95), 1.6)
  assert.equal(manager.confirmed, 1)
})

test('short blinks and invalid positions hold geometry, long loss retires and reacquires', () => {
  const manager = new EpisodeInference()
  send(manager, 0, 400, .25)
  const first = manager.active!, held = structuredClone(first.centroid)
  manager.observe({ ...gaze(420, .9), eye: 'blink' }, 1.6)
  manager.observe(gaze(520, NaN), 1.6)
  manager.advance(570)
  assert.deepEqual(manager.active!.centroid, held)
  send(manager, 580, 680, .25)
  assert.equal(manager.active, first)
  manager.advance(1500)
  assert.equal(first.retiredAt, 1330)
  assert.equal(manager.active, null)
  send(manager, 1520, 1750, .25)
  assert.equal(manager.confirmed, 2)
  manager.observe({ ...gaze(1770), eye: 'blink', point: null }, 1.6)
  const second = manager.active!
  manager.advance(2060)
  assert.equal(second.retiredAt, 2050)
})

test('a supported replacement keeps its evidence when the old episode times out', () => {
  const manager = new EpisodeInference({ ...episodeDefaults, trackingTimeout: 350 })
  const cov = { xx: .001, xy: 0, yy: .001 }
  manager.noise = { global: cov, cells: Array(9).fill(cov), independentMs: 200 }
  send(manager, 0, 800, .25)
  const old = manager.active!
  send(manager, 820, 1140, .75)
  const next = manager.candidate!
  const evidence = next.confirmationEvidence
  manager.advance(1150)
  assert.equal(old.retiredAt, 1150)
  assert.equal(manager.active, null)
  assert.equal(manager.candidate, next)
  assert.equal(next.confirmationEvidence, evidence)
  send(manager, 1160, 1300, .75)
  assert.equal(manager.active, next)
  assert.equal(manager.acquisition, 440)

  send(manager, 1320, 1400, .25)
  assert.ok(manager.candidate)
  manager.advance(1700)
  assert.equal(manager.candidate, null)
})

test('the confirmation-rate comparison preserves the learned candidate geometry and noise evidence', () => {
  const cov = { xx: .001, xy: .0001, yy: .001 }
  const runs = confirmationRates.map(rate => {
    const manager = new EpisodeInference()
    manager.noise = { global: cov, cells: Array(9).fill(cov), independentMs: 200 }
    manager.confirmationRate = rate
    for (let t = 0; t <= 100; t += 20) manager.observe(gaze(t, .25 + .005 * Math.sin(t), .5, .83), 1)
    const { confirmationEvidence, ...statistics } = structuredClone(manager.candidate!)
    send(manager, 120, 650, .25)
    return { confirmationEvidence, statistics, confirmedAt: manager.active!.confirmedAt! }
  })
  const [learned, bounded, generic] = runs
  assert.deepEqual(bounded.statistics, learned.statistics)
  assert.deepEqual(generic.statistics, learned.statistics)
  assert.ok(learned.confirmationEvidence < bounded.confirmationEvidence && bounded.confirmationEvidence < generic.confirmationEvidence)
  assert.ok(learned.confirmedAt > bounded.confirmedAt && bounded.confirmedAt > generic.confirmedAt)
})

test('regular and batched replay at 30, 60 and 120 Hz give equivalent statistical and visual state', () => {
  const duration = 5500
  const observations = Array.from({ length: 164 }, (_, i) => syntheticSample('Alternating attention', i * 1000 / 30))
  function simulate(steps: number[]) {
    const lab = new AttentionFields()
    lab.aspect = 1.7
    const replay = replaySource(observations)
    for (const t of [...steps, duration]) {
      replay.drain(t, o => lab.observe(o))
      lab.advance(t)
    }
    return lab
  }

  const batched = simulate([3, 37, 418, 1950, 2599, 5100])
  assert.equal(batched.inference.confirmed, 7)
  for (const hz of [30, 60, 120]) {
    const frames = Array.from({ length: duration / 1000 * hz }, (_, i) => i * 1000 / hz)
    const lab = simulate(frames)
    assert.deepEqual(lab.inference.active, batched.inference.active)
    assert.equal(lab.dynamics.fields.length, batched.dynamics.fields.length)
    for (const [i, field] of lab.dynamics.fields.entries()) {
      const expected = batched.dynamics.fields[i]
      assert.deepEqual(field.episode, expected.episode)
      for (const [a, b] of [[field.opacity, expected.opacity], [field.center.x, expected.center.x],
        [field.center.y, expected.center.y], [field.covariance.xx, expected.covariance.xx]])
        assert.ok(Math.abs(a - b) < 1e-10)
    }
  }
})

test('delayed capture uses observation time, bounded lateness and no delivery-time evidence', () => {
  const lab = new AttentionFields()
  const step = 25, delay = 320
  for (let t = 0; t <= 2000; t += step) {
    if (t >= 325 && t <= 1025) lab.observe(gaze(t - delay))
    lab.advance(t, 350)
    if (t === 800) assert.ok(lab.inference.active)
  }
  const [field] = lab.dynamics.fields
  assert.equal(field.episode.confirmedAt, 130)
  assert.equal(field.episode.retiredAt, 1355)
  assert.equal(lab.inference.active, null)
})
