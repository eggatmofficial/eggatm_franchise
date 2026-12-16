const service = require("./menu.service");

/* CREATE */
exports.create = async (req, res) => {
  const data = await service.create(req.body, req.file, req.user);

  res.json({
    success: true,
    message: "Menu created",
    data,
  });
};

/* BULK UPLOAD (SUPERADMIN) */
exports.bulkUpload = async (req, res) => {
  const data = await service.bulkUpload(req.file);

  res.json({
    success: true,
    message: `Processed ${data.totalProcessed} row(s): ${data.createdCount} added, ${data.updatedCount} updated`,
    data,
  });
};

/* DOWNLOAD BULK TEMPLATE (SUPERADMIN) */
exports.downloadBulkTemplate = async (req, res) => {
  const buffer = await service.generateBulkTemplate();

  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
  res.setHeader(
    "Content-Disposition",
    'attachment; filename="menu-bulk-template.xlsx"'
  );
  res.send(Buffer.from(buffer));
};

/* GET ALL */
exports.getAll = async (req, res) => {
  const data = await service.getAll(req.user);

  res.json({
    success: true,
    data,
  });
};

/* GET HIDDEN DEFAULTS (FRANCHISE) */
exports.getHiddenDefaults = async (req, res) => {
  const data = await service.getHiddenDefaults(req.user.franchiseId);

  res.json({
    success: true,
    data,
  });
};

/* RESTORE DEFAULT MENU ITEM (FRANCHISE) */
exports.restoreDefault = async (req, res) => {
  const data = await service.restoreDefault(req.params.id, req.user.franchiseId);

  res.json({
    success: true,
    message: "Default menu item restored",
    data,
  });
};

/* SUPERADMIN: GET ALL FRANCHISES MENU DATA */
exports.getAllFranchisesMenuData = async (req, res) => {
  const data = await service.getAllFranchisesMenuData();

  res.json({
    success: true,
    data,
  });
};

/* SUPERADMIN: GET SINGLE FRANCHISE MENU DATA */
exports.getFranchiseMenuData = async (req, res) => {
  const data = await service.getFranchiseMenuData(req.params.franchiseId);

  res.json({
    success: true,
    data,
  });
};

/* UPDATE */
exports.update = async (req, res) => {
  const data = await service.update(
    req.params.id,
    req.body,
    req.file,
    req.user
  );

  res.json({
    success: true,
    message: "Menu updated",
    data,
  });
};

/* DELETE */
exports.delete = async (req, res) => {
  await service.delete(req.params.id, req.user);

  res.json({
    success: true,
    message: "Menu deleted",
  });
};
