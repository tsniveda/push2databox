/**
 * storage.js
 * ----------
 * Thin wrappers around chrome.storage.local.
 *
 * Why a separate file?
 * The Databox API has no endpoint to list or delete datasets, so we maintain
 * our own local registry of datasets created through this extension.
 * All persistent state lives here — API key, account, active dataset,
 * known field names, and the dataset registry.
 *
 * Storage keys used:
 *   apiKey          - The user's Databox API key
 *   accountId       - Selected Databox account ID
 *   accountName     - Selected Databox account name (for display)
 *   dataSourceId    - Selected data source ID
 *   dataSourceName  - Selected data source name (for display)
 *   datasetId       - Currently active dataset UUID
 *   datasetName     - Currently active dataset name (for display)
 *   datasetRegistry - Array of { id, name, knownFields } for all known datasets
 */

/**
 * Promisified wrapper for chrome.storage.local.get.
 *
 * @param {string[]} keys - Keys to retrieve
 * @returns {Promise<object>} Object with the requested key-value pairs
 */
function getStorage(...keys) {
  return new Promise(resolve => chrome.storage.local.get(keys, resolve));
}

/**
 * Promisified wrapper for chrome.storage.local.set.
 *
 * @param {object} items - Key-value pairs to store
 * @returns {Promise<void>}
 */
function setStorage(items) {
  return new Promise(resolve => chrome.storage.local.set(items, resolve));
}

/**
 * Adds a newly created dataset to the local registry.
 * Skips the addition if the dataset ID is already registered.
 *
 * Each registry entry stores:
 *   - id:          Dataset UUID from Databox
 *   - name:        Human-readable dataset name
 *   - knownFields: Array of field names pushed to this dataset (starts empty)
 *
 * @param {string} id   - Dataset UUID from Databox
 * @param {string} name - Human-readable dataset name
 */
async function saveDatasetToRegistry(id, name) {
  const { datasetRegistry } = await getStorage('datasetRegistry');
  const registry = datasetRegistry || [];
  if (!registry.find(d => d.id === id)) {
    registry.push({ id, name, knownFields: [] });
    await setStorage({ datasetRegistry: registry });
  }
}

/**
 * Removes a dataset from the local registry by ID.
 * If the deleted dataset was the active one, clears the active dataset too.
 *
 * @param {string} idToRemove - Dataset UUID to delete from local storage
 * @returns {Promise<Array>} Updated registry after removal
 */
async function deleteDatasetFromRegistry(idToRemove) {
  const { datasetRegistry, datasetId } = await getStorage('datasetRegistry', 'datasetId');
  const registry = (datasetRegistry || []).filter(d => d.id !== idToRemove);
  const updates = { datasetRegistry: registry };

  // If the deleted dataset was the active one, clear active dataset state
  if (datasetId === idToRemove) {
    updates.datasetId = null;
    updates.datasetName = null;
  }

  await setStorage(updates);
  return registry;
}

/**
 * Returns all datasets saved in the local registry.
 *
 * @returns {Promise<Array>} Array of { id, name, knownFields }
 */
async function getDatasetRegistry() {
  const { datasetRegistry } = await getStorage('datasetRegistry');
  return datasetRegistry || [];
}

/**
 * Returns the known field names for a specific dataset from the registry.
 *
 * @param {string} datasetId - Dataset UUID to look up
 * @returns {Promise<string[]>} Array of field name strings, or empty array
 */
async function getKnownFieldsForDataset(datasetId) {
  const registry = await getDatasetRegistry();
  const entry = registry.find(d => d.id === datasetId);
  return entry?.knownFields || [];
}

/**
 * Merges new field names into the knownFields list for a specific dataset.
 * Deduplicates automatically — pushing the same field twice is safe.
 *
 * @param {string}   datasetId - Dataset UUID to update
 * @param {string[]} newFields - New field names to add
 * @returns {Promise<string[]>} The updated full list of known fields
 */
async function saveKnownFieldsForDataset(datasetId, newFields) {
  const { datasetRegistry } = await getStorage('datasetRegistry');
  const registry = datasetRegistry || [];
  const entry = registry.find(d => d.id === datasetId);

  if (entry) {
    entry.knownFields = [...new Set([...(entry.knownFields || []), ...newFields])];
    await setStorage({ datasetRegistry: registry });
    return entry.knownFields;
  }

  return newFields;
}