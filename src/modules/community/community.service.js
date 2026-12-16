const Conversation = require("./conversation.model");
const Message = require("./message.model");
const CommunityProfile = require("./profile.model");
const Franchise = require("../franchise/franchise.model");
const User = require("../auth/auth.model");
const ROLES = require("../../common/constants/roles.constant");
const { uploadImage } = require("../../common/utils/cloudinary.util");

const GLOBAL_CHANNEL_ID = "community:all";

const getReadKey = (user = {}) =>
  user.role === ROLES.SUPERADMIN
    ? `superadmin:${user.userId || user.id || "root"}`
    : `franchise:${user.franchiseId || user.userId || user.id || "unknown"}`;

const getProfileKey = (user = {}) =>
  user.role === ROLES.SUPERADMIN
    ? "superadmin"
    : `branch:${user.franchiseId || user.userId || user.id || "unknown"}`;

const canAccessConversation = (conversationId, user = {}) => {
  if (conversationId === GLOBAL_CHANNEL_ID) return true;
  if (user.role === ROLES.SUPERADMIN) return true;
  return conversationId === `branch:${user.franchiseId}`;
};

class CommunityService {
  async ensureChannels(user = {}) {
    await Conversation.findByIdAndUpdate(
      GLOBAL_CHANNEL_ID,
      {
        $setOnInsert: {
          _id: GLOBAL_CHANNEL_ID,
          type: "group",
          title: "All Franchises Community",
          franchiseId: null,
        },
      },
      { upsert: true }
    );

    if (user.role === ROLES.SUPERADMIN) {
      const franchises = await Franchise.find()
        .select("_id name franchiseCode")
        .lean();
      for (const f of franchises) {
        await Conversation.findByIdAndUpdate(
          `branch:${f._id}`,
          {
            $setOnInsert: {
              _id: `branch:${f._id}`,
              type: "direct",
              title: f.name,
              franchiseId: f._id,
              franchiseCode: f.franchiseCode || null,
            },
          },
          { upsert: true }
        );
      }
    } else if (user.franchiseId) {
      const franchise = await Franchise.findById(user.franchiseId)
        .select("_id name franchiseCode")
        .lean();
      if (franchise) {
        await Conversation.findByIdAndUpdate(
          `branch:${franchise._id}`,
          {
            $setOnInsert: {
              _id: `branch:${franchise._id}`,
              type: "direct",
              title: franchise.name,
              franchiseId: franchise._id,
              franchiseCode: franchise.franchiseCode || null,
            },
          },
          { upsert: true }
        );
      }
    }
  }

  async getConversations(user = {}) {
    await this.ensureChannels(user);
    const readKey = getReadKey(user);

    const query =
      user.role === ROLES.SUPERADMIN
        ? {}
        : {
            $or: [
              { _id: GLOBAL_CHANNEL_ID },
              { _id: `branch:${user.franchiseId}` },
            ],
          };

    const conversations = await Conversation.find(query).lean();

    const unreadAgg = await Message.aggregate([
      {
        $match: {
          conversationId: { $in: conversations.map((c) => c._id) },
          readBy: { $ne: readKey },
        },
      },
      { $group: { _id: "$conversationId", count: { $sum: 1 } } },
    ]);

    const unreadMap = new Map(unreadAgg.map((u) => [u._id, u.count]));
    const profiles = await CommunityProfile.find().lean();
    const profileMap = new Map(profiles.map((p) => [p._id, p]));

    return conversations
      .map((c) => {
        const isBroadcast = c._id === GLOBAL_CHANNEL_ID;
        const targetProfileKey = isBroadcast
          ? null
          : user.role === ROLES.SUPERADMIN
          ? c._id
          : "superadmin";
        const targetProfile = targetProfileKey
          ? profileMap.get(targetProfileKey)
          : null;

        return {
          ...c,
          type: isBroadcast ? "broadcast" : c.type,
          displayTitle: isBroadcast
            ? "All Franchises Community"
            : user.role === ROLES.SUPERADMIN
            ? targetProfile?.displayName || c.title
            : targetProfile?.displayName || "Super Admin Direct",
          avatarUrl: targetProfile?.avatarUrl || "",
          about: isBroadcast
            ? "All Egg! ATM Franchise Branches & HQ"
            : targetProfile?.about || "",
          unreadCount: unreadMap.get(c._id) || 0,
        };
      })
      .sort((a, b) => {
        if (a._id === GLOBAL_CHANNEL_ID) return -1;
        if (b._id === GLOBAL_CHANNEL_ID) return 1;
        const tA = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
        const tB = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
        if (tA !== tB) return tB - tA;
        return String(a.displayTitle || "").localeCompare(
          String(b.displayTitle || "")
        );
      });
  }

