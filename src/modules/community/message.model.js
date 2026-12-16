const mongoose = require("mongoose");
const { v4: uuidv4 } = require("uuid");

const messageSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      default: uuidv4,
    },
    conversationId: {
      type: String,
      required: true,
      index: true,
    },
    senderId: {
      type: String,
      required: true,
    },
    senderName: {
      type: String,
      required: true,
    },
    senderRole: {
      type: String,
      enum: ["superadmin", "franchise", "staff"],
      required: true,
    },
    senderFranchiseId: {
      type: String,
      default: null,
    },
    senderFranchiseName: {
      type: String,
      default: null,
    },
    senderAvatarUrl: {
      type: String,
      default: "",
    },
    text: {
      type: String,
      default: "",
    },
    attachmentUrl: {
      type: String,
      default: null,
    },
    readBy: {
      type: [String],
      default: [],
    },
    readReceipts: [
      {
        readerKey: { type: String, required: true },
        readerName: { type: String, default: "" },
        readerRole: { type: String, default: "" },
        readerFranchiseId: { type: String, default: null },
        readerAvatarUrl: { type: String, default: "" },
        readAt: { type: Date, default: Date.now },
      },
    ],
    isEdited: {
      type: Boolean,
      default: false,
    },
    editedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("CommunityMessage", messageSchema);
