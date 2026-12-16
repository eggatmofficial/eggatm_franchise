const mongoose = require("mongoose");
const { v4: uuidv4 } = require("uuid");

const franchiseMenuOverrideSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      default: uuidv4,
    },
    franchiseId: {
      type: String,
      required: true,
      index: true,
    },
    menuId: {
      type: String,
      required: true,
      index: true,
    },
    isHidden: {
      type: Boolean,
      default: false,
    },
    name: {
      type: String,
    },
    price: {
      type: Number,
      min: 0,
    },
    costPrice: {
      type: Number,
      min: 0,
    },
    variants: {
      type: [mongoose.Schema.Types.Mixed],
      default: undefined,
    },
    isAvailable: {
      type: Boolean,
    },
  },
  { timestamps: true }
);

franchiseMenuOverrideSchema.index(
  { franchiseId: 1, menuId: 1 },
  { unique: true }
);

module.exports = mongoose.model(
  "FranchiseMenuOverride",
  franchiseMenuOverrideSchema
);
