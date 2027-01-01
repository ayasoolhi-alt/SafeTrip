const membersService = require('./members.service');
const { asyncHandler } = require('../../utils/errors');

const listContacts = asyncHandler(async (req, res) => {
  const contacts = await membersService.listContacts(req.user.id);
  res.status(200).json({ data: contacts });
});

const addContact = asyncHandler(async (req, res) => {
  const contact = await membersService.addContact(req.user.id, req.body || {});
  res.status(201).json({ data: contact });
});

const removeContact = asyncHandler(async (req, res) => {
  await membersService.removeContact(req.user.id, req.params.userId);
  res.status(204).send();
});

const listMembers = asyncHandler(async (req, res) => {
  const members = await membersService.listMembers(req.tripMembership.tripId);
  res.status(200).json({ data: members });
});

const removeMember = asyncHandler(async (req, res) => {
  await membersService.removeMember(req.tripMembership.tripId, req.params.userId);
  res.status(204).send();
});

const listInvitations = asyncHandler(async (req, res) => {
  const invitations = await membersService.listInvitations(req.tripMembership.tripId);
  res.status(200).json({ data: invitations });
});

const createInvitation = asyncHandler(async (req, res) => {
  const invitation = await membersService.createInvitation(
    req.tripMembership.tripId,
    req.user.id,
    req.body || {}
  );
  res.status(201).json({ data: invitation });
});

const cancelInvitation = asyncHandler(async (req, res) => {
  await membersService.cancelInvitation(req.tripMembership.tripId, req.params.id);
  res.status(204).send();
});

const verifyInvitation = asyncHandler(async (req, res) => {
  const summary = await membersService.verifyInvitation(req.user, req.body || {});
  res.status(200).json({ data: summary });
});

const acceptInvitation = asyncHandler(async (req, res) => {
  const membership = await membersService.acceptInvitation(req.user, req.body || {});
  res.status(200).json({ data: membership });
});

const refuseInvitation = asyncHandler(async (req, res) => {
  const result = await membersService.refuseInvitation(req.user, req.body || {});
  res.status(200).json({ data: result });
});

module.exports = {
  listContacts,
  addContact,
  removeContact,
  listMembers,
  removeMember,
  listInvitations,
  createInvitation,
  cancelInvitation,
  verifyInvitation,
  acceptInvitation,
  refuseInvitation,
};
