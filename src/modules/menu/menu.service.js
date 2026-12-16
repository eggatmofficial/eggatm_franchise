const ExcelJS = require("exceljs");
const { Readable } = require("stream");
const Menu = require("./menu.model");
const FranchiseMenuOverride = require("./franchiseMenuOverride.model");
const Franchise = require("../franchise/franchise.model");
const ROLES = require("../../common/constants/roles.constant");
const notificationsService = require("../notifications/notifications.service");
const {
  uploadImage,
  deleteImage,
} = require("../../common/utils/cloudinary.util");

const getFranchiseName = async (franchiseId) => {
  if (!franchiseId) return "A branch";
  const doc = await Franchise.findById(franchiseId).select("name").lean();
  return doc?.name || "A branch";
};

const safeNotify = (payload) => {
  notificationsService.createNotification(payload).catch((err) => {
    console.error("Notification emit failed:", err.message);
  });
};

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
    if (!Number.isFinite(priceNumber) || priceNumber < 0) {
      throw new Error("Price must be a valid non-negative number");
    }
    payload.price = priceNumber;
  }

  if (payload.costPrice !== undefined) {
    const costPriceNumber = Number(payload.costPrice);
    if (!Number.isFinite(costPriceNumber) || costPriceNumber < 0) {
      throw new Error("Cost price must be a valid non-negative number");
    }
    payload.costPrice = costPriceNumber;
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
          override.costPrice !== undefined ||
          override.variants !== undefined ||
          override.isAvailable !== undefined)
    );

    activeItems.push({
      ...item,
      ...(override?.name !== undefined ? { name: override.name } : {}),
      ...(override?.price !== undefined ? { price: override.price } : {}),
      ...(override?.costPrice !== undefined
        ? { costPrice: override.costPrice }
        : {}),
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

    const created = await Menu.create({
      ...payload,
      franchiseId: targetFranchiseId,
      isGlobal,
      image: imageData.url,
      imagePublicId: imageData.public_id,
    });

    if (isGlobal) {
      safeNotify({
        targetRole: ROLES.FRANCHISE,
        franchiseId: null,
        type: "menu_default_created",
        title: "New Default Menu Item",
        message: `Super Admin added "${created.name}" (₹${Number(created.price || 0).toFixed(2)}) to the default menu.`,
      });
    } else if (!isSuperAdmin && user.franchiseId) {
      const branchName = await getFranchiseName(user.franchiseId);
      safeNotify({
        targetRole: ROLES.SUPERADMIN,
        actorFranchiseId: user.franchiseId,
        actorFranchiseName: branchName,
        type: "menu_branch_created",
        title: "Branch Added Menu Item",
        message: `${branchName} added new item "${created.name}" (₹${Number(created.price || 0).toFixed(2)}).`,
      });
    }

    return created;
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
        if (payload.costPrice !== undefined) {
          overrideFields.costPrice = payload.costPrice;
        }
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

        const merged = {
          ...existing.toObject(),
          ...(override.name !== undefined ? { name: override.name } : {}),
          ...(override.price !== undefined ? { price: override.price } : {}),
          ...(override.costPrice !== undefined
            ? { costPrice: override.costPrice }
            : {}),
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

        const branchName = await getFranchiseName(user.franchiseId);
        safeNotify({
          targetRole: ROLES.SUPERADMIN,
          actorFranchiseId: user.franchiseId,
          actorFranchiseName: branchName,
          type: "menu_branch_customized",
          title: "Branch Customized Menu Item",
          message: `${branchName} customized "${merged.name}" (₹${Number(merged.price || 0).toFixed(2)}).`,
        });

        return merged;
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

    const updated = await Menu.findByIdAndUpdate(id, payload, { returnDocument: "after" });

    if (user.role === ROLES.SUPERADMIN && existing.isGlobal && updated) {
      safeNotify({
        targetRole: ROLES.FRANCHISE,
        franchiseId: null,
        type: "menu_default_updated",
        title: "Default Menu Updated",
        message: `Super Admin updated "${updated.name}" (₹${Number(updated.price || 0).toFixed(2)}).`,
      });
    } else if (user.role === ROLES.FRANCHISE && updated) {
      const branchName = await getFranchiseName(user.franchiseId);
      safeNotify({
        targetRole: ROLES.SUPERADMIN,
        actorFranchiseId: user.franchiseId,
        actorFranchiseName: branchName,
        type: "menu_branch_customized",
        title: "Branch Updated Menu Item",
        message: `${branchName} updated branch item "${updated.name}" (₹${Number(updated.price || 0).toFixed(2)}).`,
      });
    }

    return updated;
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
        const branchName = await getFranchiseName(user.franchiseId);
        safeNotify({
          targetRole: ROLES.SUPERADMIN,
          actorFranchiseId: user.franchiseId,
          actorFranchiseName: branchName,
          type: "menu_branch_deleted",
          title: "Branch Removed Default Item",
          message: `${branchName} removed default item "${menu.name}" from their branch.`,
        });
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
      if (user.role === ROLES.SUPERADMIN) {
        safeNotify({
          targetRole: ROLES.FRANCHISE,
          franchiseId: null,
          type: "menu_default_deleted",
          title: "Default Menu Item Removed",
          message: `Super Admin removed "${menu.name}" from the default menu.`,
        });
      }
    } else if (user.role === ROLES.FRANCHISE) {
      const branchName = await getFranchiseName(user.franchiseId);
      safeNotify({
        targetRole: ROLES.SUPERADMIN,
        actorFranchiseId: user.franchiseId,
        actorFranchiseName: branchName,
        type: "menu_branch_deleted",
        title: "Branch Deleted Menu Item",
        message: `${branchName} deleted branch item "${menu.name}".`,
      });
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

    const branchName = await getFranchiseName(franchiseId);
    safeNotify({
      targetRole: ROLES.SUPERADMIN,
      actorFranchiseId: franchiseId,
      actorFranchiseName: branchName,
      type: "menu_branch_restored",
      title: "Branch Restored Default Item",
      message: `${branchName} restored default item "${menu.name}".`,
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

  /* SUPERADMIN: BULK UPLOAD DEFAULT MENU ITEMS */
  async bulkUpload(file) {
    if (!file || !file.buffer) {
      throw new Error("Please upload an Excel (.xlsx) or CSV (.csv) file");
    }

    const workbook = new ExcelJS.Workbook();
    const fileName = String(file.originalname || "").toLowerCase();
    const isCsv =
      fileName.endsWith(".csv") ||
      String(file.mimetype || "").toLowerCase().includes("csv");

    if (isCsv) {
      await workbook.csv.read(Readable.from(file.buffer));
    } else {
      await workbook.xlsx.load(file.buffer);
    }

    const worksheet = workbook.worksheets[0];
    if (!worksheet) {
      throw new Error("The uploaded file has no worksheet");
    }

    const cellToText = (cellValue) => {
      if (cellValue == null) return "";
      if (typeof cellValue === "object") {
        if (cellValue.result !== undefined) return String(cellValue.result ?? "");
        if (Array.isArray(cellValue.richText)) {
          return cellValue.richText.map((part) => part.text || "").join("");
        }
        if (cellValue.text !== undefined) return String(cellValue.text ?? "");
      }
      return String(cellValue);
    };

    const normalizeHeader = (val) =>
      cellToText(val)
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");

    const headerRow = worksheet.getRow(1);
    const colIndex = { category: null, name: null, price: null, costPrice: null };

    headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      const key = normalizeHeader(cell.value);
      if (["category", "cat"].includes(key)) {
        colIndex.category = colNumber;
      } else if (["itemname", "name", "menuitem", "item"].includes(key)) {
        colIndex.name = colNumber;
      } else if (["sellingprice", "price", "selling", "amount"].includes(key)) {
        colIndex.price = colNumber;
      } else if (["makingcost", "costprice", "cost", "makingprice"].includes(key)) {
        colIndex.costPrice = colNumber;
      }
    });

    if (!colIndex.name || !colIndex.price) {
      throw new Error(
        "Spreadsheet must include 'ItemName' and 'Selling Price' columns"
      );
    }

    const rows = [];
    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber === 1) return;
      const name = cellToText(row.getCell(colIndex.name).value).trim();
      const category = colIndex.category
        ? cellToText(row.getCell(colIndex.category).value).trim()
        : "";
      const rawPrice = cellToText(row.getCell(colIndex.price).value).trim();
      const rawCost = colIndex.costPrice
        ? cellToText(row.getCell(colIndex.costPrice).value).trim()
        : "";

      if (!name && !category && !rawPrice && !rawCost) return;
      rows.push({ rowNumber, category, name, rawPrice, rawCost });
    });

    if (rows.length === 0) {
      throw new Error("No menu items found in the uploaded file");
    }

    const existingGlobals = await Menu.find({ isGlobal: true });
    const byName = new Map(
      existingGlobals
        .filter((item) => item.name)
        .map((item) => [item.name.trim().toLowerCase(), item])
    );

    let createdCount = 0;
    let updatedCount = 0;
    const errors = [];

    for (const row of rows) {
      if (!row.name) {
        errors.push({ row: row.rowNumber, name: "", reason: "Missing ItemName" });
        continue;
      }

      const cleanedPrice = row.rawPrice.replace(/[₹,\s]/g, "");
      const price = Number(cleanedPrice);
      if (!cleanedPrice || !Number.isFinite(price) || price < 0) {
        errors.push({
          row: row.rowNumber,
          name: row.name,
          reason: "Invalid Selling Price",
        });
        continue;
      }

      const cleanedCost = row.rawCost.replace(/[₹,\s]/g, "");
      const costPrice = cleanedCost === "" ? 0 : Number(cleanedCost);
      if (!Number.isFinite(costPrice) || costPrice < 0) {
        errors.push({
          row: row.rowNumber,
          name: row.name,
          reason: "Invalid Making Cost",
        });
        continue;
      }

      const key = row.name.toLowerCase();
      const existing = byName.get(key);

      if (existing) {
        existing.name = row.name;
        if (row.category) existing.category = row.category;
        existing.price = price;
        existing.costPrice = costPrice;
        existing.variants = [{ price }];
        existing.isAvailable = true;
        await existing.save();
        updatedCount += 1;
      } else {
        const created = await Menu.create({
          name: row.name,
          category: row.category || undefined,
          price,
          costPrice,
          variants: [{ price }],
          franchiseId: null,
          isGlobal: true,
          isAvailable: true,
        });
        byName.set(key, created);
        createdCount += 1;
      }
    }

    if (createdCount > 0 || updatedCount > 0) {
      safeNotify({
        targetRole: ROLES.FRANCHISE,
        franchiseId: null,
        type: "menu_bulk_uploaded",
        title: "Default Menu Bulk Uploaded",
        message: `Super Admin uploaded menu items: ${createdCount} added, ${updatedCount} updated.`,
      });
    }

    return {
      createdCount,
      updatedCount,
      skippedCount: errors.length,
      totalProcessed: rows.length,
      errors,
    };
  }

  /* SUPERADMIN: DOWNLOAD SAMPLE BULK TEMPLATE */
  async generateBulkTemplate() {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Menu Items");

    sheet.columns = [
      { header: "Category", key: "category", width: 24 },
      { header: "ItemName", key: "name", width: 28 },
      { header: "Selling Price", key: "price", width: 16 },
      { header: "Making Cost", key: "costPrice", width: 16 },
    ];

    sheet.getRow(1).font = { bold: true };
    sheet.addRow({
      category: "⭐ Best Sellers",
      name: "Bread Omelette",
      price: 60,
      costPrice: 25,
    });
    sheet.addRow({
      category: "🍳 Special Dishes",
      name: "Egg Cutlet",
      price: 30,
      costPrice: 10,
    });

    return workbook.xlsx.writeBuffer();
  }
}

module.exports = new MenuService();
