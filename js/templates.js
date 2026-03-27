/**
 * templates.js
 * ------------
 * Handles all CRUD operations for push templates.
 *
 * A template defines a reusable push configuration:
 *   {
 *     id:          string  — unique identifier (timestamp-based)
 *     name:        string  — human-readable label e.g. "Competitor Price"
 *     datasetId:   string  — UUID of the target Databox dataset
 *     datasetName: string  — display name of the dataset
 *     fieldName:   string  — the field key this template pushes to
 *   }
 *
 * Templates are stored as an array under the 'templates' key in
 * chrome.storage.local. Any change to this key automatically triggers
 * a context menu rebuild in background.js via the storage.onChanged listener.
 */

/**
 * Retrieves all saved templates from local storage.
 *
 * @returns {Promise<Array>} Array of template objects
 */
async function getTemplates() {
  const { templates } = await getStorage('templates');
  return templates || [];
}

/**
 * Saves a new template to storage.
 * Generates a unique ID based on the current timestamp.
 *
 * @param {string} name        - Human-readable template label
 * @param {string} datasetId   - Target dataset UUID
 * @param {string} datasetName - Target dataset display name
 * @param {string} fieldName   - Field key to push the value into
 * @returns {Promise<object>} The newly created template object
 */
async function saveTemplate(name, datasetId, datasetName, fieldName) {
  const templates = await getTemplates();
  const newTemplate = {
    id:          `tpl_${Date.now()}`,
    name,
    datasetId,
    datasetName,
    fieldName,
  };
  templates.push(newTemplate);
  await setStorage({ templates });
  return newTemplate;
}

/**
 * Deletes a template by its ID.
 *
 * @param {string} templateId - ID of the template to delete
 * @returns {Promise<Array>} Updated array of remaining templates
 */
async function deleteTemplate(templateId) {
  const templates = await getTemplates();
  const updated = templates.filter(t => t.id !== templateId);
  await setStorage({ templates: updated });
  return updated;
}