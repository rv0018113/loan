'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { evaluateLoanApplication, calculateEMI } = require('./underwriting');

const DEFAULT_DB_PATH = path.join(__dirname, '..', 'data', 'clarity_lend.db');

function createDatabase(dbPath = DEFAULT_DB_PATH) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reference_code TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL CHECK (status IN ('APPROVED', 'MANUAL_REVIEW', 'DECLINED')),
      decision_source TEXT NOT NULL DEFAULT 'AUTOMATED',
      loan_purpose TEXT NOT NULL,
      loan_amount REAL NOT NULL,
      term_months INTEGER NOT NULL,
      down_payment REAL NOT NULL DEFAULT 0,
      applicant_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      dob TEXT NOT NULL,
      address TEXT NOT NULL,
      employment_status TEXT NOT NULL,
      employer_name TEXT NOT NULL DEFAULT '',
      years_employed REAL NOT NULL DEFAULT 0,
      annual_income REAL NOT NULL,
      monthly_housing REAL NOT NULL DEFAULT 0,
      monthly_debt REAL NOT NULL DEFAULT 0,
      liquid_savings REAL NOT NULL DEFAULT 0,
      credit_score INTEGER NOT NULL,
      approved_amount REAL NOT NULL,
      interest_rate REAL NOT NULL,
      monthly_payment REAL NOT NULL,
      dti_ratio REAL NOT NULL,
      risk_score INTEGER NOT NULL,
      evaluation_json TEXT NOT NULL,
      underwriter_notes TEXT NOT NULL DEFAULT '',
      decided_by TEXT NOT NULL DEFAULT 'Automated Underwriting Engine',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      application_id INTEGER NOT NULL,
      action TEXT NOT NULL,
      actor TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (application_id) REFERENCES applications(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_applications_status ON applications(status);
    CREATE INDEX IF NOT EXISTS idx_applications_ref ON applications(reference_code);
  `);

  function generateReferenceCode() {
    const year = new Date().getFullYear();
    const row = db.prepare('SELECT MAX(id) AS maxId FROM applications').get();
    const nextNum = 1001 + (row && row.maxId ? Number(row.maxId) : 0);
    return `LN-${year}-${nextNum}`;
  }

  function formatApplicationRow(row) {
    if (!row) return null;
    let evaluation = {};
    try {
      evaluation = JSON.parse(row.evaluation_json);
    } catch {
      evaluation = {};
    }
    return {
      id: row.id,
      referenceCode: row.reference_code,
      status: row.status,
      decisionSource: row.decision_source,
      loanPurpose: row.loan_purpose,
      loanAmount: row.loan_amount,
      termMonths: row.term_months,
      downPayment: row.down_payment,
      applicantName: row.applicant_name,
      email: row.email,
      phone: row.phone,
      dob: row.dob,
      address: row.address,
      employmentStatus: row.employment_status,
      employerName: row.employer_name,
      yearsEmployed: row.years_employed,
      annualIncome: row.annual_income,
      monthlyHousing: row.monthly_housing,
      monthlyDebt: row.monthly_debt,
      liquidSavings: row.liquid_savings,
      creditScore: row.credit_score,
      approvedAmount: row.approved_amount,
      interestRate: row.interest_rate,
      monthlyPayment: row.monthly_payment,
      dtiRatio: row.dti_ratio,
      riskScore: row.risk_score,
      evaluation,
      underwriterNotes: row.underwriter_notes,
      decidedBy: row.decided_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function createApplication(normalizedInput, options = {}) {
    const evaluation = evaluateLoanApplication(normalizedInput);
    const now = options.createdAt || new Date().toISOString();
    const referenceCode = options.referenceCode || generateReferenceCode();

    const approvedAmount =
      evaluation.decision === 'DECLINED' ? 0 : evaluation.financedAmount;

    const stmt = db.prepare(`
      INSERT INTO applications (
        reference_code, status, decision_source, loan_purpose, loan_amount, term_months, down_payment,
        applicant_name, email, phone, dob, address, employment_status, employer_name, years_employed,
        annual_income, monthly_housing, monthly_debt, liquid_savings, credit_score,
        approved_amount, interest_rate, monthly_payment, dti_ratio, risk_score, evaluation_json,
        underwriter_notes, decided_by, created_at, updated_at
      ) VALUES (
        ?, ?, 'AUTOMATED', ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, 'Automated Underwriting Engine', ?, ?
      )
    `);

    const result = stmt.run(
      referenceCode,
      evaluation.decision,
      normalizedInput.loanPurpose,
      normalizedInput.loanAmount,
      normalizedInput.termMonths,
      normalizedInput.downPayment,
      normalizedInput.applicantName,
      normalizedInput.email,
      normalizedInput.phone,
      normalizedInput.dob,
      normalizedInput.address,
      normalizedInput.employmentStatus,
      normalizedInput.employerName || '',
      normalizedInput.yearsEmployed,
      normalizedInput.annualIncome,
      normalizedInput.monthlyHousing,
      normalizedInput.monthlyDebt,
      normalizedInput.liquidSavings,
      normalizedInput.creditScore,
      approvedAmount,
      evaluation.interestRate,
      evaluation.monthlyPayment,
      evaluation.dtiRatio,
      evaluation.riskScore,
      JSON.stringify(evaluation),
      options.underwriterNotes || '',
      now,
      now
    );

    const appId = Number(result.lastInsertRowid);
    db.prepare(
      'INSERT INTO audit_logs (application_id, action, actor, notes, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(
      appId,
      `APPLICATION_SUBMITTED_${evaluation.decision}`,
      'Automated Underwriting Engine',
      evaluation.decisionSummary,
      now
    );

    return getApplicationByRefOrId(referenceCode);
  }

  function getApplicationByRefOrId(refOrId) {
    const key = String(refOrId).trim();
    const row = /^\d+$/.test(key)
      ? db.prepare('SELECT * FROM applications WHERE id = ?').get(Number(key))
      : db.prepare('SELECT * FROM applications WHERE UPPER(reference_code) = UPPER(?)').get(key);

    if (!row) return null;

    const app = formatApplicationRow(row);
    const logs = db
      .prepare('SELECT id, action, actor, notes, created_at AS createdAt FROM audit_logs WHERE application_id = ? ORDER BY id DESC')
      .all(row.id);

    app.auditLogs = logs;
    return app;
  }

  function listApplications({ status = '', purpose = '', q = '' } = {}) {
    const where = [];
    const params = [];

    if (status && ['APPROVED', 'MANUAL_REVIEW', 'DECLINED'].includes(status.toUpperCase())) {
      where.push('status = ?');
      params.push(status.toUpperCase());
    }
    if (purpose) {
      where.push('loan_purpose = ?');
      params.push(purpose.toLowerCase());
    }
    if (q && q.trim()) {
      const pattern = `%${q.trim()}%`;
      where.push('(reference_code LIKE ? OR applicant_name LIKE ? OR email LIKE ?)');
      params.push(pattern, pattern, pattern);
    }

    const sql = `SELECT * FROM applications ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC`;
    const rows = db.prepare(sql).all(...params);
    return rows.map(formatApplicationRow);
  }

  function getStats() {
    const summary = db
      .prepare(`
        SELECT
          COUNT(*) AS totalCount,
          SUM(CASE WHEN status = 'APPROVED' THEN 1 ELSE 0 END) AS approvedCount,
          SUM(CASE WHEN status = 'MANUAL_REVIEW' THEN 1 ELSE 0 END) AS reviewCount,
          SUM(CASE WHEN status = 'DECLINED' THEN 1 ELSE 0 END) AS declinedCount,
          COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN approved_amount ELSE 0 END), 0) AS totalApprovedVolume,
          COALESCE(AVG(risk_score), 0) AS avgRiskScore
        FROM applications
      `)
      .get();

    const total = Number(summary.totalCount || 0);
    const approved = Number(summary.approvedCount || 0);

    return {
      totalCount: total,
      approvedCount: approved,
      reviewCount: Number(summary.reviewCount || 0),
      declinedCount: Number(summary.declinedCount || 0),
      approvalRate: total > 0 ? Math.round((approved / total) * 100) : 0,
      totalApprovedVolume: Math.round(Number(summary.totalApprovedVolume || 0)),
      avgRiskScore: Math.round(Number(summary.avgRiskScore || 0)),
    };
  }

  function updateApplicationDecision(refOrId, decisionInput) {
    const existing = getApplicationByRefOrId(refOrId);
    if (!existing) return null;

    const status = String(decisionInput.status || '').toUpperCase();
    if (!['APPROVED', 'MANUAL_REVIEW', 'DECLINED'].includes(status)) {
      throw new Error('Decision status must be APPROVED, MANUAL_REVIEW, or DECLINED.');
    }

    const approvedAmount =
      status === 'DECLINED'
        ? 0
        : Number.isFinite(Number(decisionInput.approvedAmount)) && Number(decisionInput.approvedAmount) > 0
          ? Number(decisionInput.approvedAmount)
          : existing.evaluation.financedAmount || existing.loanAmount;

    const interestRate =
      Number.isFinite(Number(decisionInput.interestRate)) && Number(decisionInput.interestRate) > 0
        ? Math.round(Number(decisionInput.interestRate) * 100) / 100
        : existing.interestRate;

    const monthlyPayment =
      status === 'DECLINED'
        ? 0
        : calculateEMI(approvedAmount, interestRate, existing.termMonths);

    const monthlyIncome = existing.annualIncome / 12;
    const dtiRatio =
      monthlyIncome > 0
        ? Math.round(((existing.monthlyHousing + existing.monthlyDebt + monthlyPayment) / monthlyIncome) * 100) / 100
        : existing.dtiRatio;

    const notes = String(decisionInput.notes || '').trim();
    const actor = String(decisionInput.decidedBy || 'Senior Loan Officer').trim() || 'Senior Loan Officer';
    const now = new Date().toISOString();

    const updatedEval = {
      ...existing.evaluation,
      decision: status,
      decisionSummary:
        notes ||
        (status === 'APPROVED'
          ? `Approved by ${actor} for $${approvedAmount.toLocaleString()} at ${interestRate}% APR.`
          : status === 'DECLINED'
            ? `Declined by ${actor} after manual underwriting review.`
            : `Updated to manual review by ${actor}.`),
      financedAmount: approvedAmount,
      interestRate,
      monthlyPayment,
      dtiRatio,
      dtiPct: Math.round(dtiRatio * 10000) / 100,
    };

    db.prepare(`
      UPDATE applications
      SET status = ?,
          decision_source = 'MANUAL_UNDERWRITER',
          approved_amount = ?,
          interest_rate = ?,
          monthly_payment = ?,
          dti_ratio = ?,
          evaluation_json = ?,
          underwriter_notes = ?,
          decided_by = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      status,
      approvedAmount,
      interestRate,
      monthlyPayment,
      dtiRatio,
      JSON.stringify(updatedEval),
      notes,
      actor,
      now,
      existing.id
    );

    db.prepare(
      'INSERT INTO audit_logs (application_id, action, actor, notes, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(
      existing.id,
      `UNDERWRITER_DECISION_${status}`,
      actor,
      notes || `Decision updated to ${status} ($${approvedAmount.toLocaleString()} @ ${interestRate}% APR).`,
      now
    );

    return getApplicationByRefOrId(existing.referenceCode);
  }

  function deleteApplication(refOrId) {
    const existing = getApplicationByRefOrId(refOrId);
    if (!existing) return false;
    db.prepare('DELETE FROM applications WHERE id = ?').run(existing.id);
    return true;
  }

  function seedSampleData() {
    const { count } = db.prepare('SELECT COUNT(*) AS count FROM applications').get();
    if (count > 0) return;

    const samples = [
      {
        loanPurpose: 'home',
        loanAmount: 420000,
        termMonths: 360,
        downPayment: 84000,
        applicantName: 'Elena Vance',
        email: 'elena.vance@example.com',
        phone: '(415) 555-0192',
        dob: '1989-04-12',
        address: '742 Evergreen Terrace, San Francisco, CA',
        employmentStatus: 'full_time',
        employerName: 'Northstar Systems Inc.',
        yearsEmployed: 6.5,
        annualIncome: 165000,
        monthlyHousing: 1800,
        monthlyDebt: 450,
        liquidSavings: 68000,
        creditScore: 785,
      },
      {
        loanPurpose: 'auto',
        loanAmount: 38500,
        termMonths: 60,
        downPayment: 6500,
        applicantName: 'Marcus Chen',
        email: 'm.chen@example.com',
        phone: '(206) 555-0148',
        dob: '1993-09-21',
        address: '118 Pine Street, Seattle, WA',
        employmentStatus: 'full_time',
        employerName: 'Cascadia Health',
        yearsEmployed: 3.2,
        annualIncome: 92000,
        monthlyHousing: 1750,
        monthlyDebt: 320,
        liquidSavings: 14500,
        creditScore: 732,
      },
      {
        loanPurpose: 'business',
        loanAmount: 95000,
        termMonths: 60,
        downPayment: 0,
        applicantName: 'Priya Nair',
        email: 'priya@nairbakery.com',
        phone: '(512) 555-0177',
        dob: '1985-11-04',
        address: '405 Congress Ave, Austin, TX',
        employmentStatus: 'self_employed',
        employerName: 'Nair Artisan Bakery LLC',
        yearsEmployed: 3.5,
        annualIncome: 118000,
        monthlyHousing: 2100,
        monthlyDebt: 950,
        liquidSavings: 21000,
        creditScore: 678,
      },
      {
        loanPurpose: 'personal',
        loanAmount: 22000,
        termMonths: 36,
        downPayment: 0,
        applicantName: 'Jordan Brooks',
        email: 'j.brooks@example.com',
        phone: '(312) 555-0115',
        dob: '1996-02-18',
        address: '890 W Fulton Market, Chicago, IL',
        employmentStatus: 'part_time',
        employerName: 'Metro Retail Group',
        yearsEmployed: 1.4,
        annualIncome: 52000,
        monthlyHousing: 1200,
        monthlyDebt: 380,
        liquidSavings: 3400,
        creditScore: 652,
      },
      {
        loanPurpose: 'education',
        loanAmount: 48000,
        termMonths: 120,
        downPayment: 0,
        applicantName: 'Sofia Alvarez',
        email: 'sofia.alvarez@example.edu',
        phone: '(617) 555-0163',
        dob: '2001-07-29',
        address: '214 Commonwealth Ave, Boston, MA',
        employmentStatus: 'full_time',
        employerName: 'Beacon BioLabs',
        yearsEmployed: 2.0,
        annualIncome: 74000,
        monthlyHousing: 1450,
        monthlyDebt: 180,
        liquidSavings: 11000,
        creditScore: 718,
      },
      {
        loanPurpose: 'personal',
        loanAmount: 35000,
        termMonths: 48,
        downPayment: 0,
        applicantName: 'Devon Mercer',
        email: 'd.mercer@example.com',
        phone: '(303) 555-0181',
        dob: '1991-12-03',
        address: '510 Blake St, Denver, CO',
        employmentStatus: 'full_time',
        employerName: 'FrontRange Logistics',
        yearsEmployed: 1.1,
        annualIncome: 46000,
        monthlyHousing: 1550,
        monthlyDebt: 720,
        liquidSavings: 900,
        creditScore: 558,
      },
    ];

    const baseTime = Date.now() - 6 * 3600 * 1000;
    samples.forEach((sample, idx) => {
      const createdAt = new Date(baseTime + idx * 45 * 60 * 1000).toISOString();
      createApplication(sample, {
        referenceCode: `LN-2026-${1001 + idx}`,
        createdAt,
      });
    });
  }

  return {
    db,
    createApplication,
    getApplicationByRefOrId,
    listApplications,
    getStats,
    updateApplicationDecision,
    deleteApplication,
    seedSampleData,
    close: () => db.close(),
  };
}

module.exports = { createDatabase, DEFAULT_DB_PATH };
