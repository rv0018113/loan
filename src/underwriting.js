'use strict';

const LOAN_PURPOSES = {
  home: {
    label: 'Home Mortgage',
    baseApr: 6.15,
    minAmount: 25000,
    maxAmount: 2000000,
    allowedTerms: [120, 180, 240, 360],
    maxDti: 0.43,
    requiresDownPayment: true,
    minDownPaymentPct: 0.05,
  },
  auto: {
    label: 'Auto Loan',
    baseApr: 6.75,
    minAmount: 5000,
    maxAmount: 150000,
    allowedTerms: [24, 36, 48, 60, 72],
    maxDti: 0.45,
    requiresDownPayment: true,
    minDownPaymentPct: 0.05,
  },
  personal: {
    label: 'Personal Loan',
    baseApr: 9.5,
    minAmount: 1000,
    maxAmount: 100000,
    allowedTerms: [12, 24, 36, 48, 60],
    maxDti: 0.42,
    requiresDownPayment: false,
    minDownPaymentPct: 0,
  },
  business: {
    label: 'Small Business',
    baseApr: 8.75,
    minAmount: 10000,
    maxAmount: 500000,
    allowedTerms: [12, 24, 36, 48, 60, 84],
    maxDti: 0.45,
    requiresDownPayment: false,
    minDownPaymentPct: 0,
  },
  education: {
    label: 'Education Loan',
    baseApr: 5.9,
    minAmount: 2000,
    maxAmount: 250000,
    allowedTerms: [36, 60, 84, 120],
    maxDti: 0.48,
    requiresDownPayment: false,
    minDownPaymentPct: 0,
  },
};

const EMPLOYMENT_TYPES = {
  full_time: { label: 'Full-Time Salaried', scoreBonus: 12, stabilityThresholdYears: 1 },
  self_employed: { label: 'Self-Employed / Business Owner', scoreBonus: 6, stabilityThresholdYears: 2 },
  part_time: { label: 'Part-Time', scoreBonus: 2, stabilityThresholdYears: 2 },
  retired: { label: 'Retired / Pension', scoreBonus: 9, stabilityThresholdYears: 0 },
  student: { label: 'Student', scoreBonus: 0, stabilityThresholdYears: 0 },
  unemployed: { label: 'Unemployed', scoreBonus: -18, stabilityThresholdYears: 0 },
};

