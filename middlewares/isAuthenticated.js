const User = require("../models/User");
module.exports = async function isAuthenticated(req, res, next) {
  try {
    const header = req.get("authorization");
    const match = typeof header === "string" && /^Bearer ([A-Za-z0-9._~+\/-]{16,256}={0,2})$/i.exec(header);
    if (!match) return res.status(401).json({ message: "Unauthorized" });
    const user = await User.findOne({ token: match[1] }).select("account _id");
    if (!user) return res.status(401).json({ message: "Unauthorized" });
    req.user = user;
    next();
  } catch (_) {
    res.status(503).json({ message: "Authentication unavailable" });
  }
};
