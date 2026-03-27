/**
 * popup.js
 * --------
 * Main controller for the Push2Databox extension popup.
 * Wires up all event listeners and coordinates between:
 *   - api.js     (Databox API calls)
 *   - storage.js (local chrome.storage persistence)
 *   - ui.js      (DOM rendering helpers)
 *
 * Flow:
 *   Step 1 → Enter API key + select account
 *   Step 2 → Select a data source (ingestion-supported only)
 *   Step 3 → Select or create a dataset within that source
 *   Step 4 → Push records (insert or update)
 */

// ── App state ─────────────────────────────────────────────

let currentMode = 'insert';   // 'insert' | 'update'
let knownFields = [];          // Field names for the currently active dataset
let stagedFields = [];         // New fields added this session, not yet pushed

// ── Initialise on popup open ──────────────────────────────

chrome.storage.local.get(
  ['apiKey', 'accountId', 'accountName', 'dataSourceId', 'dataSourceName', 'datasetId', 'datasetName'],
  async s => {
    if (s.apiKey) $('apiKey').value = s.apiKey;

    if (s.accountId && s.dataSourceId && s.datasetId) {
      // Fully configured — restore all collapsed steps
      knownFields = await getKnownFieldsForDataset(s.datasetId);
      collapseConnection(s.accountName);
      unlockStep(2);
      collapseDataSource(s.dataSourceName, s.dataSourceId);
      collapseDataset(s.datasetName, s.datasetId);
      renderExistingFields(knownFields);
      return;
    }

    if (s.accountId && s.dataSourceId) {
      // Account + data source selected but no dataset yet
      collapseConnection(s.accountName);
      unlockStep(2);
      collapseDataSource(s.dataSourceName, s.dataSourceId);
      await showDatasetPicker(s.apiKey, s.dataSourceId, null);
      return;
    }

    if (s.accountId) {
      // Account selected but no data source yet — show data source step
      collapseConnection(s.accountName);
      unlockStep(2);
      await loadDataSourceStep(s.apiKey, s.accountId);
      return;
    }

    if (s.apiKey) {
      await connectWithKey(s.apiKey);
    }
  }
);

// ── Step 1: API Key + Account ─────────────────────────────

$('connectBtn').addEventListener('click', async () => {
  const key = $('apiKey').value.trim();
  if (!key) return setMsg('connectMsg', 'Please enter your API key.', 'err');
  await setStorage({ apiKey: key });
  await connectWithKey(key);
});

/**
 * Verifies the API key by fetching accounts, then shows the account picker.
 * @param {string} key - Databox API key
 */
async function connectWithKey(key) {
  $('connectBtn').disabled = true;
  setMsg('connectMsg', 'Connecting…', 'info');
  try {
    const accounts = await fetchAccounts(key);
    if (!accounts.length) throw new Error('No accounts found for this key.');

    const sel = $('accountSelect');
    sel.innerHTML = '';
    accounts.forEach(a => {
      const opt = document.createElement('option');
      opt.value = a.id;
      opt.textContent = `${a.name} (${a.accountType})`;
      sel.appendChild(opt);
    });
    showAccountPicker();
  } catch (e) {
    setMsg('connectMsg', `Error: ${e.message}`, 'err');
  } finally {
    $('connectBtn').disabled = false;
  }
}

$('changeAccountBtn').addEventListener('click', () => {
  expandConnection();
  // Reset downstream steps
  lockStep(2); lockStep(3); lockStep(4);
});

$('selectAccountBtn').addEventListener('click', async () => {
  const sel = $('accountSelect');
  const id = sel.value;
  const name = sel.options[sel.selectedIndex].textContent;
  await setStorage({ accountId: id, accountName: name, dataSourceId: null, dataSourceName: null, datasetId: null, datasetName: null });
  collapseConnection(name);
  unlockStep(2);

  const { apiKey } = await getStorage('apiKey');
  await loadDataSourceStep(apiKey, id);
});

// ── Step 2: Data Source ───────────────────────────────────

/**
 * Fetches ingestion-supported data sources for the account and
 * populates the data source dropdown in Step 2.
 * If no sources exist, hides the select section and shows only the create form.
 *
 * @param {string} apiKey
 * @param {string} accountId
 */
