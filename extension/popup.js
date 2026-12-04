'use strict';
const toggle = document.getElementById('enabled');
const status = document.getElementById('status');
const message = document.getElementById('message');
document.getElementById('version').textContent = 'v' + chrome.runtime.getManifest().version;
function feedback(text) {
  message.textContent = text;
  message.hidden = !text;
}
let saved = true;
function render(enabled) {
  saved = enabled;
  toggle.checked = enabled;
  status.textContent = enabled ? 'ON' : 'OFF';
}
async function request(payload) {
  const result = await chrome.runtime.sendMessage(payload);
  if (!result?.ok) throw new Error(result?.error || 'Ekstensi belum siap.');
  return result.enabled;
}
toggle.addEventListener('change', async () => {
  const enabled = toggle.checked;
  toggle.disabled = true;
  try {
    render(await request({type: 'setEnabled', enabled}));
    feedback('Muat ulang POS untuk menerapkan.');
  } catch (error) {
    render(saved);
    feedback('Gagal menyimpan. Coba lagi.');
  } finally {
    toggle.disabled = false;
  }
});
request({type: 'getEnabled'}).then(enabled => {
  render(enabled);
  toggle.disabled = false;
  feedback('');
}).catch(error => {
  status.textContent = 'Tidak tersedia';
  feedback('Gagal membaca pengaturan. Buka ulang popup.');
});
