import type { Context } from '@deepseek-ai/cordis'

/**
 * FDE 浏览器半边：在侧边栏挂一个「FDE 交付」入口，点开后在主对话区
 * 内嵌本插件自己的服务（默认 17340，端口被占用时顺延）。
 */

const PLUGIN_ID = 'dsh-ontology-fde'
const PANEL_ID = 'dsh-ontology-fde'
const PANEL_LABEL = 'FDE 交付'
const ACTIVE_ATTR = 'data-dsh-fde-active'
const ACTIVATE_EVENT = 'dsh-panel-activate'
const BASE_PORT = 17340
const PORT_TRIES = 10

const STYLES = `
[data-dsh-fde-entry] {
  display: flex !important; align-items: center !important; gap: 8px !important;
  width: calc(100% - 8px) !important; margin: 2px 4px !important; padding: 6px 10px !important;
  border: none !important; border-radius: 8px !important; background: transparent !important;
  color: var(--dsw-text-secondary, inherit) !important; font: inherit !important;
  font-size: 13px !important; text-align: left !important; cursor: pointer !important;
}
[data-dsh-fde-entry]:hover { background: var(--dsw-hover, rgba(128,128,128,.12)) !important; color: var(--dsw-text-primary, inherit) !important; }
[data-dsh-fde-entry][data-active="true"] { background: var(--dsw-active, rgba(128,128,128,.18)) !important; font-weight: 500 !important; }
[data-dsh-fde-entry] svg { flex: none !important; display: block !important; }
[data-dsh-fde-entry] .fde-label { white-space: nowrap !important; overflow: hidden !important; }
[data-sidebar-collapsed] [data-dsh-fde-entry], [class*="_collapsed"] [data-dsh-fde-entry] {
  width: 36px !important; height: 36px !important; justify-content: center !important; padding: 0 !important; margin: 0 0 12px !important;
}
[data-sidebar-collapsed] [data-dsh-fde-entry] .fde-label, [class*="_collapsed"] [data-dsh-fde-entry] .fde-label { display: none !important; }
[data-dsh-fde-view] { display: none; }
html[data-dsh-fde-active] [data-dsh-fde-view] { display: flex; flex-direction: column; height: 100%; overflow: hidden; }
html[data-dsh-fde-active] [data-pane="conversation"] > *:not([data-dsh-fde-view]),
html[data-dsh-fde-active] [class*="centerCol"] > *:not([data-dsh-fde-view]),
html[data-dsh-fde-active] .dshDesktopConversationSurface > *:not([data-dsh-fde-view]) { display: none !important; }
`

interface SlotsFace {
  inject(key: string, cb: () => unknown): () => void
  register(options: Record<string, unknown>, component: (props: never) => unknown): () => void
  spec(key: string): unknown
}

function getSlots(ctx: Record<string, unknown>): SlotsFace | undefined {
  const slots = (ctx['slots'] ?? (typeof (ctx as { get?: unknown }).get === 'function' ? (ctx as { get: (n: string) => unknown }).get('slots') : undefined)) as SlotsFace | undefined
  if (!slots || typeof slots.register !== 'function' || typeof slots.inject !== 'function' || typeof slots.spec !== 'function') return undefined
  try {
    if (slots.spec('main') === undefined || slots.spec('sidebar.panellist') === undefined) return undefined
  } catch { return undefined }
  return slots
}

function getReact(): { createElement: (...a: unknown[]) => unknown } | undefined {
  const w = window as unknown as Record<string, unknown>
  const R = (w.__dshReact ?? w.React ?? w.__REACT__) as { createElement?: (...a: unknown[]) => unknown } | undefined
  return R && typeof R.createElement === 'function' ? (R as never) : undefined
}

async function discoverServer(): Promise<string> {
  for (let port = BASE_PORT; port < BASE_PORT + PORT_TRIES; port++) {
    const url = `http://127.0.0.1:${port}`
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 1200)
      const res = await fetch(`${url}/api/identity`, { signal: ctrl.signal })
      clearTimeout(timer)
      if (!res.ok) continue
      const json = await res.json() as { data?: { name?: string } }
      if (json?.data?.name === PLUGIN_ID) return url
    } catch { /* 尝试下一个端口 */ }
  }
  return ''
}

