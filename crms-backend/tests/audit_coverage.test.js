// Audit coverage added after the Dec 2026 audit-log investigation:
// paging/date filters on the Activity Log API, SSO sign-in/out
// recording, and timetable changes.
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const prisma = require('../src/config/prisma');
const auditService = require('../src/modules/audit/audit.service');
const authService = require('../src/modules/auth/auth.service');
const timetableService = require('../src/modules/timetable/timetable.service');
const timetableController = require('../src/modules/timetable/timetable.controller');
const { ROLES } = require('../src/middleware/authorizeRole');

// Runs an asyncHandler-wrapped controller and resolves when it has
// responded (or rejects with the error it passed to next()).
function run(handler, req) {
  return new Promise((resolve, reject) => {
    const res = { json: (body) => resolve(body), status() { return this; } };
    handler(req, res, (err) => (err ? reject(err) : resolve()));
  });
}

describe('Activity Log API: paging and date range', () => {
  let original;
  beforeEach(() => {
    original = { findMany: prisma.auditLog.findMany, count: prisma.auditLog.count };
  });
  afterEach(() => Object.assign(prisma.auditLog, original));

  it('returns the page plus the total matching count', async () => {
    let seen;
    prisma.auditLog.findMany = async (args) => { seen = args; return [{ auditId: 3 }]; };
    prisma.auditLog.count = async () => 253;
    const { items, total } = await auditService.list({ limit: '200', offset: '200' });
    assert.equal(items.length, 1);
    assert.equal(total, 253);
    assert.equal(seen.take, 200);
    assert.equal(seen.skip, 200);
  });

  it('clamps bad limit/offset values instead of passing NaN to the database', async () => {
    let seen;
    prisma.auditLog.findMany = async (args) => { seen = args; return []; };
    prisma.auditLog.count = async () => 0;
    await auditService.list({ limit: 'abc', offset: '-5' });
    assert.equal(seen.take, 100);
    assert.equal(seen.skip, 0);
    await auditService.list({ limit: '100000' });
    assert.equal(seen.take, 500);
  });

  it('applies an inclusive from/to date range to the same filter used for the count', async () => {
    let findWhere; let countWhere;
    prisma.auditLog.findMany = async ({ where }) => { findWhere = where; return []; };
    prisma.auditLog.count = async ({ where }) => { countWhere = where; return 0; };
    await auditService.list({ from: '2026-11-22', to: '2026-11-30', action: 'LOGIN' });
    assert.deepEqual(findWhere, countWhere);
    assert.equal(findWhere.action, 'LOGIN');
    assert.equal(findWhere.timestamp.gte.toISOString(), '2026-11-22T00:00:00.000Z');
    assert.equal(findWhere.timestamp.lt.toISOString(), '2026-12-01T00:00:00.000Z');
  });

  it('ignores unparseable dates', async () => {
    let seen;
    prisma.auditLog.findMany = async ({ where }) => { seen = where; return []; };
    prisma.auditLog.count = async () => 0;
    await auditService.list({ from: 'not-a-date' });
    assert.equal(seen.timestamp, undefined);
  });
});

describe('SSO sign-in / sign-out recording', () => {
  let originalLog; let logged;
  beforeEach(() => {
    originalLog = auditService.log;
    logged = [];
    auditService.log = async (entry) => { logged.push(entry); };
  });
  afterEach(() => { auditService.log = originalLog; });

  it('records LOGIN and LOGOUT for the signed-in user only', async () => {
    await authService.recordSsoEvent(42, 'LOGIN');
    await authService.recordSsoEvent(42, 'LOGOUT');
    assert.deepEqual(logged.map((l) => [l.userId, l.action, l.entityType, l.entityId]), [
      [42, 'LOGIN', 'user', '42'],
      [42, 'LOGOUT', 'user', '42'],
    ]);
  });

  it('exposes authenticated routes for the login page and sign-out button', () => {
    const router = require('../src/modules/auth/auth.routes');
    const paths = router.stack.filter((l) => l.route).map((l) => `${Object.keys(l.route.methods)[0]} ${l.route.path}`);
    assert.ok(paths.includes('post /sso-login'));
    assert.ok(paths.includes('post /sso-logout'));
    for (const p of ['/sso-login', '/sso-logout']) {
      const layer = router.stack.find((l) => l.route?.path === p);
      assert.equal(layer.route.stack[0].name, 'authenticate', `${p} must require authentication`);
    }
  });
});

