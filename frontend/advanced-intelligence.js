/* EV Advanced Intelligence — provider-neutral client boundary.
 * No secrets, autonomous actions, or permission grants live in this file.
 */
(() => {
  const native = window.EVNative;
  const advanced = window.EVAdvanced;
  const status = { microphone: false, screenCapture: false, execution: 'idle' };
  const panel = document.createElement('section');
  panel.className = 'advanced-intelligence-panel';
  panel.setAttribute('aria-label', 'EV Advanced Intelligence');
  panel.innerHTML = `<div class="ai-panel-head"><div><span class="eyebrow">EV ADVANCED</span><strong>Local intelligence controls</strong><small>Consent-first · no background capture · no secrets in the app</small></div><button type="button" class="ai-collapse" aria-expanded="true">−</button></div>
    <div class="ai-panel-body"><div class="ai-status-grid" id="ai-status-grid"></div><div class="ai-actions">
      <button type="button" data-ai-action="screen">▣ Grant screen consent</button><button type="button" data-ai-action="stop_screen">■ Stop screen capture</button><button type="button" data-ai-action="camera">◉ Open phone camera</button><button type="button" data-ai-action="file">＋ Choose PDF/source/image</button>
    </div><div class="ai-plan"><label for="ai-plan-input">Plan preview (approval required)</label><textarea id="ai-plan-input" rows="2" placeholder="Describe a multi-step task; EV will only prepare a plan."></textarea><button type="button" data-ai-action="plan">Prepare safe plan</button></div><p class="ai-unavailable">Screen understanding, voice control, and Accessibility actions activate only after explicit Android user consent.</p></div>`;
  const host = document.getElementById('tools-panel-host');
  if (host) host.appendChild(panel);
  const grid = panel.querySelector('#ai-status-grid');
  function syncNativeStatus() {
    try {
      if (native?.permissionStatus) {
        const parsed = JSON.parse(native.permissionStatus());
        if (typeof parsed.microphone === 'boolean') status.microphone = parsed.microphone;
        if (typeof parsed.screenCapture === 'boolean') status.screenCapture = parsed.screenCapture;
      }
    } catch { /* ignore */ }
  }
  function render() {
    syncNativeStatus();
    grid.innerHTML = Object.entries(status).map(([k, v]) => `<span><b>${k.replace(/([A-Z])/g, ' $1')}</b><em class="${v === true ? 'on' : ''}">${v === true ? 'ready' : v}</em></span>`).join('');
  }
  function send(action) {
    if (!native || !advanced) { status.execution = 'WebView only'; render(); return; }
    status.execution = action === 'camera' ? 'opening external camera' : action === 'stop_screen' ? 'stopping capture' : 'awaiting consent';
    render();
    try {
      if (action === 'screen') advanced.requestScreenCapture();
      else if (action === 'stop_screen') (advanced.stopScreenCapture || native.stopScreenCapture)?.();
      else if (action === 'camera') native.openCamera();
      else if (action === 'file') advanced.chooseSourceFile();
    } catch {
      status.execution = 'unavailable';
      render();
    }
  }
  panel.addEventListener('click', (e) => {
    const action = e.target.closest('[data-ai-action]')?.dataset.aiAction;
    if (!action) return;
    if (action === 'plan') {
      const txt = panel.querySelector('#ai-plan-input')?.value?.trim();
      if (txt) {
        const msg = document.getElementById('msg');
        if (msg) { msg.value = txt; msg.focus(); }
      }
      status.execution = 'drafted into composer';
      render();
      return;
    }
    send(action);
  });
  panel.querySelector('.ai-collapse').onclick = (e) => {
    const open = e.currentTarget.getAttribute('aria-expanded') === 'true';
    e.currentTarget.setAttribute('aria-expanded', String(!open));
    panel.querySelector('.ai-panel-body').hidden = open;
    e.currentTarget.textContent = open ? '+' : '−';
  };
  window.addEventListener('ev-native-capability', (e) => {
    Object.assign(status, typeof e.detail === 'string' ? (() => { try { return JSON.parse(e.detail); } catch { return {}; } })() : (e.detail || {}));
    render();
  });
  render();
})();