let baseUrl = ''
let panelEl: HTMLDivElement | undefined
let iframeEl: HTMLIFrameElement | undefined
let open = false

function applyTheme(iframe: HTMLIFrameElement): void {
  try {
    const doc = iframe.contentDocument
    if (!doc) return
    const style = doc.createElement('style')
    style.textContent = ':root { color-scheme: light dark; }'
    doc.documentElement.prepend(style)
  } catch { /* cross-origin */ }
}

function centerColumn(): HTMLElement | undefined {
  return document.querySelector<HTMLElement>('[data-pane="conversation"], [class*="centerCol"], .dshDesktopConversationSurface') ?? undefined
}

function ensurePanel(): void {
  if (panelEl?.isConnected) return
  const column = centerColumn()
  if (!column) return
  if (panelEl) { panelEl.remove(); panelEl = undefined; iframeEl = undefined }

  panelEl = document.createElement('div')
  panelEl.setAttribute('data-dsh-fde-view', '')
  panelEl.style.cssText = 'display:flex;flex-direction:column;height:100%;overflow:hidden;flex:1'

  iframeEl = document.createElement('iframe')
  iframeEl.style.cssText = 'width:100%;height:100%;border:0;display:block;flex:1'
  iframeEl.title = PANEL_LABEL
  if (baseUrl) iframeEl.src = baseUrl
  iframeEl.addEventListener('load', () => { if (iframeEl) applyTheme(iframeEl) })

  panelEl.appendChild(iframeEl)
  column.appendChild(panelEl)
}

function closePanel(): void {
  document.documentElement.removeAttribute(ACTIVE_ATTR)
  open = false
  document.dispatchEvent(new CustomEvent(ACTIVATE_EVENT, { detail: '' }))
}

function openPanel(): void {
  ensurePanel()
  document.documentElement.setAttribute(ACTIVE_ATTR, '')
  open = true
  if (iframeEl && baseUrl && iframeEl.src !== baseUrl) iframeEl.src = baseUrl
  document.dispatchEvent(new CustomEvent(ACTIVATE_EVENT, { detail: PLUGIN_ID }))
}

function iconSvg(): string {
  return '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="4" r="2"/><path d="M3 13c0-2.2 2.2-4 5-4s5 1.8 5 4"/><path d="M12.5 6.5l1.5 1.5-3 3-2-.5.5-2z"/></svg>'
}

function createEntry(): HTMLButtonElement {
  const entry = document.createElement('button')
  entry.type = 'button'
  entry.setAttribute('data-dsh-fde-entry', '')
  entry.innerHTML = `<span>${iconSvg()}</span><span class="fde-label">${PANEL_LABEL}</span>`
  entry.title = PANEL_LABEL
  entry.addEventListener('click', () => {
    if (open) { closePanel(); delete entry.dataset.active }
    else { openPanel(); entry.dataset.active = 'true' }
  })
  return entry
}

function findSidebarColumn(): HTMLElement | undefined {
  const selectors = ['[data-pane="sidebar"]', '[class*="sidebarCol"]', '[class*="SidebarCol"]', '[class*="sideBar"]']
  for (const sel of selectors) {
    const el = document.querySelector<HTMLElement>(sel)
    if (el) return el
  }
  return undefined
}

function mountLegacy(): () => void {
  const entry = createEntry()
  let placed = false

  const findColumn = (): HTMLElement | undefined => {
    const selectors = [
      '[data-pane="sidebar"] [class*="sidebarCol"] .dshDesktopUpstreamSidebar .dshDesktopSidebarSurface',
      '[data-pane="sidebar"]', '[class*="sidebarCol"]', '[class*="SidebarCol"]',
      '[class*="sideBar"]', '[class*="SideBar"]', '[class*="leftCol"]',
    ]
    for (const sel of selectors) {
      const el = document.querySelector<HTMLElement>(sel)
      if (el) return el
    }
    return undefined
  }

  const place = (): void => {
    if (document.body.contains(entry)) { placed = true; return }
    const column = findColumn()
    if (!column) return
    const row = column.querySelector('[class*="logoRow"], [class*="headerRow"], [class*="topRow"], [class*="actionBar"]')
    const root = row?.parentElement ?? column.firstElementChild ?? column
    if (!root) return
    const anchor = root.querySelector('button, [data-dsh-plugin]')
    if (anchor?.nextElementSibling) root.insertBefore(entry, anchor.nextElementSibling)
    else root.appendChild(entry)
    placed = true
  }

  place()
  const observer = new MutationObserver(() => { if (!placed || !document.body.contains(entry)) place() })
  observer.observe(document.body, { childList: true, subtree: true })
  // 兜底：即使没有 DOM 变化，定时重试（和底座一致）
  const retry = setInterval(() => { if (!placed || !document.body.contains(entry)) place() }, 2000)
  return () => { clearInterval(retry); observer.disconnect(); entry.remove() }
}

