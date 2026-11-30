const form = document.querySelector('#setup-form');
const errorBox = document.querySelector('#setup-error');
const saveButton = document.querySelector('#save');

window.qrStationSetup.onDefaults(defaults => {
  if (!form.elements.publicUrl.value) form.elements.publicUrl.placeholder = `Example: http://${defaults.address}:${defaults.port}`;
  form.elements.port.value = defaults.port || 3000;
  form.elements.shopName.value = defaults.shopName || 'My Print Shop';
  form.elements.publicUrl.value = defaults.publicUrl || '';
  form.elements.launchAtLogin.checked = Boolean(defaults.launchAtLogin);
  if (defaults.editing) {
    form.elements.adminPassword.required = false;
    form.elements.adminPassword.placeholder = 'Leave blank to keep your current password';
    document.querySelector('[data-password-caption]').textContent = 'New admin password (optional)';
    saveButton.innerHTML = 'Save settings & restart <span>→</span>';
  }
  if (defaults.error) errorBox.textContent = defaults.error;
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  errorBox.textContent = '';
  saveButton.disabled = true;
  saveButton.textContent = 'Starting the local service…';
  try {
    const result = await window.qrStationSetup.save({
      shopName: form.elements.shopName.value,
      adminPassword: form.elements.adminPassword.value,
      port: form.elements.port.value,
      publicUrl: form.elements.publicUrl.value,
      launchAtLogin: form.elements.launchAtLogin.checked
    });
    errorBox.textContent = `Ready. Customer page: ${result.customerUrl}`;
  } catch (error) {
    errorBox.textContent = error.message || 'Setup could not be completed. Check the settings and try again.';
    saveButton.disabled = false;
    saveButton.innerHTML = 'Start Print Station <span>→</span>';
  }
});
