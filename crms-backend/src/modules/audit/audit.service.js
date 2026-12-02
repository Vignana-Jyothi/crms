const prisma = require('../../config/prisma');

// Section 42 of the architecture doc: audit logs answer "who
// changed what and when", separate from application/error logs.
// Every module that mutates state should call this. Deliberately
// fire-and-forget-ish (awaited, but never throws) so a logging
// failure never blocks the actual business operation.
async function log({ userId, action, entityType, entityId, details, tx }) {
  try {
    await (tx || prisma).auditLog.create({
      data: { userId, action, entityType, entityId: String(entityId), details },
    });
  } catch (err) {
    console.error('Failed to write audit log:', err);
  }
}

function toInt(value, fallback, { min, max }) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

// Dates arrive as YYYY-MM-DD from the page. `to` is inclusive of the
// whole day, so it becomes "before the start of the next day".
function toDate(value, { endOfDay = false } = {}) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  if (endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(String(value))) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

function buildWhere({ action, entityType, entityId, userId, from, to }) {
  const fromDate = toDate(from);
  const toDateExclusive = toDate(to, { endOfDay: true });
  return {
    ...(action && { action }),
    ...(entityType && { entityType }),
    ...(entityId && { entityId: String(entityId) }),
    ...(userId && { userId: Number(userId) }),
    ...((fromDate || toDateExclusive) && {
      timestamp: {
        ...(fromDate && { gte: fromDate }),
        ...(toDateExclusive && { lt: toDateExclusive }),
      },
    }),
  };
}

// Returns one page of records (newest first) plus how many records
// match in total, so the page can say "showing 200 of 253" instead of
// silently stopping at the page size.
async function list(query = {}) {
  const where = buildWhere(query);
  const take = toInt(query.limit, 100, { min: 1, max: 500 });
  const skip = toInt(query.offset, 0, { min: 0, max: Number.MAX_SAFE_INTEGER });
  const [items, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: [{ timestamp: 'desc' }, { auditId: 'desc' }],
      take,
      skip,
      include: { user: { select: { name: true, email: true, department: { select: { departmentName: true } } } } },
    }),
    prisma.auditLog.count({ where }),
  ]);
  return { items, total };
}

module.exports = { log, list };
