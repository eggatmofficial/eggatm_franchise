const dayjs = require("dayjs");
const utc = require("dayjs/plugin/utc");
const timezone = require("dayjs/plugin/timezone");
const Notification = require("./notification.model");
const notificationsService = require("./notifications.service");

dayjs.extend(utc);
dayjs.extend(timezone);

let cronTimer = null;
let lastMissingBillCheckDate = null;

async function runDailyMissingBillsCheckIfNeeded() {
  const todayIstKey = dayjs().tz("Asia/Kolkata").format("YYYY-MM-DD");
  if (lastMissingBillCheckDate === todayIstKey) return;

  try {
    await notificationsService.checkMissingDailyBills();
    lastMissingBillCheckDate = todayIstKey;
  } catch (err) {
    console.error("Daily missing bills check error:", err.message);
  }
}

/**
 * Periodic cron job (runs every 30s) to dispatch any pending notifications,
 * check for branches with no bills entered on the previous day (once per IST day),
 * keep SSE clients synchronized, and prune notifications older than 30 days.
 */
function startNotificationCron() {
  if (cronTimer) return cronTimer;

  // Run shortly after startup so missed-bill alerts for yesterday appear promptly
  setTimeout(() => {
    runDailyMissingBillsCheckIfNeeded();
  }, 3000);

  cronTimer = setInterval(async () => {
    try {
      await runDailyMissingBillsCheckIfNeeded();

      const pending = await Notification.find({ dispatched: false })
        .sort({ createdAt: 1 })
        .limit(50)
        .lean();

      for (const item of pending) {
        notificationsService.emitToTargets(item);
        await Notification.findByIdAndUpdate(item._id, { dispatched: true });
      }

      notificationsService.emitCronSync();

      // Prune notifications older than 30 days
      const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      await Notification.deleteMany({ createdAt: { $lt: cutoff } });
    } catch (err) {
      console.error("Notification cron error:", err.message);
    }
  }, 30000);

  return cronTimer;
}

module.exports = { startNotificationCron };
