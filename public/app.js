(() => {
  'use strict';

  const state = {
    config: { purposes: {}, employmentTypes: {} },
    calc: {
      loanPurpose: 'auto',
      loanAmount: 35000,
      downPayment: 5000,
      termMonths: 60,
      annualIncome: 95000,
      employmentStatus: 'full_time',
      yearsEmployed: 3.5,
      monthlyHousing: 1600,
      monthlyDebt: 350,
      liquidSavings: 18000,
      creditScore: 740,
    },
    wizardStep: 1,
    applications: [],
    stats: null,
    selectedRef: null,
    uwFilters: { status: '', purpose: '', q: '' },
    scheduleMode: 'yearly',
  };

  // Formatting helpers
  const fmtMoney = (n) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0,
    }).format(Number(n || 0));

  const fmtMoneyExact = (n) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number(n || 0));

  const fmtDate = (iso) => {
    if (!iso) return '—';
    return new Date(iso).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  };

  const statusLabel = (status) => {
    if (status === 'APPROVED') return 'Approved';
    if (status === 'MANUAL_REVIEW') return 'Manual Review';
    if (status === 'DECLINED') return 'Declined';
    return status;
  };

  const escapeHtml = (str) =>
    String(str ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');

  function showToast(msg, type = 'info') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = msg;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3400);
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  // Navigation
  function switchView(viewName) {
    document.querySelectorAll('.view').forEach((el) => el.classList.remove('active'));
    const target = document.getElementById(`view-${viewName}`);
    if (target) target.classList.add('active');

    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.nav === viewName);
    });

    if (viewName === 'tracker') {
      loadApplicationsList().then(() => {
        if (!state.selectedRef && state.applications.length > 0) {
          loadTrackedApplication(state.applications[0].referenceCode);
        }
      });
    } else if (viewName === 'underwriter') {
      loadApplicationsList();
    } else if (viewName === 'apply') {
      updateWizardPreview();
    }
  }

  // Initialize config & initial data
  async function init() {
    try {
      const [cfg, health] = await Promise.all([api('/api/config'), api('/api/health')]);
      state.config = cfg;
      if (health.stats) {
        updateHeaderStats(health.stats);
      }
      renderCalculatorControls();
      renderWizardSelects();
      renderUnderwriterPurposeFilter();
      await runCalculatorEvaluation();
      await loadApplicationsList();
    } catch (err) {
      showToast(`Failed to connect to backend: ${err.message}`, 'error');
    }
  }

  function updateHeaderStats(stats) {
    state.stats = stats;
    const badge = document.getElementById('nav-review-count');
    if (badge) badge.textContent = String(stats.reviewCount || 0);
  }

  // ==================== VIEW 1: CALCULATOR ====================
  function renderCalculatorControls() {
    const purposeWrap = document.getElementById('calc-purpose-pills');
    const purposes = state.config.purposes;
    purposeWrap.innerHTML = Object.entries(purposes)
      .map(
        ([key, p]) =>
          `<button type="button" class="pill ${state.calc.loanPurpose === key ? 'active' : ''}" data-purpose="${key}">${escapeHtml(p.label)}</button>`
      )
      .join('');

    purposeWrap.querySelectorAll('.pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.purpose;
        const cfg = purposes[key];
        state.calc.loanPurpose = key;
        if (state.calc.loanAmount < cfg.minAmount || state.calc.loanAmount > cfg.maxAmount) {
          state.calc.loanAmount = Math.min(cfg.maxAmount, Math.max(cfg.minAmount, Math.round((cfg.minAmount + cfg.maxAmount * 0.2) / 1000) * 1000));
        }
        if (!cfg.allowedTerms.includes(state.calc.termMonths)) {
          state.calc.termMonths = cfg.allowedTerms[Math.min(2, cfg.allowedTerms.length - 1)];
        }
        if (!cfg.requiresDownPayment) {
          state.calc.downPayment = 0;
        } else if (state.calc.downPayment === 0) {
          state.calc.downPayment = Math.round(state.calc.loanAmount * 0.15);
        }
        renderCalculatorControls();
        scheduleCalculatorEval();
      });
    });

    const pCfg = purposes[state.calc.loanPurpose] || Object.values(purposes)[0];
    const amtRange = document.getElementById('calc-amount-range');
    const amtInput = document.getElementById('calc-amount');
    amtRange.min = pCfg.minAmount;
    amtRange.max = Math.min(pCfg.maxAmount, state.calc.loanPurpose === 'home' ? 1200000 : pCfg.maxAmount);
    amtRange.step = pCfg.minAmount >= 10000 ? 1000 : 500;
    amtRange.value = Math.min(Number(amtRange.max), state.calc.loanAmount);
    amtInput.value = state.calc.loanAmount;
    document.getElementById('calc-amount-display').textContent = fmtMoney(state.calc.loanAmount);

    const downGroup = document.getElementById('calc-down-group');
    const downRange = document.getElementById('calc-down-range');
    const downInput = document.getElementById('calc-down');
    downGroup.style.opacity = pCfg.requiresDownPayment ? '1' : '0.6';
    downRange.max = Math.max(5000, Math.round(state.calc.loanAmount * 0.5));
    downRange.value = Math.min(Number(downRange.max), state.calc.downPayment);
    downInput.value = state.calc.downPayment;
    document.getElementById('calc-down-display').textContent = fmtMoney(state.calc.downPayment);

    const termWrap = document.getElementById('calc-term-pills');
    termWrap.innerHTML = pCfg.allowedTerms
      .map(
        (m) =>
          `<button type="button" class="pill ${state.calc.termMonths === m ? 'active' : ''}" data-term="${m}">${m} mos (${(m / 12).toFixed(m % 12 === 0 ? 0 : 1)} yr)</button>`
      )
      .join('');

    termWrap.querySelectorAll('.pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.calc.termMonths = Number(btn.dataset.term);
        renderCalculatorControls();
        scheduleCalculatorEval();
      });
    });

    const empSel = document.getElementById('calc-employment');
    if (empSel.options.length === 0) {
      empSel.innerHTML = Object.entries(state.config.employmentTypes)
        .map(([k, v]) => `<option value="${k}">${escapeHtml(v.label)}</option>`)
        .join('');
    }
    empSel.value = state.calc.employmentStatus;
    updateCreditBadge(state.calc.creditScore);
  }

  function updateCreditBadge(score) {
    const pill = document.getElementById('calc-credit-tier');
    let tier = 'High Risk';
    let bg = '#fff1f2';
    let color = '#e11d48';
    if (score >= 760) { tier = 'Exceptional'; bg = '#ecfdf5'; color = '#059669'; }
    else if (score >= 700) { tier = 'Good'; bg = '#ecfdf5'; color = '#059669'; }
    else if (score >= 640) { tier = 'Fair'; bg = '#fffbeb'; color = '#d97706'; }
    else if (score >= 580) { tier = 'Subprime'; bg = '#fffbeb'; color = '#d97706'; }
    pill.textContent = `${score} · ${tier}`;
    pill.style.background = bg;
    pill.style.color = color;
  }

  let calcTimer = null;
  function scheduleCalculatorEval() {
    clearTimeout(calcTimer);
    calcTimer = setTimeout(runCalculatorEvaluation, 140);
  }

  async function runCalculatorEvaluation() {
    try {
      const { evaluation } = await api('/api/prequalify', {
        method: 'POST',
        body: JSON.stringify(state.calc),
      });
      renderCalculatorResult(evaluation);
    } catch (err) {
      document.getElementById('calc-summary-text').textContent = err.message;
    }
  }

  function renderCalculatorResult(ev) {
    const badge = document.getElementById('calc-decision-badge');
    badge.className = `status-pill status-${ev.decision}`;
    badge.textContent =
      ev.decision === 'APPROVED'
        ? 'Likely Approved'
        : ev.decision === 'MANUAL_REVIEW'
          ? 'Manual Review'
          : 'Not Eligible';

    const arc = document.getElementById('calc-gauge-arc');
    const arcLen = 270;
    const offset = arcLen - (arcLen * Math.max(0, Math.min(100, ev.riskScore))) / 100;
    arc.style.strokeDashoffset = String(offset);
    arc.style.stroke =
      ev.decision === 'APPROVED' ? '#059669' : ev.decision === 'MANUAL_REVIEW' ? '#d97706' : '#e11d48';

    document.getElementById('calc-score-number').textContent = String(ev.riskScore);
    document.getElementById('calc-summary-text').textContent = ev.decisionSummary;
    document.getElementById('calc-emi').textContent = fmtMoneyExact(ev.monthlyPayment);
    document.getElementById('calc-apr').textContent = `${ev.interestRate.toFixed(2)}%`;
    document.getElementById('calc-dti').textContent = `${ev.dtiPct.toFixed(1)}%`;
    document.getElementById('calc-interest').textContent = fmtMoney(ev.totalInterest);
    document.getElementById('calc-max-loan').textContent = fmtMoney(ev.maxAffordableLoan);

    const factorsEl = document.getElementById('calc-factors');
    factorsEl.innerHTML = ev.factors
      .map(
        (f) => `
      <div class="factor-row factor-${f.status}">
        <div class="factor-icon">${f.status === 'pass' ? '✓' : f.status === 'warn' ? '!' : '✕'}</div>
        <div style="flex:1">
          <div class="factor-title-row">
            <span>${escapeHtml(f.label)}</span>
            <span>${escapeHtml(f.impact)}</span>
          </div>
          <div class="factor-detail">${escapeHtml(f.detail)}</div>
        </div>
      </div>`
      )
      .join('');
  }

  function bindCalculatorEvents() {
    const syncAmount = (val) => {
      state.calc.loanAmount = Math.max(500, Number(val) || 0);
      document.getElementById('calc-amount').value = state.calc.loanAmount;
      document.getElementById('calc-amount-range').value = Math.min(
        Number(document.getElementById('calc-amount-range').max),
        state.calc.loanAmount
      );
      document.getElementById('calc-amount-display').textContent = fmtMoney(state.calc.loanAmount);
      scheduleCalculatorEval();
    };

    const syncDown = (val) => {
      state.calc.downPayment = Math.max(0, Number(val) || 0);
      document.getElementById('calc-down').value = state.calc.downPayment;
      document.getElementById('calc-down-range').value = Math.min(
        Number(document.getElementById('calc-down-range').max),
        state.calc.downPayment
      );
      document.getElementById('calc-down-display').textContent = fmtMoney(state.calc.downPayment);
      scheduleCalculatorEval();
    };

    document.getElementById('calc-amount-range').addEventListener('input', (e) => syncAmount(e.target.value));
    document.getElementById('calc-amount').addEventListener('input', (e) => syncAmount(e.target.value));
    document.getElementById('calc-down-range').addEventListener('input', (e) => syncDown(e.target.value));
    document.getElementById('calc-down').addEventListener('input', (e) => syncDown(e.target.value));

    const bindField = (id, key, parser = Number) => {
      document.getElementById(id).addEventListener('input', (e) => {
        state.calc[key] = parser(e.target.value);
        if (key === 'creditScore') updateCreditBadge(state.calc.creditScore);
        scheduleCalculatorEval();
      });
    };

    bindField('calc-income', 'annualIncome');
    bindField('calc-employment', 'employmentStatus', String);
    bindField('calc-housing', 'monthlyHousing');
    bindField('calc-debt', 'monthlyDebt');
    bindField('calc-savings', 'liquidSavings');
    bindField('calc-years', 'yearsEmployed');
    bindField('calc-credit', 'creditScore');

    const carryToWizard = () => {
      copyCalculatorToWizard();
      switchView('apply');
    };
    document.getElementById('calc-apply-btn').addEventListener('click', carryToWizard);
    document.getElementById('hero-start-apply').addEventListener('click', carryToWizard);
  }

  // ==================== VIEW 2: APPLICATION WIZARD ====================
  function renderWizardSelects() {
    const purposeSel = document.getElementById('app-purpose');
    purposeSel.innerHTML = Object.entries(state.config.purposes)
      .map(([k, p]) => `<option value="${k}">${escapeHtml(p.label)}</option>`)
      .join('');

    const empSel = document.getElementById('app-employment');
    empSel.innerHTML = Object.entries(state.config.employmentTypes)
      .map(([k, v]) => `<option value="${k}">${escapeHtml(v.label)}</option>`)
      .join('');

    copyCalculatorToWizard();
  }

  function updateWizardTermsForPurpose(purposeKey, preferredTerm) {
    const cfg = state.config.purposes[purposeKey];
    if (!cfg) return;
    const termSel = document.getElementById('app-term');
    termSel.innerHTML = cfg.allowedTerms
      .map((m) => `<option value="${m}">${m} months (${(m / 12).toFixed(m % 12 === 0 ? 0 : 1)} yrs)</option>`)
      .join('');
    if (preferredTerm && cfg.allowedTerms.includes(Number(preferredTerm))) {
      termSel.value = String(preferredTerm);
    }
    document.getElementById('app-amount-hint').textContent = `Allowed range: ${fmtMoney(cfg.minAmount)} – ${fmtMoney(cfg.maxAmount)}`;
  }

  function copyCalculatorToWizard() {
    document.getElementById('app-purpose').value = state.calc.loanPurpose;
    updateWizardTermsForPurpose(state.calc.loanPurpose, state.calc.termMonths);
    document.getElementById('app-amount').value = state.calc.loanAmount;
    document.getElementById('app-down').value = state.calc.downPayment;
    document.getElementById('app-employment').value = state.calc.employmentStatus;
    document.getElementById('app-years').value = state.calc.yearsEmployed;
    document.getElementById('app-income').value = state.calc.annualIncome;
    document.getElementById('app-housing').value = state.calc.monthlyHousing;
    document.getElementById('app-debt').value = state.calc.monthlyDebt;
    document.getElementById('app-savings').value = state.calc.liquidSavings;
    document.getElementById('app-credit').value = state.calc.creditScore;
    setWizardStep(1);
    document.getElementById('apply-wizard-container').classList.remove('hidden');
    document.getElementById('apply-result-container').classList.add('hidden');
    updateWizardPreview();
  }

  function getWizardFormData() {
    const form = document.getElementById('loan-application-form');
    const fd = new FormData(form);
    return {
      loanPurpose: fd.get('loanPurpose'),
      loanAmount: Number(fd.get('loanAmount')),
      termMonths: Number(fd.get('termMonths')),
      downPayment: Number(fd.get('downPayment') || 0),
      applicantName: String(fd.get('applicantName') || '').trim(),
      email: String(fd.get('email') || '').trim(),
      phone: String(fd.get('phone') || '').trim(),
      dob: String(fd.get('dob') || '').trim(),
      address: String(fd.get('address') || '').trim(),
      employmentStatus: fd.get('employmentStatus'),
      employerName: String(fd.get('employerName') || '').trim(),
      yearsEmployed: Number(fd.get('yearsEmployed') || 0),
      annualIncome: Number(fd.get('annualIncome') || 0),
      monthlyHousing: Number(fd.get('monthlyHousing') || 0),
      monthlyDebt: Number(fd.get('monthlyDebt') || 0),
      liquidSavings: Number(fd.get('liquidSavings') || 0),
      creditScore: Number(fd.get('creditScore') || 700),
    };
  }

  let wizTimer = null;
  function updateWizardPreview() {
    clearTimeout(wizTimer);
    wizTimer = setTimeout(async () => {
      const payload = getWizardFormData();
      try {
        const { evaluation } = await api('/api/prequalify', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        document.getElementById('wiz-prev-principal').textContent = fmtMoney(evaluation.financedAmount);
        document.getElementById('wiz-prev-apr').textContent = `${evaluation.interestRate.toFixed(2)}%`;
        document.getElementById('wiz-prev-emi').textContent = fmtMoneyExact(evaluation.monthlyPayment);
        document.getElementById('wiz-prev-dti').textContent = `${evaluation.dtiPct.toFixed(1)}%`;
        document.getElementById('wiz-prev-score').textContent = `${evaluation.riskScore} / 100`;
        const badge = document.getElementById('wizard-preview-badge');
        badge.className = `status-pill status-${evaluation.decision}`;
        badge.textContent = statusLabel(evaluation.decision);
      } catch {
        document.getElementById('wizard-preview-badge').className = 'status-pill';
        document.getElementById('wizard-preview-badge').textContent = 'Check Inputs';
      }
    }, 150);
  }

  function setWizardStep(step) {
    state.wizardStep = step;
    document.querySelectorAll('.wizard-step').forEach((panel) => {
      panel.classList.toggle('active', Number(panel.dataset.stepPanel) === step);
    });
    document.querySelectorAll('#wizard-stepper .step-item').forEach((item) => {
      const s = Number(item.dataset.step);
      item.classList.toggle('active', s === step);
      item.classList.toggle('done', s < step);
    });
    document.getElementById('wizard-prev').disabled = step === 1;
    document.getElementById('wizard-next').classList.toggle('hidden', step === 4);
    document.getElementById('wizard-submit').classList.toggle('hidden', step !== 4);
    hideApplyError();

    if (step === 4) {
      renderWizardReviewSummary();
    }
  }

  function showApplyError(msg) {
    const el = document.getElementById('apply-error-banner');
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  function hideApplyError() {
    document.getElementById('apply-error-banner').classList.add('hidden');
  }

  function validateCurrentWizardStep(step) {
    const d = getWizardFormData();
    const pCfg = state.config.purposes[d.loanPurpose];
    if (step === 1) {
      if (!pCfg || d.loanAmount < pCfg.minAmount || d.loanAmount > pCfg.maxAmount) {
        return `${pCfg ? pCfg.label : 'Loan'} amount must be between ${fmtMoney(pCfg?.minAmount || 1000)} and ${fmtMoney(pCfg?.maxAmount || 100000)}.`;
      }
      if (d.downPayment < 0 || d.downPayment >= d.loanAmount) {
        return 'Down payment must be zero or less than the requested loan amount.';
      }
    }
    if (step === 2) {
      if (d.applicantName.length < 2) return 'Please enter your full legal name.';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) return 'Please enter a valid email address.';
      if (d.phone.replace(/\D/g, '').length < 7) return 'Please enter a valid phone number.';
      if (!d.dob) return 'Please enter your date of birth.';
      if (d.address.length < 5) return 'Please enter your residential address.';
    }
    if (step === 3) {
      if (!Number.isFinite(d.annualIncome) || d.annualIncome < 0) return 'Please enter a valid annual income.';
      if (d.creditScore < 300 || d.creditScore > 850) return 'Credit score must be between 300 and 850.';
    }
    return null;
  }

  function renderWizardReviewSummary() {
    const d = getWizardFormData();
    const pLabel = state.config.purposes[d.loanPurpose]?.label || d.loanPurpose;
    const empLabel = state.config.employmentTypes[d.employmentStatus]?.label || d.employmentStatus;
    document.getElementById('wizard-review-summary').innerHTML = `
      <div class="review-box">
        <h4>Loan Request</h4>
        <div class="review-line"><span>Purpose</span><strong>${escapeHtml(pLabel)}</strong></div>
        <div class="review-line"><span>Requested Amount</span><strong>${fmtMoney(d.loanAmount)}</strong></div>
        <div class="review-line"><span>Down Payment</span><strong>${fmtMoney(d.downPayment)}</strong></div>
        <div class="review-line"><span>Term</span><strong>${d.termMonths} months</strong></div>
      </div>
      <div class="review-box">
        <h4>Applicant</h4>
        <div class="review-line"><span>Name</span><strong>${escapeHtml(d.applicantName)}</strong></div>
        <div class="review-line"><span>Email</span><strong>${escapeHtml(d.email)}</strong></div>
        <div class="review-line"><span>Phone</span><strong>${escapeHtml(d.phone)}</strong></div>
        <div class="review-line"><span>DOB</span><strong>${escapeHtml(d.dob)}</strong></div>
      </div>
      <div class="review-box">
        <h4>Employment &amp; Income</h4>
        <div class="review-line"><span>Status</span><strong>${escapeHtml(empLabel)}</strong></div>
        <div class="review-line"><span>Employer</span><strong>${escapeHtml(d.employerName || '—')}</strong></div>
        <div class="review-line"><span>Annual Income</span><strong>${fmtMoney(d.annualIncome)}</strong></div>
        <div class="review-line"><span>Tenure</span><strong>${d.yearsEmployed} yrs</strong></div>
      </div>
      <div class="review-box">
        <h4>Credit &amp; Obligations</h4>
        <div class="review-line"><span>Credit Score</span><strong>${d.creditScore}</strong></div>
        <div class="review-line"><span>Housing / mo</span><strong>${fmtMoney(d.monthlyHousing)}</strong></div>
        <div class="review-line"><span>Other Debt / mo</span><strong>${fmtMoney(d.monthlyDebt)}</strong></div>
        <div class="review-line"><span>Liquid Savings</span><strong>${fmtMoney(d.liquidSavings)}</strong></div>
      </div>
    `;
  }

  function bindWizardEvents() {
    document.getElementById('app-purpose').addEventListener('change', (e) => {
      updateWizardTermsForPurpose(e.target.value);
      updateWizardPreview();
    });

    document.getElementById('loan-application-form').addEventListener('input', updateWizardPreview);

    document.getElementById('wizard-prev').addEventListener('click', () => {
      if (state.wizardStep > 1) setWizardStep(state.wizardStep - 1);
    });

    document.getElementById('wizard-next').addEventListener('click', () => {
      const err = validateCurrentWizardStep(state.wizardStep);
      if (err) {
        showApplyError(err);
        return;
      }
      if (state.wizardStep < 4) setWizardStep(state.wizardStep + 1);
    });

    document.getElementById('loan-application-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!document.getElementById('app-consent').checked) {
        showApplyError('Please check the electronic consent box before submitting.');
        return;
      }
      const submitBtn = document.getElementById('wizard-submit');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Submitting...';
      hideApplyError();

      try {
        const payload = getWizardFormData();
        const { application } = await api('/api/applications', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast(`Application ${application.referenceCode} submitted!`, 'success');
        await loadApplicationsList();
        renderApplicationConfirmation(application);
      } catch (err) {
        showApplyError(err.message);
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Submit Application';
      }
    });

    // Demo Autofills
    const fillProfile = (profile) => {
      document.getElementById('app-purpose').value = profile.loanPurpose;
      updateWizardTermsForPurpose(profile.loanPurpose, profile.termMonths);
      document.getElementById('app-amount').value = profile.loanAmount;
      document.getElementById('app-down').value = profile.downPayment;
      document.getElementById('app-name').value = profile.applicantName;
      document.getElementById('app-email').value = profile.email;
      document.getElementById('app-phone').value = profile.phone;
      document.getElementById('app-dob').value = profile.dob;
      document.getElementById('app-address').value = profile.address;
      document.getElementById('app-employment').value = profile.employmentStatus;
      document.getElementById('app-employer').value = profile.employerName;
      document.getElementById('app-years').value = profile.yearsEmployed;
      document.getElementById('app-income').value = profile.annualIncome;
      document.getElementById('app-housing').value = profile.monthlyHousing;
      document.getElementById('app-debt').value = profile.monthlyDebt;
      document.getElementById('app-savings').value = profile.liquidSavings;
      document.getElementById('app-credit').value = profile.creditScore;
      document.getElementById('apply-wizard-container').classList.remove('hidden');
      document.getElementById('apply-result-container').classList.add('hidden');
      updateWizardPreview();
      showToast('Demo applicant details loaded');
    };

    document.getElementById('autofill-prime').addEventListener('click', () => {
      fillProfile({
        loanPurpose: 'home',
        loanAmount: 360000,
        termMonths: 360,
        downPayment: 72000,
        applicantName: 'Nadia Sterling',
        email: 'nadia.sterling@example.com',
        phone: '(415) 555-0199',
        dob: '1990-06-15',
        address: '880 Harrison St, San Francisco, CA',
        employmentStatus: 'full_time',
        employerName: 'Vertex Cloud Corp',
        yearsEmployed: 5.5,
        annualIncome: 158000,
        monthlyHousing: 1750,
        monthlyDebt: 280,
        liquidSavings: 85000,
        creditScore: 792,
      });
    });

    document.getElementById('autofill-review').addEventListener('click', () => {
      fillProfile({
        loanPurpose: 'personal',
        loanAmount: 28000,
        termMonths: 48,
        downPayment: 0,
        applicantName: 'Liam Gallagher-Reed',
        email: 'liam.reed@example.com',
        phone: '(512) 555-0134',
        dob: '1994-10-08',
        address: '210 South Lamar Blvd, Austin, TX',
        employmentStatus: 'self_employed',
        employerName: 'Reed Design Studio',
        yearsEmployed: 1.5,
        annualIncome: 68000,
        monthlyHousing: 1450,
        monthlyDebt: 480,
        liquidSavings: 5200,
        creditScore: 648,
      });
    });
  }

  function renderApplicationConfirmation(app) {
    document.getElementById('apply-wizard-container').classList.add('hidden');
    const resEl = document.getElementById('apply-result-container');
    resEl.classList.remove('hidden');

    const ev = app.evaluation || {};
    resEl.innerHTML = `
      <div class="decision-hero ${app.status}">
        <div>
          <div class="eyebrow" style="color:inherit">Reference ID: ${escapeHtml(app.referenceCode)}</div>
          <h2 style="margin:0 0 6px">${app.status === 'APPROVED' ? 'Congratulations — Conditionally Approved!' : app.status === 'MANUAL_REVIEW' ? 'Queued for Underwriter Review' : 'Application Declined'}</h2>
          <p class="muted-text" style="color:var(--text)">${escapeHtml(ev.decisionSummary || '')}</p>
        </div>
        <span class="status-pill status-${app.status}">${statusLabel(app.status)}</span>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <span class="kpi-label">Approved / Financed</span>
          <strong class="kpi-value">${fmtMoney(app.approvedAmount)}</strong>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Interest Rate (APR)</span>
          <strong class="kpi-value">${app.interestRate.toFixed(2)}%</strong>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Monthly Payment</span>
          <strong class="kpi-value">${fmtMoneyExact(app.monthlyPayment)}</strong>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Underwriting Score</span>
          <strong class="kpi-value">${app.riskScore} / 100</strong>
        </div>
      </div>

      <div class="factors-list">
        ${(ev.factors || [])
          .map(
            (f) => `
          <div class="factor-row factor-${f.status}">
            <div class="factor-icon">${f.status === 'pass' ? '✓' : f.status === 'warn' ? '!' : '✕'}</div>
            <div style="flex:1">
              <div class="factor-title-row"><span>${escapeHtml(f.label)}</span><span>${escapeHtml(f.impact)}</span></div>
              <div class="factor-detail">${escapeHtml(f.detail)}</div>
            </div>
          </div>`
          )
          .join('')}
      </div>

      <div style="display:flex; gap:10px; flex-wrap:wrap;">
        <button class="btn btn-primary" id="conf-track-btn">Open Full Tracker &amp; Amortization</button>
        <button class="btn btn-ghost" id="conf-letter-btn">View Official Decision Letter</button>
        <button class="btn btn-ghost" id="conf-new-btn">Start Another Application</button>
      </div>
    `;

    document.getElementById('conf-track-btn').addEventListener('click', () => {
      switchView('tracker');
      loadTrackedApplication(app.referenceCode);
    });
    document.getElementById('conf-letter-btn').addEventListener('click', () => openDecisionLetter(app));
    document.getElementById('conf-new-btn').addEventListener('click', () => {
      document.getElementById('loan-application-form').reset();
      copyCalculatorToWizard();
    });
  }

  // ==================== VIEW 3: TRACKER & AMORTIZATION ====================
  async function loadTrackedApplication(refCode) {
    if (!refCode) return;
    state.selectedRef = refCode;
    document.getElementById('tracker-search-input').value = refCode;
    const container = document.getElementById('tracker-detail-container');
    container.innerHTML = '<div class="card"><p class="muted-text">Loading application record...</p></div>';

    try {
      const { application, schedule } = await api(`/api/applications/${encodeURIComponent(refCode)}`);
      renderTrackedApplication(application, schedule);
    } catch (err) {
      container.innerHTML = `<div class="card"><div class="alert alert-error">${escapeHtml(err.message)}</div></div>`;
    }
  }

  function renderTrackedApplication(app, schedule) {
    const container = document.getElementById('tracker-detail-container');
    const ev = app.evaluation || {};
    const principal = app.status === 'DECLINED' ? ev.financedAmount || app.loanAmount : app.approvedAmount;
    const totalPaid = schedule.reduce((acc, row) => acc + row.payment, 0);
    const totalInterest = Math.max(0, totalPaid - principal);
    const principalShare = totalPaid > 0 ? Math.round((principal / totalPaid) * 100) : 100;

    container.innerHTML = `
      <div class="decision-hero ${app.status}">
        <div>
          <div class="eyebrow" style="color:inherit">${escapeHtml(app.referenceCode)} &middot; ${escapeHtml(ev.purposeLabel || app.loanPurpose)}</div>
          <h2 style="margin:0 0 4px">${escapeHtml(app.applicantName)} &mdash; ${statusLabel(app.status)}</h2>
          <p class="muted-text" style="color:var(--text)">${escapeHtml(ev.decisionSummary || '')}</p>
          <p class="muted-text" style="margin-top:4px">Decided by: <strong>${escapeHtml(app.decidedBy)}</strong> &middot; Updated ${fmtDate(app.updatedAt)}</p>
        </div>
        <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap;">
          <span class="status-pill status-${app.status}">${statusLabel(app.status)}</span>
          <button class="btn btn-primary btn-sm" id="tracker-letter-btn">Decision Letter</button>
        </div>
      </div>

      ${
        app.underwriterNotes
          ? `<div class="card" style="margin-bottom:20px; border-left:4px solid var(--primary-accent);">
               <strong>Underwriter Note:</strong> ${escapeHtml(app.underwriterNotes)}
             </div>`
          : ''
      }

      <div class="kpi-grid">
        <div class="kpi-card">
          <span class="kpi-label">${app.status === 'DECLINED' ? 'Requested Amount' : 'Approved Principal'}</span>
          <strong class="kpi-value">${fmtMoney(app.status === 'DECLINED' ? app.loanAmount : app.approvedAmount)}</strong>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Interest Rate (APR)</span>
          <strong class="kpi-value">${app.interestRate.toFixed(2)}%</strong>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Monthly Payment</span>
          <strong class="kpi-value">${fmtMoneyExact(app.monthlyPayment)}</strong>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Score / Post-Loan DTI</span>
          <strong class="kpi-value">${app.riskScore}/100 &middot; ${Math.round(app.dtiRatio * 100)}%</strong>
        </div>
      </div>

      <div class="grid-two-asymmetric" style="margin-bottom:20px;">
        <div class="card">
          <div class="card-header">
            <h3>Underwriting Scorecard</h3>
            <span class="muted-text">Credit Score: ${app.creditScore}</span>
          </div>
          <div class="factors-list" style="margin-bottom:12px;">
            ${(ev.factors || [])
              .map(
                (f) => `
              <div class="factor-row factor-${f.status}">
                <div class="factor-icon">${f.status === 'pass' ? '✓' : f.status === 'warn' ? '!' : '✕'}</div>
                <div style="flex:1">
                  <div class="factor-title-row"><span>${escapeHtml(f.label)}</span><span>${escapeHtml(f.impact)}</span></div>
                  <div class="factor-detail">${escapeHtml(f.detail)}</div>
                </div>
              </div>`
              )
              .join('')}
          </div>
          ${
            (ev.recommendations || []).length
              ? `<div class="info-callout"><strong>Next Steps:</strong> ${ev.recommendations.map(escapeHtml).join(' ')}</div>`
              : ''
          }
        </div>

        <div class="card">
          <div class="card-header">
            <h3>Applicant &amp; Audit History</h3>
          </div>
          <div class="review-box" style="margin-bottom:16px;">
            <div class="review-line"><span>Email</span><strong>${escapeHtml(app.email)}</strong></div>
            <div class="review-line"><span>Phone</span><strong>${escapeHtml(app.phone)}</strong></div>
            <div class="review-line"><span>Employer</span><strong>${escapeHtml(app.employerName || '—')}</strong></div>
            <div class="review-line"><span>Annual Income</span><strong>${fmtMoney(app.annualIncome)}</strong></div>
            <div class="review-line"><span>Liquid Savings</span><strong>${fmtMoney(app.liquidSavings)}</strong></div>
            <div class="review-line"><span>Term</span><strong>${app.termMonths} months</strong></div>
          </div>

          <h4 style="margin:0 0 10px; font-size:0.85rem; text-transform:uppercase; color:var(--text-light);">Audit Trail</h4>
          <div class="timeline">
            ${(app.auditLogs || [])
              .map(
                (log) => `
              <div class="timeline-item">
                <div style="font-weight:700; font-size:0.84rem;">${escapeHtml(log.action.replaceAll('_', ' '))}</div>
                <div style="font-size:0.83rem; color:var(--text-muted);">${escapeHtml(log.notes)}</div>
                <div class="timeline-meta">${escapeHtml(log.actor)} &middot; ${fmtDate(log.createdAt)}</div>
              </div>`
              )
              .join('')}
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3>Repayment &amp; Amortization Schedule</h3>
            <p class="muted-text">Total Principal: ${fmtMoney(principal)} &middot; Total Interest: ${fmtMoney(totalInterest)}</p>
          </div>
          <div class="pill-group" id="schedule-mode-pills">
            <button class="pill ${state.scheduleMode === 'yearly' ? 'active' : ''}" data-mode="yearly">Yearly Summary</button>
            <button class="pill ${state.scheduleMode === 'monthly' ? 'active' : ''}" data-mode="monthly">Full Monthly (${schedule.length})</button>
          </div>
        </div>

        <div class="split-bar">
          <div class="split-principal" style="width:${principalShare}%"></div>
          <div class="split-interest" style="width:${100 - principalShare}%"></div>
        </div>
        <div class="legend-row" style="margin-bottom:14px;">
          <span><i class="legend-dot" style="background:var(--primary-accent)"></i>Principal (${principalShare}%)</span>
          <span><i class="legend-dot" style="background:#f59e0b"></i>Interest (${100 - principalShare}%)</span>
        </div>

        <div class="table-wrap" style="max-height:360px; overflow-y:auto;">
          <table class="data-table">
            <thead>
              <tr>
                <th>${state.scheduleMode === 'yearly' ? 'Year' : 'Month'}</th>
                <th>Payment</th>
                <th>Principal</th>
                <th>Interest</th>
                <th>Remaining Balance</th>
              </tr>
            </thead>
            <tbody id="amortization-tbody"></tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('tracker-letter-btn').addEventListener('click', () => openDecisionLetter(app));

    const renderScheduleRows = () => {
      const tbody = document.getElementById('amortization-tbody');
      if (schedule.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="muted-text">No schedule available.</td></tr>';
        return;
      }
      if (state.scheduleMode === 'monthly') {
        tbody.innerHTML = schedule
          .map(
            (r) => `
          <tr>
            <td>Month ${r.month}</td>
            <td>${fmtMoneyExact(r.payment)}</td>
            <td>${fmtMoneyExact(r.principal)}</td>
            <td>${fmtMoneyExact(r.interest)}</td>
            <td><strong>${fmtMoneyExact(r.remainingBalance)}</strong></td>
          </tr>`
          )
          .join('');
      } else {
        const years = [];
        for (let i = 0; i < schedule.length; i += 12) {
          const chunk = schedule.slice(i, i + 12);
          years.push({
            year: Math.floor(i / 12) + 1,
            payment: chunk.reduce((s, r) => s + r.payment, 0),
            principal: chunk.reduce((s, r) => s + r.principal, 0),
            interest: chunk.reduce((s, r) => s + r.interest, 0),
            remainingBalance: chunk[chunk.length - 1].remainingBalance,
          });
        }
        tbody.innerHTML = years
          .map(
            (y) => `
          <tr>
            <td>Year ${y.year}</td>
            <td>${fmtMoneyExact(y.payment)}</td>
            <td>${fmtMoneyExact(y.principal)}</td>
            <td>${fmtMoneyExact(y.interest)}</td>
            <td><strong>${fmtMoneyExact(y.remainingBalance)}</strong></td>
          </tr>`
          )
          .join('');
      }
    };

    renderScheduleRows();
    document.querySelectorAll('#schedule-mode-pills .pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.scheduleMode = btn.dataset.mode;
        document.querySelectorAll('#schedule-mode-pills .pill').forEach((b) => b.classList.toggle('active', b === btn));
        renderScheduleRows();
      });
    });
  }

  function bindTrackerEvents() {
    document.getElementById('tracker-search-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const val = document.getElementById('tracker-search-input').value.trim();
      if (val) loadTrackedApplication(val);
    });
  }

  // ==================== VIEW 4: UNDERWRITER DESK ====================
  function renderUnderwriterPurposeFilter() {
    const sel = document.getElementById('uw-purpose-filter');
    sel.innerHTML =
      '<option value="">All Loan Purposes</option>' +
      Object.entries(state.config.purposes)
        .map(([k, p]) => `<option value="${k}">${escapeHtml(p.label)}</option>`)
        .join('');
  }

  async function loadApplicationsList() {
    const params = new URLSearchParams();
    if (state.uwFilters.status) params.set('status', state.uwFilters.status);
    if (state.uwFilters.purpose) params.set('purpose', state.uwFilters.purpose);
    if (state.uwFilters.q) params.set('q', state.uwFilters.q);

    const data = await api(`/api/applications?${params.toString()}`);
    state.applications = data.applications;
    if (data.stats) {
      updateHeaderStats(data.stats);
      renderUnderwriterKPIs(data.stats);
    }
    renderUnderwriterTable(data.applications);
    renderRecentTrackerChips(data.applications);
  }

  function renderRecentTrackerChips(apps) {
    const wrap = document.getElementById('tracker-recent-chips');
    wrap.innerHTML = apps
      .slice(0, 6)
      .map(
        (a) =>
          `<button type="button" class="ref-chip" data-ref="${escapeHtml(a.referenceCode)}">${escapeHtml(a.referenceCode)} · ${escapeHtml(a.applicantName.split(' ')[0])} (${statusLabel(a.status)})</button>`
      )
      .join('');
    wrap.querySelectorAll('.ref-chip').forEach((btn) => {
      btn.addEventListener('click', () => loadTrackedApplication(btn.dataset.ref));
    });
  }

  function renderUnderwriterKPIs(stats) {
    document.getElementById('kpi-total').textContent = String(stats.totalCount);
    document.getElementById('kpi-rate').textContent = `${stats.approvalRate}%`;
    document.getElementById('kpi-volume').textContent = fmtMoney(stats.totalApprovedVolume);
    document.getElementById('kpi-review').textContent = String(stats.reviewCount);
  }

  function renderUnderwriterTable(apps) {
    const tbody = document.getElementById('uw-table-body');
    if (apps.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8" class="muted-text">No applications match the current filters.</td></tr>';
      return;
    }

    tbody.innerHTML = apps
      .map((a) => {
        const pLabel = state.config.purposes[a.loanPurpose]?.label || a.loanPurpose;
        const barColor = a.riskScore >= 72 ? '#059669' : a.riskScore >= 50 ? '#d97706' : '#e11d48';
        return `
        <tr>
          <td><strong>${escapeHtml(a.referenceCode)}</strong><br><span class="muted-text">${fmtDate(a.createdAt)}</span></td>
          <td><strong>${escapeHtml(a.applicantName)}</strong><br><span class="muted-text">${escapeHtml(a.email)}</span></td>
          <td>${escapeHtml(pLabel)}<br><span class="muted-text">${a.termMonths} mos</span></td>
          <td><strong>${fmtMoney(a.loanAmount)}</strong><br><span class="muted-text">${a.status === 'DECLINED' ? '—' : `${a.interestRate.toFixed(2)}% APR`}</span></td>
          <td>${a.creditScore} / <strong>${Math.round(a.dtiRatio * 100)}%</strong></td>
          <td>
            <div class="score-bar-mini"><div class="score-bar-fill" style="width:${a.riskScore}%; background:${barColor}"></div></div>
            <strong>${a.riskScore}</strong>
          </td>
          <td><span class="status-pill status-${a.status}">${statusLabel(a.status)}</span></td>
          <td>
            <div style="display:flex; gap:6px;">
              <button class="btn btn-sm btn-primary uw-inspect-btn" data-ref="${escapeHtml(a.referenceCode)}">Inspect</button>
              <button class="btn btn-sm btn-ghost uw-track-btn" data-ref="${escapeHtml(a.referenceCode)}">Track</button>
            </div>
          </td>
        </tr>`;
      })
      .join('');

    tbody.querySelectorAll('.uw-inspect-btn').forEach((btn) => {
      btn.addEventListener('click', () => openUnderwriterModal(btn.dataset.ref));
    });
    tbody.querySelectorAll('.uw-track-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchView('tracker');
        loadTrackedApplication(btn.dataset.ref);
      });
    });
  }

  async function openUnderwriterModal(refCode) {
    const backdrop = document.getElementById('uw-modal-backdrop');
    const body = document.getElementById('uw-modal-body');
    backdrop.classList.remove('hidden');
    body.innerHTML = '<p class="muted-text">Loading applicant dossier...</p>';

    try {
      const { application: app } = await api(`/api/applications/${encodeURIComponent(refCode)}`);
      document.getElementById('modal-ref-code').textContent = `${app.referenceCode} · Risk Score ${app.riskScore}/100`;
      document.getElementById('modal-applicant-name').textContent = app.applicantName;
      const ev = app.evaluation || {};
      const defaultAmount = app.approvedAmount > 0 ? app.approvedAmount : ev.financedAmount || app.loanAmount;

      body.innerHTML = `
        <div class="review-grid">
          <div class="review-box">
            <h4>Applicant Profile</h4>
            <div class="review-line"><span>Email</span><strong>${escapeHtml(app.email)}</strong></div>
            <div class="review-line"><span>Employment</span><strong>${escapeHtml(ev.employmentLabel || app.employmentStatus)} (${app.yearsEmployed} yrs)</strong></div>
            <div class="review-line"><span>Employer</span><strong>${escapeHtml(app.employerName || '—')}</strong></div>
            <div class="review-line"><span>Annual Income</span><strong>${fmtMoney(app.annualIncome)}</strong></div>
          </div>
          <div class="review-box">
            <h4>Financial Snapshot</h4>
            <div class="review-line"><span>Requested</span><strong>${fmtMoney(app.loanAmount)} (${app.termMonths} mos)</strong></div>
            <div class="review-line"><span>Down Payment</span><strong>${fmtMoney(app.downPayment)}</strong></div>
            <div class="review-line"><span>Credit Score</span><strong>${app.creditScore}</strong></div>
            <div class="review-line"><span>Housing / Debt</span><strong>${fmtMoney(app.monthlyHousing + app.monthlyDebt)} / mo</strong></div>
          </div>
        </div>

        <div class="factors-list">
          ${(ev.factors || [])
            .map(
              (f) => `
            <div class="factor-row factor-${f.status}">
              <div class="factor-icon">${f.status === 'pass' ? '✓' : f.status === 'warn' ? '!' : '✕'}</div>
              <div style="flex:1">
                <div class="factor-title-row"><span>${escapeHtml(f.label)}</span><span>${escapeHtml(f.impact)}</span></div>
                <div class="factor-detail">${escapeHtml(f.detail)}</div>
              </div>
            </div>`
            )
            .join('')}
        </div>

        <form id="uw-decision-form" class="card" style="background:var(--surface-alt); box-shadow:none;">
          <h3 style="margin-top:0;">Issue Underwriting Decision</h3>
          <div class="form-grid-2">
            <div class="form-group">
              <label for="uw-status-select">Decision</label>
              <select id="uw-status-select">
                <option value="APPROVED" ${app.status === 'APPROVED' ? 'selected' : ''}>Approve Application</option>
                <option value="MANUAL_REVIEW" ${app.status === 'MANUAL_REVIEW' ? 'selected' : ''}>Keep in Manual Review</option>
                <option value="DECLINED" ${app.status === 'DECLINED' ? 'selected' : ''}>Decline Application</option>
              </select>
            </div>
            <div class="form-group">
              <label for="uw-officer-name">Loan Officer Name</label>
              <input type="text" id="uw-officer-name" value="Sarah Jenkins, Senior UW" required />
            </div>
            <div class="form-group">
              <label for="uw-approved-amt">Approved Principal ($)</label>
              <input type="number" id="uw-approved-amt" min="0" step="500" value="${defaultAmount}" />
            </div>
            <div class="form-group">
              <label for="uw-apr">Approved APR (%)</label>
              <input type="number" id="uw-apr" min="1" max="36" step="0.05" value="${app.interestRate}" />
            </div>
          </div>
          <div class="form-group">
            <label for="uw-notes">Underwriter Notes / Conditions</label>
            <textarea id="uw-notes" rows="3" placeholder="e.g. Verified 2 years of W-2 income and cash reserves.">${escapeHtml(app.underwriterNotes)}</textarea>
          </div>
          <div style="display:flex; justify-content:space-between; gap:10px; flex-wrap:wrap;">
            <button type="button" class="btn btn-danger btn-sm" id="uw-delete-btn">Withdraw / Delete</button>
            <div style="display:flex; gap:10px;">
              <button type="button" class="btn btn-ghost" id="uw-cancel-modal">Cancel</button>
              <button type="submit" class="btn btn-primary">Save Decision</button>
            </div>
          </div>
        </form>
      `;

      document.getElementById('uw-cancel-modal').addEventListener('click', closeUnderwriterModal);

      document.getElementById('uw-decision-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const payload = {
            status: document.getElementById('uw-status-select').value,
            decidedBy: document.getElementById('uw-officer-name').value.trim(),
            approvedAmount: Number(document.getElementById('uw-approved-amt').value),
            interestRate: Number(document.getElementById('uw-apr').value),
            notes: document.getElementById('uw-notes').value.trim(),
          };
          const { application: updated } = await api(`/api/applications/${encodeURIComponent(app.referenceCode)}/decision`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          });
          showToast(`${updated.referenceCode} updated to ${statusLabel(updated.status)}`, 'success');
          closeUnderwriterModal();
          await loadApplicationsList();
          if (state.selectedRef === updated.referenceCode) {
            loadTrackedApplication(updated.referenceCode);
          }
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      document.getElementById('uw-delete-btn').addEventListener('click', async () => {
        try {
          await api(`/api/applications/${encodeURIComponent(app.referenceCode)}`, { method: 'DELETE' });
          showToast(`${app.referenceCode} removed`, 'success');
          closeUnderwriterModal();
          if (state.selectedRef === app.referenceCode) state.selectedRef = null;
          await loadApplicationsList();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    } catch (err) {
      body.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
    }
  }

  function closeUnderwriterModal() {
    document.getElementById('uw-modal-backdrop').classList.add('hidden');
  }

  function openDecisionLetter(app) {
    const backdrop = document.getElementById('letter-modal-backdrop');
    const body = document.getElementById('letter-modal-body');
    const ev = app.evaluation || {};
    backdrop.classList.remove('hidden');

    body.innerHTML = `
      <div class="letter-sheet">
        <div class="letter-head">
          <div>
            <strong style="font-size:1.25rem;">ClarityLend Financial</strong>
            <div class="muted-text">Automated &amp; Manual Credit Underwriting Division</div>
          </div>
          <div style="text-align:right; font-size:0.85rem;">
            <div><strong>Ref:</strong> ${escapeHtml(app.referenceCode)}</div>
            <div><strong>Date:</strong> ${fmtDate(app.updatedAt)}</div>
          </div>
        </div>

        <p><strong>Applicant:</strong> ${escapeHtml(app.applicantName)}<br/>
        <strong>Address:</strong> ${escapeHtml(app.address)}<br/>
        <strong>Email:</strong> ${escapeHtml(app.email)}</p>

        <h3 style="margin:18px 0 8px;">Notice of Credit Decision: ${statusLabel(app.status).toUpperCase()}</h3>
        <p>${escapeHtml(ev.decisionSummary || '')}</p>

        ${
          app.status !== 'DECLINED'
            ? `<div class="review-box" style="margin:16px 0;">
                 <div class="review-line"><span>Loan Purpose</span><strong>${escapeHtml(ev.purposeLabel || app.loanPurpose)}</strong></div>
                 <div class="review-line"><span>Approved Principal</span><strong>${fmtMoney(app.approvedAmount)}</strong></div>
                 <div class="review-line"><span>Annual Percentage Rate (APR)</span><strong>${app.interestRate.toFixed(2)}%</strong></div>
                 <div class="review-line"><span>Repayment Term</span><strong>${app.termMonths} monthly installments</strong></div>
                 <div class="review-line"><span>Estimated Monthly Payment</span><strong>${fmtMoneyExact(app.monthlyPayment)}</strong></div>
               </div>`
            : ''
        }

        ${
          app.underwriterNotes
            ? `<p><strong>Underwriter Remarks:</strong> ${escapeHtml(app.underwriterNotes)}</p>`
            : ''
        }

        <p style="margin-top:24px; font-size:0.84rem; color:var(--text-muted);">
          Issued by: <strong>${escapeHtml(app.decidedBy)}</strong> (${escapeHtml(app.decisionSource)})<br/>
          This decision notice reflects underwriting data recorded at the time of evaluation.
        </p>
      </div>
    `;
  }

  function bindUnderwriterEvents() {
    document.querySelectorAll('#uw-status-filters .pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.uwFilters.status = btn.dataset.status;
        document.querySelectorAll('#uw-status-filters .pill').forEach((b) => b.classList.toggle('active', b === btn));
        loadApplicationsList();
      });
    });

    document.getElementById('uw-purpose-filter').addEventListener('change', (e) => {
      state.uwFilters.purpose = e.target.value;
      loadApplicationsList();
    });

    let searchTimer = null;
    document.getElementById('uw-search-input').addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.uwFilters.q = e.target.value;
        loadApplicationsList();
      }, 180);
    });

    document.getElementById('uw-refresh-btn').addEventListener('click', loadApplicationsList);
    document.getElementById('modal-close-btn').addEventListener('click', closeUnderwriterModal);
    document.getElementById('uw-modal-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'uw-modal-backdrop') closeUnderwriterModal();
    });

    document.getElementById('letter-close-btn').addEventListener('click', () => {
      document.getElementById('letter-modal-backdrop').classList.add('hidden');
    });
    document.getElementById('print-letter-btn').addEventListener('click', () => window.print());
  }

  // Global navigation bindings
  document.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', () => switchView(el.dataset.nav));
  });

  bindCalculatorEvents();
  bindWizardEvents();
  bindTrackerEvents();
  bindUnderwriterEvents();
  init();
})();