function mountOfficial(slots: SlotsFace): (() => void) | undefined {
  const React = getReact()
  if (!React) return undefined
  const disposers: Array<() => void> = []
  try {
    disposers.push(slots.inject('main', () => slots.register(
      { name: 'main', key: PANEL_ID },
      () => React.createElement('div', { 'data-dsh-fde-view': '', style: { display: 'flex', flexDirection: 'column', height: '100%' } },
        React.createElement('iframe', { src: baseUrl, style: { width: '100%', height: '100%', border: 0, flex: 1 }, title: PANEL_LABEL })),
    )))
    disposers.push(slots.inject('sidebar.panellist', () => slots.register(
      { name: 'sidebar.panellist', id: PANEL_ID, order: 30, label: () => PANEL_LABEL },
      () => React.createElement('span', { dangerouslySetInnerHTML: { __html: iconSvg() } }),
    )))
  } catch {
    for (const d of disposers.splice(0)) d()
    return undefined
  }
  return () => { for (const d of disposers.splice(0)) d() }
}

let mounted = false

const PROBE_ROUNDS = 3
const PROBE_INTERVAL_MS = 350

export function apply(ctx: Context): void {
  if (typeof document === 'undefined' || mounted) return
  mounted = true

  void (async () => {
    baseUrl = await discoverServer()
    if (!baseUrl) console.warn('[dsh-ontology-fde] 未发现插件服务，面板暂不可用')

    const style = document.createElement('style')
    style.id = 'dsh-ontology-fde-styles'
    style.textContent = STYLES
    document.head.appendChild(style)

    const ctxRec = ctx as unknown as Record<string, unknown>

    // 先挂载 legacy 条目作为兜底
    let legacyDisposer: (() => void) | undefined = mountLegacy()

    // 尝试官方路径注册 + 后续轮次升级探测（和底座 mountPanelCompat 对齐）
    let officialDisposer: (() => void) | undefined
    let officialActive = false
    const slots = getSlots(ctxRec)

    const tryOfficial = (): boolean => {
      if (!slots) return false
      const d = mountOfficial(slots)
      if (!d) return false
      officialDisposer = d
      officialActive = true
      if (legacyDisposer) { legacyDisposer(); legacyDisposer = undefined }
      console.info('[dsh-ontology-fde] → legacy removed (official path active)')
      return true
    }

    if (tryOfficial()) console.info('[dsh-ontology-fde] → using OFFICIAL path')
    else console.info('[dsh-ontology-fde] → using LEGACY path (probing official...)')

    let round = 0
    const probe = setInterval(() => {
      if (officialActive) { clearInterval(probe); return }
      round++
      if (tryOfficial()) { clearInterval(probe); return }
      if (round >= PROBE_ROUNDS) clearInterval(probe)
    }, PROBE_INTERVAL_MS)

    const onOther = (event: Event): void => {
      const detail = (event as CustomEvent).detail
      if (detail === PLUGIN_ID || detail === '') return
      if (open) closePanel()
    }
    document.addEventListener(ACTIVATE_EVENT, onOther)

    const cleanup = (): void => {
      clearInterval(probe)
      officialDisposer?.()
      legacyDisposer?.()
      document.removeEventListener(ACTIVATE_EVENT, onOther)
      document.documentElement.removeAttribute(ACTIVE_ATTR)
      mounted = false
    }
    const on = (ctx as unknown as { on?: (e: string, fn: () => void) => void }).on
    if (typeof on === 'function') on('dispose', cleanup)
  })().catch(err => {
    console.error('[dsh-ontology-fde] init failed:', err)
    mounted = false
  })
}
