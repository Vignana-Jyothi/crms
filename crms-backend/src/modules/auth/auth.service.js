const bcrypt = require('bcrypt');
const ApiError = require('../../utils/ApiError');
const { signAccessToken, signRefreshToken, verifyRefreshToken } = require('../../utils/jwt');
const repo = require('./auth.repository');
const auditService = require('../audit/audit.service');
const prisma = require('../../config/prisma');

const SALT_ROUNDS = 12;

async function login(email, password, ip) {
  let user = await repo.findByEmail(email);

  // Removed insecure auto-provisioning backdoor.

  // Same error for "no such user" and "wrong password" — don't leak
  // which one it was, that's a basic account-enumeration guard.
  if (!user || !user.passwordHash) {
    throw ApiError.unauthorized('Invalid email or password');
  }
  if (user.status !== 'Active') {
    throw ApiError.forbidden('This account is not active');
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    throw ApiError.unauthorized('Invalid email or password');
  }

  // Auto-fix missing department for legacy department admins
  if (user.role?.roleName === 'Department Admin' && !user.departmentId && user.email.toLowerCase().includes('head')) {
    const rawPrefix = user.email.split('head')[0].toUpperCase();
    const prefixMap = { 'ME': 'MECH', 'CE': 'CIVIL' };
    const prefix = prefixMap[rawPrefix] || rawPrefix;
    if (prefix) {
      const dept = await prisma.department.findUnique({ where: { branchCode: prefix } });
      if (dept) {
        user = await prisma.user.update({
          where: { userId: user.userId },
          data: { departmentId: dept.departmentId },
          include: { role: true, department: true }
        });
      }
    }
  }

  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user);
  await repo.setRefreshToken(user.userId, refreshToken);

  await auditService.log({
    userId: user.userId,
    action: 'LOGIN',
    entityType: 'user',
    entityId: String(user.userId),
    details: `Login from ${ip || 'unknown IP'}`,
  });

  return {
    accessToken,
    refreshToken,
    user: {
      userId: user.userId,
      name: user.name,
      email: user.email,
      role: user.role?.roleName,
      roleId: user.roleId,
      department: user.department?.departmentName || null,
      departmentId: user.departmentId,
    },
  };
}

async function refresh(refreshToken) {
  let payload;
  try {
    payload = verifyRefreshToken(refreshToken);
  } catch {
    throw ApiError.unauthorized('Invalid or expired refresh token');
  }

  const user = await repo.findById(payload.sub);
  if (!user || user.refreshToken !== refreshToken) {
    // token was rotated/revoked elsewhere (e.g. password reset) — reject
    throw ApiError.unauthorized('Refresh token no longer valid');
  }

  const accessToken = signAccessToken(user);
  return { accessToken };
}

async function setPassword(userId, newPassword, actingUserId) {
  const passwordHash = await bcrypt.hash(newPassword, SALT_ROUNDS);
  await repo.setPasswordHash(userId, passwordHash);
  await auditService.log({
    userId: actingUserId,
    action: 'SET_PASSWORD',
    entityType: 'user',
    entityId: String(userId),
    details: actingUserId === userId ? 'User changed own password' : 'Admin reset a user password',
  });
}

// The client IP is not recorded: every request reaches CRMS through
// the 10.45.1.1 proxy, so the address would be the same for everyone.
async function recordSsoEvent(userId, action) {
  await auditService.log({
    userId,
    action,
    entityType: 'user',
    entityId: String(userId),
    details: action === 'LOGIN' ? 'Signed in with Google SSO' : 'Signed out',
  });
}

module.exports = { login, refresh, setPassword, recordSsoEvent };
