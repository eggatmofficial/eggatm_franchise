const mongoose = require("mongoose");
const { v4: uuidv4 } = require("uuid");

const menuVariantSchema = new mongoose.Schema(
  {
    price: {
      type: Number,
      required: true,
      min: 0,
    },
    options: {
      type: [mongoose.Schema.Types.Mixed],
      default: undefined,
    },
  },
  { _id: false }
);

const menuSchema = new mongoose.Schema(
{
  _id: {
    type: String,
    default: uuidv4,
  },

  franchiseId: {
    type: String,
    default: null,
  },

  isGlobal: {
    type: Boolean,
    default: false,
  },

  name: String,

  price: Number,

  variants: {
    type: [menuVariantSchema],
    default: [],
  },

  category: String,

  image: String,        // image url
  imagePublicId: String, // ⭐ needed for delete

 costPrice: {
  type: Number,
  default: 0
},


  isAvailable: {
    type: Boolean,
    default: true,
  },
},
{ timestamps: true }
);

module.exports = mongoose.model("Menu", menuSchema);
