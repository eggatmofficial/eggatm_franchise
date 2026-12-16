const mongoose = require("mongoose");
const { v4: uuidv4 } = require("uuid");

const notificationSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      default: uuidv4,
    },
    targetRole: {
      type: String,
      enum: ["superadmin", "franchise"],
      required: true,
      index: true,
    },
    franchiseId: {
      type: String,
      default: null,
      index: true,
    },
    actorFranchiseId: {
      type: String,
      default: null,
    },
    actorFranchiseName: {
      type: String,
      default: null,
    },
    type: {
      type: String,
      required: true,
    },
    title: {
      type: String,
      required: true,
    },
    message: {
      type: String,
      required: true,
    },
    readBy: {
      type: [String],
      default: [],
    },
    dispatched: {
      type: Boolean,
      default: true,
      index: true,
    },
    dedupeKey: {
      type: String,
      unique: true,
      sparse: true,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Notification", notificationSchema);
