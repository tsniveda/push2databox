/**
 * content.js
 * ----------
 * Injected into every page the user visits.
 * Listens for SHOW_CONFIRMATION messages from background.js and
 * renders a floating confirmation overlay directly on the page.
 *
 * Why a content script instead of a popup window?
 * - Feels native — the overlay appears right where the user is
 * - No context switching to a separate window
 * - Dismissable with Escape key or clicking outside
 *
 * The overlay is built and destroyed dynamically — nothing is
 * added to the page until a context menu push is triggered.
 *
 * Note: This script cannot import other extension JS files.
 * All logic (API calls, storage reads) must be done via
 * chrome.storage directly (available in content scripts).
 */

// ── Message listener ──────────────────────────────────────

/**
 * Listens for messages from background.js.
 * When SHOW_CONFIRMATION is received, builds and injects the overlay.
 */
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'SHOW_CONFIRMATION') {
    showOverlay(msg).catch(e => console.error('Push2Databox overlay error:', e));
  }
});

// ── Overlay builder ───────────────────────────────────────

/**
 * Builds and injects the confirmation overlay into the current page.
 * If an overlay already exists (e.g. double right-click), removes it first.
 *
 * Fetches the dataset's known fields from local storage so the user
 * can fill in all fields alongside the highlighted value — not just
 * the one defined in the template.
 *
 * @param {object} data - All template and selection data from background.js
 */
async function showOverlay(data) {
  removeOverlay();

  // Load known fields for this dataset from local storage
  const { datasetRegistry } = await chrome.storage.local.get(['datasetRegistry']);
  const registry    = datasetRegistry || [];
  const entry       = registry.find(d => d.id === data.datasetId);
  const knownFields = entry?.knownFields || [];
  console.log('Push2Databox: knownFields for dataset', data.datasetId, '→', knownFields);

  // Format timestamp for datetime-local input (YYYY-MM-DDTHH:MM)
  const now   = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString().slice(0, 16);

  // ── Backdrop ──
  const backdrop = document.createElement('div');
  backdrop.id = 'p2d-backdrop';
  backdrop.addEventListener('click', e => {
    if (e.target === backdrop) removeOverlay();
  });

  // ── Build additional fields HTML ──
  // For each known field that isn't the template's primary field,
  // render an optional input. These are left blank by default and
  // only included in the record if the user fills them in.
  const otherFields = knownFields.filter(f => f !== data.fieldName);
  const otherFieldsHtml = otherFields.length ? `
    <div class="p2d-section-title">Other Fields <span class="p2d-hint">Leave blank to skip</span></div>
    ${otherFields.map(f => `
      <label class="p2d-field-label">${escHtml(f)}</label>
      <input class="p2d-input p2d-extra-field" type="text"
             data-field="${escHtml(f)}" placeholder="Optional">
    `).join('')}
  ` : '';

  // ── Card ──
  const card = document.createElement('div');
  card.id = 'p2d-card';
  card.innerHTML = `
    <div class="p2d-header">
      <span class="p2d-title">📊 Push to Databox</span>
      <button class="p2d-close" id="p2d-close">✕</button>
    </div>
    <div class="p2d-meta">
      <div class="p2d-meta-row">
        <span class="p2d-label">Template</span>
        <span class="p2d-value">${escHtml(data.templateName)}</span>
      </div>
      <div class="p2d-meta-row">
        <span class="p2d-label">Dataset</span>
        <span class="p2d-value">${escHtml(data.datasetName)}</span>
      </div>
    </div>
    <div class="p2d-fields">

      <div class="p2d-section-title">Template Field</div>

      <label class="p2d-field-label">Field Name</label>
      <input class="p2d-input" id="p2d-field" type="text"
             value="${escHtml(data.fieldName)}" placeholder="e.g. competitor_price">

      <label class="p2d-field-label">
        Value
        <span class="p2d-hint">Edit to clean up e.g. remove $ or /mo</span>
      </label>
      <input class="p2d-input" id="p2d-value" type="text"
             value="${escHtml(data.value)}" placeholder="e.g. 49">

      ${otherFieldsHtml}

      <div class="p2d-section-title">Record Details</div>

      <label class="p2d-field-label">Timestamp</label>
      <input class="p2d-input" id="p2d-ts" type="datetime-local" value="${local}">

    </div>
    <div class="p2d-actions">
      <button class="p2d-btn-secondary" id="p2d-cancel">Cancel</button>
      <button class="p2d-btn-primary" id="p2d-confirm">Push to Databox</button>
    </div>
    <div class="p2d-msg" id="p2d-msg"></div>
    <div class="p2d-success" id="p2d-success" style="display:none">
      <strong>✓ Pushed successfully!</strong>
      <div class="p2d-id-row">Ingestion ID: <span id="p2d-ingestion-id"></span></div>
    </div>
  `;

  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  // Focus the value field immediately for quick editing
  setTimeout(() => document.getElementById('p2d-value')?.focus(), 50);

  // ── Wire up buttons ──
  document.getElementById('p2d-close').addEventListener('click', removeOverlay);
  document.getElementById('p2d-cancel').addEventListener('click', removeOverlay);
  document.getElementById('p2d-confirm').onclick = () => handlePush(data);

  // Dismiss on Escape
  document.addEventListener('keydown', handleEscape);
}

