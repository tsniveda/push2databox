/**
 * api.js
 * ------
 * Handles all communication with the Databox REST API (v1).
 * All functions here are pure async helpers — they take an API key
 * and return parsed JSON, or throw a descriptive Error on failure.
 *
 * Base URL: https://api.databox.com
 * Auth:     x-api-key header
 */

const DATABOX_API = 'https://api.databox.com';

/**
 * Low-level fetch wrapper.
 * Reads the response as text first to avoid JSON parse errors on empty bodies
 * (e.g. 204 No Content), then parses if content exists.
 *
 * @param {string} path    - API path, e.g. '/v1/accounts'
 * @param {string} apiKey  - Databox API key
 * @param {object} opts    - Optional fetch options (method, body, etc.)
 * @returns {Promise<object>} Parsed response body
 */
async function apiFetch(path, apiKey, opts = {}) {
  const response = await fetch(`${DATABOX_API}${path}`, {
    ...opts,
    headers: {
      'x-api-key': apiKey,
      'Content-Type': 'application/json',
    },
  });

  const text = await response.text();
  const data = text ? JSON.parse(text) : {};

  if (!response.ok) {
    throw new Error(data?.message || `HTTP ${response.status}`);
  }

  return data;
}

/**
 * Fetches all Databox accounts accessible with the given API key.
 * Used in Step 1 to verify the key and populate the account dropdown.
 *
 * @param {string} apiKey
 * @returns {Promise<Array>} List of account objects { id, name, accountType }
 */
async function fetchAccounts(apiKey) {
  const data = await apiFetch('/v1/accounts', apiKey);
  return data.accounts || [];
}

/**
 * Fetches all data sources for a given account, filtered to only those
 * that support ingestion (i.e. can hold datasets pushed via the API).
 * Native integrations like Google Analytics are excluded.
 *
 * @param {string} apiKey
 * @param {number} accountId
 * @returns {Promise<Array>} List of ingestion-capable data source objects { id, title, ... }
 */
async function fetchDataSources(apiKey, accountId) {
  const data = await apiFetch(`/v1/accounts/${accountId}/data-sources`, apiKey);
  const all = data.dataSources || [];
  return all.filter(ds => ds.ingestionSupported === true);
}

/**
 * Fetches all datasets belonging to a specific data source.
 *
 * @param {string} apiKey
 * @param {number} dataSourceId
 * @returns {Promise<Array>} List of dataset objects { id, title, created }
 */
async function fetchDatasets(apiKey, dataSourceId) {
  const data = await apiFetch(`/v1/data-sources/${dataSourceId}/datasets`, apiKey);
  console.log('fetchDatasets raw response:', data);
  return data.datasets || [];
}

/**
 * Creates a new Data Source in Databox under the given account.
 *
 * @param {string} apiKey
 * @param {number} accountId
 * @param {string} title     - Human-readable name for the data source
 * @returns {Promise<object>} Created data source { id, title, ... }
 */
async function createDataSource(apiKey, accountId, title) {
  return apiFetch('/v1/data-sources', apiKey, {
    method: 'POST',
    body: JSON.stringify({
      accountId: Number(accountId),
      title,
      timezone: 'UTC',
    }),
  });
}
async function createDataset(apiKey, dataSourceId, title) {
  return apiFetch('/v1/datasets', apiKey, {
    method: 'POST',
    body: JSON.stringify({
      title,
      dataSourceId,
      primaryKeys: ['record_id'],
    }),
  });
}

/**
 * Pushes one record of data into a Dataset.
 * The record is a flat key-value object. Numeric strings are sent as numbers.
 * A timestamp (occurredAt) and a unique record_id are always included.
 *
 * @param {string} apiKey
 * @param {string} datasetId  - UUID of the target dataset
 * @param {object} record     - Key-value pairs to push
 * @returns {Promise<object>} Ingestion response { ingestionId, status, ... }
 */
async function pushRecord(apiKey, datasetId, record) {
  return apiFetch(`/v1/datasets/${datasetId}/data`, apiKey, {
    method: 'POST',
    body: JSON.stringify({ records: [record] }),
  });
}