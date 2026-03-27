/**
 * ui.js
 * -----
 * DOM helpers and UI state management.
 * Keeps visual logic separate from business logic in popup.js.
 *
 * Covers:
 *   - Step completion / locking
 *   - Collapsing the connection and dataset sections
 *   - Rendering the existing fields list and staged new fields
 *   - Showing status messages and success boxes
 */

// ── Basic helpers ─────────────────────────────────────────

/** Shorthand for document.getElementById */
const $ = id => document.getElementById(id);

/**
 * Sets a status message on a message element.
 * @param {string} elementId - ID of the .msg element
 * @param {string} text      - Message to display
 * @param {string} type      - 'ok' | 'err' | 'info' (controls colour via CSS)
 */
function setMsg(elementId, text, type = 'info') {
  const el = $(elementId);
  el.textContent = text;
  el.className = `msg ${type}`;
}

/** Locks a step (greys it out, disables interaction) */
function lockStep(n) { $(`step${n}`).classList.add('locked'); }

/** Unlocks a step */
function unlockStep(n) { $(`step${n}`).classList.remove('locked'); }

/** Marks a step as completed (turns the number into a ✓) */
function markDone(n) {
  $(`step${n}`).classList.add('done');
  $(`s${n}num`).textContent = '✓';
}

// ── Connection section (Steps 1 + 2) ─────────────────────

/**
 * Collapses the API key + account selection into a single summary line.
 * Shows a "Change" button to re-expand if needed.
 * @param {string} accountName - Name to display in the collapsed header
 */
function collapseConnection(accountName) {
  $('step1Body').style.display = 'none';
  $('step2Body').style.display = 'none';
  $('step1Title').textContent = `Connected · ${accountName}`;
  $('changeAccountBtn').style.display = 'inline-block';
  markDone(1);
}

/** Expands the connection section back to its initial state */
function expandConnection() {
  $('step1Body').style.display = 'block';
  $('step2Body').style.display = 'none';
  $('step1Title').textContent = 'Connect to Databox';
  $('changeAccountBtn').style.display = 'none';
  $('step1').classList.remove('done');
  $('s1num').textContent = '1';
}

/**
 * Transitions from the API key form to the account picker.
 * Called after a successful /v1/accounts fetch.
 */
function showAccountPicker() {
  $('step1Body').style.display = 'none';
  $('step2Body').style.display = 'block';
}

// ── Data Source section (Step 2) ──────────────────────────

/**
 * Populates the data source dropdown with ingestion-supported sources only.
 * Each option value is a JSON string of { id, title } for easy retrieval.
 *
 * @param {Array}       dataSources      - Array of { id, title } from API
 * @param {number|null} activeSourceId   - ID to pre-select if present
 */
function populateDataSourceDropdown(dataSources, activeSourceId) {
  const sel = $('dataSourceSelect');
  sel.innerHTML = '';
  dataSources.forEach(ds => {
    const opt = document.createElement('option');
    opt.value = JSON.stringify({ id: ds.id, title: ds.title });
    opt.textContent = ds.title;
    if (ds.id === activeSourceId) opt.selected = true;
    sel.appendChild(opt);
  });
}

/**
 * Collapses the data source section into a summary line.
 * @param {string} name - Data source name to display
 */
/**
 * Collapses the data source section into a summary line.
 * Shows the data source name and its ID for reference.
 * @param {string} name - Data source name to display
 * @param {number} id   - Data source ID to display
 */
function collapseDataSource(name, id) {
  $('dataSourceBody').style.display = 'none';
  $('step2Summary').style.display = 'block';
  $('dataSourcePill').textContent = name;
  $('dataSourceIdDisplay').textContent = id;
  $('step2Title').textContent = 'Data Source';
  $('changeDataSourceBtn').style.display = 'inline-block';
  markDone(2);
  unlockStep(3);
}

function expandDataSource() {
  $('step2Summary').style.display = 'none';
  $('dataSourceBody').style.display = 'block';
  $('changeDataSourceBtn').style.display = 'none';
  $('step2Title').textContent = 'Data Source';
  $('step2').classList.remove('done');
  $('s2num').textContent = '2';
  lockStep(3);
  lockStep(4);
}

/**
 * Collapses the dataset section into a summary pill showing the active dataset.
 * Shows the dataset name and its ID for reference.
 * @param {string} name - Dataset name to display
 * @param {string} id   - Dataset UUID to display
 */
function collapseDataset(name, id) {
  $('step3SelectBody').style.display = 'none';
  $('step3CreateBody').style.display = 'none';
  $('step3Summary').style.display = 'block';
  $('datasetPill').textContent = name;
  $('datasetIdDisplay').textContent = id;
  $('step3Title').textContent = 'Dataset';
  $('changeDatasetBtn').style.display = 'inline-block';
  markDone(3);
  unlockStep(4);
}

/**
 * Fetches datasets from API for the selected data source, merges with local
 * registry to preserve knownFields, then shows the dataset picker UI.
 *
 * @param {string}      apiKey          - Databox API key
 * @param {number|null} dataSourceId    - Selected data source ID
 * @param {string|null} activeDatasetId - Pre-select this dataset if present
 */
