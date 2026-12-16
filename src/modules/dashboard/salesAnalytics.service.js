const ExcelJS = require("exceljs");
const Bill = require("../billing/billing.model");
const Franchise = require("../franchise/franchise.model");
const Menu = require("../menu/menu.model");
const FranchiseMenuOverride = require("../menu/franchiseMenuOverride.model");
const ROLES = require("../../common/constants/roles.constant");

const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function pad2(num) {
  return String(num).padStart(2, "0");
}

function formatDateInput(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function resolveDateRange(query = {}) {
  const now = new Date();
  const period = String(query.period || "day").toLowerCase();

  let startDate;
  let endDate;
  let resolvedPeriod = period;

  if (period === "custom" && query.startDate && query.endDate) {
    startDate = new Date(query.startDate);
    endDate = new Date(query.endDate);
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
      const err = new Error("Invalid custom date range");
      err.status = 400;
      throw err;
    }
    startDate.setHours(0, 0, 0, 0);
    endDate.setHours(23, 59, 59, 999);
    if (startDate > endDate) {
      const err = new Error("Start date must be before or equal to end date");
      err.status = 400;
      throw err;
    }
  } else if (period === "weekly") {
    endDate = new Date(now);
    endDate.setHours(23, 59, 59, 999);
    startDate = new Date(now);
    startDate.setDate(startDate.getDate() - 6);
    startDate.setHours(0, 0, 0, 0);
  } else if (period === "monthly") {
    startDate = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    endDate = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
  } else if (period === "yearly") {
    const year = query.year ? parseInt(query.year, 10) : now.getFullYear();
    startDate = new Date(year, 0, 1, 0, 0, 0, 0);
    endDate = new Date(year, 11, 31, 23, 59, 59, 999);
  } else {
    resolvedPeriod = "day";
    startDate = new Date(now);
    startDate.setHours(0, 0, 0, 0);
    endDate = new Date(now);
    endDate.setHours(23, 59, 59, 999);
  }

  return { period: resolvedPeriod, startDate, endDate };
}

function buildTimelineBuckets(period, startDate, endDate, bills, franchiseMap) {
  const buckets = [];
  const bucketMap = new Map();

  const recordBillInBucket = (bucket, bill) => {
    const amount = Number(bill.totalAmount) || 0;
    bucket.sales += amount;
    bucket.orders += 1;
    const fName = franchiseMap.get(String(bill.franchiseId))?.name || "Branch";
    bucket._branchMap[fName] = (bucket._branchMap[fName] || 0) + amount;
  };

  const finalizeBuckets = () =>
    buckets.map(({ _branchMap, ...rest }) => {
      const branchNames = Object.entries(_branchMap)
        .sort((a, b) => b[1] - a[1])
        .map(([name, amt]) => `${name}: ₹${amt.toLocaleString("en-IN")}`);
      return {
        ...rest,
        sales: Number(rest.sales.toFixed(2)),
        branchSummary: branchNames.join(", "),
      };
    });

  if (period === "day") {
    for (let h = 0; h < 24; h += 1) {
      const key = pad2(h);
      const bucket = { dateKey: key, label: `${key}:00`, sales: 0, orders: 0, _branchMap: {} };
      buckets.push(bucket);
      bucketMap.set(key, bucket);
    }
    for (const bill of bills) {
      const d = new Date(bill.createdAt);
      const key = pad2(d.getHours());
      const bucket = bucketMap.get(key);
      if (bucket) recordBillInBucket(bucket, bill);
    }
    return finalizeBuckets();
  }

  const diffDays = Math.ceil((endDate - startDate) / (1000 * 60 * 60 * 24));

  if (period === "yearly" || (period === "custom" && diffDays > 45)) {
    const cursor = new Date(startDate.getFullYear(), startDate.getMonth(), 1);
    const limit = new Date(endDate.getFullYear(), endDate.getMonth(), 1);
    while (cursor <= limit) {
      const key = `${cursor.getFullYear()}-${pad2(cursor.getMonth() + 1)}`;
      const label =
        period === "yearly"
          ? MONTH_NAMES[cursor.getMonth()]
          : `${MONTH_NAMES[cursor.getMonth()]} ${cursor.getFullYear()}`;
      const bucket = { dateKey: key, label, sales: 0, orders: 0, _branchMap: {} };
      buckets.push(bucket);
      bucketMap.set(key, bucket);
      cursor.setMonth(cursor.getMonth() + 1);
    }
    for (const bill of bills) {
      const d = new Date(bill.createdAt);
      const key = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
      const bucket = bucketMap.get(key);
      if (bucket) recordBillInBucket(bucket, bill);
    }
    return finalizeBuckets();
  }

  // Daily buckets (weekly, monthly, or custom <= 45 days)
  const cursor = new Date(startDate);
  cursor.setHours(0, 0, 0, 0);
  const endCursor = new Date(endDate);
  endCursor.setHours(0, 0, 0, 0);

  while (cursor <= endCursor) {
    const key = formatDateInput(cursor);
    const label =
      period === "monthly"
        ? String(cursor.getDate())
        : `${cursor.getDate()} ${MONTH_NAMES[cursor.getMonth()]}`;
    const bucket = { dateKey: key, label, sales: 0, orders: 0, _branchMap: {} };
    buckets.push(bucket);
    bucketMap.set(key, bucket);
    cursor.setDate(cursor.getDate() + 1);
  }

  for (const bill of bills) {
    const d = new Date(bill.createdAt);
    const key = formatDateInput(d);
    const bucket = bucketMap.get(key);
    if (bucket) recordBillInBucket(bucket, bill);
  }

  return finalizeBuckets();
}

