import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  createPluginServer,
  sendJson,
  readJsonBody,
  listImportedSuites,
  loadSuite,
  loadSuiteWithDerived,
  listInterviews,
  saveInterview,
  deleteInterview,
  buildFlowDraftFromInterviews,
  deriveFlowRelations,
  deriveInterviewRelations,
  computeCrudMatrix,
  computeCoverage,
  computeProcessCoverage,
  listFlowcharts,
  listFlowchartsForSuite,
  getFlowchart,
  listFrameworks,
  exportPackage,
  buildExport,
  type RouteDef,
} from 'dsh-ontology/engine'
import { AGENT_ROUTES } from './agent/routes.js'

const __dirname = dirname(fileURLToPath(import.meta.url))

type Query = Record<string, string>
type Params = Record<string, string>

const ok = (res: ServerResponse, data: unknown): void => sendJson(res, 200, { success: true, data })

// ─────────────── 套件（只读） ───────────────

async function apiListSuites(_req: IncomingMessage, res: ServerResponse, _p: Params, query: Query): Promise<void> {
  ok(res, await listImportedSuites(query.appId || undefined))
}

async function apiGetSuite(_req: IncomingMessage, res: ServerResponse, params: Params): Promise<void> {
  const suite = await loadSuite(params.p1)
  if (!suite) { sendJson(res, 404, { success: false, message: `suite ${params.p1} not found` }); return }
  ok(res, suite)
}

async function apiGetGraph(_req: IncomingMessage, res: ServerResponse, params: Params): Promise<void> {
  const suite = await loadSuiteWithDerived(params.p1)
  if (!suite) { sendJson(res, 404, { success: false, message: `suite ${params.p1} not found` }); return }
  ok(res, { entities: suite.entities, relations: suite.relations, derivedRelations: suite.derivedRelations })
}

// ─────────────── 访谈清单 ───────────────

async function apiListInterviews(_req: IncomingMessage, res: ServerResponse, params: Params): Promise<void> {
  ok(res, await listInterviews(params.p1))
}

async function apiSaveInterview(req: IncomingMessage, res: ServerResponse, params: Params): Promise<void> {
  const body = await readJsonBody(req) as {
    id?: string; apqcCode?: string; note?: string
    answers?: { hasRole?: unknown; hasObject?: unknown; hasRule?: unknown; hasBehavior?: unknown }
  }
  if (!body || typeof body.apqcCode !== 'string' || !body.apqcCode.trim()) {
    sendJson(res, 400, { success: false, message: 'apqcCode required' }); return
  }
  const answers: Record<string, unknown> = {}
  for (const key of ['hasRole', 'hasObject', 'hasRule', 'hasBehavior'] as const) {
    const a = body.answers?.[key]
    if (a && typeof a === 'object') {
      answers[key] = {
        value: Boolean((a as Record<string, unknown>).value),
        roleRef: (a as any).roleRef,
        entityId: (a as any).entityId,
        entityName: (a as any).entityName,
        op: (a as any).op,
        ruleRef: (a as any).ruleRef,
        behaviorRef: (a as any).behaviorRef,
        note: (a as any).note,
      } as never
    }
  }
  const saved = await saveInterview(params.p1, {
    id: typeof body.id === 'string' && body.id ? body.id : undefined,
    apqcCode: body.apqcCode.trim(),
    answers: answers as never,
    note: typeof body.note === 'string' ? body.note : undefined,
  })
  ok(res, saved)
}

async function apiDeleteInterview(_req: IncomingMessage, res: ServerResponse, params: Params): Promise<void> {
  const done = await deleteInterview(params.p1, params.p2)
  if (!done) { sendJson(res, 404, { success: false, message: 'interview not found' }); return }
  ok(res, { deleted: params.p2 })
}