async function loadDataSourceStep(apiKey, accountId) {
  setMsg('dataSourceMsg', 'Loading data sources…', 'info');
  try {
    const sources = await fetchDataSources(apiKey, accountId);

    if (!sources.length) {
      // No existing sources — hide the select section, show only create form
      $('step2SelectSection').style.display = 'none';
      setMsg('dataSourceMsg', '', 'info');
      return;
    }

    $('step2SelectSection').style.display = 'block';
    const { dataSourceId } = await getStorage('dataSourceId');
    populateDataSourceDropdown(sources, dataSourceId ? Number(dataSourceId) : null);
    setMsg('dataSourceMsg', '', 'info');
  } catch (e) {
    setMsg('dataSourceMsg', `Error: ${e.message}`, 'err');
  }
}

$('changeDataSourceBtn').addEventListener('click', async () => {
  expandDataSource();
  await setStorage({ dataSourceId: null, dataSourceName: null, datasetId: null, datasetName: null, datasetRegistry: [] });
  const { apiKey, accountId } = await getStorage('apiKey', 'accountId');
  await loadDataSourceStep(apiKey, accountId);
});

$('selectDataSourceBtn').addEventListener('click', async () => {
  const sel = $('dataSourceSelect');
  const { id, title } = JSON.parse(sel.value);
  await setStorage({ dataSourceId: id, dataSourceName: title, datasetId: null, datasetName: null, datasetRegistry: [] });
  collapseDataSource(title, id);
  const { apiKey } = await getStorage('apiKey');
  await showDatasetPicker(apiKey, id, null);
});

$('createDataSourceBtn').addEventListener('click', async () => {
  const name = $('dataSourceName').value.trim();
  if (!name) return setMsg('createDataSourceMsg', 'Please enter a data source name.', 'err');

  $('createDataSourceBtn').disabled = true;
  setMsg('createDataSourceMsg', 'Creating…', 'info');

  try {
    const { apiKey, accountId } = await getStorage('apiKey', 'accountId');
    const created = await createDataSource(apiKey, accountId, name);
    await setStorage({ dataSourceId: created.id, dataSourceName: name, datasetId: null, datasetName: null });

    $('dataSourceName').value = '';
    setMsg('createDataSourceMsg', '', 'info');
    collapseDataSource(name, created.id);
    await showDatasetPicker(apiKey, created.id, null);
  } catch (e) {
    setMsg('createDataSourceMsg', `Error: ${e.message}`, 'err');
  } finally {
    $('createDataSourceBtn').disabled = false;
  }
});

// ── Step 3: Dataset ───────────────────────────────────────

$('changeDatasetBtn').addEventListener('click', async () => {
  $('step3Summary').style.display = 'none';
  $('changeDatasetBtn').style.display = 'none';
  $('step3').classList.remove('done');
  $('s3num').textContent = '3';
  lockStep(4);

  const { apiKey, dataSourceId, datasetId } = await getStorage('apiKey', 'dataSourceId', 'datasetId');
  await showDatasetPicker(apiKey, dataSourceId, datasetId);
});

$('useDatasetBtn').addEventListener('click', async () => {
  const sel = $('datasetSelect');
  const { id, name } = JSON.parse(sel.value);
  knownFields = await getKnownFieldsForDataset(id);
  await setStorage({ datasetId: id, datasetName: name });
  collapseDataset(name, id);
  renderExistingFields(knownFields);
});

$('createBtn').addEventListener('click', () => createNewDataset('datasetName', 'createMsg'));
$('createBtnNew').addEventListener('click', () => createNewDataset('datasetNameNew', 'createMsgNew'));

/**
 * Creates a new dataset under the currently selected data source.
 * Saves it to the local registry and collapses the dataset section.
 *
 * @param {string} inputId - ID of the name <input> element
 * @param {string} msgId   - ID of the status message element
 */
async function createNewDataset(inputId, msgId) {
  const name = $(inputId).value.trim();
  if (!name) return setMsg(msgId, 'Please enter a dataset name.', 'err');

  const btn = $(inputId === 'datasetName' ? 'createBtn' : 'createBtnNew');
  btn.disabled = true;
  setMsg(msgId, 'Creating…', 'info');

  try {
    const { apiKey, dataSourceId } = await getStorage('apiKey', 'dataSourceId');
    const dataset = await createDataset(apiKey, dataSourceId, name);

    await saveDatasetToRegistry(dataset.id, name);
    await setStorage({ datasetId: dataset.id, datasetName: name });
    knownFields = [];

    collapseDataset(name, dataset.id);
    renderExistingFields(knownFields);
  } catch (e) {
    setMsg(msgId, `Error: ${e.message}`, 'err');
  } finally {
    btn.disabled = false;
  }
}

