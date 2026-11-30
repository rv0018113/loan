'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const {
  LOAN_PURPOSES,
  EMPLOYMENT_TYPES,
  validateApplicationInput,
  evaluateLoanApplication,
  generateAmortizationSchedule,
} = require('./underwriting');
const { createDatabase, DEFAULT_DB_PATH } = require('./db');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request payload too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed);
      } catch {
        reject(new Error('Invalid JSON payload.'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(reqPath, res) {
  const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
  const resolved = path.resolve(PUBLIC_DIR, `.${cleanPath}`);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(resolved, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        // Fallback to index.html for unknown non-API routes
        fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (idxErr, idxContent) => {
          if (idxErr) {
            res.writeHead(404);
            res.end('Not Found');
            return;
          }
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(idxContent);
        });
        return;
      }
      res.writeHead(500);
      res.end('Server Error');
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(content);
  });
}

function createAppServer({ dbPath = DEFAULT_DB_PATH, seed = true } = {}) {
  const store = createDatabase(dbPath);
  if (seed) {
    store.seedSampleData();
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname;
    const method = req.method.toUpperCase();

    try {
      // API Routes
      if (pathname === '/api/health' && method === 'GET') {
        const stats = store.getStats();
        return sendJson(res, 200, { ok: true, database: 'sqlite', stats });
      }

      if (pathname === '/api/config' && method === 'GET') {
        return sendJson(res, 200, {
          purposes: LOAN_PURPOSES,
          employmentTypes: EMPLOYMENT_TYPES,
        });
      }

      if (pathname === '/api/prequalify' && method === 'POST') {
        const body = await readJsonBody(req);
        const validation = validateApplicationInput(body, { requirePersonalInfo: false });
        if (!validation.valid) {
          return sendJson(res, 400, { error: validation.errors[0], errors: validation.errors });
        }
        const evaluation = evaluateLoanApplication(validation.normalized);
        const schedule = generateAmortizationSchedule(
          evaluation.financedAmount,
          evaluation.interestRate,
          evaluation.termMonths
        );
        return sendJson(res, 200, { evaluation, schedulePreview: schedule.slice(0, 12) });
      }

      if (pathname === '/api/applications' && method === 'GET') {
        const status = reqUrl.searchParams.get('status') || '';
        const purpose = reqUrl.searchParams.get('purpose') || '';
        const q = reqUrl.searchParams.get('q') || '';
        const applications = store.listApplications({ status, purpose, q });
        const stats = store.getStats();
        return sendJson(res, 200, { applications, stats });
      }

      if (pathname === '/api/applications' && method === 'POST') {
        const body = await readJsonBody(req);
        const validation = validateApplicationInput(body, { requirePersonalInfo: true });
        if (!validation.valid) {
          return sendJson(res, 400, { error: validation.errors[0], errors: validation.errors });
        }
        const application = store.createApplication(validation.normalized);
        const schedule =
          application.status === 'DECLINED'
            ? []
            : generateAmortizationSchedule(
                application.approvedAmount,
                application.interestRate,
                application.termMonths
              );
        return sendJson(res, 201, { application, schedule });
      }

      const decisionMatch = pathname.match(/^\/api\/applications\/([^/]+)\/decision$/);
      if (decisionMatch && method === 'PATCH') {
        const refOrId = decodeURIComponent(decisionMatch[1]);
        const body = await readJsonBody(req);
        const updated = store.updateApplicationDecision(refOrId, body);
        if (!updated) {
          return sendJson(res, 404, { error: 'Application not found.' });
        }
        const schedule =
          updated.status === 'DECLINED'
            ? []
            : generateAmortizationSchedule(
                updated.approvedAmount,
                updated.interestRate,
                updated.termMonths
              );
        return sendJson(res, 200, { application: updated, schedule });
      }

      const singleMatch = pathname.match(/^\/api\/applications\/([^/]+)$/);
      if (singleMatch && method === 'GET') {
        const refOrId = decodeURIComponent(singleMatch[1]);
        const application = store.getApplicationByRefOrId(refOrId);
        if (!application) {
          return sendJson(res, 404, { error: 'Application not found.' });
        }
        const principal =
          application.status === 'DECLINED'
            ? application.evaluation.financedAmount || application.loanAmount
            : application.approvedAmount;
        const schedule = generateAmortizationSchedule(
          principal,
          application.interestRate,
          application.termMonths
        );
        return sendJson(res, 200, { application, schedule });
      }

      if (singleMatch && method === 'DELETE') {
        const refOrId = decodeURIComponent(singleMatch[1]);
        const deleted = store.deleteApplication(refOrId);
        if (!deleted) {
          return sendJson(res, 404, { error: 'Application not found.' });
        }
        return sendJson(res, 200, { deleted: true });
      }

      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { error: 'API endpoint not found.' });
      }

      return serveStatic(pathname, res);
    } catch (err) {
      const status = err.message && (err.message.includes('Invalid JSON') || err.message.includes('Decision status')) ? 400 : 500;
      return sendJson(res, status, { error: err.message || 'Internal server error' });
    }
  });

  return { server, store };
}

if (require.main === module) {
  const port = Number(process.env.PORT || 4100);
  const host = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
  const { server } = createAppServer();
  server.listen(port, host, () => {
    console.log(`ClarityLend server running at http://${host}:${port}`);
  });
}

module.exports = { createAppServer };
