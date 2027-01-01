const express = require('express');
const itineraryController = require('./itinerary.controller');
const requireAuth = require('../../middleware/requireAuth');
const requireMember = require('../../middleware/requireMember');

const router = express.Router();

router.use('/trips/:tripId/itineraries', requireAuth, requireMember());

router.get('/trips/:tripId/itineraries', itineraryController.listItineraries);
router.post('/trips/:tripId/itineraries', itineraryController.createItinerary);
router.put('/trips/:tripId/itineraries/:itId', itineraryController.updateItinerary);
router.delete('/trips/:tripId/itineraries/:itId', itineraryController.deleteItinerary);

router.post('/trips/:tripId/itineraries/:itId/steps', itineraryController.addStep);
router.put('/trips/:tripId/itineraries/:itId/steps/:stepId', itineraryController.updateStep);
router.delete('/trips/:tripId/itineraries/:itId/steps/:stepId', itineraryController.deleteStep);

router.post('/trips/:tripId/itineraries/:itId/steps/:stepId/activities', itineraryController.addActivity);
router.put('/trips/:tripId/itineraries/:itId/steps/:stepId/activities/:activityId', itineraryController.updateActivity);
router.delete('/trips/:tripId/itineraries/:itId/steps/:stepId/activities/:activityId', itineraryController.deleteActivity);

router.post('/trips/:tripId/itineraries/:itId/notes', itineraryController.addNote);
router.put('/trips/:tripId/itineraries/:itId/notes/:noteId', itineraryController.updateNote);
router.delete('/trips/:tripId/itineraries/:itId/notes/:noteId', itineraryController.deleteNote);

module.exports = router;
