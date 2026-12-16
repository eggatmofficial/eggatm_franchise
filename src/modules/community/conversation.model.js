const mongoose = require("mongoose");

const conversationSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      required: true,
    },
    type: {
      type: String,
      enum: ["group", "direct"],
      required: true,
    },
    title: {
      type: String,
      required: true,
    },
    franchiseId: {
      type: String,
      default: null,
      index: true,
    },
    franchiseCode: {
      type: String,
      default: null,
    },
    lastMessageText: {
      type: String,
      default: "",
    },
    lastMessageSender: {
      type: String,
      default: "",
    },
    lastMessageAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("CommunityConversation", conversationSchema);