async function apiFlowDraft(req: IncomingMessage, res: ServerResponse, params: Params): Promise<void> {
  let body: { interviewIds?: unknown } = {}
  try { body = await readJsonBody(req) as typeof body } catch { /* ignore */ }
  const interviewIds = Array.isArray(body?.interviewIds)
    ? body.interviewIds.filter((x): x is string => typeof x === 'string')
    : undefined
  const suite = await loadSuite(params.p1)
  if (!suite) { sendJson(res, 404, { success: false, message: `suite ${params.p1} not found` }); return }
  const fwId = suite.meta.frameworkId ?? 'apqc-process'
  const result = await buildFlowDraftFromInterviews(params.p1, fwId, interviewIds)
  if (!result) { sendJson(res, 404, { success: false, message: 'flow draft failed' }); return }
  if (!result.draft) {
    sendJson(res, 400, { success: false, message: '没有可生成草稿的访谈记录' })
    return
  }
  ok(res, result)
}

// ─────────────── 派生关系 / CRUD / 覆盖度 ───────────────

async function apiDerivedRelations(_req: IncomingMessage, res: ServerResponse, params: Params): Promise<void> {
  const suite = await loadSuite(params.p1)
  if (!suite) { sendJson(res, 404, { success: false, message: `suite ${params.p1} not found` }); return }
  const [flows, interviews] = await Promise.all([
    listFlowchartsForSuite(params.p1),
    listInterviews(params.p1),
  ])
  ok(res, {
    relations: [...deriveFlowRelations(suite, flows), ...deriveInterviewRelations(suite, interviews)],
    flowCount: flows.length,
    interviewCount: interviews.length,
  })
}

async function apiCrudMatrix(_req: IncomingMessage, res: ServerResponse, params: Params): Promise<void> {
  const suite = await loadSuite(params.p1)
  if (!suite) { sendJson(res, 404, { success: false, message: `suite ${params.p1} not found` }); return }
  const [flows, interviews] = await Promise.all([
    listFlowchartsForSuite(params.p1),
    listInterviews(params.p1),
  ])
  ok(res, computeCrudMatrix(suite, flows, interviews))
}

async function apiCoverage(_req: IncomingMessage, res: ServerResponse, _p: Params, query: Query): Promise<void> {
  const suiteId = query.suite
  if (!suiteId) { sendJson(res, 400, { success: false, message: 'suite query param required' }); return }
  const suite = await loadSuite(suiteId)
  if (!suite) { sendJson(res, 404, { success: false, message: `suite ${suiteId} not found` }); return }
  const fw = query.framework ?? suite.meta.frameworkId ?? 'apqc-process'
  const [flows, interviews] = await Promise.all([
    listFlowchartsForSuite(suiteId),
    listInterviews(suiteId),
  ])
  const data = computeCoverage(suite, fw)
  data.process = computeProcessCoverage(suite, flows, fw, interviews)
  ok(res, data)
}

// ─────────────── 流程画板（只读） ───────────────

async function apiListFlowcharts(_req: IncomingMessage, res: ServerResponse): Promise<void> {
  ok(res, await listFlowcharts())
}

async function apiGetFlowchart(_req: IncomingMessage, res: ServerResponse, params: Params): Promise<void> {
  const data = await getFlowchart(params.p1)
  if (!data) { sendJson(res, 404, { success: false, message: `flowchart ${params.p1} not found` }); return }
  ok(res, data)
}

// ─────────────── 框架 ───────────────

async function apiListFrameworks(_req: IncomingMessage, res: ServerResponse, _p: Params, query: Query): Promise<void> {
  const all = await listFrameworks()
  if (query.light === '1') {
    ok(res, all.map(f => ({
      frameworkId: f.frameworkId, name: f.name, source: f.source,
      version: f.version, description: f.description,
    })))
    return
  }
  ok(res, all)
}

async function apiGetFramework(_req: IncomingMessage, res: ServerResponse, params: Params): Promise<void> {
  const all = await listFrameworks()
  const fw = all.find(f => f.frameworkId === params.p1)
  if (!fw) { sendJson(res, 404, { success: false, message: `framework ${params.p1} not found` }); return }
  ok(res, fw)
}

