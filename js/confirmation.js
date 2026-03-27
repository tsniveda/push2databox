/**
 * confirmation.js
 * ---------------
 * Controls the confirmation popup window that opens when the user
 * right-clicks selected text and chooses a Push2Databox template.
 *
 * This window receives all its initial data via URL query parameters,
 * set by background.js when it opens the window. The user can review
 * and edit the pre-filled values before confirming the push.
 *
 * Query params received:
 *   templateId   - ID of the selected template
 *   templateName - Display name of the template
 *   datasetId    - Target dataset UUID
 *   datasetName  - Target dataset display name
 *   fieldName    - Pre-filled field name from the template
 *   value        - Pre-filled value from the selected text
 *   sourceUrl    - URL of the page where text was selected
 *   sourceTitle  - Title of the page where text was selected
 */

const $ = id => document.getElementById(id);

// ── Read URL params ───────────────────────────────────────

/**
 * Parse all query parameters passed by background.js into a plain object.
 * @returns {object} Key-value map of all URL params
 */
function getParams() {
  const params = new URLSearchParams(window.location.search);
  return {
    templateId:   params.get('templateId')   || '',
    templateName: params.get('templateName') || '',
    datasetId:    params.get('datasetId')    || '',
    datasetName:  params.get('datasetName')  || '',
    fieldName:    params.get('fieldName')    || '',
    value:        params.get('value')        || '',
    sourceUrl:    params.get('sourceUrl')    || '',
    sourceTitle:  params.get('sourceTitle')  || '',
  };
}

// ── Initialise the form ───────────────────────────────────

/**
 * Populates all form fields and metadata displays from URL params.
 * Sets the timestamp to the current time as a sensible default.
 */
function initForm() {
  const p = getParams();

  // Metadata display (read-only)
  $('templateName').textContent = p.templateName;
  $('datasetName').textContent  = p.datasetName;
  $('datasetId').textContent    = p.datasetId;

  // Editable fields — pre-filled but user can change before pushing
  $('fieldName').value  = p.fieldName;
  $('fieldValue').value = p.value;
  $('sourceUrl').value  = p.sourceUrl;

  // Default timestamp to right now in local time
  const now = new Date();
  // datetime-local input requires format: YYYY-MM-DDTHH:MM
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
  $('occurredAt').value = local;
}

// ── Status helpers ────────────────────────────────────────

const setMsg = (text, type = 'info') => {
  $('confirmMsg').textContent = text;
  $('confirmMsg').className = `msg ${type}`;
};

// ── Push handler ──────────────────────────────────────────

/**
 * Handles the "Push to Databox" confirm button click.
 *
 * Reads all editable field values, builds a record object, and
 * calls the Databox API. On success, shows the ingestion ID and
 * status. On failure, shows the error inline.
 *
 * The source URL is always included as a field for traceability —
 * you can always see where a pushed value came from in Databox.
 */
async function handleConfirm() {
  const p       = getParams();
  const field   = $('fieldName').value.trim();
  const value   = $('fieldValue').value.trim();
  const ts      = $('occurredAt').value;
  const srcUrl  = $('sourceUrl').value.trim();

  // Validation
  if (!field)  return setMsg('Field name is required.', 'err');
  if (!value)  return setMsg('Value is required.', 'err');
  if (!p.datasetId) return setMsg('No dataset ID found. Please re-open from the context menu.', 'err');

  // Parse value as number if possible, otherwise keep as string
  const parsedValue = isNaN(value) ? value : Number(value);

  // Build the record — record_id auto-generated, sourceUrl always included
  const record = {
    record_id:   `rec_${Date.now()}`,
    [field]:     parsedValue,
    source_url:  srcUrl,
    occurredAt:  ts ? new Date(ts).toISOString() : new Date().toISOString(),
  };

  $('confirmBtn').disabled = true;
  setMsg('Pushing…', 'info');

  try {
    const { apiKey } = await getStorage('apiKey');
    if (!apiKey) throw new Error('No API key found. Please reconnect in the extension popup.');

    const result = await pushRecord(apiKey, p.datasetId, record);

    // Update known fields for this dataset in the registry
    await saveKnownFieldsForDataset(p.datasetId, [field]);

    // Show success with ingestion details
    $('confirmSuccessBox').style.display = 'block';
    $('ingestionId').textContent     = result.ingestionId || '—';
    $('ingestionStatus').textContent = result.status      || '—';
    setMsg('', 'info');

    // Disable confirm button and rename to "Done"
    $('confirmBtn').textContent  = 'Done';
    $('confirmBtn').disabled     = false;
    $('confirmBtn').onclick      = () => window.close();
    $('cancelBtn').style.display = 'none';

  } catch (e) {
    setMsg(`Error: ${e.message}`, 'err');
    $('confirmBtn').disabled = false;
  }
}

// ── Event listeners ───────────────────────────────────────

$('confirmBtn').addEventListener('click', handleConfirm);
$('cancelBtn').addEventListener('click', () => window.close());

// ── Boot ──────────────────────────────────────────────────

initForm();