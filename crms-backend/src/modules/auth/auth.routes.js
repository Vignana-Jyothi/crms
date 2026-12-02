const { Router } = require('express');
const controller = require('./auth.controller');
const validateRequest = require('../../middleware/validateRequest');
const authenticate = require('../../middleware/authenticate');
const { authorizeRole, ROLES } = require('../../middleware/authorizeRole');
const { loginSchema, refreshSchema, setPasswordSchema } = require('./auth.validation');
const ApiError = require('../../utils/ApiError');

const router = Router();

// No self sign-up: only people the Super Admin has added can get in.
router.post('/login', validateRequest(loginSchema), controller.login);
router.post('/refresh', validateRequest(refreshSchema), controller.refresh);

// Google SSO sign-in and sign-out happen on the auth server, so the
// old LOGIN audit in service.login() stopped firing when CRMS moved to
// SSO (30 Sep 2026). The login page and the sign-out button call these
// once each so the Activity Log records them again. Both only ever
// record the caller's own (verified) user id.
router.post('/sso-login', authenticate, controller.recordSsoLogin);
router.post('/sso-logout', authenticate, controller.recordSsoLogout);

// A user can only set THEIR OWN password unless they're Super Admin.
router.post(
  '/set-password',
  authenticate,
  validateRequest(setPasswordSchema),
  (req, res, next) => {
    const isSelf = req.body.userId === req.auth.userId;
    const isSuperAdmin = req.auth.roleId === ROLES.SUPER_ADMIN;
    if (!isSelf && !isSuperAdmin) {
      return next(ApiError.forbidden('You can only set your own password'));
    }
    next();
  },
  controller.setPassword
);

module.exports = router;