// ── Push handler ──────────────────────────────────────────

/**
 * Reads the editable overlay fields, builds a record, and pushes
 * it to Databox via the API.
 *
 * @param {object} data - Original template data passed from background.js
 */
async function handlePush(data) {
  // Read current values from the overlay inputs
  const fieldEl  = document.getElementById('p2d-field');
  const valueEl  = document.getElementById('p2d-value');
  const tsEl     = document.getElementById('p2d-ts');
  const btn      = document.getElementById('p2d-confirm');

  if (!fieldEl || !valueEl || !btn) return;

  const field = fieldEl.value.trim();
  const value = valueEl.value.trim();
  const ts    = tsEl?.value || '';

  // Validate
  if (!field) return showOverlayMsg('Field name is required.', 'err');
  if (!value) return showOverlayMsg('Value is required.', 'err');

  // Parse value as number if possible, otherwise keep as string
  const parsedValue = isNaN(value) ? value : Number(value);

  // Build the record — start with the template's primary field
  const record = {
    record_id:  `rec_${Date.now()}`,
    [field]:    parsedValue,
    source_url: data.sourceUrl || '',
    occurredAt: ts ? new Date(ts).toISOString() : new Date().toISOString(),
  };

  // Add any other fields the user filled in — skip blank ones
  document.querySelectorAll('.p2d-extra-field').forEach(input => {
    const extraField = input.dataset.field;
    const extraValue = input.value.trim();
    if (extraField && extraValue) {
      record[extraField] = isNaN(extraValue) ? extraValue : Number(extraValue);
    }
  });

  // Disable button immediately to prevent double submissions
  btn.disabled    = true;
  btn.textContent = 'Pushing…';
  showOverlayMsg('', 'info');

  try {
    // Read API key from storage — accessible directly in content scripts
    const storageResult = await chrome.storage.local.get(['apiKey', 'datasetRegistry']);
    const apiKey        = storageResult.apiKey;

    if (!apiKey) throw new Error('No API key found. Please reconnect in the extension popup.');

    // Push record to Databox API
    const response = await fetch(`https://api.databox.com/v1/datasets/${data.datasetId}/data`, {
      method: 'POST',
      headers: {
        'x-api-key':    apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ records: [record] }),
    });

    const text   = await response.text();
    const result = text ? JSON.parse(text) : {};
    if (!response.ok) throw new Error(result?.message || `HTTP ${response.status}`);

    // Update knownFields for this dataset in the local registry
    const registry = storageResult.datasetRegistry || [];
    const entry    = registry.find(d => d.id === data.datasetId);
    if (entry) {
      entry.knownFields = [...new Set([...(entry.knownFields || []), field])];
      await chrome.storage.local.set({ datasetRegistry: registry });
    }

    // Show success state
    document.getElementById('p2d-success').style.display          = 'block';
    document.getElementById('p2d-ingestion-id').textContent        = result.ingestionId || '—';
    document.getElementById('p2d-cancel').style.display            = 'none';
    btn.textContent = 'Done';
    btn.disabled    = false;
    btn.onclick     = removeOverlay;

  } catch (e) {
    showOverlayMsg(`Error: ${e.message}`, 'err');
    btn.disabled    = false;
    btn.textContent = 'Push to Databox';
  }
}

// ── Helpers ───────────────────────────────────────────────

/** Shows a status message inside the overlay */
function showOverlayMsg(text, type = 'info') {
  const el = document.getElementById('p2d-msg');
  if (!el) return;
  el.textContent = text;
  el.className   = `p2d-msg p2d-msg--${type}`;
}

/** Removes the overlay and cleans up the Escape listener */
function removeOverlay() {
  document.getElementById('p2d-backdrop')?.remove();
  document.removeEventListener('keydown', handleEscape);
}

/** Closes the overlay when Escape is pressed */
function handleEscape(e) {
  if (e.key === 'Escape') removeOverlay();
}

/** Safely escapes HTML to prevent injection from page-selected text */
function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}