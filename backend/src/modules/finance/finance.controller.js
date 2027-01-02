const financeService = require('./finance.service');
const paymentService = require('./payment.service');
const journalService = require('./journal.service');
const { asyncHandler } = require('../../utils/errors');

const listExpenses = asyncHandler(async (req, res) => {
  const result = await financeService.listExpenses(req.tripMembership.tripId, req.query);
  res.status(200).json(result);
});

const getExpenseDetail = asyncHandler(async (req, res) => {
  const expense = await financeService.getExpenseDetail(req.tripMembership.tripId, req.params.id);
  res.status(200).json({ data: expense });
});

const createExpense = asyncHandler(async (req, res) => {
  const expense = await financeService.createExpense(
    req.tripMembership,
    req.user.id,
    req.body || {}
  );
  res.status(201).json({ data: expense });
});

const updateExpense = asyncHandler(async (req, res) => {
  const expense = await financeService.updateExpense(
    req.tripMembership,
    req.user.id,
    req.params.id,
    req.body || {}
  );
  res.status(200).json({ data: expense });
});

const deleteExpense = asyncHandler(async (req, res) => {
  await financeService.deleteExpense(req.tripMembership, req.user.id, req.params.id);
  res.status(204).send();
});

const getSummary = asyncHandler(async (req, res) => {
  const summary = await financeService.getTripSummary(req.tripMembership);
  res.status(200).json({ data: summary });
});

const getBalances = asyncHandler(async (req, res) => {
  const balances = await financeService.getTripBalances(req.tripMembership);
  res.status(200).json({ data: balances });
});

const listPayments = asyncHandler(async (req, res) => {
  const result = await paymentService.listPayments(req.tripMembership.tripId, req.query);
  res.status(200).json(result);
});

const createPayment = asyncHandler(async (req, res) => {
  const payment = await paymentService.createPayment(
    req.tripMembership,
    req.user.id,
    req.get('Idempotency-Key'),
    req.body || {}
  );
  res.status(201).json({ data: payment });
});

const cancelPayment = asyncHandler(async (req, res) => {
  await paymentService.cancelPayment(req.tripMembership, req.user.id, req.params.id);
  res.status(204).send();
});

const getHistory = asyncHandler(async (req, res) => {
  const result = await journalService.listHistory(req.tripMembership.tripId, req.query);
  res.status(200).json(result);
});

module.exports = {
  listExpenses,
  getExpenseDetail,
  createExpense,
  updateExpense,
  deleteExpense,
  getSummary,
  getBalances,
  listPayments,
  createPayment,
  cancelPayment,
  getHistory,
};