  async getMessages(conversationId, user = {}, { limit = 60 } = {}) {
    if (!canAccessConversation(conversationId, user)) {
      const err = new Error("Unauthorized to access this conversation");
      err.statusCode = 403;
      throw err;
    }

    const messages = await Message.find({ conversationId })
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    return messages.reverse();
  }

  async sendMessage(conversationId, { text = "", attachmentUrl = null }, user = {}) {
    if (!canAccessConversation(conversationId, user)) {
      const err = new Error("Unauthorized to send message to this conversation");
      err.statusCode = 403;
      throw err;
    }

    const cleanText = String(text || "").trim();
    if (!cleanText && !attachmentUrl) {
      throw new Error("Message text or attachment is required");
    }

    const senderId = String(user.userId || user.id || user.franchiseId || user.role);
    const readKey = getReadKey(user);

    let senderName = user.name || (user.role === ROLES.SUPERADMIN ? "Super Admin" : "Branch Owner");
    let senderFranchiseName = null;

    if (user.franchiseId) {
      const f = await Franchise.findById(user.franchiseId).select("name").lean();
      senderFranchiseName = f?.name || null;
      if (!user.name && senderFranchiseName) {
        senderName = senderFranchiseName;
      }
    } else if (user.userId || user.id) {
      const u = await User.findById(user.userId || user.id).select("name").lean();
      if (u?.name) senderName = u.name;
    }

    const profileKey = getProfileKey(user);
    const profile = await CommunityProfile.findById(profileKey).lean();
    if (profile?.displayName) {
      senderName = profile.displayName;
    }

    const message = await Message.create({
      conversationId,
      senderId,
      senderName,
      senderRole: user.role,
      senderFranchiseId: user.franchiseId || null,
      senderFranchiseName,
      senderAvatarUrl: profile?.avatarUrl || "",
      text: cleanText,
      attachmentUrl,
      readBy: [readKey],
    });

    await Conversation.findByIdAndUpdate(conversationId, {
      $set: {
        lastMessageText: cleanText || "📷 Image attachment",
        lastMessageSender: senderFranchiseName || senderName,
        lastMessageAt: message.createdAt,
      },
    });

    return message.toObject();
  }

  async _resolveReaderDetails(user = {}) {
    const readerKey = getReadKey(user);
    const profileKey = getProfileKey(user);
    const profile = await CommunityProfile.findById(profileKey).lean();

    let readerName =
      profile?.displayName ||
      user.name ||
      (user.role === ROLES.SUPERADMIN ? "Super Admin" : "Branch Owner");

    if (!profile?.displayName && user.franchiseId) {
      const f = await Franchise.findById(user.franchiseId).select("name").lean();
      if (f?.name) readerName = f.name;
    } else if (!profile?.displayName && (user.userId || user.id)) {
      const u = await User.findById(user.userId || user.id).select("name").lean();
      if (u?.name) readerName = u.name;
    }

    return {
      readerKey,
      readerName,
      readerRole: user.role || "",
      readerFranchiseId: user.franchiseId ? String(user.franchiseId) : null,
      readerAvatarUrl: profile?.avatarUrl || "",
    };
  }

  async markConversationRead(conversationId, user = {}) {
    if (!canAccessConversation(conversationId, user)) return null;
    const readKey = getReadKey(user);
    const details = await this._resolveReaderDetails(user);
    const readAt = new Date();

    await Message.updateMany(
      { conversationId, readBy: { $ne: readKey } },
      { $addToSet: { readBy: readKey } }
    );

    await Message.updateMany(
      {
        conversationId,
        "readReceipts.readerKey": { $ne: readKey },
      },
      {
        $push: {
          readReceipts: {
            ...details,
            readAt,
          },
        },
      }
    );

    return { ...details, readAt };
  }

  async getMessageInfo(messageId, user = {}) {
    const msg = await Message.findById(messageId).lean();
    if (!msg) throw new Error("Message not found");
    if (!canAccessConversation(msg.conversationId, user)) {
      const err = new Error("Unauthorized to view message info");
      err.statusCode = 403;
      throw err;
    }

    const senderKey =
      msg.senderRole === ROLES.SUPERADMIN
        ? "superadmin:"
        : `franchise:${msg.senderFranchiseId || msg.senderId}`;

    const profiles = await CommunityProfile.find().lean();
    const profileMap = new Map(profiles.map((p) => [p._id, p]));

    const receipts = (msg.readReceipts || [])
      .filter((r) => {
        if (msg.senderRole === ROLES.SUPERADMIN) {
          return r.readerRole !== ROLES.SUPERADMIN;
        }
        return !r.readerKey.startsWith(senderKey);
      })
      .map((r) => {
        const pKey =
          r.readerRole === ROLES.SUPERADMIN
            ? "superadmin"
            : `branch:${r.readerFranchiseId}`;
        const prof = profileMap.get(pKey);
        return {
          ...r,
          readerName: prof?.displayName || r.readerName,
          readerAvatarUrl: prof?.avatarUrl || r.readerAvatarUrl || "",
        };
      })
      .sort((a, b) => new Date(b.readAt) - new Date(a.readAt));

    return {
      messageId: msg._id,
      conversationId: msg.conversationId,
      text: msg.text,
      attachmentUrl: msg.attachmentUrl,
      deliveredAt: msg.createdAt,
      readCount: receipts.length,
      readReceipts: receipts,
    };
  }

