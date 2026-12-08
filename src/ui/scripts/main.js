/* ═════════════════════════ FDE 工作台初始化 ═════════════════════════ */
(async function init() {
  try {
    await loadSuites();
    await refreshFlowList();
    if (state.suites.length > 0) {
      await selectSuite(state.suites[0].suiteId);
    } else {
      // 无套件：访谈仍可写入「未分配桶」，进场先记录、建套件后认领
      if (typeof loadInterviewScope === 'function') await loadInterviewScope();
    }
    switchTab('agent');
  } catch (err) {
    toast('初始化失败：' + err.message, 'err');
    const sel = $('#suiteSelect');
    if (sel) sel.innerHTML = '<option value="">— 加载失败 —</option>';
  }
})();