exports.getSalesAnalytics = async ({ user, query = {} }) => {
  const { period, startDate, endDate } = resolveDateRange(query);

  const isAdmin = user.role === ROLES.SUPERADMIN;
  const requestedFranchiseId =
    isAdmin && query.franchiseId && query.franchiseId !== "all"
      ? query.franchiseId
      : null;

  const targetFranchiseId = isAdmin ? requestedFranchiseId : user.franchiseId;

  const match = {
    paymentStatus: "paid",
    createdAt: { $gte: startDate, $lte: endDate },
  };
  if (targetFranchiseId) {
    match.franchiseId = targetFranchiseId;
  }

  const [bills, franchises] = await Promise.all([
    Bill.find(match)
      .select("_id billNumber franchiseId totalAmount paymentMethod items createdAt")
      .sort({ createdAt: -1 })
      .lean(),
    Franchise.find(targetFranchiseId ? { _id: targetFranchiseId } : {})
      .select("_id name franchiseCode city")
      .lean(),
  ]);

  const franchiseMap = new Map(franchises.map((f) => [String(f._id), f]));
  const missingCostMenuIds = new Set();
  for (const bill of bills) {
    for (const item of bill.items || []) {
      if (
        (item.costPrice === undefined || item.costPrice === null) &&
        item.menuId
      ) {
        missingCostMenuIds.add(item.menuId);
      }
    }
  }

  const fallbackMenuIds = Array.from(missingCostMenuIds);
  const [fallbackMenus, fallbackOverrides] = fallbackMenuIds.length
    ? await Promise.all([
        Menu.find({ _id: { $in: fallbackMenuIds } })
          .select("_id costPrice")
          .lean(),
        FranchiseMenuOverride.find({ menuId: { $in: fallbackMenuIds } })
          .select("franchiseId menuId costPrice")
          .lean(),
      ])
    : [[], []];
  const menuCostMap = new Map(
    fallbackMenus.map((menu) => [String(menu._id), Number(menu.costPrice) || 0])
  );
  const overrideCostMap = new Map(
    fallbackOverrides.map((override) => [
      `${override.franchiseId}:${override.menuId}`,
      Number(override.costPrice),
    ])
  );

  let totalSales = 0;
  let totalCost = 0;
  const paymentBreakdown = {
    cash: { amount: 0, count: 0 },
    card: { amount: 0, count: 0 },
    upi: { amount: 0, count: 0 },
  };

  const franchiseTotalsMap = new Map();
  const itemTotalsMap = new Map();
  const billCostMap = new Map();

  for (const f of franchises) {
    franchiseTotalsMap.set(String(f._id), {
      franchiseId: f._id,
      franchiseName: f.name || "Unknown",
      franchiseCode: f.franchiseCode || "",
      city: f.city || "",
      totalSales: 0,
      totalCost: 0,
      totalProfit: 0,
      totalOrders: 0,
      averageOrderValue: 0,
    });
  }

  for (const bill of bills) {
    const amount = Number(bill.totalAmount) || 0;
    totalSales += amount;

    const method = ["cash", "card", "upi"].includes(bill.paymentMethod)
      ? bill.paymentMethod
      : "cash";
    paymentBreakdown[method].amount += amount;
    paymentBreakdown[method].count += 1;

    const fKey = String(bill.franchiseId || "");
    if (!franchiseTotalsMap.has(fKey)) {
      const fMeta = franchiseMap.get(fKey);
      franchiseTotalsMap.set(fKey, {
        franchiseId: fKey,
        franchiseName: fMeta?.name || "Unknown Branch",
        franchiseCode: fMeta?.franchiseCode || "",
        city: fMeta?.city || "",
        totalSales: 0,
        totalCost: 0,
        totalProfit: 0,
        totalOrders: 0,
        averageOrderValue: 0,
      });
    }
    const fEntry = franchiseTotalsMap.get(fKey);
    fEntry.totalSales += amount;
    fEntry.totalOrders += 1;
    let billCost = 0;

    if (Array.isArray(bill.items)) {
      for (const item of bill.items) {
        const itemName = item.name || "Item";
        const qty = Number(item.qty) || 0;
        const revenue = Number(item.subtotal) || (Number(item.price) || 0) * qty;
        const itemKey = String(item.menuId || itemName);
        if (!itemTotalsMap.has(itemKey)) {
          itemTotalsMap.set(itemKey, {
            menuId: item.menuId,
            name: itemName,
            qty: 0,
            revenue: 0,
          });
        }
        const iEntry = itemTotalsMap.get(itemKey);
        iEntry.qty += qty;
        iEntry.revenue += revenue;

        const overrideCost = overrideCostMap.get(`${fKey}:${item.menuId}`);
        const costPrice =
          item.costPrice !== undefined && item.costPrice !== null
            ? Number(item.costPrice)
            : Number.isFinite(overrideCost)
              ? overrideCost
              : menuCostMap.get(String(item.menuId)) || 0;
        billCost += (Number(costPrice) || 0) * qty;
      }
    }

    totalCost += billCost;
    fEntry.totalCost += billCost;
    fEntry.totalProfit += amount - billCost;
    billCostMap.set(String(bill._id), billCost);
  }

  const totalOrders = bills.length;
  const averageOrderValue = totalOrders > 0 ? totalSales / totalOrders : 0;

  const franchiseBreakdown = Array.from(franchiseTotalsMap.values())
    .map((f) => ({
      ...f,
      totalSales: Number(f.totalSales.toFixed(2)),
      totalCost: Number(f.totalCost.toFixed(2)),
      totalProfit: Number(f.totalProfit.toFixed(2)),
      averageOrderValue:
        f.totalOrders > 0 ? Number((f.totalSales / f.totalOrders).toFixed(2)) : 0,
    }))
    .sort((a, b) => b.totalSales - a.totalSales);

  const topItems = Array.from(itemTotalsMap.values())
    .sort((a, b) => b.qty - a.qty || b.revenue - a.revenue)
    .slice(0, 10)
    .map((item) => ({
      ...item,
      revenue: Number(item.revenue.toFixed(2)),
    }));
  const lowItems = Array.from(itemTotalsMap.values())
    .sort((a, b) => a.qty - b.qty || a.revenue - b.revenue)
    .slice(0, 10)
    .map((item) => ({
      ...item,
      revenue: Number(item.revenue.toFixed(2)),
    }));

  const timeline = buildTimelineBuckets(period, startDate, endDate, bills, franchiseMap);

  const recentBills = bills.slice(0, 100).map((b) => {
    const fMeta = franchiseMap.get(String(b.franchiseId));
    return {
      _id: b._id,
      billNumber: b.billNumber,
      date: b.createdAt,
      franchiseId: b.franchiseId,
      franchiseName: fMeta?.name || "Branch",
      paymentMethod: b.paymentMethod || "cash",
      itemsCount: Array.isArray(b.items)
        ? b.items.reduce((sum, i) => sum + (Number(i.qty) || 0), 0)
        : 0,
      totalAmount: Number((Number(b.totalAmount) || 0).toFixed(2)),
      totalCost: Number((billCostMap.get(String(b._id)) || 0).toFixed(2)),
      totalProfit: Number(
        ((Number(b.totalAmount) || 0) - (billCostMap.get(String(b._id)) || 0)).toFixed(2)
      ),
    };
  });

  return {
    period,
    startDate: formatDateInput(startDate),
    endDate: formatDateInput(endDate),
    summary: {
      totalSales: Number(totalSales.toFixed(2)),
      totalCost: Number(totalCost.toFixed(2)),
      totalProfit: Number((totalSales - totalCost).toFixed(2)),
      totalOrders,
      averageOrderValue: Number(averageOrderValue.toFixed(2)),
      paymentBreakdown: {
        cash: {
          amount: Number(paymentBreakdown.cash.amount.toFixed(2)),
          count: paymentBreakdown.cash.count,
        },
        card: {
          amount: Number(paymentBreakdown.card.amount.toFixed(2)),
          count: paymentBreakdown.card.count,
        },
        upi: {
          amount: Number(paymentBreakdown.upi.amount.toFixed(2)),
          count: paymentBreakdown.upi.count,
        },
      },
    },
    timeline,
    franchiseBreakdown,
    topItems,
    lowItems,
    recentBills,
  };
};

