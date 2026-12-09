import { test } from 'node:test'
import assert from 'node:assert/strict'
import { identity, transformPoint } from '../attention/adapters/calibration.ts'
import { stimulusAt, durationMs, conditions, continuousDurationMs, continuousScoreDuration, continuousStimulusAt, haloStops } from '../attention/calibration/score.ts'
import { align, error, frameAt, heldFrame, median } from '../attention/calibration/alignment.ts'
import { fitSession } from '../attention/calibration/fit.ts'
import { validNoise } from '../attention/calibration/profile.ts'
import { EpisodeInference, episodeDefaults } from '../attention/episodes.ts'
import { captureTime, isSession, recordFrame, shortenFinalHold, type CalibrationSession } from '../attention/calibration/session.ts'
import { replayCalibration } from '../attention/calibration/replay.ts'
import { fieldDefaults } from '../attention/field-dynamics.ts'
import { defaults } from '../attention/engine.ts'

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

const sampleScore = (t: number, condition = conditions.directional) => continuousStimulusAt(t, condition, 1.6)
test('continuous score has C² joins, exact rests and distinct repeated visits', () => {
  const refs = new Set<number>()
  let last = sampleScore(0)
  for (let t = 1; t <= continuousDurationMs; t++) {
    const f = sampleScore(t)
    assert.ok(Math.hypot(f.x - last.x, f.y - last.y) < .002)
    if (f.segment !== last.segment) {
      const before = sampleScore(t - .001)
      assert.ok(Math.hypot(f.vx - before.vx, f.vy - before.vy) < 1e-11)
      assert.ok(Math.hypot(f.ax - before.ax, f.ay - before.ay) < 1e-11)
    }
    assert.equal(f.opacity, 1)
    if (f.context === 'rest') {
      assert.equal(Math.hypot(f.vx, f.vy, f.ax, f.ay), 0)
      if (f.segment === last.segment) assert.deepEqual([f.x, f.y], [last.x, last.y])
      if (f.site === 0) refs.add(f.segment)
    }
    last = f
  }
  assert.equal(refs.size, 3)
  assert.equal(last.age, 9000)
})

test('pursuit passes and slower condition have the same geometry and scaled derivatives', () => {
  const starts: Record<string, number> = {}
  for (let t = 0; t < continuousDurationMs; t += 25) {
    const f = sampleScore(t)
    if (f.pass) starts[f.pass] = t - f.age
  }
  for (let t = 0; t < 4200; t += 20) {
    const slow = sampleScore(starts.slow + t), fast = sampleScore(starts.fast + t / 2)
    assert.deepEqual([slow.x, slow.y], [fast.x, fast.y])
    assert.equal(slow.vx * 2, fast.vx)
    assert.equal(slow.ay * 4, fast.ay)
  }
  for (let t = 0; t < continuousDurationMs; t += 83) {
    const original = sampleScore(t), slower = sampleScore(t * conditions.slower.timeScale, conditions.slower)
    assert.equal(original.segment, slower.segment)
    assert.ok(Math.hypot(original.x - slower.x, original.y - slower.y) < 1e-12)
  }
})

test('the centered Gaussian decreases along every ray and the cue can be switched off', () => {
  for (let i = 1; i < haloStops.length; i++) assert.ok(haloStops[i] < haloStops[i - 1])
  for (let t = 0; t < continuousDurationMs; t += 19) {
    const { field, ...score } = sampleScore(t)
    const { field: isotropic, ...control } = sampleScore(t, conditions.isotropic)
    assert.deepEqual(score, control)
    assert.equal(isotropic.forward, 1)
    assert.equal(isotropic.backward, 1)
    assert.ok(field.forward >= field.backward && field.backward >= 1)
    for (const sign of [-1, 1]) {
      const sx = sign > 0 ? field.forward : field.backward
      const radius = (r: number) => Math.hypot(sign * r / sx, r * .4)
      assert.ok(radius(.02) > radius(0) && radius(.5) > radius(.02))
    }
  }
  assert.equal(sampleScore(1000).field.forward, 1)
  assert.ok(sampleScore(2400).field.forward > 1)
  const symmetry = sampleScore(3300, { ...conditions.directional, asymmetry: 0 }).field
  assert.equal(symmetry.forward, symmetry.backward)
  assert.ok(symmetry.forward > 1)
  assert.equal(sampleScore(3300, { ...conditions.directional, lookaheadMs: 0 }).field.forward, 1)
})

function continuousRecording(lag = 140) {
  const s: Extract<CalibrationSession, { version: 2 }> = {
    version: 2, score: 'fieldwork-2', width: 1280, height: 800, started: 'synthetic', prior: identity,
    pixelRatio: 1, origin: 0, frames: [], observations: [], ticks: [], condition: conditions.directional,
    appearance: { background: '#647873', ink: '#f7fcf8' },
    replay: { engine: defaults, episode: episodeDefaults, field: fieldDefaults, allowedLateness: 350, priorNoise: null }
  }
  for (let t = 0; t <= continuousDurationMs + 350; t += 16) {
    if (t % 816 < 80 && t !== 0) continue
    s.ticks.push(t)
    if (t <= continuousDurationMs) recordFrame(s, sampleScore(t), t, t + 1)
  }
  for (let t = 225; t < continuousDurationMs - 400; t += 40) {
    const f = frameAt(s.frames, t + 3 - lag)
    if (!f || t % 3600 < 200) continue
    const head = [.05 * Math.sin(t / 330), .02 * Math.cos(t / 890), 1]
    s.observations.push({
      t, sampledAt: t + 3, eye: t % 2100 < 100 ? 'blink' : 'open',
      point: { x: f.x * .73 + .08 * f.y + .09 + head[0] * .07, y: .84 * f.y - .04 * f.x + .12 },
      head, headMotion: .02, received: t + 49, deliveredAt: s.ticks.find(x => x >= t + 49),
      inferenceStartedAt: t + 7, inferenceFinishedAt: t + 44, quality: .83, mediaTime: t / 1000,
    })
  }
  return s
}

