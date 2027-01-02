document.addEventListener('DOMContentLoaded', async () => {
  const { escapeHtml, formatCents, getQueryParam, showAlert } = window.SafeTripDom;

  const alertBox = document.getElementById('expenses-alert');
  const subtitleEl = document.getElementById('trip-subtitle');
  const summaryBudgetEl = document.getElementById('summary-budget');
  const summarySpentEl = document.getElementById('summary-spent');
  const summaryRemainingEl = document.getElementById('summary-remaining');
  const summaryCountEl = document.getElementById('summary-count');
  const progressBarEl = document.getElementById('budget-progress-bar');
  const categoriesBoxEl = document.getElementById('summary-categories');
  const balancesTbodyEl = document.getElementById('balances-tbody');
  const expensesTbodyEl = document.getElementById('expenses-tbody');
  const filterCategoryEl = document.getElementById('filter-category');
  const pageInfoEl = document.getElementById('page-info');
  const prevPageBtn = document.getElementById('prev-page-btn');
  const nextPageBtn = document.getElementById('next-page-btn');

  const formTitleEl = document.getElementById('expense-form-title');
  const formEl = document.getElementById('expense-form');
  const cancelEditBtn = document.getElementById('expense-cancel-edit-btn');
  const submitBtn = document.getElementById('expense-submit-btn');
  const labelInput = document.getElementById('expense-label');
  const categorySelect = document.getElementById('expense-category');
  const amountInput = document.getElementById('expense-amount');
  const dateInput = document.getElementById('expense-date');
  const paidBySelect = document.getElementById('expense-paid-by');
  const splitTypeSelect = document.getElementById('expense-split-type');
  const customSharesSection = document.getElementById('custom-shares-section');
  const customSharesList = document.getElementById('custom-shares-list');
  const customSharesHint = document.getElementById('custom-shares-hint');
  const currencyUnitLabel = document.getElementById('currency-unit-label');
  const detailBodyEl = document.getElementById('expense-detail-body');
  const detailModalEl = document.getElementById('expenseDetailModal');
  const detailModal = window.bootstrap ? new window.bootstrap.Modal(detailModalEl) : null;

  const user = await window.SafeTripNavbar.init({ requireAuth: true, activePage: 'trips' });
  if (!user) return;

  const tripId = getQueryParam('tripId');
  if (!tripId) {
    showAlert(alertBox, 'danger', 'Paramètre tripId manquant.');
    return;
  }

  window.SafeTripNavbar.renderTripSubnav(tripId, 'expenses');

  let currency = 'MAD';
  let myRole = 'MEMBER';
  let activeMembers = [];
  let currentPage = 1;
  const pageSize = 20;
  let totalExpenses = 0;
  let editingExpenseId = null;

  function parseDecimalToCents(raw, { allowZero = false } = {}) {
    const str = String(raw ?? '').trim().replace(',', '.');
    if (!/^\d+(\.\d{1,2})?$/.test(str)) {
      return null;
    }
    const [whole, frac = ''] = str.split('.');
    const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
    if (!Number.isSafeInteger(cents)) {
      return null;
    }
    if (!allowZero && cents <= 0) {
      return null;
    }
    return cents;
  }

  function formatCentsForInput(cents) {
    return (Number(cents || 0) / 100).toFixed(2);
  }

  function todayIso() {
    return new Date().toISOString().slice(0, 10);
  }

  function ensureCategoryOption(selectEl, categoryValue) {
    const exists = Array.from(selectEl.options).some((opt) => opt.value === categoryValue);
    if (!exists && categoryValue) {
      const opt = document.createElement('option');
      opt.value = categoryValue;
      opt.textContent = categoryValue;
      selectEl.appendChild(opt);
    }
  }

  function populateMemberControls() {
    paidBySelect.innerHTML = activeMembers.map((m) => `
      <option value="${escapeHtml(m.userId)}">${escapeHtml(m.name)}</option>
    `).join('');

    if (activeMembers.some((m) => m.userId === user.id)) {
      paidBySelect.value = user.id;
    }

    customSharesList.innerHTML = activeMembers.map((m) => `
      <div class="row g-2 align-items-center">
        <div class="col-7 small">${escapeHtml(m.name)}</div>
        <div class="col-5">
          <input class="form-control form-control-sm custom-share-input" data-user-id="${escapeHtml(m.userId)}" type="number" step="0.01" min="0" value="0.00">
        </div>
      </div>
    `).join('');

    customSharesList.querySelectorAll('.custom-share-input').forEach((inp) => {
      inp.addEventListener('input', updateCustomSharesHint);
    });
  }

  function updateCustomSharesHint() {
    if (splitTypeSelect.value !== 'CUSTOM') return;
    const totalCents = parseDecimalToCents(amountInput.value, { allowZero: true }) || 0;
    let sum = 0;
    customSharesList.querySelectorAll('.custom-share-input').forEach((inp) => {
      const val = parseDecimalToCents(inp.value, { allowZero: true });
      if (val !== null) sum += val;
    });
    const diff = totalCents - sum;
    customSharesHint.textContent = diff === 0
      ? `Total OK (${formatCents(sum, currency)})`
      : `Écart restant : ${formatCents(diff, currency)}`;
    customSharesHint.className = diff === 0 ? 'small text-success fw-semibold' : 'small text-danger';
  }

  function toggleSplitSection() {
    if (splitTypeSelect.value === 'CUSTOM') {
      customSharesSection.classList.remove('d-none');
      updateCustomSharesHint();
    } else {
      customSharesSection.classList.add('d-none');
    }
  }

  function resetFormToCreate() {
    editingExpenseId = null;
    formTitleEl.textContent = 'Nouvelle dépense';
    submitBtn.textContent = 'Ajouter la dépense';
    cancelEditBtn.classList.add('d-none');
    formEl.reset();
    dateInput.value = todayIso();
    splitTypeSelect.value = 'EQUAL';
    if (activeMembers.some((m) => m.userId === user.id)) {
      paidBySelect.value = user.id;
    }
    customSharesList.querySelectorAll('.custom-share-input').forEach((inp) => {
      inp.value = '0.00';
    });
    toggleSplitSection();
  }

  async function loadSummaryAndBalances() {
    const [summaryRes, balancesRes] = await Promise.all([
      window.SafeTripApi.get(`/api/trips/${encodeURIComponent(tripId)}/summary`),
      window.SafeTripApi.get(`/api/trips/${encodeURIComponent(tripId)}/balances`),
    ]);

    const summary = summaryRes.data;
    const balances = balancesRes.data || [];
    currency = summary.currency || currency;

    summaryBudgetEl.textContent = formatCents(summary.budgetCents, currency);
    summarySpentEl.textContent = formatCents(summary.spentCents, currency);
    summaryRemainingEl.textContent = formatCents(summary.remainingCents, currency);
    summaryRemainingEl.className = `fs-5 fw-semibold ${summary.remainingCents >= 0 ? 'balance-positive' : 'balance-negative'}`;
    summaryCountEl.textContent = String(summary.expenseCount ?? 0);

    const pct = summary.budgetCents > 0
      ? Math.min(100, Math.round((summary.spentCents / summary.budgetCents) * 100))
      : (summary.spentCents > 0 ? 100 : 0);
    progressBarEl.style.width = `${pct}%`;
    progressBarEl.setAttribute('aria-valuenow', String(pct));
    progressBarEl.className = 'progress-bar';
    if (summary.budgetCents > 0 && summary.spentCents > summary.budgetCents) {
      progressBarEl.classList.add('bg-danger');
    } else if (pct >= 80) {
      progressBarEl.classList.add('bg-warning');
    } else {
      progressBarEl.classList.add('bg-success');
    }

    const byCat = summary.byCategory || [];
    if (byCat.length === 0) {
      categoriesBoxEl.innerHTML = '<span class="text-muted small">Aucune dépense enregistrée par catégorie.</span>';
    } else {
      categoriesBoxEl.innerHTML = byCat.map((item) => {
        ensureCategoryOption(filterCategoryEl, item.category);
        return `<span class="badge bg-light text-dark border">${escapeHtml(item.category)} : ${escapeHtml(formatCents(item.totalCents, currency))} (${escapeHtml(item.count)})</span>`;
      }).join('');
    }

    if (balances.length === 0) {
      balancesTbodyEl.innerHTML = '<tr><td colspan="4" class="text-muted small">Aucun solde à afficher.</td></tr>';
    } else {
      balancesTbodyEl.innerHTML = balances.map((b) => {
        const netClass = b.netCents > 0
          ? 'balance-positive'
          : (b.netCents < 0 ? 'balance-negative' : 'balance-zero');
        const prefix = b.netCents > 0 ? '+' : '';
        const roleBadge = b.role === 'OWNER'
          ? '<span class="badge badge-role-owner ms-1">OWNER</span>'
          : '<span class="badge badge-role-member ms-1">MEMBER</span>';
        const leftBadge = b.status === 'LEFT'
          ? '<span class="badge bg-secondary ms-1">LEFT</span>'
          : '';

        return `
          <tr>
            <td>${escapeHtml(b.name)}${roleBadge}${leftBadge}</td>
            <td class="text-end">${escapeHtml(formatCents(b.paidCents, currency))}</td>
            <td class="text-end">${escapeHtml(formatCents(b.shareCents, currency))}</td>
            <td class="text-end ${netClass}">${escapeHtml(prefix + formatCents(b.netCents, currency))}</td>
          </tr>
        `;
      }).join('');
    }
  }

  async function loadExpensesList() {
    const params = new URLSearchParams({
      page: String(currentPage),
      limit: String(pageSize),
    });
    const cat = filterCategoryEl.value.trim();
    if (cat) {
      params.set('category', cat);
    }

    const res = await window.SafeTripApi.get(`/api/trips/${encodeURIComponent(tripId)}/expenses?${params.toString()}`);
    const expenses = res.data || [];
    totalExpenses = res.total || 0;

    if (expenses.length === 0) {
      expensesTbodyEl.innerHTML = '<tr><td colspan="6" class="text-muted small">Aucune dépense trouvée.</td></tr>';
    } else {
      expensesTbodyEl.innerHTML = expenses.map((exp) => {
        const canEdit = exp.createdBy === user.id || myRole === 'OWNER';
        return `
          <tr>
            <td class="text-nowrap">${escapeHtml(exp.date)}</td>
            <td>${escapeHtml(exp.label)}</td>
            <td><span class="badge bg-light text-dark border">${escapeHtml(exp.category)}</span></td>
            <td>${escapeHtml(exp.paidByName)}</td>
            <td class="text-end fw-semibold text-nowrap">${escapeHtml(formatCents(exp.amountCents, currency))}</td>
            <td class="text-end text-nowrap">
              <button class="btn btn-sm btn-link p-0 me-2 view-exp-btn" data-exp-id="${escapeHtml(exp.id)}" type="button">Détails</button>
              ${canEdit ? `<button class="btn btn-sm btn-link text-secondary p-0 me-2 edit-exp-btn" data-exp-id="${escapeHtml(exp.id)}" type="button">Modifier</button>` : ''}
              ${canEdit ? `<button class="btn btn-sm btn-link text-danger p-0 del-exp-btn" data-exp-id="${escapeHtml(exp.id)}" type="button">Supprimer</button>` : ''}
            </td>
          </tr>
        `;
      }).join('');
    }

    const totalPages = Math.max(1, Math.ceil(totalExpenses / pageSize));
    pageInfoEl.textContent = `Page ${currentPage} / ${totalPages} (${totalExpenses} dépense${totalExpenses > 1 ? 's' : ''})`;
    prevPageBtn.disabled = currentPage <= 1;
    nextPageBtn.disabled = currentPage >= totalPages;

    bindExpenseRowEvents();
  }

  function bindExpenseRowEvents() {
    expensesTbodyEl.querySelectorAll('.view-exp-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await window.SafeTripApi.get(`/api/trips/${encodeURIComponent(tripId)}/expenses/${encodeURIComponent(btn.dataset.expId)}`);
          const exp = res.data;
          detailBodyEl.innerHTML = `
            <dl class="row small mb-3">
              <dt class="col-4">Libellé</dt><dd class="col-8">${escapeHtml(exp.label)}</dd>
              <dt class="col-4">Catégorie</dt><dd class="col-8">${escapeHtml(exp.category)}</dd>
              <dt class="col-4">Montant</dt><dd class="col-8 fw-semibold">${escapeHtml(formatCents(exp.amountCents, currency))}</dd>
              <dt class="col-4">Date</dt><dd class="col-8">${escapeHtml(exp.date)}</dd>
              <dt class="col-4">Payé par</dt><dd class="col-8">${escapeHtml(exp.paidByName)}</dd>
              <dt class="col-4">Créé par</dt><dd class="col-8">${escapeHtml(exp.createdByName)}</dd>
            </dl>
            <h3 class="h6">Répartition des parts</h3>
            <ul class="list-group list-group-flush">
              ${(exp.shares || []).map((s) => `
                <li class="list-group-item d-flex justify-content-between px-0 py-1 small">
                  <span>${escapeHtml(s.name)}</span>
                  <span class="fw-semibold">${escapeHtml(formatCents(s.shareCents, currency))}</span>
                </li>
              `).join('')}
            </ul>
          `;
          if (detailModal) {
            detailModal.show();
          }
        } catch (error) {
          showAlert(alertBox, 'danger', error.message);
        }
      });
    });

    expensesTbodyEl.querySelectorAll('.edit-exp-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        showAlert(alertBox, '', '');
        try {
          const res = await window.SafeTripApi.get(`/api/trips/${encodeURIComponent(tripId)}/expenses/${encodeURIComponent(btn.dataset.expId)}`);
          const exp = res.data;
          editingExpenseId = exp.id;
          formTitleEl.textContent = 'Modifier la dépense';
          submitBtn.textContent = 'Enregistrer les modifications';
          cancelEditBtn.classList.remove('d-none');

          labelInput.value = exp.label;
          ensureCategoryOption(categorySelect, exp.category);
          categorySelect.value = exp.category;
          amountInput.value = formatCentsForInput(exp.amountCents);
          dateInput.value = exp.date;
          if (activeMembers.some((m) => m.userId === exp.paidBy)) {
            paidBySelect.value = exp.paidBy;
          }

          splitTypeSelect.value = 'CUSTOM';
          toggleSplitSection();
          const shareMap = new Map((exp.shares || []).map((s) => [s.userId, s.shareCents]));
          customSharesList.querySelectorAll('.custom-share-input').forEach((inp) => {
            const cents = shareMap.get(inp.dataset.userId) ?? 0;
            inp.value = formatCentsForInput(cents);
          });
          updateCustomSharesHint();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } catch (error) {
          showAlert(alertBox, 'danger', error.message);
        }
      });
    });

    expensesTbodyEl.querySelectorAll('.del-exp-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        showAlert(alertBox, '', '');
        try {
          await window.SafeTripApi.del(`/api/trips/${encodeURIComponent(tripId)}/expenses/${encodeURIComponent(btn.dataset.expId)}`);
          if (editingExpenseId === btn.dataset.expId) {
            resetFormToCreate();
          }
          showAlert(alertBox, 'success', 'Dépense supprimée.');
          await refreshFinanceData();
        } catch (error) {
          showAlert(alertBox, 'danger', error.message);
        }
      });
    });
  }

  async function refreshFinanceData() {
    await Promise.all([loadSummaryAndBalances(), loadExpensesList()]);
  }

  splitTypeSelect.addEventListener('change', toggleSplitSection);
  amountInput.addEventListener('input', updateCustomSharesHint);
  cancelEditBtn.addEventListener('click', resetFormToCreate);
  filterCategoryEl.addEventListener('change', async () => {
    currentPage = 1;
    try {
      await loadExpensesList();
    } catch (error) {
      showAlert(alertBox, 'danger', error.message);
    }
  });

  prevPageBtn.addEventListener('click', async () => {
    if (currentPage <= 1) return;
    currentPage -= 1;
    await loadExpensesList();
  });

  nextPageBtn.addEventListener('click', async () => {
    const totalPages = Math.max(1, Math.ceil(totalExpenses / pageSize));
    if (currentPage >= totalPages) return;
    currentPage += 1;
    await loadExpensesList();
  });

  formEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert(alertBox, '', '');

    const amountCents = parseDecimalToCents(amountInput.value, { allowZero: false });
    if (amountCents === null) {
      showAlert(alertBox, 'danger', 'Le montant doit être un nombre positif valide (max 2 décimales).');
      return;
    }

    const payload = {
      label: labelInput.value.trim(),
      category: categorySelect.value,
      amountCents,
      paidBy: paidBySelect.value,
      date: dateInput.value,
      splitType: splitTypeSelect.value,
    };

    if (splitTypeSelect.value === 'CUSTOM') {
      const shares = [];
      for (const inp of customSharesList.querySelectorAll('.custom-share-input')) {
        const shareCents = parseDecimalToCents(inp.value, { allowZero: true });
        if (shareCents === null) {
          showAlert(alertBox, 'danger', 'Chaque part personnalisée doit être un montant positif ou nul (max 2 décimales).');
          return;
        }
        shares.push({
          userId: inp.dataset.userId,
          shareCents,
        });
      }
      payload.shares = shares;
    }

    try {
      if (editingExpenseId) {
        await window.SafeTripApi.put(
          `/api/trips/${encodeURIComponent(tripId)}/expenses/${encodeURIComponent(editingExpenseId)}`,
          payload
        );
        showAlert(alertBox, 'success', 'Dépense mise à jour.');
      } else {
        await window.SafeTripApi.post(`/api/trips/${encodeURIComponent(tripId)}/expenses`, payload);
        showAlert(alertBox, 'success', 'Dépense ajoutée.');
      }
      resetFormToCreate();
      currentPage = 1;
      await refreshFinanceData();
    } catch (error) {
      showAlert(alertBox, 'danger', error.message);
    }
  });

  try {
    const [tripRes, membersRes] = await Promise.all([
      window.SafeTripApi.get(`/api/trips/${encodeURIComponent(tripId)}`),
      window.SafeTripApi.get(`/api/trips/${encodeURIComponent(tripId)}/members`),
    ]);

    const trip = tripRes.data;
    currency = trip.currency || 'MAD';
    myRole = trip.ownerId === user.id ? 'OWNER' : 'MEMBER';
    subtitleEl.textContent = `${trip.title} — ${trip.destination} (${trip.currency})`;
    currencyUnitLabel.textContent = currency;

    activeMembers = membersRes.data || [];
    populateMemberControls();
    resetFormToCreate();
    await refreshFinanceData();
  } catch (error) {
    showAlert(alertBox, 'danger', error.message);
  }
});