function roundCurrency(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

/**
 * Standard fixed-rate monthly payment (EMI) calculation.
 */
function calculateEMI(principal, annualRatePct, months) {
  const P = Number(principal);
  const n = Number(months);
  if (!Number.isFinite(P) || P <= 0 || !Number.isFinite(n) || n <= 0) {
    return 0;
  }
  const monthlyRate = Number(annualRatePct) / 100 / 12;
  if (monthlyRate <= 0) {
    return roundCurrency(P / n);
  }
  const factor = Math.pow(1 + monthlyRate, n);
  const emi = (P * monthlyRate * factor) / (factor - 1);
  return roundCurrency(emi);
}

/**
 * Generates full month-by-month amortization schedule.
 */
function generateAmortizationSchedule(principal, annualRatePct, months) {
  const P = Number(principal);
  const n = Number(months);
  if (!Number.isFinite(P) || P <= 0 || !Number.isFinite(n) || n <= 0) {
    return [];
  }
  const monthlyRate = Number(annualRatePct) / 100 / 12;
  const emi = calculateEMI(P, annualRatePct, n);
  let balance = P;
  const schedule = [];

  for (let month = 1; month <= n; month += 1) {
    const interest = monthlyRate > 0 ? roundCurrency(balance * monthlyRate) : 0;
    let principalPaid = roundCurrency(emi - interest);
    if (month === n || principalPaid > balance) {
      principalPaid = roundCurrency(balance);
    }
    const payment = roundCurrency(principalPaid + interest);
    balance = Math.max(0, roundCurrency(balance - principalPaid));

    schedule.push({
      month,
      payment,
      principal: principalPaid,
      interest,
      remainingBalance: balance,
    });
  }
  return schedule;
}

/**
 * Validates and normalizes loan application / prequalification input.
 */
function validateApplicationInput(raw, { requirePersonalInfo = true } = {}) {
  const errors = [];
  const data = raw && typeof raw === 'object' ? raw : {};

  const loanPurpose = String(data.loanPurpose || 'personal').toLowerCase();
  const purposeConfig = LOAN_PURPOSES[loanPurpose];
  if (!purposeConfig) {
    errors.push('Invalid loan purpose selected.');
  }

  const loanAmount = Number(data.loanAmount);
  if (!Number.isFinite(loanAmount) || loanAmount <= 0) {
    errors.push('Loan amount must be a positive number.');
  } else if (purposeConfig && (loanAmount < purposeConfig.minAmount || loanAmount > purposeConfig.maxAmount)) {
    errors.push(
      `${purposeConfig.label} amount must be between $${purposeConfig.minAmount.toLocaleString()} and $${purposeConfig.maxAmount.toLocaleString()}.`
    );
  }

  const termMonths = Number(data.termMonths);
  if (!Number.isFinite(termMonths) || termMonths <= 0 || !Number.isInteger(termMonths)) {
    errors.push('Loan term must be a whole number of months.');
  }

  const downPayment = Number(data.downPayment || 0);
  if (!Number.isFinite(downPayment) || downPayment < 0) {
    errors.push('Down payment cannot be negative.');
  } else if (downPayment >= loanAmount && loanAmount > 0) {
    errors.push('Down payment must be less than the requested loan amount.');
  }

  const annualIncome = Number(data.annualIncome);
  if (!Number.isFinite(annualIncome) || annualIncome < 0) {
    errors.push('Annual income must be zero or greater.');
  }

  const monthlyHousing = Number(data.monthlyHousing || 0);
  const monthlyDebt = Number(data.monthlyDebt || 0);
  const liquidSavings = Number(data.liquidSavings || 0);
  if (!Number.isFinite(monthlyHousing) || monthlyHousing < 0) {
    errors.push('Monthly housing expense cannot be negative.');
  }
  if (!Number.isFinite(monthlyDebt) || monthlyDebt < 0) {
    errors.push('Monthly debt payments cannot be negative.');
  }
  if (!Number.isFinite(liquidSavings) || liquidSavings < 0) {
    errors.push('Liquid savings cannot be negative.');
  }

  const creditScore = Number(data.creditScore);
  if (!Number.isFinite(creditScore) || creditScore < 300 || creditScore > 850) {
    errors.push('Credit score must be between 300 and 850.');
  }

  const employmentStatus = String(data.employmentStatus || 'full_time').toLowerCase();
  if (!EMPLOYMENT_TYPES[employmentStatus]) {
    errors.push('Invalid employment status.');
  }

  const yearsEmployed = Number(data.yearsEmployed ?? 0);
  if (!Number.isFinite(yearsEmployed) || yearsEmployed < 0 || yearsEmployed > 60) {
    errors.push('Years employed must be between 0 and 60.');
  }

  const applicantName = String(data.applicantName || '').trim();
  const email = String(data.email || '').trim();
  const phone = String(data.phone || '').trim();
  const dob = String(data.dob || '').trim();
  const address = String(data.address || '').trim();
  const employerName = String(data.employerName || '').trim();

  if (requirePersonalInfo) {
    if (applicantName.length < 2) {
      errors.push('Applicant full name is required.');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.push('A valid email address is required.');
    }
    if (phone.replace(/\D/g, '').length < 7) {
      errors.push('A valid phone number is required.');
    }
    if (!dob) {
      errors.push('Date of birth is required.');
    } else {
      const dobDate = new Date(dob);
      const ageMs = Date.now() - dobDate.getTime();
      const age = ageMs / (365.25 * 24 * 60 * 60 * 1000);
      if (Number.isNaN(dobDate.getTime()) || age < 18 || age > 100) {
        errors.push('Applicant must be at least 18 years old.');
      }
    }
    if (address.length < 5) {
      errors.push('Residential address is required.');
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    normalized: {
      loanPurpose,
      loanAmount: roundCurrency(loanAmount),
      termMonths,
      downPayment: roundCurrency(downPayment),
      annualIncome: roundCurrency(annualIncome),
      monthlyHousing: roundCurrency(monthlyHousing),
      monthlyDebt: roundCurrency(monthlyDebt),
      liquidSavings: roundCurrency(liquidSavings),
      creditScore: Math.round(creditScore),
      employmentStatus,
      yearsEmployed: Math.round(yearsEmployed * 10) / 10,
      applicantName,
      email,
      phone,
      dob,
      address,
      employerName,
    },
  };
}

/**
 * Evaluates loan eligibility, risk score (0-100), APR, EMI, and underwriting factors.
 */
function evaluateLoanApplication(rawInput) {
  const { normalized } = validateApplicationInput(rawInput, { requirePersonalInfo: false });
  const purpose = LOAN_PURPOSES[normalized.loanPurpose] || LOAN_PURPOSES.personal;
  const employment = EMPLOYMENT_TYPES[normalized.employmentStatus] || EMPLOYMENT_TYPES.full_time;

  const financedAmount = Math.max(0, roundCurrency(normalized.loanAmount - normalized.downPayment));
  const factors = [];
  const recommendations = [];
  let hardDeclineReasons = [];

  // 1. Determine interest rate (APR) based on credit score, purpose, and term
  let creditSpread = 0;
  let creditTier = 'Fair';
  let creditPoints = 0;

  if (normalized.creditScore >= 760) {
    creditSpread = -1.1;
    creditTier = 'Exceptional';
    creditPoints = 38;
    factors.push({
      label: 'Credit Score',
      status: 'pass',
      impact: '+38 pts',
      detail: `Score ${normalized.creditScore} (${creditTier}) qualifies for prime rate tier.`,
    });
  } else if (normalized.creditScore >= 700) {
    creditSpread = -0.25;
    creditTier = 'Good';
    creditPoints = 31;
    factors.push({
      label: 'Credit Score',
      status: 'pass',
      impact: '+31 pts',
      detail: `Score ${normalized.creditScore} (${creditTier}) meets standard approval threshold.`,
    });
  } else if (normalized.creditScore >= 640) {
    creditSpread = 2.4;
    creditTier = 'Fair';
    creditPoints = 20;
    factors.push({
      label: 'Credit Score',
      status: 'warn',
      impact: '+20 pts',
      detail: `Score ${normalized.creditScore} (${creditTier}) carries a moderate risk rate adjustment.`,
    });
    recommendations.push('Raising your credit score above 700 can lower your APR by over 2.5%.');
  } else if (normalized.creditScore >= 580) {
    creditSpread = 5.6;
    creditTier = 'Subprime';
    creditPoints = 9;
    factors.push({
      label: 'Credit Score',
      status: 'warn',
      impact: '+9 pts',
      detail: `Score ${normalized.creditScore} (${creditTier}) requires manual credit review.`,
    });
    recommendations.push('Pay down revolving credit balances to lift your score above 640 before reapplying.');
  } else {
    creditSpread = 8.5;
    creditTier = 'High Risk';
    creditPoints = 0;
    factors.push({
      label: 'Credit Score',
      status: 'fail',
      impact: '0 pts',
      detail: `Score ${normalized.creditScore} is below the minimum 580 underwriting floor.`,
    });
    hardDeclineReasons.push('Credit score is below minimum threshold (580).');
    recommendations.push('Build 6+ months of on-time payment history to reach at least a 580–640 credit score.');
  }

  // Term adjustment
  const termSpread = normalized.termMonths > 60 ? 0.35 : normalized.termMonths <= 24 ? -0.3 : 0;
  const downPaymentPct = normalized.loanAmount > 0 ? normalized.downPayment / normalized.loanAmount : 0;
  const ltvDiscount = downPaymentPct >= 0.2 ? -0.35 : 0;
  const interestRate = roundCurrency(Math.max(3.49, purpose.baseApr + creditSpread + termSpread + ltvDiscount));

  // 2. Payment and Debt-to-Income (DTI)
  const monthlyPayment = calculateEMI(financedAmount, interestRate, normalized.termMonths);
  const totalRepayment = roundCurrency(monthlyPayment * normalized.termMonths);
  const totalInterest = Math.max(0, roundCurrency(totalRepayment - financedAmount));

  const monthlyIncome = normalized.annualIncome / 12;
  const totalMonthlyObligations = normalized.monthlyHousing + normalized.monthlyDebt + monthlyPayment;
  const dtiRatio = monthlyIncome > 0 ? totalMonthlyObligations / monthlyIncome : 1;
  const dtiPct = roundCurrency(dtiRatio * 100);

  let dtiPoints = 0;
  if (monthlyIncome <= 0) {
    dtiPoints = 0;
    factors.push({
      label: 'Debt-to-Income (DTI)',
      status: 'fail',
      impact: '0 pts',
      detail: 'No verifiable annual income reported to service monthly payments.',
    });
    hardDeclineReasons.push('Insufficient verifiable income ($0 reported).');
  } else if (dtiRatio <= 0.32) {
    dtiPoints = 28;
    factors.push({
      label: 'Debt-to-Income (DTI)',
      status: 'pass',
      impact: '+28 pts',
      detail: `Post-loan DTI of ${dtiPct}% is well within healthy limits (≤ 32%).`,
    });
  } else if (dtiRatio <= purpose.maxDti) {
    dtiPoints = 19;
    factors.push({
      label: 'Debt-to-Income (DTI)',
      status: 'pass',
      impact: '+19 pts',
      detail: `Post-loan DTI of ${dtiPct}% fits within the ${Math.round(purpose.maxDti * 100)}% guideline.`,
    });
  } else if (dtiRatio <= 0.52) {
    dtiPoints = 7;
    factors.push({
      label: 'Debt-to-Income (DTI)',
      status: 'warn',
      impact: '+7 pts',
      detail: `Post-loan DTI of ${dtiPct}% exceeds standard ${Math.round(purpose.maxDti * 100)}% limit.`,
    });
    recommendations.push('Extend the loan term or reduce the requested amount to bring DTI below 43%.');
  } else {
    dtiPoints = 0;
    factors.push({
      label: 'Debt-to-Income (DTI)',
      status: 'fail',
      impact: '0 pts',
      detail: `Post-loan DTI of ${dtiPct}% exceeds maximum 52% debt capacity.`,
    });
    hardDeclineReasons.push(`Debt-to-income ratio (${dtiPct}%) exceeds maximum 52% limit.`);
    recommendations.push('Reduce existing monthly debt or request a smaller loan amount.');
  }

  // 3. Loan-to-Income (LTI) & Collateral / Down Payment
  const ltiRatio = normalized.annualIncome > 0 ? financedAmount / normalized.annualIncome : 99;
  const maxLti = normalized.loanPurpose === 'home' ? 5.0 : normalized.loanPurpose === 'education' ? 2.5 : 1.25;
  let ltiPoints = 0;
  if (ltiRatio <= maxLti * 0.65) {
    ltiPoints = 14;
    factors.push({
      label: 'Loan-to-Income Ratio',
      status: 'pass',
      impact: '+14 pts',
      detail: `Financed amount is ${roundCurrency(ltiRatio)}x annual income.`,
    });
  } else if (ltiRatio <= maxLti) {
    ltiPoints = 8;
    factors.push({
      label: 'Loan-to-Income Ratio',
      status: 'warn',
      impact: '+8 pts',
      detail: `Financed amount (${roundCurrency(ltiRatio)}x income) is near the ${maxLti}x cap.`,
    });
  } else {
    ltiPoints = 0;
    factors.push({
      label: 'Loan-to-Income Ratio',
      status: 'fail',
      impact: '0 pts',
      detail: `Financed amount (${roundCurrency(ltiRatio)}x income) exceeds ${maxLti}x guideline.`,
    });
    if (ltiRatio > maxLti * 1.4) {
      hardDeclineReasons.push(`Requested loan exceeds sustainable loan-to-income ceiling (${maxLti}x).`);
    }
    recommendations.push('Increase your down payment or lower the requested principal.');
  }

  // 4. Employment Stability
  let empPoints = Math.max(0, employment.scoreBonus);
  if (normalized.employmentStatus === 'unemployed' && normalized.loanPurpose !== 'education') {
    empPoints = 0;
    factors.push({
      label: 'Employment & Income Stability',
      status: 'fail',
      impact: '0 pts',
      detail: 'Active employment or qualifying retirement income is required.',
    });
    hardDeclineReasons.push('Applicant is currently unemployed.');
  } else if (normalized.yearsEmployed >= employment.stabilityThresholdYears) {
    empPoints += 4;
    factors.push({
      label: 'Employment & Income Stability',
      status: 'pass',
      impact: `+${empPoints} pts`,
      detail: `${employment.label} (${normalized.yearsEmployed} yrs) shows stable earnings.`,
    });
  } else {
    factors.push({
      label: 'Employment & Income Stability',
      status: 'warn',
      impact: `+${empPoints} pts`,
      detail: `${employment.label} under ${employment.stabilityThresholdYears} yr tenure may need paystub verification.`,
    });
  }

  // 5. Cash Reserves & Down Payment
  const reserveMonths = monthlyPayment > 0 ? normalized.liquidSavings / monthlyPayment : 0;
  let reservePoints = 0;
  if (reserveMonths >= 6) {
    reservePoints = 8;
    factors.push({
      label: 'Liquidity & Reserves',
      status: 'pass',
      impact: '+8 pts',
      detail: `Savings cover ~${Math.round(reserveMonths)} months of new loan payments.`,
    });
  } else if (reserveMonths >= 2) {
    reservePoints = 4;
    factors.push({
      label: 'Liquidity & Reserves',
      status: 'pass',
      impact: '+4 pts',
      detail: `Savings cover ~${Math.round(reserveMonths)} months of payments.`,
    });
  } else {
    factors.push({
      label: 'Liquidity & Reserves',
      status: 'warn',
      impact: '0 pts',
      detail: 'Low cash reserves (< 2 months of loan payments).',
    });
    recommendations.push('Building 2–6 months of payment reserves strengthens approval odds.');
  }

  if (purpose.requiresDownPayment) {
    const pctDisplay = Math.round(downPaymentPct * 100);
    if (downPaymentPct >= 0.2) {
      reservePoints += 4;
      factors.push({
        label: 'Down Payment / LTV',
        status: 'pass',
        impact: '+4 pts',
        detail: `${pctDisplay}% down payment lowers LTV and unlocks a 0.35% APR discount.`,
      });
    } else if (downPaymentPct >= purpose.minDownPaymentPct) {
      reservePoints += 2;
      factors.push({
        label: 'Down Payment / LTV',
        status: 'pass',
        impact: '+2 pts',
        detail: `${pctDisplay}% down payment meets the ${Math.round(purpose.minDownPaymentPct * 100)}% minimum.`,
      });
    } else {
      factors.push({
        label: 'Down Payment / LTV',
        status: 'warn',
        impact: '0 pts',
        detail: `${pctDisplay}% down is below recommended ${Math.round(purpose.minDownPaymentPct * 100)}% for ${purpose.label}.`,
      });
      recommendations.push(`Adding at least a ${Math.round(purpose.minDownPaymentPct * 100)}% down payment improves approval terms.`);
    }
  } else {
    // Unsecured loans get up to 4 base points for clean profile
    reservePoints += 2;
  }

  const rawScore = Math.max(0, Math.min(100, Math.round(creditPoints + dtiPoints + ltiPoints + empPoints + reservePoints)));

  // Calculate max affordable loan amount at purpose maxDti
  const allowableNewPayment = Math.max(0, monthlyIncome * purpose.maxDti - normalized.monthlyHousing - normalized.monthlyDebt);
  const monthlyRate = interestRate / 100 / 12;
  let maxAffordableLoan = 0;
  if (allowableNewPayment > 0) {
    if (monthlyRate > 0) {
      const factor = Math.pow(1 + monthlyRate, normalized.termMonths);
      maxAffordableLoan = roundCurrency((allowableNewPayment * (factor - 1)) / (monthlyRate * factor) + normalized.downPayment);
    } else {
      maxAffordableLoan = roundCurrency(allowableNewPayment * normalized.termMonths + normalized.downPayment);
    }
  }
  maxAffordableLoan = Math.min(purpose.maxAmount, maxAffordableLoan);

  // Final automated decision
  let decision = 'MANUAL_REVIEW';
  let decisionSummary = '';

  if (hardDeclineReasons.length > 0 || rawScore < 45) {
    decision = 'DECLINED';
    decisionSummary =
      hardDeclineReasons[0] ||
      'Overall underwriting risk score fell below automated and manual review thresholds.';
  } else if (rawScore >= 72 && dtiRatio <= purpose.maxDti && normalized.creditScore >= 660) {
    decision = 'APPROVED';
    decisionSummary = `Instant conditional approval for $${financedAmount.toLocaleString()} at ${interestRate}% APR (${normalized.termMonths} mos).`;
  } else {
    decision = 'MANUAL_REVIEW';
    decisionSummary =
      'Application meets baseline eligibility and has been queued for an underwriter to verify income/credit details.';
  }

  if (decision === 'APPROVED' && recommendations.length === 0) {
    recommendations.push('Review the amortization schedule and sign your digital closing disclosure.');
  }

  return {
    decision,
    decisionSummary,
    riskScore: rawScore,
    creditTier,
    purposeLabel: purpose.label,
    employmentLabel: employment.label,
    requestedAmount: normalized.loanAmount,
    downPayment: normalized.downPayment,
    financedAmount,
    termMonths: normalized.termMonths,
    interestRate,
    monthlyPayment,
    totalRepayment,
    totalInterest,
    dtiRatio: roundCurrency(dtiRatio),
    dtiPct,
    ltiRatio: roundCurrency(ltiRatio),
    maxAffordableLoan,
    factors,
    recommendations,
    hardDeclineReasons,
  };
}

module.exports = {
  LOAN_PURPOSES,
  EMPLOYMENT_TYPES,
  calculateEMI,
  generateAmortizationSchedule,
  validateApplicationInput,
  evaluateLoanApplication,
};