// Delete datasets from local registry
$('toggleDeleteBtn').addEventListener('click', () => {
  const panel = $('deletePanel');
  const isVisible = panel.style.display === 'block';
  panel.style.display = isVisible ? 'none' : 'block';
  $('toggleDeleteBtn').textContent = isVisible ? 'Manage local datasets' : 'Hide';
});

$('deleteList').addEventListener('click', async e => {
  if (!e.target.classList.contains('btn-delete')) return;
  const id = e.target.dataset.id;
  const name = e.target.dataset.name;
  if (!confirm(`Remove "${name}" from local registry?\n\nThis only removes it here — the dataset in Databox is unaffected.`)) return;

  const updatedRegistry = await deleteDatasetFromRegistry(id);
  renderDeleteList(updatedRegistry);
  const { datasetId } = await getStorage('datasetId');
  populateDatasetDropdown(updatedRegistry, datasetId);

  if (!updatedRegistry.length) {
    $('step3SelectBody').style.display = 'none';
    $('step3CreateBody').style.display = 'block';
  }
});

// ── Step 4: Push Mode Toggle ──────────────────────────────

$('modeInsert').addEventListener('click', () => setMode('insert'));
$('modeUpdate').addEventListener('click', () => setMode('update'));

function setMode(mode) {
  currentMode = mode;
  $('modeInsert').classList.toggle('active', mode === 'insert');
  $('modeUpdate').classList.toggle('active', mode === 'update');
  $('pkRow').style.display = mode === 'update' ? 'block' : 'none';
}

// ── Step 4: Staging new fields ────────────────────────────

$('addFieldBtn').addEventListener('click', () => {
  const name = $('newFieldName').value.trim();
  const value = $('newFieldValue').value.trim();
  if (!name || !value) return setMsg('pushMsg', 'Enter both a field name and value.', 'err');
  stagedFields.push({ name, value });
  $('newFieldName').value = '';
  $('newFieldValue').value = '';
  setMsg('pushMsg', '', 'info');
  renderStagedFields(stagedFields);
});

// ── Step 4: Push record ───────────────────────────────────

$('pushBtn').addEventListener('click', async () => {
  const { apiKey, datasetId } = await getStorage('apiKey', 'datasetId');
  const record = {};

  // Collect values from existing field inputs
  document.querySelectorAll('#fieldsList .field-row').forEach(row => {
    const fieldName = row.querySelector('.existing-field-select').value;
    const val = row.querySelector('.val-input').value.trim();
    if (fieldName && val) record[fieldName] = isNaN(val) ? val : Number(val);
  });

  // Collect staged new field values
  document.querySelectorAll('[data-staged]').forEach(input => {
    const i = input.dataset.staged;
    const val = input.value.trim();
    const name = stagedFields[i]?.name;
    if (name && val) record[name] = isNaN(val) ? val : Number(val);
  });

  if (!Object.keys(record).length) {
    return setMsg('pushMsg', 'Add at least one field value before pushing.', 'err');
  }

  if (currentMode === 'update') {
    const pk = $('pkValue').value.trim();
    if (!pk) return setMsg('pushMsg', 'Enter a record_id to identify the record to update.', 'err');
    record['record_id'] = pk;
  } else {
    record['record_id'] = `rec_${Date.now()}`;
  }

  // Always include the current tab URL for traceability
  // Requires the activeTab permission already declared in manifest.json
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.url) record['source_url'] = tab.url;
  } catch {
    // If tab URL is unavailable (e.g. on chrome:// pages) skip silently
  }

  record['occurredAt'] = new Date().toISOString();

  $('pushBtn').disabled = true;
  setMsg('pushMsg', 'Pushing…', 'info');

  try {
    const result = await pushRecord(apiKey, datasetId, record);

    const newFieldNames = stagedFields.map(f => f.name);
    knownFields = await saveKnownFieldsForDataset(datasetId, newFieldNames);

    stagedFields = [];
    renderExistingFields(knownFields);
    renderStagedFields(stagedFields);
    $('pkValue').value = '';
    $('pushSuccessBox').style.display = 'none';
    $('ingestionInfoBox').style.display = 'none';

    const pushedFields = Object.keys(record).filter(k => k !== 'occurredAt' && k !== 'record_id' && k !== 'source_url');
    showPushSuccess(currentMode, pushedFields, result, record['source_url']);
    setMsg('pushMsg', '', 'ok');
  } catch (e) {
    setMsg('pushMsg', `Error: ${e.message}`, 'err');
  } finally {
    $('pushBtn').disabled = false;
  }
});

// ── Templates section ─────────────────────────────────────

