
const express = require("express");
const router = express.Router();

const addressController = require("../../controllers/user/addressController");
const { isAuthenticated } = require("../../middlewares/authMiddleware");

// Address Management Routes (All protected)
router.get(
  "/address-management",
  isAuthenticated,
  addressController.getAddressManagementPage
);

router.get(
  "/add-address",
  isAuthenticated,
  addressController.getAddAddressPage
);

router.post(
  "/add-address",
  isAuthenticated,
  addressController.postAddAddress
);

router.get(
  "/edit-address/:id",
  isAuthenticated,
  addressController.getEditAddressPage
);

router.post(
  "/edit-address/:id",
  isAuthenticated,
  addressController.postEditAddress
);

router.post(
  "/delete-address/:id",
  isAuthenticated,
  addressController.deleteAddress
);

router.post(
  "/set-default-address/:id",
  isAuthenticated,
  addressController.setDefaultAddress
);

module.exports = router;
