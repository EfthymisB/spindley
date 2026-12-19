// simple-peer uses Node stream helpers in the browser.
import process from 'process'
import { Buffer } from 'buffer'

globalThis.process ??= process
globalThis.Buffer ??= Buffer
