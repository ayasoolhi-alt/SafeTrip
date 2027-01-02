const express = require('express');
const financeController = require('./finance.controller');
const requireAuth = require('../../middleware/requireAuth');
const requireMember = require('../../middleware/requireMember');

const router = express.Router();

router.use('/trips/:tripId/expenses', requireAuth, requireMember());
router.get('/trips/:tripId/expenses', financeController.listExpenses);
router.post('/trips/:tripId/expenses', financeController.createExpense);
router.get('/trips/:tripId/expenses/:id', financeController.getExpenseDetail);
router.put('/trips/:tripId/expenses/:id', financeController.updateExpense);
router.delete('/trips/:tripId/expenses/:id', financeController.deleteExpense);

router.get('/trips/:tripId/summary', requireAuth, requireMember(), financeController.getSummary);
router.get('/trips/:tripId/balances', requireAuth, requireMember(), financeController.getBalances);

router.use('/trips/:tripId/payments', requireAuth, requireMember());
router.get('/trips/:tripId/payments', financeController.listPayments);
router.post('/trips/:tripId/payments', financeController.createPayment);
router.delete('/trips/:tripId/payments/:id', financeController.cancelPayment);

router.get('/trips/:tripId/history', requireAuth, requireMember(), financeController.getHistory);

module.exports = router;
