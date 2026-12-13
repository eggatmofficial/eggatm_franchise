const Menu = require("./menu.model");
const {
  uploadImage,
  deleteImage,
} = require("../../common/utils/cloudinary.util");

const normalizeVariants = (variants) => {
  if (typeof variants === "string") {
    try {
      variants = JSON.parse(variants);
    } catch {
      throw new Error("Variants must be a valid JSON array");
    }
  }

  if (!Array.isArray(variants)) {
    throw new Error("Variants must be an array");
  }

  if (variants.length === 0) {
    return [];
  }

  return variants.map((variant) => {
    const price = Number(variant?.price);
    if (!Number.isFinite(price) || price < 0) {
      throw new Error("Each menu variant needs a valid price");
    }

    const normalized = { price };
    if (Array.isArray(variant.options) && variant.options.length > 0) {
      normalized.options = variant.options;
    }
    return normalized;
  });
};

class MenuService {

  /* CREATE MENU */
async create(payload, file, franchiseId) {

    console.log("payload",payload);
    console.log("file",file);
    
  /* ===== PRICE VALIDATION ===== */
  if (!payload.price && payload.price !== 0) {
    throw new Error("Price is required");
  }

  const priceNumber = Number(payload.price);

  if (isNaN(priceNumber)) {
    throw new Error("Price must be a number");
  }

  payload.price = priceNumber;

  if (payload.variants !== undefined) {
    payload.variants = normalizeVariants(payload.variants);
    if (payload.variants.length > 0) {
      payload.price = payload.variants[0].price;
    }
  }

  /* ===== BOOLEAN FIX ===== */
  payload.isAvailable =
    payload.isAvailable === "true" ||
    payload.isAvailable === true;

  let imageData = {};

  if (file) {
    imageData = await uploadImage(file.buffer);
  }

  return Menu.create({
    ...payload,
    franchiseId,
    image: imageData.url,
    imagePublicId: imageData.public_id,
  });
}



  /* GET ALL */
  async getAll(franchiseId) {
    return Menu.find({ franchiseId }).sort({ createdAt: -1 });
  }

  /* UPDATE MENU */
async update(id, payload, file) {

  if (payload.price !== undefined) {
    payload.price = Number(payload.price);
  }

  if (payload.variants !== undefined) {
    payload.variants = normalizeVariants(payload.variants);
    if (payload.variants.length > 0) {
      payload.price = payload.variants[0].price;
    }
  }

  if (payload.isAvailable !== undefined) {
    payload.isAvailable =
      payload.isAvailable === "true" ||
      payload.isAvailable === true;
  }

  const existing = await Menu.findById(id);
  if (!existing) throw new Error("Menu not found");

  if (payload.price !== undefined && payload.variants === undefined && existing.variants?.length) {
    payload.variants = existing.variants.map((variant, index) => ({
      price: index === 0 ? payload.price : variant.price,
      ...(Array.isArray(variant.options) && variant.options.length > 0
        ? { options: variant.options }
        : {}),
    }));
  }

  if (file) {
    await deleteImage(existing.imagePublicId);

    const imageData = await uploadImage(file.buffer);

    payload.image = imageData.url;
    payload.imagePublicId = imageData.public_id;
  }

  return Menu.findByIdAndUpdate(
    id,
    payload,
    { returnDocument: "after" }
  );
}


  /* DELETE MENU */
  async delete(id) {

    const menu = await Menu.findById(id);
    if (!menu) return;

    await deleteImage(menu.imagePublicId);

    await Menu.findByIdAndDelete(id);
  }
}

module.exports = new MenuService();
