'use strict';

// Register the complete MAIN-world loader before the next navigation. Reading
// storage asynchronously inside document_start would race Odoo's module loader.
const scriptId = 'odoo-pos-lite';
const script = {
  id: scriptId,
  // Register on every HTTP(S) page. The page script makes the final endpoint
  // check, so database/reverse-proxy prefixes and arbitrary production hosts
  // do not affect detection.
  matches: ['http://*/*', 'https://*/*'],
  js: ['schema.js', 'pagination.js', 'cache.js', 'catalog.js', 'catalog-sync.js', 'pos-lite.js'],
  css: ['pos-lite.css'],
  runAt: 'document_start',
  world: 'MAIN',
  persistAcrossSessions: true,
};
let pending = Promise.resolve();
function serial(task) {
  const result = pending.then(task);
  pending = result.catch(() => {});
  return result;
}
async function apply(enabled) {
  const all = await chrome.scripting.getRegisteredContentScripts();
  // Remove registrations from older versions of this extension on upgrade.
  const obsolete = all.filter(item => item.id !== scriptId).map(item => item.id);
  if (obsolete.length) await chrome.scripting.unregisterContentScripts({ids: obsolete});
  const registered = all.filter(item => item.id === scriptId);
  if (enabled) {
    if (registered.length) await chrome.scripting.updateContentScripts([script]);
    else await chrome.scripting.registerContentScripts([script]);
  } else if (registered.length) {
    await chrome.scripting.unregisterContentScripts({ids: [scriptId]});
  }
}
async function restore() {
  const {enabled = true} = await chrome.storage.local.get('enabled');
  await apply(enabled !== false);
  return enabled !== false;
}
chrome.runtime.onInstalled.addListener(() => serial(restore).catch(console.error));
chrome.runtime.onStartup.addListener(() => serial(restore).catch(console.error));
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !['getEnabled', 'setEnabled'].includes(message?.type)) return;
  serial(async () => {
    if (message.type === 'getEnabled') return restore();
    if (typeof message.enabled !== 'boolean') throw new Error('Invalid toggle value.');
    const {enabled: previous = true} = await chrome.storage.local.get('enabled');
    await apply(message.enabled);
    try {
      await chrome.storage.local.set({enabled: message.enabled});
    } catch (error) {
      await apply(previous !== false);
      throw error;
    }
    return message.enabled;
  }).then(enabled => reply({ok: true, enabled}), error => reply({ok: false, error: String(error)}));
  return true;
});
