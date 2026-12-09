import test from 'node:test'
import assert from 'node:assert/strict'
import { AttentionFields } from '../attention/attention-fields.ts'
import { FieldDynamics } from '../attention/field-dynamics.ts'
import type { AttentionEpisode } from '../attention/episodes.ts'
import { syntheticSample } from '../attention/adapters/sources.ts'

const episode = (x = .3): AttentionEpisode => ({
  id: 1, phase: 'active', centroid: { x, y: .6 }, dispersion: { xx: .003, xy: .002, yy: .004 },
  uncertainty: .001, quality: .9, confidence: .9, sampleCount: 20, createdAt: 0,
  confirmedAt: 150, lastSupportedAt: 150, retiredAt: null,
})

test('fields emerge at their own statistical estimate and refine continuously', () => {
  const fields = new FieldDynamics()
  const first = episode()
  fields.update(first, 150)
  const [field] = fields.fields
  assert.deepEqual(field.center, first.centroid)
  assert.equal(field.opacity, 0)
  assert.equal(field.covariance.xx, fields.config.initialExtent ** 2)
  fields.advance(330)
  assert.ok(Math.abs(field.opacity - fields.config.maxOpacity * (1 - Math.exp(-1))) < 1e-12)
  assert.notEqual(field.covariance.xy, 0)
  first.centroid.x = .35
  fields.update(first, 330)
  fields.advance(1230)
  assert.ok(Math.abs(field.center.x - (.35 - .05 * Math.exp(-1))) < 1e-12)
  assert.ok(field.covariance.xx * field.covariance.yy > field.covariance.xy ** 2)
})

test('later episode locations and refinement cannot affect the geometry or opacity of a retired field', () => {
  function run(direction: number) {
    const lab = new AttentionFields()
    for (let t = 0; t <= 3200; t += 20) {
      const x = t < 1000 ? .15 : t < 1400 ? .85 : .50 + direction * (.09 + .04 * Math.sin(t / 150))
      lab.observe({ t, eye: 'open', quality: 1, point: { x, y: t < 1400 ? .40 : .4 + direction * .3 } })
      lab.advance(t)
    }
    return lab.dynamics.fields[0]
  }
  const a = run(1), b = run(-1)
  assert.equal(a.episode.phase, 'retired')
  assert.deepEqual(a, b)
  assert.equal(a.center.x, .15)
})

test('retirement freezes geometry and uses its own exponential decay; diffusion is opt-in', () => {
  for (const diffusion of [0, .04]) {
    const fields = new FieldDynamics()
    fields.config.diffusion = diffusion
    const first = episode()
    fields.update(first, 150)
    fields.advance(900)
    const [field] = fields.fields
    const snapshot = structuredClone(field)
    first.phase = 'retired'
    fields.update(first, 900)
    fields.config.dissipation = 450
    fields.advance(2900)
    assert.ok(Math.abs(field.opacity - snapshot.opacity * Math.exp(-1)) < 1e-12)
    assert.deepEqual(field.center, snapshot.center)
    if (diffusion) assert.ok(field.covariance.xx > snapshot.covariance.xx)
    else assert.deepEqual(field.covariance, snapshot.covariance)
    fields.advance(20_000)
    assert.equal(fields.fields.length, 0)
  }
})

test('sustained departure dims independently, and provisional ink promotes without a flash', () => {
  const lab = new AttentionFields()
  lab.inference.config.confirmation = 360
  lab.dynamics.config.provisionalField = true
  const send = (start: number, end: number, x: number) => {
    for (let t = start; t <= end; t += 20) {
      lab.observe({ t, eye: 'open', quality: 1, point: { x, y: .4 } })
      lab.advance(t)
    }
  }
  send(0, 800, .15)
  const [old] = lab.dynamics.fields
  const opacity = old.opacity
  send(820, 820, .85)
  assert.equal(lab.dynamics.preview, null)
  assert.equal(old.episode.departureDetectedAt, null)
  assert.ok(old.opacity >= opacity)
  send(840, 920, .15)

  send(940, 1080, .85)
  assert.equal(lab.inference.active, old.episode)
  assert.equal(old.episode.departureDetectedAt, 1040)
  assert.ok(old.opacity < opacity)
  assert.ok(lab.dynamics.preview!.opacity > 0)
  assert.equal(lab.dynamics.fields.length, 1)
  send(1100, 1240, .15)
  assert.equal(old.episode.departureDetectedAt, null)
  assert.ok(old.opacity > .13)
  lab.advance(1400)
  assert.equal(lab.dynamics.preview, null)

  send(1420, 1760, .85)
  const preview = lab.dynamics.preview!
  const candidateId = preview.episode.id
  assert.ok(preview.opacity > 0 && preview.opacity <= lab.dynamics.config.maxOpacity * .25)
  send(1780, 1780, .85)
  assert.equal(lab.inference.active?.id, candidateId)
  assert.equal(lab.dynamics.preview, null)
  assert.equal(lab.dynamics.fields.at(-1)?.opacity, preview.opacity)
  assert.equal(lab.dynamics.fields.length, 2)
})

test('stationary rendered state settles with bounded variation and no opacity modulation', () => {
  const lab = new AttentionFields()
  const centers: number[] = []
  const variances: number[] = []
  for (let i = 0; i < 2400; i++) {
    const t = i * 1000 / 60
    if (i % 2 === 0) lab.observe(syntheticSample('Measurement jitter', t))
    lab.advance(t)
    if (i > 600) {
      const [field] = lab.dynamics.fields
      centers.push(field.center.x)
      variances.push(field.covariance.xx + field.covariance.yy)
      assert.ok(Math.abs(field.opacity - lab.dynamics.config.maxOpacity) < 1e-10)
    }
  }
  assert.equal(lab.inference.confirmed, 1)
  assert.ok(Math.max(...centers) - Math.min(...centers) < .003)
  assert.ok(Math.max(...variances) - Math.min(...variances) < .0002)
})

test('covariance remains positive definite at low sample counts and under collinear or extreme input', () => {
  const lab = new AttentionFields()
  for (let i = 0; i < 1600; i++) {
    const t = i * 20
    const offset = i < 50 ? 0 : Math.sin(i) * .06
    lab.observe({ t, eye: 'open', quality: 1, point: { x: i % 91 === 0 ? 1e240 : .5 + offset, y: .5 + offset / 2 } })
    lab.advance(t)
    for (const field of lab.dynamics.fields) {
      const { xx, xy, yy } = field.covariance
      assert.ok(Number.isFinite(xx + xy + yy) && xx * yy > xy * xy)
      assert.ok(xx >= lab.dynamics.config.minExtent ** 2 && yy <= lab.dynamics.config.maxExtent ** 2)
    }
  }
  assert.equal(lab.inference.confirmed, 1)
})

test('ordinary alternation has independent IDs, no midpoint fields and no visible eviction', () => {
  const lab = new AttentionFields()
  const removed: number[] = []
  for (let t = 0; t < 60_000; t += 20) {
    const before = new Map(lab.dynamics.fields.map(field => [field.episode.id, field.opacity]))
    lab.observe(syntheticSample('Alternating attention', t))
    lab.advance(t)
    for (const field of lab.dynamics.fields) {
      assert.ok(field.center.x < .28 || field.center.x > .72)
      before.delete(field.episode.id)
    }
    removed.push(...before.values())
    assert.ok(lab.dynamics.fields.length <= 12)
  }
  assert.ok(lab.inference.confirmed > 60)
  assert.ok(removed.length > 45 && removed.every(opacity => opacity < .00155))
})
