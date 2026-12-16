const http = require("http");
const app = require("./app");
const connectDB = require("./config/db.config");
const { PORT } = require("./config/env.config");
const { startNotificationCron } = require("./modules/notifications/notifications.cron");
const { initCommunitySocket } = require("./modules/community/community.socket");

connectDB();
startNotificationCron();

const port = process.env.PORT || PORT || 5000;
const httpServer = http.createServer(app);
initCommunitySocket(httpServer);

httpServer.listen(port, () => {
  console.log(`Server running on port ${port}`);
});
