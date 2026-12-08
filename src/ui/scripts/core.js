/* ═════════════════════════ FDE 工作台核心 ═════════════════════════
   与底座共享数据，但不共享前端运行时：本文件提供套件上下文、接口封装、
   框架树工具与只读弹层；驾驶舱/访谈脚本在此之上工作。
   ═══════════════════════════════════════════════════════════════ */

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
const fmtTime = (ts) => { try { return new Date(ts).toLocaleString('zh-CN', { hour12: false }); } catch { return '—'; } };

/* 与流程画板一致的 op 口径 */
const FLOW_OPS = ['create', 'read', 'update', 'delete', 'approve'];
const FLOW_OP_LABELS = { create: '新增', read: '查看', update: '修改', delete: '删除', approve: '审批' };

/* 名词轴实体类型（可作为访谈对象）：与底座 shared-types 的 DOMAIN_KINDS 保持一致 */
const DOMAIN_KINDS = new Set(['AGGREGATE_ROOT', 'ENTITY', 'DATA_DICTIONARY', 'RULE', 'ACTOR', 'ROLE', 'REPORT']);

const state = {
  suites: [],
  currentSuiteId: null,
  suite: null,
  framework: null,
  frameworkId: null,
  frameworks: [],
  flatFw: [],
  coverage: null,
  interviews: [],
  unassignedInterviews: [],
  agent: null,
  selectedNode: null,
  drawer: null,
  loading: false,
};

/* 只读流程图清单（访谈证据板需要） */
const flow = { list: [] };

let toastTimer = null;
function toast(msg, type) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = msg;
  el.className = 'show' + (type ? ' ' + type : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ''; }, 2600);
}

async function api(path, opts) {
  const res = await fetch(path, opts);
  let json = null;
  try { json = await res.json(); } catch { /* 非 JSON 响应 */ }
  if (!res.ok || (json && json.success === false)) {
    throw new Error((json && (json.message || json.error)) || (res.status + ' ' + res.statusText));
  }
  return json ? json.data : null;
}

/* ─────────── 框架树工具 ─────────── */

function levelNumOfCode(code) {
  const m = String(code || '').match(/^(\d+(?:\.\d+)*)/);
  return m ? m[1].split('.').length : 0;
}

function flattenFramework(fw) {
  const out = [];
  const walk = (nodes, path) => {
    for (const n of nodes || []) {
      const item = { code: n.code, label: n.label, levelId: n.levelId, path: [...path, n] };
      out.push(item);
      if (n.children) walk(n.children, item.path);
    }
  };
  for (const d of fw?.domains || []) {
    out.push({ code: d.code, label: d.label, levelId: d.levelId || 'L1', path: [d] });
    if (d.children) walk(d.children, [d]);
  }
  return out;
}

function flowFindNode(code) {
  const flat = state.flatFw && state.flatFw.length ? state.flatFw : flattenFramework(state.framework);
  return flat.find(n => n.code === code) || null;
}

/* ─────────── 只读弹层 ─────────── */

function closeModal() {
  document.querySelectorAll('.fde-modal-mask').forEach(el => el.remove());
}

function openModal(title, bodyHtml) {
  closeModal();
  const mask = document.createElement('div');
  mask.className = 'fde-modal-mask';
  mask.innerHTML = `<div class="fde-modal"><h3>${esc(title)}</h3>${bodyHtml}<div class="foot"><button class="btn" data-close>关闭</button></div></div>`;
  mask.addEventListener('click', (e) => {
    if (e.target === mask || e.target.closest('[data-close]')) mask.remove();
  });
  document.body.appendChild(mask);
  return mask;
}

async function openFlowchart(id) {
  try {
    const data = await api('/api/flowcharts/' + encodeURIComponent(id));
    const nodes = (data.nodes || []).map(n => `<li><span class="mono">${esc(n.id)}</span> ${esc(n.name || n.label || '')}</li>`).join('');
    openModal('流程图预览（只读）', `
      <div class="kv">
        <span>名称</span><b>${esc(data.name || '—')}</b>
        <span>挂载编号</span><b>${esc(data.apqcCode || '—')}</b>
        <span>节点 / 连线</span><b>${(data.nodes || []).length} / ${(data.edges || []).length}</b>
      </div>
      <ul class="nodes">${nodes || '<li class="dim">无节点</li>'}</ul>
      <p class="dim">流程编辑由 DSH-Ontology 流程画板负责；此处仅作为访谈证据只读展示。</p>`);
  } catch (err) {
    toast('加载流程图失败：' + err.message, 'err');
  }
}

