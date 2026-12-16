const Order = require("../orders/orders.model");
const GuestTab = require("../guestTabs/guestTabs.model");
const Session = require("../sessions/session.model");
const Franchise = require("../franchise/franchise.model")
const Bill = require("../billing/billing.model");
const Menu = require("../menu/menu.model");
const { calculateBillsProfit } = require("../billing/billing.helper");


exports.getStaffDashboard = async (user) => {

  const staffId = user.id;

  // ⭐ start of today
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  /* ================= ORDERS CREATED TODAY ================= */

  const ordersToday = await Order.countDocuments({
    createdBy: staffId,
    createdAt: { $gte: todayStart }
  });

  /* ================= SALES (FROM PAID BILLS) ================= */

  const salesAgg = await Bill.aggregate([
    {
      $match: {
        generatedBy: staffId,      // UUID string match
        paymentStatus: "paid",
        createdAt: { $gte: todayStart }
      }
    },
    {
      $group: {
        _id: null,
        total: { $sum: "$totalAmount" }
      }
    }
  ]);

  const salesHandled = salesAgg[0]?.total || 0;

  /* ================= GUESTS SERVED =================
     1 PAID BILL = 1 GUEST SERVED
  ==================================================== */

  const guestsServed = await Bill.countDocuments({
    generatedBy: staffId,
    paymentStatus: "paid",
    createdAt: { $gte: todayStart }
  });

  /* ================= ACTIVE TABLES ================= */

  const activeTables = await Session.countDocuments({
    staffId: staffId,
    status: "active"
  });

  /* ================= FINAL RESPONSE ================= */

  return {
    activeTables,
    ordersToday,
    guestsServed,
    salesHandled
  };
};


const {
  getTodayRange,
  getYesterdayRange,
  getLast7DaysStart
} = require("../../../src/common/utils/timeHelper")

// exports.getFranchiseDashboard = async (franchiseId, query) => {

//   const now = new Date()

//   let startDate
//   let endDate

//   const today = getTodayRange()
//   const yesterday = getYesterdayRange()

//   /* CUSTOM DATE */

//   if (query.startDate && query.endDate) {

//     startDate = new Date(query.startDate)
//     endDate = new Date(query.endDate)
//     endDate.setHours(23,59,59,999)

//   }

//   /* YEAR FILTER (ex: ?year=2024) */

//   else if (query.year) {

//     const year = parseInt(query.year)

//     startDate = new Date(year,0,1)
//     endDate = new Date(year,11,31,23,59,59)

//   }

//   /* TYPE FILTER */

//   else {

//     const type = query.type || "today"

//     if (type === "today") {
//       startDate = today.start
//       endDate = today.end
//     }

//     else if (type === "yesterday") {
//       startDate = yesterday.start
//       endDate = yesterday.end
//     }

//     else if (type === "monthly") {
//       startDate = new Date(now.getFullYear(), now.getMonth(), 1)
//       endDate = now
//     }

//     else if (type === "yearly") {
//       startDate = new Date(now.getFullYear(), 0, 1)
//       endDate = new Date(now.getFullYear(), 11, 31, 23, 59, 59)
//     }

//   }

//   console.log("FILTER RANGE:", startDate, endDate)

//   const dashboard = await Order.aggregate([

//     {
//       $match:{
//         franchiseId,
//         status:"billed",
//         createdAt:{
//           $gte:startDate,
//           $lte:endDate
//         }
//       }
//     },

//     {
//       $facet:{

//         /* SUMMARY */

//        summary: [

//   { $unwind: "$items" },

//   {
//     $group:{
//       _id:null,
//       totalSales:{ $sum:"$totalAmount" },
//       totalCost:{
//         $sum:{
//           $multiply:["$items.costPrice","$items.qty"]
//         }
//       }
//     }
//   },

//   {
//     $project:{
//       _id:0,
//       totalSales:1,
//       totalCost:1,
//       totalProfit:{
//         $subtract:["$totalSales","$totalCost"]
//       }
//     }
//   }

// ],

//         /* PRODUCT SALES */

//         productSales:[
//           { $unwind:"$items" },
//           {
//             $group:{
//               _id:"$items.menuId",
//               name:{ $first:"$items.name" },
//               qty:{ $sum:"$items.qty" }
//             }
//           }
//         ]

