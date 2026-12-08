import type { Context } from '@deepseek-ai/cordis'
import { startServer, setDshCtx } from './server.js'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { appendFileSync } from 'node:fs'

const LOG_FILE = join(homedir(), '.dsh', 'dsh-ontology-fde.log')

function debugLog(...parts: unknown[]): void {
  const msg = parts.map(p => typeof p === 'string' ? p : String(p)).join(' ')
  try { appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${msg}\n`) } catch { console.log(msg) }
}

export const name = 'dsh-ontology-fde'
/** 依赖底座服务：dshOntology 就绪后本插件才会 apply */
export const inject: string[] = ['dshOntology']

export async function apply(ctx: Context) {
  setDshCtx(ctx as unknown as Record<string, unknown>)
  const svc = (ctx as unknown as { dshOntology?: { apiVersion?: number } }).dshOntology
  debugLog('dshOntology service:', svc ? `apiVersion=${svc.apiVersion}` : 'missing')

  try {
    const { url } = await startServer()
    debugLog(`FDE UI server started: ${url}`)
  } catch (err) {
    debugLog('ERROR starting UI server:', err)
  }
}
