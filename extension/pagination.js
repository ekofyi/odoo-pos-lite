(() => {
  'use strict';
  const pages = (total, size) => Math.ceil(total / size);
  function plan({total, size, current, target, firstId, lastId, adjacent}) {
    const count = pages(total, size);
    const page = Math.max(0, Math.min(Math.trunc(target), Math.max(0, count - 1)));
    const result = {page, limit: size, offset: 0, order: 'id asc', reverse: false};
    if (!total) return result;
    if (adjacent && page === current + 1 && lastId) result.boundary = ['id', '>', lastId];
    else if (adjacent && page === current - 1 && firstId) {
      result.boundary = ['id', '<', firstId]; result.order = 'id desc'; result.reverse = true;
    } else if (page === count - 1 && page > 0) {
      result.limit = total % size || size; result.order = 'id desc'; result.reverse = true;
    } else result.offset = page * size;
    return result;
  }
  function windowPages(current, count) {
    const selected = new Set([0, count - 1]);
    for (let n = Math.max(0, current - 1); n <= Math.min(count - 1, current + 1); n++) selected.add(n);
    if (current < 3) for (let n = 0; n < Math.min(4, count); n++) selected.add(n);
    if (current > count - 4) for (let n = Math.max(0, count - 4); n < count; n++) selected.add(n);
    return [...selected].filter(n => n >= 0 && n < count).sort((a, b) => a - b);
  }
  function toolbar(go) {
    const el = (tag, className, text) => {
      const node = document.createElement(tag); if (className) node.className = className;
      if (text) node.textContent = text; return node;
    };
    const root = el('nav', 'pos-lite-pagination'); root.setAttribute('aria-label', 'Halaman produk');
    const summary = el('span', 'pl-summary'); summary.setAttribute('aria-live', 'polite');
    const controls = el('div', 'pl-controls'), numbers = el('div', 'pl-numbers');
    const currentPage = el('span', 'pl-current-page');
    const button = (text, label, action) => {
      const node = el('button', 'pl-button', text); node.type = 'button';
      node.title = label; node.setAttribute('aria-label', label); node.onclick = action; return node;
    };
    const first = button('«', 'Halaman pertama', () => go(0));
    first.classList.add('pl-edge');
    const previous = button('‹ Sebelumnya', 'Sebelumnya', () => go('previous'));
    previous.classList.add('pl-previous');
    const next = button('Berikutnya ›', 'Berikutnya', () => go('next'));
    next.classList.add('pl-next');
    const last = button('»', 'Halaman terakhir', () => go('last'));
    last.classList.add('pl-edge');
    controls.append(first, previous, numbers, currentPage, next, last);
    const form = el('form', 'pl-jump'), label = el('label', '', 'Ke halaman');
    const input = el('input'); input.type = 'number'; input.min = '1'; input.step = '1'; input.required = true;
    input.setAttribute('aria-label', 'Nomor halaman'); input.inputMode = 'numeric';
    label.append(input);
    const submit = button('Pergi', 'Pergi ke halaman', () => {}); submit.type = 'submit';
    form.append(label, submit);
    form.onsubmit = event => {
      event.preventDefault(); event.stopPropagation();
      if (input.checkValidity()) go(Number(input.value) - 1);
    };
    // Keep page input's Enter key away from the POS product search handler.
    form.onkeydown = event => event.stopPropagation();
    const meta = el('div', 'pl-meta'); meta.append(summary, form);
    root.append(controls, meta);
    function update(state, size) {
      const count = state.total === null ? null : pages(state.total, size);
      const empty = count === 0, busy = state.busy || count === null;
      root.setAttribute('aria-busy', String(state.busy));
      summary.textContent = state.total === null ? 'Menghitung produk…' : empty ? 'Tidak ada produk' :
        `${(state.page * size + 1).toLocaleString('id-ID')}–${Math.min((state.page + 1) * size, state.total).toLocaleString('id-ID')} dari ${state.total.toLocaleString('id-ID')} produk · Halaman ${state.page + 1} / ${count.toLocaleString('id-ID')}`;
      summary.title = summary.textContent;
      currentPage.textContent = count === null ? '…' : `${empty ? 0 : (state.page + 1).toLocaleString('id-ID')} / ${count.toLocaleString('id-ID')}`;
      currentPage.setAttribute('aria-label', count === null ? 'Menghitung halaman' : `Halaman ${empty ? 0 : state.page + 1} dari ${count}`);
      first.disabled = previous.disabled = busy || empty || state.page === 0;
      next.disabled = last.disabled = busy || empty || state.page >= count - 1;
      input.disabled = submit.disabled = busy || empty;
      input.max = String(Math.max(1, count || 1));
      if (document.activeElement !== input) input.value = String(empty ? 1 : state.page + 1);
      numbers.replaceChildren();
      let prior = -1;
      for (const page of windowPages(state.page, count || 0)) {
        if (prior >= 0 && page - prior > 1) numbers.append(el('span', 'pl-ellipsis', '…'));
        const node = button(String(page + 1), `Halaman ${page + 1}`, () => go(page));
        if (page === state.page) node.setAttribute('aria-current', 'page');
        node.disabled = busy; numbers.append(node); prior = page;
      }
    }
    return {root, update};
  }
  globalThis.__POS_LITE_PAGINATION__ = {pages, plan, windowPages, toolbar};
})();
