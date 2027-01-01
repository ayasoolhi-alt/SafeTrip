const tripsService = require('./trips.service');
const { asyncHandler } = require('../../utils/errors');

const listTrips = asyncHandler(async (req, res) => {
  const result = await tripsService.listTrips(req.user.id, req.query);
  res.status(200).json(result);
});

const createTrip = asyncHandler(async (req, res) => {
  const trip = await tripsService.createTrip(req.user.id, req.body || {});
  res.status(201).json({ data: trip });
});

const getTripDetail = asyncHandler(async (req, res) => {
  const trip = await tripsService.getTripDetail(req.tripMembership.tripId);
  res.status(200).json({ data: trip });
});

const updateTrip = asyncHandler(async (req, res) => {
  const trip = await tripsService.updateTrip(
    req.tripMembership.tripId,
    req.tripMembership.currency,
    req.body || {}
  );
  res.status(200).json({ data: trip });
});

const deleteTrip = asyncHandler(async (req, res) => {
  await tripsService.deleteTrip(req.tripMembership.tripId);
  res.status(204).send();
});

const upsertDetails = asyncHandler(async (req, res) => {
  const details = await tripsService.upsertTripDetails(req.tripMembership.tripId, req.body || {});
  res.status(200).json({ data: details });
});

module.exports = {
  listTrips,
  createTrip,
  getTripDetail,
  updateTrip,
  deleteTrip,
  upsertDetails,
};