function openDrawer(entityId) {
  const ent = (state.suite?.entities || []).find(e => e.id === entityId);
  if (!ent) { toast('实体不存在', 'err'); return; }
  const rels = (state.suite.relations || []).filter(r => r.from === ent.id || r.to === ent.id);
  const props = Object.entries(ent.properties || {}).slice(0, 8)
    .map(([k, v]) => `<span>${esc(k)}</span><b>${esc(String(v))}</b>`).join('');
  openModal(ent.name, `
    <div class="kv">
      <span>编号</span><b class="mono">${esc(ent.rawId || ent.id)}</b>
      <span>类型</span><b>${esc(ent.kind)}</b>
      <span>领域</span><b>${esc(ent.domain || '—')}</b>
      <span>关系数</span><b>${rels.length}</b>
      ${props}
    </div>`);
}

function closeDrawer() { closeModal(); }

/* ─────────── 覆盖度（FDE 只读摘要） ─────────── */

function renderCoverage() {
  if (!state.coverage) return;
  const el = $('#ivProgress');
  const p = state.coverage.process;
  if (el && p) {
    el.textContent = `L3 覆盖 ${p.l3Covered}/${p.l3Total}（${pct(p.l3Covered, p.l3Total)}%）· 未挂载 ${p.gapList.length}`;
  }
}

/* ─────────── 流程图清单 ─────────── */

async function refreshFlowList() {
  try {
    flow.list = await api('/api/flowcharts') || [];
  } catch {
    flow.list = [];
  }
  return flow.list;
}

/* ─────────── 套件上下文 ─────────── */

async function loadSuites() {
  state.suites = await api('/api/suites') || [];
  const sel = $('#suiteSelect');
  if (sel) {
    sel.innerHTML = '<option value="">— 未选择套件 —</option>'
      + state.suites.map(s => `<option value="${esc(s.suiteId)}">${esc(s.project || s.domain || s.suiteId)}（${esc(s.suiteId)}）</option>`).join('');
    sel.value = state.currentSuiteId || '';
  }
  return state.suites;
}

async function selectSuite(suiteId) {
  if (!suiteId) { state.currentSuiteId = null; state.suite = null; state.coverage = null; return; }
  state.loading = true;
  try {
    const suite = await api('/api/suites/' + encodeURIComponent(suiteId));
    const fwId = suite?.meta?.frameworkId || 'apqc-process';
    const [coverage, framework] = await Promise.all([
      api('/api/coverage?suite=' + encodeURIComponent(suiteId) + '&framework=' + encodeURIComponent(fwId)),
      api('/api/frameworks/' + encodeURIComponent(fwId)),
    ]);
    state.currentSuiteId = suiteId;
    state.suite = suite;
    state.framework = framework;
    state.frameworkId = fwId;
    state.frameworks = (suite?.meta?.frameworks && suite.meta.frameworks.length) ? suite.meta.frameworks : [fwId];
    state.coverage = coverage;
    state.flatFw = flattenFramework(framework);
    if (typeof loadInterviewScope === 'function') await loadInterviewScope();
    const selEl = $('#suiteSelect');
    if (selEl) selEl.value = suiteId;
    renderCoverage();
    const cnt = $('#cntInterviews');
    if (cnt) cnt.textContent = String(state.interviews.length);
  } catch (err) {
    toast('加载套件失败：' + err.message, 'err');
  } finally {
    state.loading = false;
  }
}

/* ─────────── Tab 切换 ─────────── */

function switchTab(name) {
  document.querySelectorAll('nav.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + name));
  if (name === 'agent' && typeof renderAgentTab === 'function') renderAgentTab();
  if (name === 'interview' && typeof renderInterviewTab === 'function') renderInterviewTab();
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest('nav.tabs button[data-tab]');
  if (!btn || btn.disabled) return;
  switchTab(btn.dataset.tab);
});

document.addEventListener('change', (e) => {
  if (e.target.id === 'suiteSelect') {
    selectSuite(e.target.value);
  }
});

/* ─────────── 交付物导出 ─────────── */

const EXPORT_EXT = { minutes: 'md', crud: 'csv', gap: 'csv', domain: 'csv' };

async function downloadExport(kind) {
  if (!state.currentSuiteId) { toast('请先选择套件', 'err'); return; }
  try {
    const res = await fetch('/api/suites/' + encodeURIComponent(state.currentSuiteId) + '/export?kind=' + kind);
    if (!res.ok) {
      let msg = 'HTTP ' + res.status;
      try { msg = (await res.json()).message || msg; } catch { /* ignore */ }
      throw new Error(msg);
    }
    const blob = await res.blob();
    const name = state.currentSuiteId.replace(/[^\w.-]/g, '_') + '-' + kind + '.' + (EXPORT_EXT[kind] || 'txt');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast('已导出：' + name, 'ok');
  } catch (err) {
    toast('导出失败：' + err.message, 'err');
  }
}
