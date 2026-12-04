import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const source = fs.readFileSync('extension/background.js', 'utf8');
function fixture(initial = {}) {
  const storage = {...initial};
  const scripts = new Map();
  const listeners = {};
  let failWrite = false;
  const event = name => ({addListener(fn) {listeners[name] = fn;}});
  const chrome = {
    runtime: {id: 'test-extension', onInstalled: event('install'), onStartup: event('startup'), onMessage: event('message')},
    storage: {local: {
      async get(key) {return {[key]: storage[key]};},
      async set(values) {if (failWrite) throw new Error('Storage failed'); Object.assign(storage, values);},
    }},
    scripting: {
      async getRegisteredContentScripts() {return [...scripts.values()];},
      async registerContentScripts(values) {for (const value of values) {assert.ok(!scripts.has(value.id)); scripts.set(value.id, value);}},
      async updateContentScripts(values) {for (const value of values) {assert.ok(scripts.has(value.id)); scripts.set(value.id, value);}},
      async unregisterContentScripts({ids}) {for (const id of ids) scripts.delete(id);},
    },
  };
  vm.runInNewContext(source, {chrome, console});
  const send = payload => new Promise(resolve => assert.equal(listeners.message(payload, {id: chrome.runtime.id}, resolve), true));
  return {storage, scripts, listeners, send, failStorage() {failWrite = true;}};
}

const app = fixture();
await app.listeners.install();
assert.equal(app.scripts.size, 1, 'fresh installation defaults to ON');
const script = [...app.scripts.values()][0];
assert.equal(script.runAt, 'document_start');
assert.equal(script.world, 'MAIN');
assert.equal(script.persistAcrossSessions, true);
assert.deepEqual([...script.matches], ['http://*/pos/ui*', 'https://*/pos/ui*', 'http://*/pos/web*', 'https://*/pos/web*']);
assert.deepEqual([...script.js], ['schema.js', 'pagination.js', 'pos-lite.js']);
assert.deepEqual([...script.css], ['pos-lite.css']);
assert.equal((await app.send({type: 'getEnabled'})).enabled, true);
assert.equal((await app.send({type: 'setEnabled', enabled: false})).enabled, false);
assert.equal(app.scripts.size, 0, 'OFF removes injection for future documents');
assert.equal(app.storage.enabled, false);
await app.listeners.startup();
await app.listeners.install();
assert.equal(app.scripts.size, 0, 'restart/update preserves OFF');
assert.equal((await app.send({type: 'setEnabled', enabled: true})).enabled, true);
assert.equal(app.scripts.size, 1);
assert.equal(app.storage.enabled, true);
const results = await Promise.all([false, true, false].map(enabled => app.send({type: 'setEnabled', enabled})));
assert.ok(results.every(r => r.ok));
assert.equal(app.scripts.size, 0, 'rapid changes serialize in order');
assert.equal(app.storage.enabled, false);
assert.equal((await app.send({type: 'setEnabled', enabled: 'false'})).ok, false);
app.failStorage();
assert.equal((await app.send({type: 'setEnabled', enabled: true})).ok, false);
assert.equal(app.scripts.size, 0, 'failed storage write rolls injection back');
assert.equal(app.storage.enabled, false);
assert.equal(app.listeners.message({type: 'setEnabled', enabled: true}, {id: 'other'}, () => assert.fail('foreign sender')), undefined);

// Exercise popup controls, persistence feedback, and error recovery.
const elements = Object.fromEntries(['enabled', 'status', 'message', 'version'].map(id => [id, {checked: true, disabled: true, textContent: '', addEventListener(name, fn) {this[name] = fn;}}]));
let popupSaved = false, reject = false;
vm.runInNewContext(fs.readFileSync('extension/popup.js', 'utf8'), {
  document: {getElementById: id => elements[id]},
  chrome: {runtime: {getManifest() {return {version: '0.3.0'};}, async sendMessage(payload) {
    if (reject) return {ok: false, error: 'Simulated failure'};
    if (payload.type === 'setEnabled') popupSaved = payload.enabled;
    return {ok: true, enabled: popupSaved};
  }}},
});
await new Promise(resolve => setImmediate(resolve));
assert.equal(elements.enabled.checked, false, 'popup restores persisted OFF');
assert.equal(elements.enabled.disabled, false);
assert.equal(elements.version.textContent, 'v0.3.0');
assert.equal(elements.message.hidden, true, 'no explanatory paragraph in default popup');
elements.enabled.checked = true;
await elements.enabled.change();
assert.equal(popupSaved, true);
assert.equal(elements.status.textContent, 'ON');
assert.match(elements.message.textContent, /Muat ulang/);
reject = true;
elements.enabled.checked = false;
await elements.enabled.change();
assert.equal(elements.enabled.checked, true, 'popup restores last setting on failure');
assert.match(elements.message.textContent, /Gagal menyimpan/);
console.log('Toggle checks passed: default ON, OFF/ON registration, restart/update persistence, rapid changes, rollback, popup state and errors. Chrome APIs mocked; installed Chrome UI not exercised.');
