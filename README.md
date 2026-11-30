# ClarityLend — Loan Approval & Underwriting Platform

A full-stack loan pre-qualification, application, tracking, and underwriting web application built with zero external runtime dependencies using Node.js (`node:http`, `node:sqlite`) and vanilla HTML/CSS/JS.

## Features

- **Pre-Qualify & Calculator**: Interactive sliders and pills for 5 loan purposes (`Home Mortgage`, `Auto Loan`, `Personal Loan`, `Small Business`, `Education Loan`) with live APR, EMI, Debt-to-Income (DTI), SVG risk score gauge, and underwriting factor breakdown.
- **4-Step Loan Application Wizard**: Guided multi-step form with inline validation, live underwriting preview sidebar, demo profile autofill buttons, and instant decision generation with a unique Reference ID (`LN-YYYY-XXXX`).
- **Application Tracker & Amortization**: Look up any application by Reference ID to inspect its decision, risk scorecard, audit trail, yearly/monthly amortization schedule, and a printable Official Loan Decision Letter.
- **Underwriter Workbench**: Live KPI summary, filterable/searchable application queue, and inspection modal allowing loan officers to approve, hold for review, or decline applications with custom approved principal, APR, and notes.

## Tech Stack

- **Backend**: Node.js (`>=22.5.0`) built-in `node:http` & `node:sqlite` (`DatabaseSync`)
- **Frontend**: Vanilla HTML5, CSS3, ES6+ JavaScript
- **Tests**: Node.js built-in test runner (`node --test`)

## Getting Started

```bash
# 1. Start the server (defaults to http://127.0.0.1:4100)
npm start

# 2. Run unit and API integration tests
npm test
```

Open `http://127.0.0.1:4100` in your browser. On first launch, the SQLite database (`data/clarity_lend.db`) is automatically initialized and seeded with 6 sample applications.

## Project Structure

```text
clarity-lend/
├── public/
│   ├── index.html          # Main SPA layout & modals
│   ├── styles.css          # Responsive fintech UI & print styles
│   └── app.js              # Client state, calculator, wizard, tracker & workbench
├── src/
│   ├── underwriting.js     # EMI, amortization, validation & risk scoring engine
│   ├── db.js               # SQLite schema, queries, audit logs & seed data
│   └── server.js           # HTTP server, static hosting & REST API
└── tests/
    └── app.test.js         # Unit & HTTP API lifecycle tests
```

## API Endpoints

- `GET /api/health` — Server & SQLite health + aggregate stats
- `GET /api/config` — Supported loan purposes & employment types
- `POST /api/prequalify` — Instant underwriting evaluation & 12-month schedule preview
- `GET /api/applications` — List/filter applications (`?status=&purpose=&q=`)
- `POST /api/applications` — Submit a new loan application
- `GET /api/applications/:refOrId` — Fetch application details, audit logs & full schedule
- `PATCH /api/applications/:refOrId/decision` — Record manual underwriter decision
- `DELETE /api/applications/:refOrId` — Withdraw/delete an application