  _canModifyMessage(msg, user = {}, { allowSuperadminAny = false } = {}) {
    if (!msg || !user) return false;
    if (allowSuperadminAny && user.role === ROLES.SUPERADMIN) return true;
    if (user.role === ROLES.SUPERADMIN) {
      return msg.senderRole === ROLES.SUPERADMIN;
    }
    if (user.franchiseId && msg.senderFranchiseId) {
      return String(msg.senderFranchiseId) === String(user.franchiseId);
    }
    const uid = String(user.userId || user.id || "");
    return Boolean(uid && String(msg.senderId) === uid);
  }

  async _syncLastMessage(conversationId) {
    const latest = await Message.findOne({ conversationId })
      .sort({ createdAt: -1 })
      .lean();
    if (latest) {
      await Conversation.findByIdAndUpdate(conversationId, {
        $set: {
          lastMessageText: latest.text || "📷 Image attachment",
          lastMessageSender: latest.senderFranchiseName || latest.senderName,
          lastMessageAt: latest.createdAt,
        },
      });
    } else {
      await Conversation.findByIdAndUpdate(conversationId, {
        $set: {
          lastMessageText: "",
          lastMessageSender: "",
          lastMessageAt: null,
        },
      });
    }
    return latest;
  }

  async editMessage(messageId, text, user = {}) {
    const msg = await Message.findById(messageId);
    if (!msg) throw new Error("Message not found");
    if (!this._canModifyMessage(msg, user, { allowSuperadminAny: false })) {
      const err = new Error("Unauthorized to edit this message");
      err.statusCode = 403;
      throw err;
    }

    const cleanText = String(text || "").trim();
    if (!cleanText && !msg.attachmentUrl) {
      throw new Error("Message text cannot be empty");
    }

    msg.text = cleanText;
    msg.isEdited = true;
    msg.editedAt = new Date();
    await msg.save();

    const latest = await this._syncLastMessage(msg.conversationId);
    return {
      message: msg.toObject(),
      latest,
    };
  }

  async deleteMessage(messageId, user = {}) {
    const msg = await Message.findById(messageId);
    if (!msg) throw new Error("Message not found");
    if (!this._canModifyMessage(msg, user, { allowSuperadminAny: true })) {
      const err = new Error("Unauthorized to delete this message");
      err.statusCode = 403;
      throw err;
    }

    const conversationId = msg.conversationId;
    await Message.deleteOne({ _id: messageId });
    const latest = await this._syncLastMessage(conversationId);
    return {
      messageId,
      conversationId,
      latest,
    };
  }

  async getProfile(user = {}) {
    const profileKey = getProfileKey(user);
    let defaultName =
      user.name || (user.role === ROLES.SUPERADMIN ? "Super Admin" : "Branch Owner");
    if (user.franchiseId) {
      const f = await Franchise.findById(user.franchiseId).select("name").lean();
      if (f?.name) defaultName = f.name;
    } else if (user.userId || user.id) {
      const u = await User.findById(user.userId || user.id).select("name").lean();
      if (u?.name) defaultName = u.name;
    }

    const existing = await CommunityProfile.findById(profileKey).lean();
    return {
      _id: profileKey,
      displayName: existing?.displayName || defaultName,
      about: existing?.about ?? "Available",
      avatarUrl: existing?.avatarUrl || "",
    };
  }

  async updateProfile(user = {}, { displayName, about, avatarUrl } = {}) {
    const profileKey = getProfileKey(user);
    const update = {};
    if (typeof displayName === "string") {
      update.displayName = displayName.trim().slice(0, 60);
    }
    if (typeof about === "string") {
      update.about = about.trim().slice(0, 120);
    }
    if (typeof avatarUrl === "string") {
      update.avatarUrl = avatarUrl.trim();
    }

    const doc = await CommunityProfile.findByIdAndUpdate(
      profileKey,
      { $set: update },
      { new: true, upsert: true }
    ).lean();

    return {
      _id: doc._id,
      displayName: doc.displayName || "",
      about: doc.about ?? "Available",
      avatarUrl: doc.avatarUrl || "",
    };
  }

  async uploadAttachment(file) {
    if (!file) throw new Error("No file provided");
    const uploaded = await uploadImage(file.buffer);
    return { url: uploaded.url };
  }
}

module.exports = new CommunityService();
module.exports.GLOBAL_CHANNEL_ID = GLOBAL_CHANNEL_ID;
module.exports.canAccessConversation = canAccessConversation;