//       }
//     }

//   ])

//   const data = dashboard[0] || {}

//   const products = data.productSales || []

//   const topSelling = [...products]
//     .sort((a,b)=>b.qty-a.qty)
//     .slice(0,5)

//   const lowSelling = [...products]
//     .sort((a,b)=>a.qty-b.qty)
//     .slice(0,5)

//   /* TODAY SALES SEPARATE */

// const todayData = await Order.aggregate([

// {
//  $match:{
//    franchiseId,
//    status:"billed",
//    createdAt:{
//      $gte:today.start,
//      $lte:today.end
//    }
//  }
// },

// { $unwind:"$items" },

// {
//  $group:{
//    _id:null,
//    todaySales:{ $sum:"$totalAmount" },
//    todayCost:{
//      $sum:{
//        $multiply:["$items.costPrice","$items.qty"]
//      }
//    }
//  }
// },

// {
//  $project:{
//    _id:0,
//    todaySales:1,
//    todayProfit:{
//      $subtract:["$todaySales","$todayCost"]
//    }
//  }
// }

// ])

//   return {

//     summary: data.summary?.[0] || {
//       totalSales:0,
//       totalProfit:0
//     },

//     today: todayData?.[0] || {
//       todaySales:0,
//       todayProfit:0
//     },

//     products:{
//       topSelling,
//       lowSelling
//     }

//   }

// }

exports.getFranchiseDashboard = async (franchiseId, query) => {

  const now = new Date()
  const allTime =
    query.type === "all" &&
    !query.startDate &&
    !query.endDate &&
    !query.year

  let startDate
  let endDate

  const today = getTodayRange()
  const yesterday = getYesterdayRange()

  /* CUSTOM DATE */

  if (query.startDate && query.endDate) {

    startDate = new Date(query.startDate)
    endDate = new Date(query.endDate)
    endDate.setHours(23,59,59,999)

  }

  /* YEAR FILTER (ex: ?year=2024) */

  else if (query.year) {

    const year = parseInt(query.year)

    startDate = new Date(year,0,1)
    endDate = new Date(year,11,31,23,59,59)

  }

  else if (query.type === "all") {
    startDate = undefined
    endDate = undefined
  }

  /* TYPE FILTER */

  else {

    const type = query.type || "today"

    if (type === "today") {
      startDate = today.start
      endDate = today.end
    }

    else if (type === "yesterday") {
      startDate = yesterday.start
      endDate = yesterday.end
    }

    else if (type === "weekly") {
      startDate = getLast7DaysStart()
      endDate = today.end
    }

    else if (type === "monthly") {
      startDate = new Date(now.getFullYear(), now.getMonth(), 1)
      endDate = now
    }

    else if (type === "yearly") {
      startDate = new Date(now.getFullYear(), 0, 1)
      endDate = new Date(now.getFullYear(), 11, 31, 23, 59, 59)
    }

  }

  console.log("FILTER RANGE:", startDate, endDate)

  const billsFilter = {
    franchiseId,
    paymentStatus: "paid",
    ...(allTime ? {} : { createdAt: { $gte: startDate, $lte: endDate } }),
  }

  /* DEBUG: Count matching bills */
  const billCount = await Bill.countDocuments(billsFilter);
  
  console.log(`📊 Bills matched: ${billCount}`);

  const billsDebug = await Bill.find(billsFilter).select("_id totalAmount items").lean();

  /* FETCH TODAY'S BILLS EARLY (needed for menuId collection) */
  const todayBills = await Bill.find({
    franchiseId,
    paymentStatus: "paid",
    createdAt: {
      $gte: today.start,
      $lte: today.end
    }
  }).lean();

  /* COLLECT ALL UNIQUE MENU IDs FOR LOOKUP */
  const menuIds = new Set();
  
  for (const bill of billsDebug) {
    if (bill.items && Array.isArray(bill.items)) {
      for (const item of bill.items) {
        menuIds.add(item.menuId);
      }
    }
  }
  
  for (const bill of todayBills) {
    if (bill.items && Array.isArray(bill.items)) {
      for (const item of bill.items) {
        menuIds.add(item.menuId);
      }
    }
  }

  /* FETCH MENU ITEMS WITH COST PRICES */
  const menus = await Menu.find({
    _id: { $in: Array.from(menuIds) }
  }).select("_id costPrice").lean();

  const menuMap = {};
  menus.forEach(menu => {
    menuMap[menu._id] = menu.costPrice || 0;
  });

  /* CALCULATE SUMMARY WITH JAVASCRIPT */
  let totalSales = 0;
  let totalCost = 0;
  const productMap = {};

  for (const bill of billsDebug) {
    totalSales += bill.totalAmount || 0;
    
    if (bill.items && Array.isArray(bill.items)) {
      for (const item of bill.items) {
        // Get costPrice from item or lookup from menu
        const costPrice = item.costPrice !== undefined ? item.costPrice : (menuMap[item.menuId] || 0);
        const cost = costPrice * (item.qty || 0);
        totalCost += cost;
        
        // Track product sales
        const menuId = item.menuId;
        if (!productMap[menuId]) {
          productMap[menuId] = {
            _id: menuId,
            name: item.name,
            qty: 0
          };
        }
        productMap[menuId].qty += item.qty || 0;
      }
    }
  }

  const products = Object.values(productMap);
  const topSelling = [...products]
    .sort((a,b) => b.qty - a.qty)
    .slice(0, 5);
  
  const lowSelling = [...products]
    .sort((a,b) => a.qty - b.qty)
    .slice(0, 5);

  const data = {
    summary: [{
      totalSales,
      totalCost,
      totalProfit: totalSales - totalCost
    }],
    productSales: products
  };

  /* TODAY SALES CALCULATION (todayBills already fetched above) */

  let todaySales = 0;
  let todayCost = 0;

  for (const bill of todayBills) {
    todaySales += bill.totalAmount || 0;
    
    if (bill.items && Array.isArray(bill.items)) {
      for (const item of bill.items) {
        // Get costPrice from item or lookup from menu
        const costPrice = item.costPrice !== undefined ? item.costPrice : (menuMap[item.menuId] || 0);
        const cost = costPrice * (item.qty || 0);
        todayCost += cost;
      }
    }
  }

  const todayData = [{
    todaySales,
    todayProfit: todaySales - todayCost
  }];

  return {

    summary: data.summary?.[0] || {
      totalSales:0,
      totalProfit:0
    },

    today: todayData?.[0] || {
      todaySales:0,
      todayProfit:0
    },

    products:{
      topSelling,
      lowSelling
    }

  }

}

