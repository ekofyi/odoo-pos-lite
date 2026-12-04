import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const sandbox = {location: {pathname: '/pos/ui', search: '?config_id=60'}, URLSearchParams, performance, setTimeout, odoo: {pos_session_id: 1}};
vm.createContext(sandbox);
for (const file of ['schema.js', 'pagination.js', 'pos-lite.js']) vm.runInContext(fs.readFileSync('extension/' + file, 'utf8'), sandbox);
const pagination = sandbox.__POS_LITE_PAGINATION__;
const size = 60;
assert.equal(pagination.pages(120, size), 2);
assert.equal(pagination.pages(121, size), 3);
assert.equal(pagination.pages(0, size), 0);
let plan = pagination.plan({total: 1000001, size, current: 0, target: 15000, adjacent: false});
assert.equal(plan.offset, 900000); assert.equal(plan.limit, 60);
plan = pagination.plan({total: 121, size, current: 1, target: 2, adjacent: false});
assert.equal(plan.limit, 1); assert.equal(plan.reverse, true); assert.equal(plan.offset, 0);
plan = pagination.plan({total: 120, size, current: 0, target: 999, adjacent: false});
assert.equal(plan.page, 1); assert.equal(plan.limit, 60);
plan = pagination.plan({total: 121, size, current: 1, target: 0, firstId: 500, lastId: 700, adjacent: true});
assert.deepEqual([...plan.boundary], ['id', '<', 500]); assert.equal(plan.reverse, true);
assert.ok(pagination.windowPages(8000, 16000).length <= 7, 'page controls remain bounded for millions of products');
for (const pathname of ['/pos/ui-other', '/web', '/shop', '/odoo/pos/ui-other']) {
  const unrelated = {location: {pathname}};
  vm.runInNewContext(fs.readFileSync('extension/pos-lite.js', 'utf8'), unrelated);
  assert.equal(unrelated.__POS_LITE__, undefined, 'unrelated path ignored');
}
for (const pathname of ['/odoo/pos/ui', '/database-1/pos/web/']) {
  const prefixed = {location: {pathname}, URLSearchParams, performance, setTimeout, odoo: {pos_session_id: 1}};
  vm.runInNewContext(fs.readFileSync('extension/pos-lite.js', 'utf8'), prefixed);
  assert.ok(prefixed.__POS_LITE__, 'POS endpoint is detected below a deployment prefix');
}
const noSession = {location: {pathname: '/pos/ui'}, URLSearchParams, performance, setTimeout, odoo: {define(name, deps, factory) {factory(() => ({}));}}};
vm.runInNewContext(fs.readFileSync('extension/pos-lite.js', 'utf8'), noSession);
class UnrelatedData {}
noSession.odoo.define('@point_of_sale/app/models/data_service', [], () => ({PosData: UnrelatedData}));
assert.equal(UnrelatedData.prototype.loadInitialData, undefined, 'module is not patched without a valid POS session');

class ProductScreen {setup() {}}
sandbox.odoo.define = (name, deps, factory) => factory(() => ({useState: x => x, useEffect() {}, onMounted() {}, onWillUnmount() {}}));
sandbox.odoo.define('@point_of_sale/app/screens/product_screen/product_screen', [], () => ({ProductScreen}));
let catalog = Array.from({length: 125}, (_, i) => ({id: 10 + i * 3, name: 'Product ' + i, raw: {}}));
let counts = 0, reads = [], delayed = null;
const matches = (row, domain) => domain.every(token => {
  if (!Array.isArray(token)) return true;
  const [field, op, value] = token;
  if (field === 'id' && op === '>') return row.id > value;
  if (field === 'id' && op === '<') return row.id < value;
  if (field === 'id' && op === 'not in') return !value.includes(row.id);
  return true;
});
const screen = new ProductScreen();
screen.pos = {
  searchProductWord: '', selectedCategory: null, hiddenProductIds: new Set([10]), session: {_pos_special_products_ids: [13]},
  config: {raw: {company_id: 1}},
  models: {'product.product': {get: id => catalog.find(row => row.id === id)}},
  notification: {add: error => {throw new Error('Unexpected notification: ' + error);}},
  async _loadMissingPricelistItems() {},
  data: {
    orm: {silent: {async call(model, method, args) {
      assert.equal(model, 'product.product'); assert.equal(method, 'search_count'); counts++;
      return catalog.filter(row => matches(row, args[0])).length;
    }}},
    async searchRead(model, domain, fields, options) {
      assert.equal(model, 'product.product'); assert.ok(options.limit <= 60);
      reads.push(options);
      const rows = catalog.filter(row => matches(row, domain)).sort((a, b) => options.order === 'id desc' ? b.id - a.id : a.id - b.id);
      if (delayed) await delayed;
      return rows.slice(options.offset || 0, (options.offset || 0) + options.limit);
    },
  },
};
screen.setup();
await screen.loadProductFromDB();
assert.equal(screen.litePage.total, 123); assert.equal(screen.litePage.page, 0);
assert.equal(screen.litePage.ids.length, 60); assert.equal(screen.litePage.ids[0], 16);
await screen.loadProductFromDB('next');
assert.equal(screen.litePage.page, 1); assert.equal(screen.litePage.ids[0], 196);
await screen.loadProductFromDB('next');
assert.equal(screen.litePage.page, 2); assert.equal(screen.litePage.ids.length, 3); assert.equal(screen.litePage.hasNext, false);
await screen.loadProductFromDB('previous');
assert.equal(screen.litePage.page, 1); assert.equal(screen.litePage.ids.length, 60); assert.equal(screen.litePage.ids[0], 196);
await screen.loadProductFromDB(0);
await screen.loadProductFromDB(1);
assert.equal(reads.at(-1).offset, 60, 'direct page uses one bounded offset read');
await screen.loadProductFromDB('last');
assert.equal(screen.litePage.page, 2); assert.equal(screen.litePage.ids.length, 3); assert.equal(reads.at(-1).limit, 3);
assert.equal(counts, 1, 'reuses count for unchanged filter');
screen.pos.searchProductWord = 'different filter';
await screen.loadProductFromDB();
assert.equal(counts, 2); assert.equal(screen.litePage.page, 0);

// A filter changed while a read was pending; only the newest result commits.
let release;
delayed = new Promise(resolve => {release = resolve;});
const old = screen.loadProductFromDB('next');
await new Promise(resolve => setImmediate(resolve));
screen.pos.searchProductWord = 'newest filter';
const newest = screen.loadProductFromDB();
release(); delayed = null;
await Promise.all([old, newest]);
assert.equal(screen.litePage.page, 0); assert.equal(screen.litePage.busy, false);

catalog = []; screen.liteCount = null;
await screen.loadProductFromDB();
assert.equal(screen.litePage.total, 0); assert.equal(screen.litePage.ids.length, 0); assert.equal(screen.litePage.hasNext, false);
console.log('Pagination checks passed: exact/partial/empty pages, bounded distant jump, keyset next/previous, last page, exclusions, count cache, filter reset and stale request suppression.');
