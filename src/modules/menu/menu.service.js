const Menu = require("./menu.model");
const FranchiseMenuOverride = require("./franchiseMenuOverride.model");
const Franchise = require("../franchise/franchise.model");
const ROLES = require("../../common/constants/roles.constant");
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

const prepareMenuPayload = (rawPayload, { isCreate = false, existingVariants } = {}) => {
  const payload = { ...rawPayload };

  if (isCreate && payload.price === undefined) {
    throw new Error("Price is required");
  }

  if (payload.price !== undefined) {
    const priceNumber = Number(payload.price);
    if (Number.isNaN(priceNumber) || priceNumber < 0) {
      throw new Error("Price must be a valid non-negative number");
    }
    payload.price = priceNumber;
  }

  if (payload.variants !== undefined) {
    payload.variants = normalizeVariants(payload.variants);
    if (payload.variants.length > 0) {
      payload.price = payload.variants[0].price;
    }
  } else if (
    !isCreate &&
    payload.price !== undefined &&
    Array.isArray(existingVariants) &&
    existingVariants.length > 0
  ) {
    payload.variants = existingVariants.map((variant, index) => ({
      price: index === 0 ? payload.price : variant.price,
      ...(Array.isArray(variant.options) && variant.options.length > 0
        ? { options: variant.options }
        : {}),
    }));
  }

  if (payload.isAvailable !== undefined) {
    payload.isAvailable =
      payload.isAvailable === "true" || payload.isAvailable === true;
  } else if (isCreate) {
    payload.isAvailable = true;
  }

  return payload;
};

