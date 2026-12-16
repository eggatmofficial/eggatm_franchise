const { Server } = require("socket.io");
const jwt = require("jsonwebtoken");
const { JWT_SECRET } = require("../../config/env.config");
const ROLES = require("../../common/constants/roles.constant");
const communityService = require("./community.service");
const Franchise = require("../franchise/franchise.model");

const onlineSockets = new Map();

function buildPresencePayload() {
  const onlineFranchiseIds = new Set();
  let superadminOnline = false;

  for (const info of onlineSockets.values()) {
    if (info.role === ROLES.SUPERADMIN) {
      superadminOnline = true;
    } else if (info.franchiseId) {
      onlineFranchiseIds.add(info.franchiseId);
    }
  }

  return {
    superadminOnline,
    onlineFranchiseIds: Array.from(onlineFranchiseIds),
    onlineCount: onlineSockets.size,
  };
}

function initCommunitySocket(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: "*",
      methods: ["GET", "POST"],
    },
  });

  io.use((socket, next) => {
    const token =
      socket.handshake.auth?.token ||
      socket.handshake.headers?.authorization?.split(" ")[1];

    if (!token) {
      return next(new Error("Unauthorized"));
    }

    try {
      socket.user = jwt.verify(String(token), JWT_SECRET);
      next();
    } catch {
      next(new Error("Invalid token"));
    }
  });

  io.on("connection", async (socket) => {
    const user = socket.user;
    onlineSockets.set(socket.id, {
      userId: user.userId || user.id,
      role: user.role,
      franchiseId: user.franchiseId || null,
    });

    // Always join global community channel
    socket.join(communityService.GLOBAL_CHANNEL_ID);

    if (user.role === ROLES.SUPERADMIN) {
      socket.join("role:superadmin");
      const franchises = await Franchise.find().select("_id").lean();
      franchises.forEach((f) => socket.join(`branch:${f._id}`));
    } else if (user.franchiseId) {
      socket.join(`branch:${user.franchiseId}`);
    }

    io.emit("presence_update", buildPresencePayload());

    socket.on("join_conversation", (conversationId) => {
      if (communityService.canAccessConversation(conversationId, user)) {
        socket.join(conversationId);
      }
    });

    socket.on("send_message", async (payload = {}, callback) => {
      try {
        const { conversationId, text, attachmentUrl } = payload;
        const message = await communityService.sendMessage(
          conversationId,
          { text, attachmentUrl },
          user
        );

        io.to(conversationId).emit("new_message", message);

        // If a branch sent a message in a direct thread, ensure all superadmins get it
        if (conversationId.startsWith("branch:")) {
          io.to("role:superadmin").emit("conversation_ping", {
            conversationId,
            message,
          });
        }

        if (typeof callback === "function") {
          callback({ success: true, data: message });
        }
      } catch (err) {
        if (typeof callback === "function") {
          callback({ success: false, message: err.message });
        }
      }
    });

    socket.on("typing", ({ conversationId, senderName }) => {
      if (!communityService.canAccessConversation(conversationId, user)) return;
      socket.to(conversationId).emit("user_typing", {
        conversationId,
        senderName: senderName || user.name || user.role,
        senderRole: user.role,
        franchiseId: user.franchiseId || null,
      });
    });

    socket.on("stop_typing", ({ conversationId }) => {
      if (!communityService.canAccessConversation(conversationId, user)) return;
      socket.to(conversationId).emit("user_stop_typing", {
        conversationId,
        franchiseId: user.franchiseId || null,
      });
    });

    socket.on("mark_read", async ({ conversationId }) => {
      const receipt = await communityService.markConversationRead(
        conversationId,
        user
      );
      if (receipt) {
        socket.to(conversationId).emit("messages_read", {
          conversationId,
          readerRole: user.role,
          readerFranchiseId: user.franchiseId || null,
          receipt,
        });
      }
    });

    socket.on("edit_message", async ({ messageId, text } = {}, callback) => {
      try {
        const result = await communityService.editMessage(messageId, text, user);
        io.to(result.message.conversationId).emit("message_updated", result);
        if (typeof callback === "function") {
          callback({ success: true, data: result.message });
        }
      } catch (err) {
        if (typeof callback === "function") {
          callback({ success: false, message: err.message });
        }
      }
    });

    socket.on("delete_message", async ({ messageId } = {}, callback) => {
      try {
        const result = await communityService.deleteMessage(messageId, user);
        io.to(result.conversationId).emit("message_deleted", result);
        if (typeof callback === "function") {
          callback({ success: true, data: result });
        }
      } catch (err) {
        if (typeof callback === "function") {
          callback({ success: false, message: err.message });
        }
      }
    });

    socket.on("update_profile", (profile) => {
      if (profile && profile._id) {
        io.emit("profile_updated", profile);
      }
    });

    socket.on("disconnect", () => {
      onlineSockets.delete(socket.id);
      io.emit("presence_update", buildPresencePayload());
    });
  });

  return io;
}

module.exports = { initCommunitySocket };
