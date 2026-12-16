const mongoose = require("mongoose");
const dayjs = require("dayjs");
const utc = require("dayjs/plugin/utc");
const timezone = require("dayjs/plugin/timezone");
const connectDB = require("../../config/db.config");
const Franchise = require("../../modules/franchise/franchise.model");
const Bill = require("../../modules/billing/billing.model");
const Notification = require("../../modules/notifications/notification.model");
const notificationsService = require("../../modules/notifications/notifications.service");

dayjs.extend(utc);
dayjs.extend(timezone);

const IST_TZ = "Asia/Kolkata";

async function run() {
  await connectDB();

  const yesterday = dayjs().tz(IST_TZ).subtract(1, "day");
  const yesterdayStart = yesterday.startOf("day").toDate();
  const yesterdayEnd = yesterday.endOf("day").toDate();
  const yesterdayKey = yesterday.format("YYYY-MM-DD");

  // Find active franchises created on or before yesterday
  let franchises = await Franchise.find({
    isActive: true,
    createdAt: { $lte: yesterdayEnd },
  }).lean();

  const billedIds = new Set(
    (
      await Bill.distinct("franchiseId", {
        status: { $ne: "cancelled" },
        createdAt: { $gte: yesterdayStart, $lte: yesterdayEnd },
      })
    ).map(String)
  );

  let noBillFranchise = franchises.find((f) => !billedIds.has(String(f._id)));

  // If every active branch already has a bill yesterday (or none exist),
  // create a test branch backdated 2 days so the check triggers.
  if (!noBillFranchise) {
    const twoDaysAgo = dayjs().tz(IST_TZ).subtract(2, "day").toDate();
    const created = await Franchise.create({
      franchiseCode: `TEST-${Date.now().toString().slice(-5)}`,
      name: "Test No-Bill Branch",
      ownerName: "Test Owner",
      city: "Chennai",
      isActive: true,
      createdAt: twoDaysAgo,
      updatedAt: twoDaysAgo,
    });
    noBillFranchise = created.toObject();
    console.log(
      `Created test branch "${noBillFranchise.name}" (${noBillFranchise._id}) backdated to ${twoDaysAgo.toISOString()}`
    );
  } else {
    console.log(
      `Found active branch with 0 bills on ${yesterdayKey}: "${noBillFranchise.name}" (${noBillFranchise._id})`
    );
  }

  // Clear previous test dedupeKey for this branch+date so re-running the seed works
  const deleted = await Notification.deleteMany({
    dedupeKey: `no-bill:${noBillFranchise._id}:${yesterdayKey}`,
  });
  if (deleted.deletedCount > 0) {
    console.log(`Cleared ${deleted.deletedCount} previous alert(s) for ${yesterdayKey} to re-test.`);
  }

  const createdCount = await notificationsService.checkMissingDailyBills();
  console.log(`checkMissingDailyBills() created ${createdCount} Super Admin notification(s).`);

  const latestAlerts = await Notification.find({ type: "branch_no_bill_daily" })
    .sort({ createdAt: -1 })
    .limit(5)
    .lean();

  console.log("Latest No-Bill Alerts in DB:");
  for (const alert of latestAlerts) {
    console.log(`- [${alert.createdAt.toISOString()}] ${alert.title}: ${alert.message}`);
  }

  await mongoose.disconnect();
  process.exit(0);
}

run().catch(async (err) => {
  console.error("Seed failed:", err);
  try {
    await mongoose.disconnect();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