exports.exportSalesAnalyticsExcel = async ({ user, query = {}, res }) => {
  const analytics = await exports.getSalesAnalytics({ user, query });

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Egg! ATM CRM";
  workbook.created = new Date();

  const headerStyle = {
    font: { bold: true, color: { argb: "FFFFFFFF" }, size: 11 },
    fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FF171308" } },
    alignment: { vertical: "middle", horizontal: "left" },
  };

  // 1. Summary Sheet
  const summarySheet = workbook.addWorksheet("Sales Summary");
  summarySheet.columns = [
    { header: "Metric", key: "metric", width: 28 },
    { header: "Value", key: "value", width: 28 },
  ];
  summarySheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));

  summarySheet.addRows([
    { metric: "Period Filter", value: analytics.period.toUpperCase() },
    { metric: "Start Date", value: analytics.startDate },
    { metric: "End Date", value: analytics.endDate },
    { metric: "Total Sales (₹)", value: analytics.summary.totalSales },
    { metric: "Total Cost (₹)", value: analytics.summary.totalCost },
    { metric: "Total Profit (₹)", value: analytics.summary.totalProfit },
    { metric: "Total Orders / Bills", value: analytics.summary.totalOrders },
    { metric: "Average Order Value (₹)", value: analytics.summary.averageOrderValue },
    { metric: "Cash Sales (₹)", value: analytics.summary.paymentBreakdown.cash.amount },
    { metric: "Cash Orders", value: analytics.summary.paymentBreakdown.cash.count },
    { metric: "UPI Sales (₹)", value: analytics.summary.paymentBreakdown.upi.amount },
    { metric: "UPI Orders", value: analytics.summary.paymentBreakdown.upi.count },
    { metric: "Card Sales (₹)", value: analytics.summary.paymentBreakdown.card.amount },
    { metric: "Card Orders", value: analytics.summary.paymentBreakdown.card.count },
  ]);

  // 2. Timeline Breakdown Sheet
  const timelineSheet = workbook.addWorksheet("Timeline Breakdown");
  timelineSheet.columns = [
    { header: "Period", key: "label", width: 20 },
    { header: "Date Key", key: "dateKey", width: 16 },
    { header: "Sales (₹)", key: "sales", width: 16 },
    { header: "Orders", key: "orders", width: 14 },
  ];
  timelineSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
  timelineSheet.addRows(analytics.timeline);

  // 3. Franchise Breakdown Sheet
  const franchiseSheet = workbook.addWorksheet("Franchise Breakdown");
  franchiseSheet.columns = [
    { header: "Franchise Name", key: "franchiseName", width: 28 },
    { header: "Code", key: "franchiseCode", width: 14 },
    { header: "City", key: "city", width: 18 },
    { header: "Total Sales (₹)", key: "totalSales", width: 18 },
    { header: "Total Cost (₹)", key: "totalCost", width: 18 },
    { header: "Total Profit (₹)", key: "totalProfit", width: 18 },
    { header: "Total Orders", key: "totalOrders", width: 14 },
    { header: "Avg Order Value (₹)", key: "averageOrderValue", width: 20 },
  ];
  franchiseSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
  franchiseSheet.addRows(analytics.franchiseBreakdown);

  // 4. Product Sales Sheet
  const productSheet = workbook.addWorksheet("Product Sales");
  productSheet.columns = [
    { header: "Ranking", key: "ranking", width: 18 },
    { header: "Product", key: "name", width: 30 },
    { header: "Units Sold", key: "qty", width: 14 },
    { header: "Revenue (₹)", key: "revenue", width: 18 },
  ];
  productSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
  for (const [ranking, items] of [
    ["Top Selling", analytics.topItems],
    ["Low Selling", analytics.lowItems],
  ]) {
    productSheet.addRows(
      items.map((item) => ({
        ranking,
        name: item.name,
        qty: item.qty,
        revenue: item.revenue,
      }))
    );
  }

  // 5. Bills Detail Sheet
  const billsSheet = workbook.addWorksheet("Bills Detail");
  billsSheet.columns = [
    { header: "Bill Number", key: "billNumber", width: 22 },
    { header: "Date & Time", key: "date", width: 24 },
    { header: "Franchise", key: "franchiseName", width: 26 },
    { header: "Payment Method", key: "paymentMethod", width: 16 },
    { header: "Items Qty", key: "itemsCount", width: 12 },
    { header: "Total Amount (₹)", key: "totalAmount", width: 18 },
    { header: "Total Cost (₹)", key: "totalCost", width: 18 },
    { header: "Total Profit (₹)", key: "totalProfit", width: 18 },
  ];
  billsSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
  billsSheet.addRows(
    analytics.recentBills.map((b) => ({
      ...b,
      date: new Date(b.date).toLocaleString("en-IN"),
      paymentMethod: String(b.paymentMethod || "cash").toUpperCase(),
    }))
  );

  const filename = `sales-analytics-${analytics.period}-${analytics.startDate}-to-${analytics.endDate}.xlsx`;
  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);

  await workbook.xlsx.write(res);
  res.end();
};
