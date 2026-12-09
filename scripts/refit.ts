import { readFile } from 'node:fs/promises'
import { isSession } from '../attention/calibration/session.ts'
import { fitSession } from '../attention/calibration/fit.ts'

const path = process.argv[2]
if (!path) throw new Error('Pass the path to a Fieldwork calibration recording.')
const session = JSON.parse(await readFile(path, 'utf8'))
if (!isSession(session)) throw new Error('Invalid Fieldwork V1 calibration recording.')
console.log(JSON.stringify(fitSession(session), null, 2))