// ─────────────── 交付物导出 ───────────────

async function apiExportPackage(_req: IncomingMessage, res: ServerResponse, params: Params): Promise<void> {
  const payload = await exportPackage(params.p1)
  if (!payload) { sendJson(res, 404, { success: false, message: `suite ${params.p1} not found` }); return }
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': `attachment; filename="${payload.filename}"`,
  })
  res.end(payload.content)
}

async function apiExportSuite(_req: IncomingMessage, res: ServerResponse, params: Params, query: Query): Promise<void> {
  const kind = query.kind ?? ''
  if (!(['minutes', 'crud', 'gap', 'domain'] as const).includes(kind as never)) {
    sendJson(res, 400, { success: false, message: `invalid kind: ${kind}（可选 minutes|crud|gap|domain）` }); return
  }
  const suite = await loadSuite(params.p1)
  if (!suite) { sendJson(res, 404, { success: false, message: `suite ${params.p1} not found` }); return }
  const payload = await buildExport(params.p1, kind as never, suite.meta.frameworkId ?? 'apqc-process')
  if (!payload) { sendJson(res, 404, { success: false, message: 'export failed' }); return }
  res.writeHead(200, {
    'Content-Type': payload.mime,
    'Content-Disposition': `attachment; filename="${payload.filename}"`,
  })
  res.end(payload.content)
}

// ─────────────── 路由表 ───────────────

const routes: RouteDef[] = [
  { method: 'GET', pattern: /^\/api\/suites$/, handler: apiListSuites },
  { method: 'GET', pattern: /^\/api\/suites\/([^/]+)$/, handler: apiGetSuite },
  { method: 'GET', pattern: /^\/api\/suites\/([^/]+)\/graph$/, handler: apiGetGraph },
  { method: 'GET', pattern: /^\/api\/suites\/([^/]+)\/interviews$/, handler: apiListInterviews },
  { method: 'POST', pattern: /^\/api\/suites\/([^/]+)\/interviews$/, handler: apiSaveInterview },
  { method: 'DELETE', pattern: /^\/api\/suites\/([^/]+)\/interviews\/([^/]+)$/, handler: apiDeleteInterview },
  { method: 'POST', pattern: /^\/api\/suites\/([^/]+)\/flow-draft$/, handler: apiFlowDraft },
  { method: 'GET', pattern: /^\/api\/suites\/([^/]+)\/derived-relations$/, handler: apiDerivedRelations },
  { method: 'GET', pattern: /^\/api\/suites\/([^/]+)\/crud-matrix$/, handler: apiCrudMatrix },
  { method: 'GET', pattern: /^\/api\/suites\/([^/]+)\/package$/, handler: apiExportPackage },
  { method: 'GET', pattern: /^\/api\/suites\/([^/]+)\/export$/, handler: apiExportSuite },
  { method: 'GET', pattern: /^\/api\/coverage$/, handler: apiCoverage },
  { method: 'GET', pattern: /^\/api\/flowcharts$/, handler: apiListFlowcharts },
  { method: 'GET', pattern: /^\/api\/flowcharts\/([^/]+)$/, handler: apiGetFlowchart },
  { method: 'GET', pattern: /^\/api\/frameworks$/, handler: apiListFrameworks },
  { method: 'GET', pattern: /^\/api\/frameworks\/([^/]+)$/, handler: apiGetFramework },
  ...AGENT_ROUTES,
]

let dshCtx: Record<string, unknown> | null = null
export function setDshCtx(ctx: Record<string, unknown>): void { dshCtx = ctx }
export function getDshCtx(): Record<string, unknown> | null { return dshCtx }

export function startServer(port = 17340): Promise<{ url: string; close: () => Promise<void> }> {
  return createPluginServer({
    id: 'dsh-ontology-fde',
    port,
    htmlPath: resolve(__dirname, 'ui.html'),
    routes,
  })
}
