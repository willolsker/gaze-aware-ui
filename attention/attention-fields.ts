import { EpisodeInference, episodeDefaults } from './episodes.ts'
import { FieldDynamics, fieldDefaults } from './field-dynamics.ts'
import type { Observation } from './engine.ts'

export interface ObservationHistory {
  samples: (Observation | null)[]
  next: number
}

/** A live snapshot for imperative subscribers on the existing runtime clock. */
export class AttentionFields {
  readonly dynamics = new FieldDynamics()
  readonly inference = new EpisodeInference({ ...episodeDefaults },
    (episode, t) => this.dynamics.update(episode, t))
  readonly history: ObservationHistory = { samples: new Array(128).fill(null), next: 0 }
  aspect = 1
  suspended = false

  reset(t = -Infinity) {
    this.inference.reset(t)
    this.dynamics.reset()
    this.history.samples.fill(null)
    this.history.next = 0
  }

  configure(episode: typeof episodeDefaults, field: typeof fieldDefaults, t: number) {
    this.inference.config = { ...episode }
    this.dynamics.config = { ...field }
    this.reset(t)
  }

  observe(sample: Observation) {
    if (this.suspended || !this.inference.observe(sample, this.aspect)) return false
    const { history } = this
    history.samples[history.next] = sample
    history.next = (history.next + 1) % history.samples.length
    return true
  }

  advance(t: number, allowedLateness = 0) {
    if (this.suspended) return
    // Leave time for an in-flight camera frame before deciding that evidence stopped.
    this.inference.advance(t - allowedLateness)
    this.dynamics.advance(t)
  }
}