test('V2 export round trips fit, fixed capture associations and downstream replay', () => {
  const s = continuousRecording()
  const restored = JSON.parse(JSON.stringify(s))
  assert.ok(isSession(restored))
  const p = fitSession(s)
  assert.equal(p.accepted, true, JSON.stringify(p.issues))
  assert.ok(Math.abs(p.lagMs - 140) <= 20)
  const validation = align(s, p.lagMs).filter(row => row.test)
  const errorFor = (map: typeof identity) => median(validation.map(row => error(row, map, s.width / s.height) * s.height))
  assert.equal(p.validation.count, validation.length)
  assert.equal(p.validation.rawMedianPx, errorFor(identity))
  assert.equal(p.validation.priorMedianPx, errorFor(s.prior))
  assert.equal(p.validation.baselineMedianPx, errorFor(p.stationaryTransform!))
  assert.equal(p.validation.medianPx, errorFor(p.transform))
  assert.ok(p.validation.rawMedianPx! > 50 && p.validation.medianPx! < 10)
  assert.equal(p.transitions, null)
  assert.equal(p.diagnostics.spatial.visits.filter(v => v.site === 0).length, 3)
  assert.ok(p.repeatabilityPx !== null && p.repeatabilityPx < 15)
  assert.ok(p.diagnostics.spatial.fixation!.windows.length >= 8)
  assert.ok(p.diagnostics.spatial.fixationPose!.calibrated[0].rX! > .9)
  assert.equal(p.diagnostics.pursuit!.length, 2)
  for (const pass of p.diagnostics.pursuit!) {
    assert.ok(pass.samples > 20)
    assert.ok(Math.abs(pass.lowestMedianErrorLagMs! - 140) <= 20)
  }
  assert.equal(p.diagnostics.recording.medianSampleToResultMs, 46)
  assert.equal(p.diagnostics.recording.medianInferenceWallMs, 37)
  assert.deepEqual(fitSession(restored), p)
  const replay = [...replayCalibration(s, p.transform, p)]
  assert.ok(JSON.stringify([...replayCalibration(restored, p.transform, p)]) === JSON.stringify(replay))
  const first = s.observations[0]
  assert.equal(replay.find(row => row.observationT !== null)?.t, first.deliveredAt)
  assert.ok(replay.some(row => row.filtered && row.corrected && row.filtered.x !== row.corrected.x))
  assert.ok(p.episodeValidation.calibrated.timeline.some(e => e.phase === 'retired'))
  const { retiredFields, persistence } = p.episodeValidation.calibrated
  assert.ok(retiredFields.visibleMs > persistence.rendered.staleMs)
  assert.ok(retiredFields.episodes.some(e => e.visibleMs > 0))
  assert.ok(p.episodeValidation.calibrated.continuousVisits.some(v => v.previousLastSupportMsFromMotionStart !== null))
})

test('shortening the held-out final fixation preserves the training score and reports each visit', () => {
  const s = continuousRecording()
  const short = shortenFinalHold(s)
  assert.ok(isSession(short))
  const shortCondition = { ...s.condition, shortFinalHold: true }
  const shortDuration = continuousScoreDuration(shortCondition)
  assert.equal(continuousDurationMs - shortDuration, 5500)
  assert.deepEqual(continuousStimulusAt(53_000, shortCondition, 1.6), sampleScore(53_000))
  assert.equal(continuousStimulusAt(64_000, shortCondition, 1.6).age, 3500)
  const fullFit = fitSession(s), shortFit = fitSession(short)
  assert.deepEqual(shortFit.transform, fullFit.transform)
  assert.equal(shortFit.lagMs, fullFit.lagMs)
  assert.equal(shortFit.independentMs, fullFit.independentMs)
  assert.ok(shortFit.accepted)
  assert.ok(shortFit.validation.count < fullFit.validation.count)
  assert.deepEqual(shortFit.validation.visitsAndSegments.slice(0, -1), fullFit.validation.visitsAndSegments.slice(0, -1))
})
test('negative apparent lag is allowed for pursuit diagnostics and missing evidence stays unavailable', () => {
  const s = continuousRecording(-120)
  const p = fitSession(s)
  assert.ok(p.diagnostics.pursuit!.every(pass => pass.lowestMedianErrorLagMs! < 0))
  s.observations = []
  const missing = fitSession(s)
  assert.equal(missing.accepted, false)
  assert.equal(missing.transitions, null)
  assert.equal(missing.validation.rawMedianPx, null)
  assert.ok(missing.diagnostics.pursuit!.every(pass => pass.lowestMedianErrorLagMs === null))
  assert.ok(missing.diagnostics.spatial.visits.every(v => v.calibrated === null))
  assert.equal(missing.episodeValidation.calibrated.trackerSupportedMissedVisits, 0)
})

test('V2 whole-visit and pursuit holdouts cannot change trained spatial or timing parameters', () => {
  const s = continuousRecording()
  const before = fitSession(s)
  for (const o of s.observations) {
    const f = frameAt(s.frames, captureTime(o))
    if (f && heldFrame(f)) o.point = { x: 1.2, y: -.3 }
  }
  const after = fitSession(s)
  assert.deepEqual(after.transform, before.transform)
  assert.deepEqual(after.stationaryTransform, before.stationaryTransform)
  assert.deepEqual(after.global, before.global)
  assert.equal(after.lagMs, before.lagMs)
  assert.ok(after.validation.p90Px! > before.validation.p90Px! + 100)
})