describe('Timetable changes are audited', () => {
  const superAdmin = { userId: 1, roleId: ROLES.SUPER_ADMIN, departmentId: null, managedDepartmentIds: [] };
  let originals; let logged;
  beforeEach(() => {
    originals = { ...timetableService, log: auditService.log };
    logged = [];
    auditService.log = async (entry) => { logged.push(entry); };
  });
  afterEach(() => {
    Object.assign(timetableService, originals);
    auditService.log = originals.log;
  });

  it('CREATE_TIMETABLE on create', async () => {
    timetableService.create = async () => ({ timetableId: 77, courseCode: 'CS101', section: 'A', dayOfWeek: 'Monday' });
    await run(timetableController.create, { auth: superAdmin, body: { departmentId: 2 } });
    assert.equal(logged.length, 1);
    assert.equal(logged[0].action, 'CREATE_TIMETABLE');
    assert.equal(logged[0].entityId, 77);
    assert.equal(logged[0].userId, 1);
  });

  it('UPDATE_TIMETABLE lists only the fields that changed', async () => {
    timetableService.getById = async () => ({ timetableId: 5, departmentId: 2, courseCode: 'CS101', resourceId: 'RM-1', facultyName: 'X' });
    timetableService.update = async () => ({ timetableId: 5, departmentId: 2, courseCode: 'CS102', resourceId: null, facultyName: 'X' });
    await run(timetableController.update, { auth: superAdmin, params: { timetableId: '5' }, body: {} });
    assert.equal(logged.length, 1);
    assert.equal(logged[0].action, 'UPDATE_TIMETABLE');
    assert.equal(logged[0].details, 'courseCode: CS101 -> CS102; resourceId: RM-1 -> (none)');
  });

  it('no audit entry when an update changes nothing', async () => {
    const row = { timetableId: 5, departmentId: 2, courseCode: 'CS101' };
    timetableService.getById = async () => row;
    timetableService.update = async () => ({ ...row });
    await run(timetableController.update, { auth: superAdmin, params: { timetableId: '5' }, body: {} });
    assert.equal(logged.length, 0);
  });

  it('IMPORT_TIMETABLE once per batch, with the inserted count', async () => {
    timetableService.batchCreate = async () => ({ count: 2 });
    await run(timetableController.batchCreate, {
      auth: superAdmin,
      body: { entries: [{ departmentId: 3 }, { departmentId: 3 }, { departmentId: 3 }] },
    });
    assert.equal(logged.length, 1);
    assert.equal(logged[0].action, 'IMPORT_TIMETABLE');
    assert.equal(logged[0].details, 'Imported 2 of 3 entries (department 3)');
  });

  it('SYNC_TIMETABLE on EduPrime sync', async () => {
    timetableService.syncEduPrime = async () => ({ success: true, totalSynced: 120 });
    await run(timetableController.syncEduPrime, { auth: superAdmin });
    assert.equal(logged[0].action, 'SYNC_TIMETABLE');
    assert.match(logged[0].details, /120 entries/);
  });

  it('no audit entry when the change is refused', async () => {
    const deptAdmin = { userId: 9, roleId: ROLES.DEPARTMENT_ADMIN, departmentId: 1, managedDepartmentIds: [] };
    timetableService.create = async () => { throw new Error('should not be called'); };
    await assert.rejects(run(timetableController.create, { auth: deptAdmin, body: { departmentId: 2 } }));
    assert.equal(logged.length, 0);
  });
});
