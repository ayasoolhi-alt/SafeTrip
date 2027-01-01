const express = require('express');
const authController = require('./auth.controller');
const requireAuth = require('../../middleware/requireAuth');

const router = express.Router();

router.post('/auth/register', authController.register);
router.post('/auth/login', authController.login);
router.post('/auth/logout', requireAuth, authController.logout);
router.get('/users/me', requireAuth, authController.getMe);
router.put('/users/me', requireAuth, authController.updateMe);

module.exports = router;
