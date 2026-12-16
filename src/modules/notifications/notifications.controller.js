const service = require("./notifications.service");

exports.stream = (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

  const cleanup = service.addStreamClient(res, req.user);
  req.on("close", cleanup);
};

exports.getAll = async (req, res) => {
  const data = await service.getForUser(req.user);
  res.json({ success: true, data });
};

exports.markRead = async (req, res) => {
  await service.markRead(req.params.id, req.user);
  res.json({ success: true, message: "Notification marked as read" });
};

exports.markAllRead = async (req, res) => {
  await service.markAllRead(req.user);
  res.json({ success: true, message: "All notifications marked as read" });
};
