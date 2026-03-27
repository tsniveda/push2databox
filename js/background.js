/**
 * background.js
 * -------------
 * Chrome extension service worker. Runs in the background independently
 * of the popup. Responsible for:
 *
 *   1. Registering the right-click context menu on install
 *   2. Rebuilding the context menu whenever templates change in storage
 *   3. Handling context menu clicks — messaging the content script
 *      to show the confirmation overlay on the active page
 *
 * Context menu structure:
 *   "Push to Databox" (parent)
 *     ├── Template 1
 *     ├── Template 2
 *     └── ... (one item per saved template)
 */

const PARENT_MENU_ID    = 'push2databox_root';
const NO_TEMPLATES_ID   = 'push2databox_no_templates';

// ── Context menu setup ────────────────────────────────────

/**
 * Creates the root "Push to Databox" context menu item.
 */
function createRootMenu() {
  chrome.contextMenus.create({
    id:       PARENT_MENU_ID,
    title:    'Push to Databox',
    contexts: ['selection'],
  });
}

/**
 * Rebuilds the entire context menu from the current template list.
 * Removes all existing items first to avoid duplicates.
 *
 * @param {Array} templates - Array of { id, name, datasetId, datasetName, fieldName }
 */
function rebuildContextMenu(templates) {
  chrome.contextMenus.removeAll(() => {
    createRootMenu();

    if (!templates || templates.length === 0) {
      // Show a disabled hint so the menu is still visible with no templates
      chrome.contextMenus.create({
        id:       NO_TEMPLATES_ID,
        parentId: PARENT_MENU_ID,
        title:    '⚡ No templates yet — open Push2Databox to create one',
        contexts: ['selection'],
        enabled:  false,
      });
      return;
    }

    templates.forEach(template => {
      chrome.contextMenus.create({
        id:       `template_${template.id}`,
        parentId: PARENT_MENU_ID,
        title:    `${template.name} → ${template.datasetName} / ${template.fieldName}`,
        contexts: ['selection'],
      });
    });
  });
}

// ── Lifecycle ─────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(['templates'], ({ templates }) => {
    rebuildContextMenu(templates || []);
  });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.templates) {
    rebuildContextMenu(changes.templates.newValue || []);
  }
});

// ── Context menu click handler ────────────────────────────

/**
 * Fires when a template is selected from the context menu.
 * Sends a message to the content script on the active tab to
 * show the confirmation overlay with all relevant data.
 *
 * @param {object} info - menuItemId, selectionText, pageUrl
 * @param {object} tab  - The tab where the right-click occurred
 */
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!info.menuItemId.startsWith('template_')) return;

  const templateId = info.menuItemId.replace('template_', '');

  chrome.storage.local.get(['templates'], ({ templates }) => {
    const template = (templates || []).find(t => t.id === templateId);
    if (!template) return;

    chrome.tabs.sendMessage(tab.id, {
      type:         'SHOW_CONFIRMATION',
      templateId:   template.id,
      templateName: template.name,
      datasetId:    template.datasetId,
      datasetName:  template.datasetName,
      fieldName:    template.fieldName,
      value:        info.selectionText || '',
      sourceUrl:    tab.url   || '',
      sourceTitle:  tab.title || '',
    });
  });
});