// exports.getSuperAdminDashboard = async () => {

//   const now = new Date();

//   /* ================= DATE RANGES ================= */

//   const todayStart = new Date();
//   todayStart.setHours(0, 0, 0, 0);

//   const weekStart = new Date();
//   weekStart.setDate(now.getDate() - 7);

//   const monthStart = new Date();
//   monthStart.setMonth(now.getMonth() - 1);

//   const yearStart = new Date(now.getFullYear(), 0, 1);
//   const yearEnd = new Date(now.getFullYear() + 1, 0, 1);

//   /* =====================================================
//       ✅ TOTAL SALES (ALL FRANCHISES)
//      ===================================================== */

//   const totalSalesAgg = await Bill.aggregate([
//     {
//       $match: {
//         paymentStatus: "paid"
//       }
//     },
//     {
//       $group: {
//         _id: null,
//         daily: {
//           $sum: {
//             $cond: [
//               { $gte: ["$createdAt", todayStart] },
//               "$totalAmount",
//               0
//             ]
//           }
//         },
//         weekly: {
//           $sum: {
//             $cond: [
//               { $gte: ["$createdAt", weekStart] },
//               "$totalAmount",
//               0
//             ]
//           }
//         },
//         monthly: {
//           $sum: {
//             $cond: [
//               { $gte: ["$createdAt", monthStart] },
//               "$totalAmount",
//               0
//             ]
//           }
//         }
//       }
//     }
//   ]);

//   const totalSales = totalSalesAgg[0] || {
//     daily: 0,
//     weekly: 0,
//     monthly: 0
//   };

//   /* ================= FRANCHISE DATA ================= */

