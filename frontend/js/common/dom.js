window.SafeTripDom = (() => {
  function escapeHtml(value) {
    if (value === null || value === undefined) {
      return '';
    }
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatCents(cents, currency = 'MAD') {
    const amount = Number.isFinite(Number(cents)) ? Number(cents) / 100 : 0;
    return `${amount.toFixed(2)} ${escapeHtml(currency)}`;
  }

  function parseEurosOrUnitsToCents(rawValue) {
    const normalized = String(rawValue ?? '').trim().replace(',', '.');
    if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
      return null;
    }
    return Math.round(Number(normalized) * 100);
  }

  function getQueryParam(name) {
    const params = new URLSearchParams(window.location.search);
    return params.get(name);
  }

  function showAlert(container, type, message) {
    if (!container) return;
    if (!message) {
      container.innerHTML = '';
      return;
    }
    container.innerHTML = `
      <div class="alert alert-${escapeHtml(type)} alert-dismissible fade show" role="alert">
        ${escapeHtml(message)}
        <button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="Fermer"></button>
      </div>
    `;
  }

  return {
    escapeHtml,
    formatCents,
    parseEurosOrUnitsToCents,
    getQueryParam,
    showAlert,
  };
})();
