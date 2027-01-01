const express = require('express');
const tripsController = require('./trips.controller');
const requireAuth = require('../../middleware/requireAuth');
const requireMember = require('../../middleware/requireMember');

const router = express.Router();

router.use('/trips', requireAuth);

router.get('/trips', tripsController.listTrips);
router.post('/trips', tripsController.createTrip);
router.get('/trips/:tripId', requireMember(), tripsController.getTripDetail);
router.put('/trips/:tripId', requireMember('OWNER'), tripsController.updateTrip);
router.delete('/trips/:tripId', requireMember('OWNER'), tripsController.deleteTrip);
router.put('/trips/:tripId/details', requireMember('OWNER'), tripsController.upsertDetails);

module.exports = router;