//   const franchises = await Franchise.find().lean();

//   const monthNames = [
//     "Jan","Feb","Mar","Apr","May","Jun",
//     "Jul","Aug","Sep","Oct","Nov","Dec"
//   ];

// const franchiseReports = await Promise.all(
//   franchises.map(async (franchise) => {

//     /* ===== DAILY / WEEKLY / MONTHLY SALES ===== */

//     const salesAgg = await Bill.aggregate([
//       {
//         $match: {
//           franchiseId: franchise._id,
//           paymentStatus: "paid"
//         }
//       },
//       {
//         $group: {
//           _id: null,

//           daily: {
//             $sum: {
//               $cond: [
//                 { $gte: ["$createdAt", todayStart] },
//                 "$totalAmount",
//                 0
//               ]
//             }
//           },

//           weekly: {
//             $sum: {
//               $cond: [
//                 { $gte: ["$createdAt", weekStart] },
//                 "$totalAmount",
//                 0
//               ]
//             }
//           },

//           monthly: {
//             $sum: {
//               $cond: [
//                 { $gte: ["$createdAt", monthStart] },
//                 "$totalAmount",
//                 0
//               ]
//             }
//           }
//         }
//       }
//     ]);

//     const sales = salesAgg[0] || {
//       daily: 0,
//       weekly: 0,
//       monthly: 0
//     };

//     /* ===== MONTHLY CHART (JAN–DEC) ===== */

//     const monthlyAgg = await Bill.aggregate([
//       {
//         $match: {
//           franchiseId: franchise._id,
//           paymentStatus: "paid",
//           createdAt: {
//             $gte: yearStart,
//             $lt: yearEnd
//           }
//         }
//       },
//       {
//         $group: {
//           _id: { $month: "$createdAt" },
//           totalRevenue: { $sum: "$totalAmount" }
//         }
//       }
//     ]);

//     const monthlyRevenue = Array(12).fill(0);

//     monthlyAgg.forEach(m => {
//       monthlyRevenue[m._id - 1] = m.totalRevenue;
//     });

//     const monthlyChart = monthNames.map((month, i) => ({
//       month,
//       revenue: monthlyRevenue[i]
//     }));

//     return {
//       franchiseId: franchise._id,
//       franchiseName: franchise.name,

//       // ✅ NEW SALES DATA
//       sales: {
//         daily: sales.daily || 0,
//         weekly: sales.weekly || 0,
//         monthly: sales.monthly || 0
//       },

//       monthlyChart
//     };
//   })
// );


//   /* ================= FINAL RESPONSE ================= */

//   return {
//     totalFranchises: franchises.length,

//     totalSales: {
//       daily: totalSales.daily || 0,
//       weekly: totalSales.weekly || 0,
//       monthly: totalSales.monthly || 0
//     },

//     franchises: franchiseReports
//   };
// };