const mergeFranchiseMenu = (globalItems, branchItems, overrides) => {
  const overrideMap = new Map(overrides.map((ov) => [ov.menuId, ov]));
  const activeItems = [];
  const hiddenDefaults = [];

  for (const item of globalItems) {
    const override = overrideMap.get(item._id);
    if (override?.isHidden) {
      hiddenDefaults.push({
        ...item,
        isGlobal: true,
        isHidden: true,
        source: "removed",
      });
      continue;
    }

    const isCustomized = Boolean(
      override &&
        (override.name !== undefined ||
          override.price !== undefined ||
          override.variants !== undefined ||
          override.isAvailable !== undefined)
    );

    activeItems.push({
      ...item,
      ...(override?.name !== undefined ? { name: override.name } : {}),
      ...(override?.price !== undefined ? { price: override.price } : {}),
      ...(override?.variants !== undefined ? { variants: override.variants } : {}),
      ...(override?.isAvailable !== undefined
        ? { isAvailable: override.isAvailable }
        : {}),
      isGlobal: true,
      isCustomized,
      source: isCustomized ? "customized" : "default",
    });
  }

  const taggedBranchItems = branchItems.map((item) => ({
    ...item,
    isGlobal: false,
    isCustomized: false,
    source: "branch",
  }));

  const items = [...taggedBranchItems, ...activeItems].sort(
    (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
  );

  return { items, hiddenDefaults };
};

class MenuService {
  /* CREATE MENU */
  async create(rawPayload, file, user = {}) {
    const payload = prepareMenuPayload(rawPayload, { isCreate: true });

    let imageData = {};
    if (file) {
      imageData = await uploadImage(file.buffer);
    }

    const isSuperAdmin = user.role === ROLES.SUPERADMIN;
    const targetFranchiseId = isSuperAdmin
      ? payload.franchiseId || null
      : user.franchiseId;
    const isGlobal = isSuperAdmin && !targetFranchiseId;

    delete payload.isGlobal;
    delete payload.franchiseId;

    return Menu.create({
      ...payload,
      franchiseId: targetFranchiseId,
      isGlobal,
      image: imageData.url,
      imagePublicId: imageData.public_id,
    });
  }

  /* GET ALL */
  async getAll(user = {}) {
    if (user.role === ROLES.SUPERADMIN) {
      const globals = await Menu.find({ isGlobal: true })
        .sort({ createdAt: -1 })
        .lean();
      return globals.map((item) => ({
        ...item,
        isGlobal: true,
        source: "default",
      }));
    }

    const franchiseId = user.franchiseId;
    const [globalItems, branchItems, overrides] = await Promise.all([
      Menu.find({ isGlobal: true }).sort({ createdAt: -1 }).lean(),
      Menu.find({ franchiseId, isGlobal: { $ne: true } })
        .sort({ createdAt: -1 })
        .lean(),
      FranchiseMenuOverride.find({ franchiseId }).lean(),
    ]);

    const { items } = mergeFranchiseMenu(globalItems, branchItems, overrides);
    return items;
  }

  /* GET HIDDEN DEFAULTS FOR FRANCHISE */
  async getHiddenDefaults(franchiseId) {
    const [globalItems, overrides] = await Promise.all([
      Menu.find({ isGlobal: true }).sort({ createdAt: -1 }).lean(),
      FranchiseMenuOverride.find({ franchiseId, isHidden: true }).lean(),
    ]);

    const { hiddenDefaults } = mergeFranchiseMenu(globalItems, [], overrides);
    return hiddenDefaults;
  }

  /* UPDATE MENU */
  async update(id, rawPayload, file, user = {}) {
    const existing = await Menu.findById(id);
    if (!existing) throw new Error("Menu not found");

    const payload = prepareMenuPayload(rawPayload, {
      isCreate: false,
      existingVariants: existing.variants,
    });

    if (user.role === ROLES.FRANCHISE) {
      if (existing.isGlobal) {
        const overrideFields = { isHidden: false };
        if (payload.name !== undefined) overrideFields.name = payload.name;
        if (payload.price !== undefined) overrideFields.price = payload.price;
        if (payload.variants !== undefined) {
          overrideFields.variants = payload.variants;
        }
        if (payload.isAvailable !== undefined) {
          overrideFields.isAvailable = payload.isAvailable;
        }

        const override = await FranchiseMenuOverride.findOneAndUpdate(
          { franchiseId: user.franchiseId, menuId: id },
          { $set: overrideFields },
          { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
        ).lean();

        return {
          ...existing.toObject(),
          ...(override.name !== undefined ? { name: override.name } : {}),
          ...(override.price !== undefined ? { price: override.price } : {}),
          ...(override.variants !== undefined
            ? { variants: override.variants }
            : {}),
          ...(override.isAvailable !== undefined
            ? { isAvailable: override.isAvailable }
            : {}),
          isGlobal: true,
          isCustomized: true,
          source: "customized",
        };
      }

      if (existing.franchiseId !== user.franchiseId) {
        throw new Error("Unauthorized to update this menu item");
      }
    }

    if (file) {
      if (existing.imagePublicId) {
        await deleteImage(existing.imagePublicId);
      }
      const imageData = await uploadImage(file.buffer);
      payload.image = imageData.url;
      payload.imagePublicId = imageData.public_id;
    }

    delete payload.isGlobal;
    delete payload.franchiseId;

    return Menu.findByIdAndUpdate(id, payload, { returnDocument: "after" });
  }

  /* DELETE MENU */
  async delete(id, user = {}) {
    const menu = await Menu.findById(id);
    if (!menu) return;

    if (user.role === ROLES.FRANCHISE) {
      if (menu.isGlobal) {
        await FranchiseMenuOverride.findOneAndUpdate(
          { franchiseId: user.franchiseId, menuId: id },
          { $set: { isHidden: true } },
          { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
        );
        return;
      }

      if (menu.franchiseId !== user.franchiseId) {
        throw new Error("Unauthorized to delete this menu item");
      }
    }

    if (menu.imagePublicId) {
      await deleteImage(menu.imagePublicId);
    }

    await Menu.findByIdAndDelete(id);

    if (menu.isGlobal) {
      await FranchiseMenuOverride.deleteMany({ menuId: id });
    }
  }

  /* RESTORE DEFAULT MENU ITEM FOR FRANCHISE */
  async restoreDefault(id, franchiseId) {
    const menu = await Menu.findById(id).lean();
    if (!menu || !menu.isGlobal) {
      throw new Error("Default menu item not found");
    }

    await FranchiseMenuOverride.findOneAndDelete({
      franchiseId,
      menuId: id,
    });

    return {
      ...menu,
      isGlobal: true,
      isCustomized: false,
      source: "default",
    };
  }

  /* SUPERADMIN: GET ALL FRANCHISES MENU DATA */
  async getAllFranchisesMenuData() {
    const [franchises, globalItems, allBranchItems, allOverrides] =
      await Promise.all([
        Franchise.find().sort({ createdAt: -1 }).lean(),
        Menu.find({ isGlobal: true }).sort({ createdAt: -1 }).lean(),
        Menu.find({ isGlobal: { $ne: true }, franchiseId: { $ne: null } })
          .sort({ createdAt: -1 })
          .lean(),
        FranchiseMenuOverride.find().lean(),
      ]);

    const branchItemsByFranchise = new Map();
    for (const item of allBranchItems) {
      if (!branchItemsByFranchise.has(item.franchiseId)) {
        branchItemsByFranchise.set(item.franchiseId, []);
      }
      branchItemsByFranchise.get(item.franchiseId).push(item);
    }

    const overridesByFranchise = new Map();
    for (const ov of allOverrides) {
      if (!overridesByFranchise.has(ov.franchiseId)) {
        overridesByFranchise.set(ov.franchiseId, []);
      }
      overridesByFranchise.get(ov.franchiseId).push(ov);
    }

    return franchises.map((franchise) => {
      const fBranchItems = branchItemsByFranchise.get(franchise._id) || [];
      const fOverrides = overridesByFranchise.get(franchise._id) || [];
      const { items, hiddenDefaults } = mergeFranchiseMenu(
        globalItems,
        fBranchItems,
        fOverrides
      );

      return {
        franchiseId: franchise._id,
        franchiseCode: franchise.franchiseCode,
        name: franchise.name,
        city: franchise.city,
        isActive: franchise.isActive,
        stats: {
          totalItems: items.length,
          defaultCount: items.filter((i) => i.source === "default").length,
          customizedCount: items.filter((i) => i.source === "customized").length,
          branchCount: items.filter((i) => i.source === "branch").length,
          removedCount: hiddenDefaults.length,
        },
        items,
        hiddenDefaults,
      };
    });
  }

  /* SUPERADMIN: GET SINGLE FRANCHISE MENU DATA */
  async getFranchiseMenuData(franchiseId) {
    const franchise = await Franchise.findById(franchiseId).lean();
    if (!franchise) {
      throw new Error("Franchise not found");
    }

    const [globalItems, branchItems, overrides] = await Promise.all([
      Menu.find({ isGlobal: true }).sort({ createdAt: -1 }).lean(),
      Menu.find({ franchiseId, isGlobal: { $ne: true } })
        .sort({ createdAt: -1 })
        .lean(),
      FranchiseMenuOverride.find({ franchiseId }).lean(),
    ]);

    const { items, hiddenDefaults } = mergeFranchiseMenu(
      globalItems,
      branchItems,
      overrides
    );

    return {
      franchise: {
        franchiseId: franchise._id,
        franchiseCode: franchise.franchiseCode,
        name: franchise.name,
        city: franchise.city,
        isActive: franchise.isActive,
      },
      stats: {
        totalItems: items.length,
        defaultCount: items.filter((i) => i.source === "default").length,
        customizedCount: items.filter((i) => i.source === "customized").length,
        branchCount: items.filter((i) => i.source === "branch").length,
        removedCount: hiddenDefaults.length,
      },
      items,
      hiddenDefaults,
    };
  }
}

module.exports = new MenuService();
