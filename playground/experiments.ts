import type {IconName} from './icons'
export interface Experiment {name:string;title:string;icon:IconName;description:string;hint:string;api:string}
export const experiments:Experiment[]=[
 {name:'Surface',title:'Responsive surface',icon:'surface',description:'A continuous field of emphasis, shaped by attention.',hint:'Move across the surface to shift its relief.',api:`<AttentionRegion name="surface">
  <Relief style={{ filter: 'brightness(calc(1 + var(--attention) * .25))' }} />
</AttentionRegion>`},
 {name:'Group',title:'Attention group',icon:'group',description:'Several members can hold attention at once. Give them a shared budget or let each respond independently.',hint:'Move between the cells, then switch the group policy.',api:`const total = members.reduce((sum, r) => sum + r.strength, 0)
const weight = groupStrength(member.strength, total, competitive)`},
 {name:'Dwell',title:'Dwell preview',icon:'dwell',description:'Sustained attention develops a reversible preview. Pinning it takes a deliberate action.',hint:'Rest on the plate to develop it. Click or press Enter to pin.',api:`useAttentionRegion(ref, 'plate', state => {
  preview.current.style.opacity = String(Math.min(1, state.dwell / 900))
})
// Pin with an ordinary button click or keyboard activation.`},
 {name:'Disclosure',title:'Peripheral disclosure',icon:'periphery',description:'An annotation comes into view as attention approaches its subject. Its space stays reserved.',hint:'Approach a specimen, or select it to hold its annotation open.',api:`useAttentionRegion(ref, 'specimen', state => {
  const detail = Math.min(1, state.peripheral * 2 + state.immediate)
  label.current.style.opacity = String(detail)
})`},
 {name:'Relationship',title:'Attention relationship',icon:'relation',description:'Repeated visits between two sites bring their connection into focus.',hint:'Alternate left, right, left, right. Pause at each site.',api:`useAttentionRegion(ref, 'east', state => {
  link.current.classList.toggle('visible', state.related)
})`},
 {name:'Layout',title:'Weighted layout',icon:'layout',description:'Three fixed anchors allocate room to the detail inside each column.',hint:'Sweep across the columns. Their internal proportions respond.',api:`<AttentionRegion name="column">
  <div style={{ height: 'calc(32% + 36% * var(--attention))' }} />
</AttentionRegion>`}
]