exports.getSuperAdminDashboard = async (query) => {

  const { startDate, endDate, year, month, franchiseId } = query;

  const now = new Date();

  /* ================= DATE VARIABLES ================= */

  const todayStart = new Date();
  todayStart.setHours(0,0,0,0);

  const yesterdayStart = new Date(todayStart);
  yesterdayStart.setDate(todayStart.getDate() - 1);

  const yesterdayEnd = new Date(todayStart);
  const todayEnd = new Date(todayStart);
  todayEnd.setDate(todayEnd.getDate() + 1);
  todayEnd.setMilliseconds(todayEnd.getMilliseconds() - 1);

  const weekStart = new Date(todayStart);
  weekStart.setDate(todayStart.getDate() - 6);

  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const lastMonthStart = new Date(now.getFullYear(), now.getMonth()-1, 1);
  const lastMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);

  /* ================= RANGE FILTER ================= */

  let rangeStart = null;
  let rangeEnd = null;
  const hasStartDate = Boolean(startDate);
  const hasEndDate = Boolean(endDate);
  const selectedYear = year ? Number(year) : null;
  const selectedMonth = month ? Number(month) : null;
  let filterMonthAcrossYears = false;

  if (hasStartDate !== hasEndDate) {
    const err = new Error("Select both start and end dates");
    err.status = 400;
    throw err;
  }

  if (startDate && endDate) {
    rangeStart = new Date(startDate);
    rangeEnd = new Date(endDate);
    if (
      Number.isNaN(rangeStart.getTime()) ||
      Number.isNaN(rangeEnd.getTime()) ||
      rangeStart > rangeEnd
    ) {
      const err = new Error("Invalid date range");
      err.status = 400;
      throw err;
    }
    rangeStart.setHours(0, 0, 0, 0);
    rangeEnd.setHours(23, 59, 59, 999);
  }

  if (year && (!Number.isInteger(selectedYear) || selectedYear < 1900)) {
    const err = new Error("Invalid year");
    err.status = 400;
    throw err;
  }
  if (month && (!Number.isInteger(selectedMonth) || selectedMonth < 1 || selectedMonth > 12)) {
    const err = new Error("Invalid month");
    err.status = 400;
    throw err;
  }

  if (!startDate && selectedYear) {
    if (selectedMonth) {
      rangeStart = new Date(selectedYear, selectedMonth - 1, 1);
      rangeEnd = new Date(selectedYear, selectedMonth, 0, 23, 59, 59, 999);
    } else {
      rangeStart = new Date(selectedYear, 0, 1);
      rangeEnd = new Date(selectedYear, 11, 31, 23, 59, 59, 999);
    }
  } else if (!startDate && selectedMonth) {
    filterMonthAcrossYears = true;
  }

  const match = { paymentStatus:"paid" };

  if(rangeStart && rangeEnd){
    match.createdAt = { $gte: rangeStart, $lte: rangeEnd };
  }
  if (filterMonthAcrossYears) {
    match.$expr = { $eq: [{ $month: "$createdAt" }, selectedMonth] };
  }

  if(franchiseId){
    match.franchiseId = franchiseId;
  }

  /* ================= MAIN AGGREGATION ================= */

  const snapshotMatch = {
    paymentStatus: "paid",
    ...(franchiseId ? { franchiseId } : {})
  };

  const result = await Bill.aggregate([

    { $match: snapshotMatch },

    {
      $facet: {

        /* ===== TOTAL SALES ===== */

        totals:[
          {
            $group:{
              _id:null,

              daily:{
                $sum:{
                  $cond:[
                    {$and:[
                      {$gte:["$createdAt", todayStart]},
                      {$lte:["$createdAt", todayEnd]}
                    ]},
                    "$totalAmount",
                    0
                  ]
                }
              },

              allTime:{
                $sum:"$totalAmount"
              },

              todayProfit:{
                $sum:{
                  $cond:[
                    {$and:[
                      {$gte:["$createdAt", todayStart]},
                      {$lte:["$createdAt", todayEnd]}
                    ]},
                    {$ifNull:["$totalProfit", 0]},
                    0
                  ]
                }
              },

              allTimeProfit:{
                $sum:{$ifNull:["$totalProfit", 0]}
              },

              weekly:{
                $sum:{
                  $cond:[
                    {$and:[
                      {$gte:["$createdAt", weekStart]},
                      {$lte:["$createdAt", todayEnd]}
                    ]},
                    "$totalAmount",
                    0
                  ]
                }
              },

              monthly:{
                $sum:{
                  $cond:[
                    {$and:[
                      {$gte:["$createdAt", monthStart]},
                      {$lte:["$createdAt", todayEnd]}
                    ]},
                    "$totalAmount",
                    0
                  ]
                }
              }

            }
          }
        ],

        selectedPeriod:[
          { $match: match },
          {
            $group:{
              _id: null,
              sales:{ $sum:"$totalAmount" },
              profit:{ $sum:{$ifNull:["$totalProfit", 0]} },
              bills:{ $sum:1 }
            }
          }
        ],

        /* ===== FRANCHISE SALES ===== */

        franchiseSales:[
          { $match: match },
          {
            $group:{
              _id:"$franchiseId",

              daily:{
                $sum:{
                  $cond:[
                    {$and:[
                      {$gte:["$createdAt", todayStart]},
                      {$lte:["$createdAt", todayEnd]}
                    ]},
                    "$totalAmount",
                    0
                  ]
                }
              },

              weekly:{
                $sum:{
                  $cond:[
                    {$and:[
                      {$gte:["$createdAt", weekStart]},
                      {$lte:["$createdAt", todayEnd]}
                    ]},
                    "$totalAmount",
                    0
                  ]
                }
              },

              monthly:{
                $sum:{
                  $cond:[
                    {$and:[
                      {$gte:["$createdAt", monthStart]},
                      {$lte:["$createdAt", todayEnd]}
                    ]},
                    "$totalAmount",
                    0
                  ]
                }
              }

            }
          }
        ],

        /* ===== MONTHLY CHART ===== */

        monthlyChart:[
          { $match: match },
          {
            $group:{
              _id:{
                franchiseId:"$franchiseId",
                month:{ $month:"$createdAt" }
              },
              revenue:{ $sum:"$totalAmount" }
            }
          }
        ]

      }
    }

  ]);

  const totals = result[0].totals[0] || {
    allTime: 0,
    allTimeProfit: 0,
    todayProfit: 0,
    daily: 0,
    weekly: 0,
    monthly: 0,
  };
  const selectedPeriod = result[0].selectedPeriod[0] || {sales:0,bills:0};

  const billsWithoutProfit = await Bill.find({
    ...snapshotMatch,
    $or: [{ totalProfit: 0 }, { totalProfit: null }],
  })
    .select("_id franchiseId totalAmount totalCost totalProfit items createdAt")
    .lean();
  const recalculatedProfits = await calculateBillsProfit(billsWithoutProfit);

  for (const bill of billsWithoutProfit) {
    const storedProfit = Number(bill.totalProfit) || 0;
    const recalculatedProfit =
      recalculatedProfits.get(String(bill._id))?.totalProfit || 0;
    const correction = recalculatedProfit - storedProfit;
    totals.allTimeProfit += correction;

    if (bill.createdAt >= todayStart && bill.createdAt <= todayEnd) {
      totals.todayProfit += correction;
    }

    const selectedDateRange = match.createdAt;
    const matchesSelectedPeriod = selectedDateRange
      ? bill.createdAt >= selectedDateRange.$gte &&
        bill.createdAt <= selectedDateRange.$lte
      : !match.$expr ||
        bill.createdAt.getMonth() + 1 === selectedMonth;
    if (matchesSelectedPeriod) {
      selectedPeriod.profit =
        (Number(selectedPeriod.profit) || 0) + correction;
    }
  }

  const franchiseSales = result[0].franchiseSales;
  const monthlyChartData = result[0].monthlyChart;

  /* ================= TOP ITEMS ================= */

  const topItems = await Bill.aggregate([

    { $match:{
      paymentStatus:"paid",
      ...(franchiseId ? { franchiseId } : {})
    }},

    { $unwind:"$items" },

    {
      $facet:{

        today:[
          { $match:{ createdAt:{ $gte: todayStart, $lte: todayEnd } } },
          {
            $group:{
              _id:{ franchiseId:"$franchiseId", item:"$items.name"},
              qty:{ $sum:"$items.qty"}
            }
          },
          {$sort:{qty:-1}}
        ],

        todayLow:[
          { $match:{ createdAt:{ $gte: todayStart, $lte: todayEnd } } },
          {
            $group:{
              _id:{ franchiseId:"$franchiseId", item:"$items.name"},
              qty:{ $sum:"$items.qty"}
            }
          },
          {$sort:{qty:1, "_id.item":1}}
        ],

        yesterday:[
          { $match:{ createdAt:{ $gte:yesterdayStart, $lt:yesterdayEnd } } },
          {
            $group:{
              _id:{ franchiseId:"$franchiseId", item:"$items.name"},
              qty:{ $sum:"$items.qty"}
            }
          },
          {$sort:{qty:-1}}
        ],

        yesterdayLow:[
          { $match:{ createdAt:{ $gte:yesterdayStart, $lt:yesterdayEnd } } },
          {
            $group:{
              _id:{ franchiseId:"$franchiseId", item:"$items.name"},
              qty:{ $sum:"$items.qty"}
            }
          },
          {$sort:{qty:1, "_id.item":1}}
        ],

        weekly:[
          { $match:{ createdAt:{ $gte:weekStart, $lte:todayEnd } } },
          {
            $group:{
              _id:{ franchiseId:"$franchiseId", item:"$items.name"},
              qty:{ $sum:"$items.qty"}
            }
          },
          {$sort:{qty:-1}}
        ],

        weeklyLow:[
          { $match:{ createdAt:{ $gte:weekStart, $lte:todayEnd } } },
          {
            $group:{
              _id:{ franchiseId:"$franchiseId", item:"$items.name"},
              qty:{ $sum:"$items.qty"}
            }
          },
          {$sort:{qty:1, "_id.item":1}}
        ],

        lastMonth:[
          { $match:{ createdAt:{ $gte:lastMonthStart, $lte:lastMonthEnd } } },
          {
            $group:{
              _id:{ franchiseId:"$franchiseId", item:"$items.name"},
              qty:{ $sum:"$items.qty"}
            }
          },
          {$sort:{qty:-1}}
        ],

        lastMonthLow:[
          { $match:{ createdAt:{ $gte:lastMonthStart, $lte:lastMonthEnd } } },
          {
            $group:{
              _id:{ franchiseId:"$franchiseId", item:"$items.name"},
              qty:{ $sum:"$items.qty"}
            }
          },
          {$sort:{qty:1, "_id.item":1}}
        ]

      }
    }

  ]);

  /* ================= HELPER ================= */

  const getItemForFranchise = (fid, list = [])=>{
    const item = list.find(
      i => i._id.franchiseId.toString() === fid.toString()
    );
    if(!item) return null;
    return { name:item._id.item, qty:item.qty };
  };

  /* ================= GET FRANCHISE LIST ================= */

  const franchises = franchiseId
    ? await Franchise.find({_id:franchiseId}).lean()
    : await Franchise.find().lean();

  const monthNames=[
    "Jan","Feb","Mar","Apr","May","Jun",
    "Jul","Aug","Sep","Oct","Nov","Dec"
  ];

  /* ================= BUILD RESPONSE ================= */

  const franchiseReports = franchises.map(franchise=>{

    const sales = franchiseSales.find(
      f=>f._id.toString() === franchise._id.toString()
    );

    const monthlyRevenue = Array(12).fill(0);

    monthlyChartData
      .filter(m=>m._id.franchiseId.toString() === franchise._id.toString())
      .forEach(m=>{
        monthlyRevenue[m._id.month-1] = m.revenue;
      });

    const monthlyChart = monthNames.map((m,i)=>({
      month:m,
      revenue:monthlyRevenue[i]
    }));

    return{

      franchiseId: franchise._id,
      franchiseName: franchise.name,

      sales:{
        daily: sales?.daily || 0,
        weekly: sales?.weekly || 0,
        monthly: sales?.monthly || 0
      },

      topItems:{
        today: getItemForFranchise(franchise._id, topItems[0].today),
        yesterday: getItemForFranchise(franchise._id, topItems[0].yesterday),
        weekly: getItemForFranchise(franchise._id, topItems[0].weekly),
        lastMonth: getItemForFranchise(franchise._id, topItems[0].lastMonth)
      },

      lowItems:{
        today: getItemForFranchise(franchise._id, topItems[0].todayLow),
        yesterday: getItemForFranchise(franchise._id, topItems[0].yesterdayLow),
        weekly: getItemForFranchise(franchise._id, topItems[0].weeklyLow),
        lastMonth: getItemForFranchise(franchise._id, topItems[0].lastMonthLow)
      },

      monthlyChart

    };

  });

  /* ================= FINAL RESPONSE ================= */

  return{

    totalFranchises: franchises.length,

    totalSales:{
      allTime: totals.allTime || 0,
      daily: totals.daily,
      weekly: totals.weekly,
      monthly: totals.monthly
    },

    totalProfit:{
      allTime: totals.allTimeProfit || 0,
      today: totals.todayProfit || 0,
      selectedPeriod: selectedPeriod.profit || 0
    },

    selectedPeriod:{
      sales: selectedPeriod.sales,
      profit: selectedPeriod.profit,
      bills: selectedPeriod.bills,
      averageBill: selectedPeriod.bills
        ? selectedPeriod.sales / selectedPeriod.bills
        : 0
    },

    franchises: franchiseReports

  };

};