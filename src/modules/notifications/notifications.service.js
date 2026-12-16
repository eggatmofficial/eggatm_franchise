const dayjs = require("dayjs");
const utc = require("dayjs/plugin/utc");
const timezone = require("dayjs/plugin/timezone");
const Notification = require("./notification.model");
const Franchise = require("../franchise/franchise.model");
const Bill = require("../billing/billing.model");
const ROLES = require("../../common/constants/roles.constant");

dayjs.extend(utc);
dayjs.extend(timezone);

const IST_TZ = "Asia/Kolkata";

// Active SSE connections: Set<{ res, role, franchiseId, userId }>
const sseClients = new Set();

const getReadKey = (user = {}) =>
  user.role === ROLES.SUPERADMIN
    ? `superadmin:${user.userId || user.id || "root"}`
    : `franchise:${user.franchiseId || user.userId || user.id || "unknown"}`;

const isClientTarget = (client, notification) => {
  if (notification.targetRole === ROLES.SUPERADMIN) {
    return client.role === ROLES.SUPERADMIN;
  }
  if (notification.targetRole === ROLES.FRANCHISE) {
    if (client.role !== ROLES.FRANCHISE && client.role !== ROLES.STAFF) {
      return false;
    }
    return !notification.franchiseId || notification.franchiseId === client.franchiseId;
  }
  return false;
};

class NotificationsService {
  addStreamClient(res, user) {
    const client = {
      res,
      role: user.role,
      franchiseId: user.franchiseId || null,
      userId: user.userId || user.id || null,
    };
    sseClients.add(client);

    const heartbeat = setInterval(() => {
      try {
        res.write(`: ping\n\n`);
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(client);
      }
    }, 25000);

    return () => {
      clearInterval(heartbeat);
      sseClients.delete(client);
    };
  }

  emitToTargets(notification) {
    const payload = JSON.stringify(notification);
    for (const client of sseClients) {
      if (!isClientTarget(client, notification)) continue;
      try {
        client.res.write(`event: notification\ndata: ${payload}\n\n`);
      } catch {
        sseClients.delete(client);
      }
    }
  }

  emitCronSync() {
    const payload = JSON.stringify({ ts: Date.now() });
    for (const client of sseClients) {
      try {
        client.res.write(`event: cron_sync\ndata: ${payload}\n\n`);
      } catch {
        sseClients.delete(client);
      }
    }
  }

  async createNotification({
    targetRole,
    franchiseId = null,
    actorFranchiseId = null,
    actorFranchiseName = null,
    type,
    title,
    message,
    dedupeKey = undefined,
  }) {
    if (dedupeKey) {
      const exists = await Notification.exists({ dedupeKey });
      if (exists) return null;
    }

    const doc = await Notification.create({
      targetRole,
      franchiseId,
      actorFranchiseId,
      actorFranchiseName,
      type,
      title,
      message,
      dispatched: true,
      ...(dedupeKey ? { dedupeKey } : {}),
    });

    const plain = doc.toObject();
    this.emitToTargets(plain);
    return plain;
  }

  /**
   * Checks yesterday (IST) for any active branch that did not enter a single bill
   * and creates a Super Admin notification (idempotent per branch + date).
   */
  async checkMissingDailyBills() {
    const yesterday = dayjs().tz(IST_TZ).subtract(1, "day");
    const yesterdayStart = yesterday.startOf("day").toDate();
    const yesterdayEnd = yesterday.endOf("day").toDate();
    const yesterdayKey = yesterday.format("YYYY-MM-DD");
    const yesterdayLabel = yesterday.format("DD MMM YYYY");

    const activeFranchises = await Franchise.find({
      isActive: true,
      createdAt: { $lte: yesterdayEnd },
    })
      .select("_id name franchiseCode city")
      .lean();

    if (activeFranchises.length === 0) return 0;

    const billedFranchiseIds = await Bill.distinct("franchiseId", {
      status: { $ne: "cancelled" },
      createdAt: { $gte: yesterdayStart, $lte: yesterdayEnd },
    });
    const billedSet = new Set(billedFranchiseIds.map((id) => String(id)));

    let createdCount = 0;
    for (const franchise of activeFranchises) {
      if (billedSet.has(String(franchise._id))) continue;

      const dedupeKey = `no-bill:${franchise._id}:${yesterdayKey}`;
      const created = await this.createNotification({
        targetRole: ROLES.SUPERADMIN,
        actorFranchiseId: franchise._id,
        actorFranchiseName: franchise.name,
        type: "branch_no_bill_daily",
        title: `No Bill Entered — ${franchise.name}`,
        message: `${franchise.name}${
          franchise.city ? ` (${franchise.city})` : ""
        } did not enter any bill on ${yesterdayLabel}.`,
        dedupeKey,
      });

      if (created) createdCount += 1;
    }

    return createdCount;
  }

  async getForUser(user = {}, { limit = 30 } = {}) {
    const readKey = getReadKey(user);
    const query =
      user.role === ROLES.SUPERADMIN
        ? { targetRole: ROLES.SUPERADMIN }
        : {
            targetRole: ROLES.FRANCHISE,
            $or: [{ franchiseId: null }, { franchiseId: user.franchiseId }],
          };

    const list = await Notification.find(query)
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    const items = list.map((item) => ({
      ...item,
      isRead: Array.isArray(item.readBy) && item.readBy.includes(readKey),
    }));

    const unreadCount = items.reduce((sum, item) => sum + (item.isRead ? 0 : 1), 0);

    return { items, unreadCount };
  }

  async markRead(id, user = {}) {
    const readKey = getReadKey(user);
    await Notification.findByIdAndUpdate(id, {
      $addToSet: { readBy: readKey },
    });
    return true;
  }

  async markAllRead(user = {}) {
    const readKey = getReadKey(user);
    const query =
      user.role === ROLES.SUPERADMIN
        ? { targetRole: ROLES.SUPERADMIN }
        : {
            targetRole: ROLES.FRANCHISE,
            $or: [{ franchiseId: null }, { franchiseId: user.franchiseId }],
          };

    await Notification.updateMany(query, {
      $addToSet: { readBy: readKey },
    });
    return true;
  }
}

module.exports = new NotificationsService();
