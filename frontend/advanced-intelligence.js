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
      <button type="button" data-ai-action="screen">▣ Request screen consent</button><button type="button" data-ai-action="camera">◉ Open phone camera</button><button type="button" data-ai-action="file">＋ Choose PDF/source</button><button type="button" data-ai-action="vision">▧ Analyze selected image</button>
    </div><input id="ev-vision-file" type="file" accept="image/jpeg,image/png,image/webp" hidden><div class="ai-plan"><label for="ev-vision-prompt">Image question</label><textarea id="ev-vision-prompt" rows="2" maxlength="1000" placeholder="Ask a question about an image you choose."></textarea><p class="ai-unavailable">The selected image and question are sent to your configured model provider only after you choose Analyze. EV does not save the image. Screen capture does not currently return an image for analysis.</p><p id="ev-vision-status" class="ai-unavailable" role="status" aria-live="polite"></p><div id="ev-vision-result" class="ai-vision-result" aria-live="polite"></div></div><div class="ai-plan"><label for="ai-plan-input">Plan preview (approval required)</label><textarea id="ai-plan-input" rows="2" placeholder="Describe a multi-step task; EV will only prepare a plan."></textarea><button type="button" data-ai-action="plan">Prepare safe plan</button></div><p class="ai-unavailable">Live voice services and an on-device language model are not bundled. Platform speech and connected model availability depend on your device and configuration.</p></div>`;
  const host = document.getElementById('tools-panel-host');
  if (host) host.appendChild(panel);
  const grid = panel.querySelector('#ai-status-grid');
  function render() {
    grid.replaceChildren(...Object.entries(status).map(([key, value]) => {
      const item = document.createElement('span');
      const label = document.createElement('b');
      const state = document.createElement('em');
      label.textContent = key.replace(/([A-Z])/g, ' $1');
      state.textContent = value === true ? 'ready' : String(value);
      state.classList.toggle('on', value === true);
      item.append(label, state);
      return item;
    }));
  }
  function send(action) { if (!native || !advanced) { status.execution = 'WebView only'; render(); return; } status.execution = action === 'camera' ? 'opening external camera' : 'awaiting consent'; render(); try { const target = action === 'camera' ? native : advanced; ({screen: advanced.requestScreenCapture, camera: native.openCamera, file: advanced.chooseSourceFile}[action] || (()=>{})).call(target); } catch { status.execution = 'unavailable'; render(); } }
  panel.addEventListener('click', async e => {
    const action=e.target.closest('[data-ai-action]')?.dataset.aiAction;
    if (!action) return;
    if (action==='plan') { status.execution='plan prepared — approval required'; render(); return; }
    if (action==='vision') { panel.querySelector('#ev-vision-file').click(); return; }
    send(action);
  });
  panel.querySelector('#ev-vision-file').addEventListener('change', event => {
    const file = event.target.files?.[0];
    if (!file) return;
    window.dispatchEvent(new CustomEvent('ev-vision-request', {
      detail: { file, prompt: panel.querySelector('#ev-vision-prompt').value.trim() || 'Describe the visible contents of this image.' },
    }));
    event.target.value = '';
  });
  window.addEventListener('ev-vision-result', event => {
    const detail = event.detail || {};
    panel.querySelector('#ev-vision-status').textContent = detail.message || '';
    panel.querySelector('#ev-vision-result').textContent = detail.text || '';
  });
  panel.querySelector('.ai-collapse').onclick = e => { const open=e.currentTarget.getAttribute('aria-expanded')==='true'; e.currentTarget.setAttribute('aria-expanded',String(!open)); panel.querySelector('.ai-panel-body').hidden=open; e.currentTarget.textContent=open?'+':'−'; };
  window.addEventListener('ev-native-capability', e => { Object.assign(status, typeof e.detail==='string' ? (()=>{try{return JSON.parse(e.detail)}catch{return {}}})() : (e.detail || {})); render(); });
  render();
})();
