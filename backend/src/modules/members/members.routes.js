const express = require('express');
const membersController = require('./members.controller');
const requireAuth = require('../../middleware/requireAuth');
const requireMember = require('../../middleware/requireMember');

const router = express.Router();

router.get('/contacts', requireAuth, membersController.listContacts);
router.post('/contacts', requireAuth, membersController.addContact);
router.delete('/contacts/:userId', requireAuth, membersController.removeContact);

router.get('/trips/:tripId/members', requireAuth, requireMember(), membersController.listMembers);
router.delete('/trips/:tripId/members/:userId', requireAuth, requireMember('OWNER'), membersController.removeMember);

router.get('/trips/:tripId/invitations', requireAuth, requireMember('OWNER'), membersController.listInvitations);
router.post('/trips/:tripId/invitations', requireAuth, requireMember('OWNER'), membersController.createInvitation);
router.delete('/trips/:tripId/invitations/:id', requireAuth, requireMember('OWNER'), membersController.cancelInvitation);

router.post('/invitations/verify', requireAuth, membersController.verifyInvitation);
router.post('/invitations/accept', requireAuth, membersController.acceptInvitation);
router.post('/invitations/refuse', requireAuth, membersController.refuseInvitation);

module.exports = router;
