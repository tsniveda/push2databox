/**
 * background.js
 * -------------
 * Chrome extension service worker. Runs in the background independently
 * of the popup. Responsible for:
 *
 *   1. Registering the right-click context menu on install
 *   2. Rebuilding the context menu whenever templates change in storage
 *   3. Handling context menu clicks — opening the confirmation window
 *      with the selected text, template, and source URL pre-filled
 *
 * Why a service worker?
 * Context menus can only be registered from a background script in MV3.
 * The popup is destroyed when closed, so it cannot hold persistent listeners.
 *
 * Context menu structure:
 *   "Push to Databox" (parent)
 *     ├── Template 1
 *     ├── Template 2
 *     └── ... (one item per saved template)
 *
 * If no templates are saved, a single disabled item prompts the user
 * to create templates in the popup first.
 */

const PARENT_MENU_ID = 'push2databox_root';
const NO_TEMPLATES_ID = 'push2databox_no_templates';

// ── Context menu setup ────────────────────────────────────

/**
 * Creates the root "Push to Databox" context menu item.
 * Called once on install and whenever the menu needs a full rebuild.
 */
function createRootMenu() {
  chrome.contextMenus.create({
    id: PARENT_MENU_ID,
    title: 'Push to Databox',
    contexts: ['selection'], // Only show when text is selected
  });
}

/**
 * Rebuilds the entire context menu submenu from the current template list.
 * Removes all existing children first to avoid duplicates, then re-adds them.
 *
 * Called on:
 *   - Extension install/update
 *   - Any change to chrome.storage (templates added, edited, or deleted)
 *
 * @param {Array} templates - Array of template objects { id, name, datasetId, datasetName, fieldName }
 */
function rebuildContextMenu(templates) {
  // Remove all existing children under the root item
  chrome.contextMenus.removeAll(() => {
    createRootMenu();

    if (!templates || templates.length === 0) {
      // No templates yet — show a disabled hint item
      chrome.contextMenus.create({
        id: NO_TEMPLATES_ID,
        parentId: PARENT_MENU_ID,
        title: 'No templates yet — create one in the extension',
        contexts: ['selection'],
        enabled: false,
      });
      return;
    }

    // Add one submenu item per template
    templates.forEach(template => {
      chrome.contextMenus.create({
        id: `template_${template.id}`,
        parentId: PARENT_MENU_ID,
        title: `${template.name} → ${template.datasetName} / ${template.fieldName}`,
        contexts: ['selection'],
      });
    });
  });
}

// ── Lifecycle: install / storage change ───────────────────

/**
 * On first install or extension update, register the context menu
 * and build it from whatever templates are already saved.
 */
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(['templates'], ({ templates }) => {
    rebuildContextMenu(templates || []);
  });
});

/**
 * Whenever storage changes, check if templates were updated and
 * rebuild the context menu to reflect the latest state.
 */
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.templates) {
    rebuildContextMenu(changes.templates.newValue || []);
  }
});

// ── Context menu click handler ────────────────────────────

/**
 * Fired when the user clicks a template in the context menu.
 * Finds the matching template, then opens the confirmation window
 * with all relevant data passed as URL query parameters.
 *
 * We use URL params because the confirmation window is a separate page
 * and Chrome doesn't support shared memory between extension pages.
 *
 * @param {object} info - Contains menuItemId, selectionText, pageUrl
 * @param {object} tab  - The tab where the right-click occurred
 */
chrome.contextMenus.onClicked.addListener((info, tab) => {
  // Ignore clicks on the "no templates" placeholder
  if (!info.menuItemId.startsWith('template_')) return;

  const templateId = info.menuItemId.replace('template_', '');

  chrome.storage.local.get(['templates', 'apiKey'], ({ templates, apiKey }) => {
    const template = (templates || []).find(t => t.id === templateId);
    if (!template) return;

    // Send a message to the content script on the active tab.
    // The content script will render the confirmation overlay directly
    // on the page — no separate window needed.
    chrome.tabs.sendMessage(tab.id, {
      type:         'SHOW_CONFIRMATION',
      templateId:   template.id,
      templateName: template.name,
      datasetId:    template.datasetId,
      datasetName:  template.datasetName,
      fieldName:    template.fieldName,
      value:        info.selectionText || '',
      sourceUrl:    tab.url || '',
      sourceTitle:  tab.title || '',
    });
  });
});