/**
 * Toggles the templates section open/closed.
 * Also populates the dataset dropdown and renders existing templates
 * whenever the section is opened.
 */
$('templatesToggle').addEventListener('click', async () => {
  const body     = $('templatesBody');
  const chevron  = $('templatesChevron');
  const isOpen   = body.style.display === 'block';

  body.style.display    = isOpen ? 'none' : 'block';
  chevron.textContent   = isOpen ? '▼' : '▲';

  if (!isOpen) {
    await populateTemplateDatasetDropdown();
    await renderTemplatesList();
  }
});

/**
 * Populates the dataset dropdown in the new template form
 * using datasets from the local registry.
 * When a dataset is selected, its known fields are loaded
 * into the field name dropdown.
 */
async function populateTemplateDatasetDropdown() {
  const registry = await getDatasetRegistry();
  const sel      = $('tplDataset');
  sel.innerHTML  = '<option value="">— select a dataset —</option>';

  registry.forEach(ds => {
    const opt   = document.createElement('option');
    opt.value   = JSON.stringify({ id: ds.id, name: ds.name });
    opt.textContent = ds.name;
    sel.appendChild(opt);
  });
}

/**
 * When the user picks a dataset in the template form,
 * load its known fields into the field name dropdown.
 */
$('tplDataset').addEventListener('change', async () => {
  const val      = $('tplDataset').value;
  const fieldSel = $('tplFieldName');
  fieldSel.innerHTML = '<option value="">— select or type below —</option>';

  if (!val) return;

  const { id } = JSON.parse(val);
  const fields  = await getKnownFieldsForDataset(id);

  fields.forEach(f => {
    const opt       = document.createElement('option');
    opt.value       = f;
    opt.textContent = f;
    fieldSel.appendChild(opt);
  });
});

/**
 * Renders the list of saved templates in the templates section.
 * Each row shows the template name, target dataset, field name,
 * and a delete button.
 */
async function renderTemplatesList() {
  const templates = await getTemplates();
  const list      = $('templatesList');
  list.innerHTML  = '';

  if (!templates.length) {
    list.innerHTML = '<p style="font-size:12px;color:#6b7280;margin-bottom:8px;">No templates yet. Create one below.</p>';
    return;
  }

  templates.forEach(t => {
    const row = document.createElement('div');
    row.className = 'template-row';
    row.innerHTML = `
      <div class="template-info">
        <div class="template-name">${t.name}</div>
        <div class="template-sub">${t.datasetName} → ${t.fieldName}</div>
      </div>
      <button class="btn-delete" data-id="${t.id}">Remove</button>
    `;
    list.appendChild(row);
  });
}

/**
 * Handles delete clicks on template rows using event delegation.
 */
$('templatesList').addEventListener('click', async e => {
  if (!e.target.classList.contains('btn-delete')) return;
  const id = e.target.dataset.id;
  if (!confirm('Remove this template?')) return;
  await deleteTemplate(id);
  await renderTemplatesList();
});

/**
 * Saves a new template from the form inputs.
 * The field name can come from either the dropdown (existing field)
 * or the custom text input (new field).
 */
$('saveTemplateBtn').addEventListener('click', async () => {
  const name          = $('tplName').value.trim();
  const datasetRaw    = $('tplDataset').value;
  const fieldSelected = $('tplFieldName').value.trim();
  const fieldCustom   = $('tplFieldNameCustom').value.trim();
  const fieldName     = fieldCustom || fieldSelected;

  if (!name)       return setMsg('templateMsg', 'Enter a template name.', 'err');
  if (!datasetRaw) return setMsg('templateMsg', 'Select a dataset.', 'err');
  if (!fieldName)  return setMsg('templateMsg', 'Select or enter a field name.', 'err');

  const { id: datasetId, name: datasetName } = JSON.parse(datasetRaw);

  await saveTemplate(name, datasetId, datasetName, fieldName);

  // Reset form
  $('tplName').value            = '';
  $('tplDataset').value         = '';
  $('tplFieldName').innerHTML   = '<option value="">— select or type below —</option>';
  $('tplFieldNameCustom').value = '';
  setMsg('templateMsg', '✓ Template saved!', 'ok');

  await renderTemplatesList();
});

$('resetBtn').addEventListener('click', async () => {
  if (!confirm('Reset Push2Databox?\n\nThis clears all local settings including your API key, account, data source, and dataset registry. Your data in Databox is not affected.')) return;
  await new Promise(resolve => chrome.storage.local.clear(resolve));
  window.location.reload();
});