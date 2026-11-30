'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calculateEMI,
  generateAmortizationSchedule,
  validateApplicationInput,
  evaluateLoanApplication,
} = require('../src/underwriting');
const { createAppServer } = require('../src/server');

test('calculateEMI and amortization schedule balance cleanly to zero', () => {
  const emi = calculateEMI(24000, 6.0, 48);
  assert.ok(emi > 560 && emi < 570, `Expected EMI near 563.64, got ${emi}`);

  const schedule = generateAmortizationSchedule(24000, 6.0, 48);
  assert.equal(schedule.length, 48);
  assert.equal(schedule[schedule.length - 1].remainingBalance, 0);

  const totalPrincipal = schedule.reduce((sum, r) => sum + r.principal, 0);
  assert.ok(Math.abs(totalPrincipal - 24000) < 0.05);
});

test('underwriting engine distinguishes prime, manual review, and declined profiles', () => {
  const prime = evaluateLoanApplication({
    loanPurpose: 'home',
    loanAmount: 300000,
    termMonths: 360,
    downPayment: 60000,
    annualIncome: 160000,
    monthlyHousing: 1500,
    monthlyDebt: 300,
    liquidSavings: 50000,
    creditScore: 780,
    employmentStatus: 'full_time',
    yearsEmployed: 5,
  });
  assert.equal(prime.decision, 'APPROVED');
  assert.ok(prime.riskScore >= 72);

  const borderline = evaluateLoanApplication({
    loanPurpose: 'personal',
    loanAmount: 25000,
    termMonths: 48,
    downPayment: 0,
    annualIncome: 62000,
    monthlyHousing: 1400,
    monthlyDebt: 400,
    liquidSavings: 3000,
    creditScore: 645,
    employmentStatus: 'self_employed',
    yearsEmployed: 1.5,
  });
  assert.equal(borderline.decision, 'MANUAL_REVIEW');

  const highRisk = evaluateLoanApplication({
    loanPurpose: 'personal',
    loanAmount: 45000,
    termMonths: 36,
    downPayment: 0,
    annualIncome: 32000,
    monthlyHousing: 1300,
    monthlyDebt: 600,
    liquidSavings: 200,
    creditScore: 520,
    employmentStatus: 'unemployed',
    yearsEmployed: 0,
  });
  assert.equal(highRisk.decision, 'DECLINED');
  assert.ok(highRisk.hardDeclineReasons.length > 0);
});

test('validateApplicationInput enforces personal fields when required', () => {
  const res = validateApplicationInput(
    {
      loanPurpose: 'personal',
      loanAmount: 10000,
      termMonths: 36,
      annualIncome: 60000,
      creditScore: 720,
    },
    { requirePersonalInfo: true }
  );
  assert.equal(res.valid, false);
  assert.ok(res.errors.length >= 3);
});

test('HTTP API full lifecycle: health, prequalify, create, list, decide, delete', async (t) => {
  const { server, store } = createAppServer({ dbPath: ':memory:', seed: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    store.close();
  });

  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  // 1. Health & seed check
  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.stats.totalCount, 6);

  // 2. Prequalify endpoint
  const preqRes = await fetch(`${baseUrl}/api/prequalify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      loanPurpose: 'auto',
      loanAmount: 30000,
      downPayment: 6000,
      termMonths: 60,
      annualIncome: 90000,
      monthlyHousing: 1500,
      monthlyDebt: 200,
      liquidSavings: 15000,
      creditScore: 750,
      employmentStatus: 'full_time',
      yearsEmployed: 4,
    }),
  });
  assert.equal(preqRes.status, 200);
  const preq = await preqRes.json();
  assert.equal(preq.evaluation.decision, 'APPROVED');
  assert.equal(preq.schedulePreview.length, 12);

  // 3. Submit full application
  const createRes = await fetch(`${baseUrl}/api/applications`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      loanPurpose: 'personal',
      loanAmount: 24000,
      termMonths: 48,
      downPayment: 0,
      applicantName: 'Taylor Swiftwater',
      email: 'taylor@example.com',
      phone: '(415) 555-0101',
      dob: '1992-05-10',
      address: '500 Howard St, San Francisco, CA',
      employmentStatus: 'self_employed',
      employerName: 'Swiftwater Consulting',
      yearsEmployed: 1.2,
      annualIncome: 68000,
      monthlyHousing: 1400,
      monthlyDebt: 450,
      liquidSavings: 5000,
      creditScore: 650,
    }),
  });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.equal(created.application.status, 'MANUAL_REVIEW');
  const refCode = created.application.referenceCode;

  // 4. Underwriter overrides decision to APPROVED
  const decideRes = await fetch(`${baseUrl}/api/applications/${refCode}/decision`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      status: 'APPROVED',
      approvedAmount: 20000,
      interestRate: 9.25,
      notes: 'Verified tax returns and client contracts.',
      decidedBy: 'Alex Rivera, Senior UW',
    }),
  });
  assert.equal(decideRes.status, 200);
  const decided = await decideRes.json();
  assert.equal(decided.application.status, 'APPROVED');
  assert.equal(decided.application.approvedAmount, 20000);
  assert.equal(decided.application.decisionSource, 'MANUAL_UNDERWRITER');
  assert.ok(decided.application.auditLogs.length >= 2);

  // 5. Static HTML served
  const htmlRes = await fetch(`${baseUrl}/`);
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.ok(html.includes('ClarityLend'));

  // 6. Delete application
  const delRes = await fetch(`${baseUrl}/api/applications/${refCode}`, { method: 'DELETE' });
  assert.equal(delRes.status, 200);
});
