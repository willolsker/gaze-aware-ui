import { test } from 'node:test'
import assert from 'node:assert/strict'
import { identity, transformPoint } from '../attention/adapters/calibration.ts'
import { stimulusAt, durationMs } from '../attention/calibration/score.ts'
import { frameAt } from '../attention/calibration/alignment.ts'
import { fitSession } from '../attention/calibration/fit.ts'
import { validNoise } from '../attention/calibration/profile.ts'
import { EpisodeInference } from '../attention/episodes.ts'
import type { CalibrationSession } from '../attention/calibration/session.ts'

function recording() {
  const s: CalibrationSession = {
    version: 1, score: 'fieldwork-1', width: 1280, height: 800, started: 'synthetic',
    prior: identity, pixelRatio: 1, origin: 0, frames: [], observations: []
  }
  let seed = 17
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296 - .5 }
  for (let t = 0; t <= durationMs; t += 16) {
    if (t % 816 < 80) continue // compositor stalls
    s.frames.push({ ...stimulusAt(t), scoreTime: t, t })
  }
  let nx = 0, ny = 0
  for (let t = 225; t < durationMs; t += 40) {
    const f = frameAt(s.frames, t - 140)
    if (!f) continue
    nx = .65 * nx + .012 * random(); ny = .45 * ny + .009 * random()
    const away = t % 3700 < 220
    const point = away ? { x: .95, y: .06 } : { x: f.x * .73 + .08 * f.y + .09 + nx, y: .84 * f.y - .04 * f.x + .12 + ny }
    s.observations.push({
      t, point, eye: t % 2300 < 90 ? 'blink' : 'open', quality: .85, head: [],
      received: t + 50, mediaTime: t / 1000, processing: 40
    })
  }
  return s
}
test('submitted-frame alignment and weighted affine recover delayed, correlated, incomplete tracking', () => {
  const s = recording(), p = fitSession(s)
  assert.equal(p.accepted, true)
  assert.ok(Math.abs(p.lagMs - 140) <= 40, JSON.stringify(p))
  assert.ok(p.validation.medianPx! < 16 && p.validation.count > 70)
  assert.ok(p.global.xx < .001 && p.global.yy < .001 && validNoise(p))
  assert.ok(p.independentMs > 40 && p.repeatabilityPx !== null)
  assert.ok(p.transitions.length === 4 && p.transitions.every(j => j.settledMs !== null))
  const q = transformPoint({ x: .73 * .2 + .08 * .7 + .09, y: .84 * .7 - .04 * .2 + .12 }, p.transform)
  assert.ok(Math.hypot(q.x - .2, q.y - .7) < .015)
  assert.deepEqual(fitSession(JSON.parse(JSON.stringify(s))), p)
})
test('missing, spatially degenerate and uncorrelated tracking cannot qualify', () => {
  const s = recording()
  for (const o of s.observations) o.point = { x: .5, y: .5 }
  assert.equal(fitSession(s).accepted, false)
  s.observations = []
  assert.equal(fitSession(s).accepted, false)
})
test('calibrated evidence discounts correlated arrivals and gates a close relocation', () => {
  const inf = new EpisodeInference(), cov = { xx: .0001, xy: .00002, yy: .0001 }
  inf.noise = { global: cov, cells: Array(9).fill(cov), independentMs: 100 }
  const sample = (t: number, x: number) => inf.observe({ t, point: { x, y: .5 }, eye: 'open', quality: 1 }, 1)
  for (let t = 0; t <= 200; t += 10)sample(t, .3)
  assert.equal(inf.confirmed, 0)
  for (let t = 210; t <= 1200; t += 10)sample(t, .3 + .005 * Math.sin(t))
  assert.equal(inf.confirmed, 1)
  assert.ok(inf.active!.uncertainty < inf.active!.dispersion.xx)
  for (let t = 1210; t <= 2400; t += 10)sample(t, .385)
  assert.equal(inf.confirmed, 2)
})
test('held-out corruption changes validation without changing learned parameters', () => {
  const s = recording(), p = fitSession(s)
  for (const o of s.observations) {
    const a = frameAt(s.frames, o.t - 400), b = frameAt(s.frames, o.t)
    if (a?.segment === 6 && b?.segment === 6) o.point = { x: -.7, y: .8 }
  }
  const changed = fitSession(s)
  assert.deepEqual(changed.transform, p.transform)
  assert.deepEqual(changed.global, p.global)
  assert.equal(changed.lagMs, p.lagMs)
  assert.ok(changed.validation.p90Px! > p.validation.p90Px!)
})
test('sparse local estimates fall back to pooled measurement covariance', () => {
  const p = fitSession(recording())
  for (const [i, cov] of p.cells.entries()) {
    if (p.support![i] < 2) assert.deepEqual(cov, p.global)
    assert.ok(cov.xx * cov.yy > cov.xy ** 2)
  }
})
test('large calibrated covariance cannot absorb an arbitrarily distant point', () => {
  const inf = new EpisodeInference(), cov = { xx: .4, xy: .02, yy: .4 }
  inf.noise = { global: cov, cells: Array(9).fill(cov), independentMs: 50 }
  for (let t = 0; t < 800; t += 40)inf.observe({ t, point: { x: .15, y: .15 }, quality: 1, eye: 'open' }, 1)
  const id = inf.active!.id
  inf.observe({ t: 800, point: { x: .85, y: .85 }, quality: 1, eye: 'open' }, 1)
  assert.equal(inf.active!.id, id)
  assert.deepEqual(inf.active!.centroid, { x: .15, y: .15 })
  assert.ok(inf.candidate)
})
test('unrelated motion fails validation even with broad raw spatial coverage', () => {
  const s = recording()
  for (const o of s.observations) {
    o.point = { x: .5 + .34 * Math.sin(o.t / 720), y: .52 + .31 * Math.cos(o.t / 1240) }
  }
  const p = fitSession(s)
  assert.equal(p.accepted, false)
  assert.ok(p.issues.length)
})
test('uneven capture gaps, a lost interval and a different delay still align to submitted frames', () => {
  const s = recording()
  s.observations = s.observations.filter((o, i) => i % 7 && (o.t < 12000 || o.t > 13900))
  for (const o of s.observations) {
    const f = frameAt(s.frames, o.t - 260)
    o.point = f ? { x: .1 + .7 * f.x, y: .03 + .8 * f.y } : null
  }
  const p = fitSession(s)
  assert.equal(p.accepted, true)
  assert.ok(Math.abs(p.lagMs - 260) <= 20)
})
