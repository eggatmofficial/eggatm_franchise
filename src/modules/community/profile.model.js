const mongoose = require("mongoose");

const communityProfileSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      required: true,
    },
    displayName: {
      type: String,
      default: "",
      trim: true,
    },
    about: {
      type: String,
      default: "Available",
      trim: true,
      maxlength: 120,
    },
    avatarUrl: {
      type: String,
      default: "",
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("CommunityProfile", communityProfileSchema);
