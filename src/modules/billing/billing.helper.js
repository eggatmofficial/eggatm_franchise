const Menu = require("../menu/menu.model");
const FranchiseMenuOverride = require("../menu/franchiseMenuOverride.model");

async function getCostLookups(items) {
  const missingCostItems = items.filter(
    (item) =>
      (item.costPrice === undefined || item.costPrice === null) && item.menuId
  );
  const menuIds = [...new Set(missingCostItems.map((item) => item.menuId))];

  if (menuIds.length === 0) {
    return { menuCostMap: new Map(), overrideCostMap: new Map() };
  }

  const [menus, overrides] = await Promise.all([
    Menu.find({ _id: { $in: menuIds } }).select("_id costPrice").lean(),
    FranchiseMenuOverride.find({ menuId: { $in: menuIds } })
      .select("franchiseId menuId costPrice")
      .lean(),
  ]);

  return {
    menuCostMap: new Map(
      menus.map((menu) => [String(menu._id), Number(menu.costPrice) || 0])
    ),
    overrideCostMap: new Map(
      overrides.map((override) => [
        `${override.franchiseId}:${override.menuId}`,
        override.costPrice,
      ])
    ),
  };
}

function getItemCostPrice(item, franchiseId, { menuCostMap, overrideCostMap }) {
  if (item.costPrice !== undefined && item.costPrice !== null) {
    return Number(item.costPrice) || 0;
  }

  const overrideCost = overrideCostMap.get(`${franchiseId}:${item.menuId}`);
  if (overrideCost !== undefined && overrideCost !== null) {
    return Number(overrideCost) || 0;
  }

  return menuCostMap.get(String(item.menuId)) || 0;
}

exports.addCostPriceSnapshots = async (franchiseId, items = []) => {
  const lookups = await getCostLookups(items);
  return items.map((item) => {
    const itemData =
      typeof item.toObject === "function" ? item.toObject() : item;
    return {
      ...itemData,
      costPrice: getItemCostPrice(item, franchiseId, lookups),
    };
  });
};

exports.calculateBillCost = async (bill) => {
  const items = await exports.addCostPriceSnapshots(
    bill.franchiseId,
    bill.items || []
  );
  return items.reduce(
    (total, item) => total + item.costPrice * (Number(item.qty) || 0),
    0
  );
};

exports.calculateBillsProfit = async (bills) => {
  const items = bills.flatMap((bill) =>
    (bill.items || []).map((item) => ({
      ...item,
      franchiseId: bill.franchiseId,
    }))
  );
  const lookups = await getCostLookups(items);
  const profitByBillId = new Map();

  for (const bill of bills) {
    const totalCost = (bill.items || []).reduce(
      (total, item) =>
        total +
        getItemCostPrice(item, bill.franchiseId, lookups) *
          (Number(item.qty) || 0),
      0
    );
    profitByBillId.set(String(bill._id), {
      totalCost,
      totalProfit: (Number(bill.totalAmount) || 0) - totalCost,
    });
  }

  return profitByBillId;
};