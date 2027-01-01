const itineraryService = require('./itinerary.service');
const { asyncHandler } = require('../../utils/errors');

const listItineraries = asyncHandler(async (req, res) => {
  const items = await itineraryService.listItineraries(req.tripMembership.tripId);
  res.status(200).json({ data: items });
});

const createItinerary = asyncHandler(async (req, res) => {
  const created = await itineraryService.createItinerary(req.tripMembership.tripId, req.body || {});
  res.status(201).json({ data: created });
});

const updateItinerary = asyncHandler(async (req, res) => {
  const updated = await itineraryService.updateItinerary(
    req.tripMembership.tripId,
    req.params.itId,
    req.body || {}
  );
  res.status(200).json({ data: updated });
});

const deleteItinerary = asyncHandler(async (req, res) => {
  const version = (req.body && req.body.version) ?? req.query.version;
  await itineraryService.deleteItinerary(req.tripMembership.tripId, req.params.itId, version);
  res.status(204).send();
});

const addStep = asyncHandler(async (req, res) => {
  const updated = await itineraryService.addStep(req.tripMembership, req.params.itId, req.body || {});
  res.status(201).json({ data: updated });
});

const updateStep = asyncHandler(async (req, res) => {
  const updated = await itineraryService.updateStep(
    req.tripMembership,
    req.params.itId,
    req.params.stepId,
    req.body || {}
  );
  res.status(200).json({ data: updated });
});

const deleteStep = asyncHandler(async (req, res) => {
  const version = (req.body && req.body.version) ?? req.query.version;
  const updated = await itineraryService.deleteStep(
    req.tripMembership.tripId,
    req.params.itId,
    req.params.stepId,
    version
  );
  res.status(200).json({ data: updated });
});

const addActivity = asyncHandler(async (req, res) => {
  const updated = await itineraryService.addActivity(
    req.tripMembership.tripId,
    req.params.itId,
    req.params.stepId,
    req.body || {}
  );
  res.status(201).json({ data: updated });
});

const updateActivity = asyncHandler(async (req, res) => {
  const updated = await itineraryService.updateActivity(
    req.tripMembership.tripId,
    req.params.itId,
    req.params.stepId,
    req.params.activityId,
    req.body || {}
  );
  res.status(200).json({ data: updated });
});

const deleteActivity = asyncHandler(async (req, res) => {
  const version = (req.body && req.body.version) ?? req.query.version;
  const updated = await itineraryService.deleteActivity(
    req.tripMembership.tripId,
    req.params.itId,
    req.params.stepId,
    req.params.activityId,
    version
  );
  res.status(200).json({ data: updated });
});

const addNote = asyncHandler(async (req, res) => {
  const updated = await itineraryService.addNote(
    req.tripMembership.tripId,
    req.params.itId,
    req.user.id,
    req.body || {}
  );
  res.status(201).json({ data: updated });
});

const updateNote = asyncHandler(async (req, res) => {
  const updated = await itineraryService.updateNote(
    req.tripMembership,
    req.user.id,
    req.params.itId,
    req.params.noteId,
    req.body || {}
  );
  res.status(200).json({ data: updated });
});

const deleteNote = asyncHandler(async (req, res) => {
  const version = (req.body && req.body.version) ?? req.query.version;
  const updated = await itineraryService.deleteNote(
    req.tripMembership,
    req.user.id,
    req.params.itId,
    req.params.noteId,
    version
  );
  res.status(200).json({ data: updated });
});

module.exports = {
  listItineraries,
  createItinerary,
  updateItinerary,
  deleteItinerary,
  addStep,
  updateStep,
  deleteStep,
  addActivity,
  updateActivity,
  deleteActivity,
  addNote,
  updateNote,
  deleteNote,
};
