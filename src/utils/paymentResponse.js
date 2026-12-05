exports.ok = (res, status = 200, code, message, data = {}) => {
  res.status(status).json({ success: true, code, message, data });
};

exports.fail = (res, status = 400, code, message) => {
  res.status(status).json({ success: false, code, message });
};
