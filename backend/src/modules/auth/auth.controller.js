const authService = require('./auth.service');
const { setSessionCookie, clearSessionCookie } = require('../../utils/cookies');
const { asyncHandler } = require('../../utils/errors');

const register = asyncHandler(async (req, res) => {
  const user = await authService.register(req.body || {});
  res.status(201).json({ data: user });
});

const login = asyncHandler(async (req, res) => {
  const { user, token } = await authService.login(req.body || {});
  setSessionCookie(res, token);
  res.status(200).json({ data: user });
});

const logout = asyncHandler(async (req, res) => {
  await authService.logout(req.sessionToken);
  clearSessionCookie(res);
  res.status(204).send();
});

const getMe = asyncHandler(async (req, res) => {
  const user = await authService.getProfile(req.user.id);
  res.status(200).json({ data: user });
});

const updateMe = asyncHandler(async (req, res) => {
  const user = await authService.updateProfile(req.user.id, req.body || {});
  res.status(200).json({ data: user });
});

module.exports = {
  register,
  login,
  logout,
  getMe,
  updateMe,
};
