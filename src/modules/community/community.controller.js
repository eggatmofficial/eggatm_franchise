const service = require("./community.service");

exports.getConversations = async (req, res) => {
  const data = await service.getConversations(req.user);
  res.json({ success: true, data });
};

exports.getMessages = async (req, res) => {
  const data = await service.getMessages(req.params.conversationId, req.user);
  res.json({ success: true, data });
};

exports.markRead = async (req, res) => {
  await service.markConversationRead(req.params.conversationId, req.user);
  res.json({ success: true, message: "Messages marked as read" });
};

exports.uploadAttachment = async (req, res) => {
  const data = await service.uploadAttachment(req.file);
  res.json({ success: true, data });
};

exports.getProfile = async (req, res) => {
  const data = await service.getProfile(req.user);
  res.json({ success: true, data });
};

exports.updateProfile = async (req, res) => {
  const data = await service.updateProfile(req.user, req.body);
  res.json({ success: true, data });
};

exports.getMessageInfo = async (req, res) => {
  const data = await service.getMessageInfo(req.params.messageId, req.user);
  res.json({ success: true, data });
};
