module.exports = (req) =>
  req.user?.id || req.user?._id || req.user?.userId || null;