async function showDatasetPicker(apiKey, dataSourceId, activeDatasetId) {
  let registry = await getDatasetRegistry();

  if (dataSourceId && apiKey) {
    try {
      const apiDatasets = await fetchDatasets(apiKey, dataSourceId);

      // Merge API datasets into local registry, preserving existing knownFields
      for (const ds of apiDatasets) {
        const existing = registry.find(r => r.id === ds.id);
        if (!existing) {
          registry.push({ id: ds.id, name: ds.title, knownFields: [] });
        }
      }
      await setStorage({ datasetRegistry: registry });
    } catch (e) {
      console.warn('Could not sync datasets from API:', e.message);
    }
  }

  if (registry.length > 0) {
    populateDatasetDropdown(registry, activeDatasetId);
    $('step3SelectBody').style.display = 'block';
    $('step3CreateBody').style.display = 'none';
  } else {
    $('step3SelectBody').style.display = 'none';
    $('step3CreateBody').style.display = 'block';
  }
}

/**
 * Fills the dataset <select> element with options from the registry.
 * Each option value is a JSON string of { id, name } for easy retrieval.
 * @param {Array}       registry        - Array of { id, name }
 * @param {string|null} activeDatasetId - ID to pre-select
 */
function populateDatasetDropdown(registry, activeDatasetId) {
  const sel = $('datasetSelect');
  sel.innerHTML = '';
  registry.forEach(ds => {
    const opt = document.createElement('option');
    opt.value = JSON.stringify({ id: ds.id, name: ds.name });
    opt.textContent = ds.name;
    if (ds.id === activeDatasetId) opt.selected = true;
    sel.appendChild(opt);
  });
  renderDeleteList(registry);
}

// ── Delete dataset list ───────────────────────────────────

/**
 * Renders the list of locally registered datasets in the delete panel.
 * Each row shows the dataset name and a red × button to remove it locally.
 * @param {Array} registry - Array of { id, name }
 */
function renderDeleteList(registry) {
  const list = $('deleteList');
  list.innerHTML = '';

  if (!registry.length) {
    list.innerHTML = '<p style="font-size:12px;color:#6b7280;">No datasets in local registry.</p>';
    return;
  }

  registry.forEach(ds => {
    const row = document.createElement('div');
    row.className = 'delete-row';
    row.innerHTML = `
      <span class="delete-name">${ds.name}</span>
      <button class="btn-delete" data-id="${ds.id}" data-name="${ds.name}">Remove</button>
    `;
    list.appendChild(row);
  });
}

// ── Push Data section (Step 4) ────────────────────────────

/**
 * Renders value inputs for all fields previously pushed to this dataset.
 * If the dataset is new and has no known fields, this section is hidden.
 * @param {string[]} knownFields - Array of previously used field names
 */
function renderExistingFields(knownFields) {
  const section = $('existingFieldsSection');
  const list = $('fieldsList');
  const divider = $('fieldsDivider');

  if (!knownFields.length) {
    section.style.display = 'none';
    divider.style.display = 'none';
    return;
  }

  section.style.display = 'block';
  divider.style.display = 'block';
  list.innerHTML = '';

  knownFields.forEach(field => {
    const row = document.createElement('div');
    row.className = 'field-row';
    row.innerHTML = `
      <select class="existing-field-select">
        ${knownFields.map(f =>
          `<option value="${f}" ${f === field ? 'selected' : ''}>${f}</option>`
        ).join('')}
      </select>
      <input type="text" class="val-input" placeholder="Value" data-field="${field}">
    `;
    list.appendChild(row);
  });
}

/**
 * Renders staged (not yet pushed) new fields below the existing fields list.
 * Each staged field shows its name (read-only), an editable value input,
 * and a × button to remove it before pushing.
 * @param {Array} stagedFields - Array of { name, value }
 */
function renderStagedFields(stagedFields) {
  const container = $('stagedFields');
  container.innerHTML = '';

  stagedFields.forEach((f, i) => {
    const row = document.createElement('div');
    row.className = 'field-row';
    row.innerHTML = `
      <input type="text" value="${f.name}" disabled>
      <input type="text" class="val-input" value="${f.value}" data-staged="${i}">
      <button class="remove-btn" data-idx="${i}">×</button>
    `;
    // Remove staged field on × click
    row.querySelector('.remove-btn').addEventListener('click', () => {
      stagedFields.splice(i, 1);
      renderStagedFields(stagedFields);
    });
    container.appendChild(row);
  });
}

/**
 * Shows the push success box and ingestion detail box after a successful push.
 * @param {string}   mode       - 'insert' or 'update'
 * @param {string[]} fields     - Field names included in the record
 * @param {object}   ingestion  - Raw API response { ingestionId, status, message }
 */
function showPushSuccess(mode, fields, ingestion) {
  const box = $('pushSuccessBox');
  box.style.display = 'block';
  box.className = 'success-box';
  box.innerHTML = `
    <strong>✓ Record ${mode === 'update' ? 'updated' : 'inserted'}!</strong>
    Fields: ${fields.join(', ')}
  `;

  // Show ingestion details
  $('ingestionIdDisplay').textContent = ingestion.ingestionId || '—';
  $('ingestionStatusDisplay').textContent = ingestion.status || '—';
  $('ingestionTimestampDisplay').textContent = new Date().toLocaleString();
  $('ingestionInfoBox').style.display = 'block';
}