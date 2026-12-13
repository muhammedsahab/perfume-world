
const mongoose = require("mongoose");
const { Address } = require("../../models");
const { addressSchema } = require("../../validators/user/addressValidator");

// Render helper
const renderAddressPage = (res, view, data, status = 200) => {
  return res.status(status).render(view, {
    title: data.title,
    ...data,
  });
};

// GET: Address Management
const getAddressManagementPage = async (req, res, next) => {
  try {
    const addresses = await Address.find({
      userId: req.session.userId,
    }).sort({ isDefault: -1, createdAt: -1 });

    return renderAddressPage(res, "address-management", {
      title: "My Delivery Addresses | Perfume World",
      activePage: "",
      addresses,
      success: req.query.success || null,
      error: req.query.error || null,
    });
  } catch (error) {
    next(error);
  }
};

// GET: Add Address
const getAddAddressPage = (req, res) => {
  return renderAddressPage(res, "add-address", {
    title: "Add New Address | Perfume World",
    error: null,
    fieldErrors: {},
    formData: {},
  });
};

// Validate address form
const validateAddress = (body) => {
  const result = addressSchema.safeParse(body);

  if (result.success) {
    return {
      isValid: true,
      data: result.data,
      errors: {},
    };
  }

  const errors = {};

  for (const issue of result.error.issues) {
    const field = issue.path[0];

    if (field && !errors[field]) {
      errors[field] = issue.message;
    }
  }

  return {
    isValid: false,
    errors,
  };
};

// POST: Add Address
const postAddAddress = async (req, res, next) => {
  try {
    const userId = req.session.userId;
    const validation = validateAddress(req.body);

    if (!validation.isValid) {
      return renderAddressPage(
        res,
        "add-address",
        {
          title: "Add New Address | Perfume World",
          error: Object.values(validation.errors)[0],
          fieldErrors: validation.errors,
          formData: req.body,
        },
        400
      );
    }

    const data = validation.data;

    const existingAddress = await Address.findOne({ userId });
    const makeDefault = data.isDefault || !existingAddress;

    if (makeDefault) {
      await Address.updateMany(
        { userId },
        { $set: { isDefault: false } }
      );
    }

    await Address.create({
      userId,
      fullName: data.fullName,
      email: data.email || "",
      phone: data.phone,
      alternatePhone: data.alternatePhone || "",
      house: data.house,
      street: data.street,
      area: data.area,
      landmark: data.landmark || "",
      city: data.city,
      state: data.state,
      pincode: data.pincode,
      country: data.country || "India",
      addressType: data.addressType,
      isDefault: makeDefault,
    });

    return res.redirect(
      "/address-management?success=Address%20added%20successfully"
    );
  } catch (error) {
    next(error);
  }
};

// GET: Edit Address
const getEditAddressPage = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.redirect(
        "/address-management?error=Invalid%20address%20ID"
      );
    }

    const address = await Address.findOne({
      _id: id,
      userId: req.session.userId,
    });

    if (!address) {
      return res.redirect(
        "/address-management?error=Address%20not%20found"
      );
    }

    return renderAddressPage(res, "edit-address", {
      title: "Edit Address | Perfume World",
      address,
      fieldErrors: {},
      error: null,
    });
  } catch (error) {
    next(error);
  }
};

// POST: Edit Address
const postEditAddress = async (req, res, next) => {
  try {
    const { id } = req.params;
    const userId = req.session.userId;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.redirect(
        "/address-management?error=Invalid%20address%20ID"
      );
    }

    const address = await Address.findOne({
      _id: id,
      userId,
    });

    if (!address) {
      return res.redirect(
        "/address-management?error=Address%20not%20found"
      );
    }

    const validation = validateAddress(req.body);

    if (!validation.isValid) {
      return renderAddressPage(
        res,
        "edit-address",
        {
          title: "Edit Address | Perfume World",
          error: Object.values(validation.errors)[0],
          fieldErrors: validation.errors,
          address: {
            ...req.body,
            _id: id,
          },
        },
        400
      );
    }

    const data = validation.data;

    if (data.isDefault) {
      await Address.updateMany(
        { userId },
        { $set: { isDefault: false } }
      );
    }

    Object.assign(address, {
      fullName: data.fullName,
      email: data.email || "",
      phone: data.phone,
      alternatePhone: data.alternatePhone || "",
      house: data.house,
      street: data.street,
      area: data.area,
      landmark: data.landmark || "",
      city: data.city,
      state: data.state,
      pincode: data.pincode,
      country: data.country || "India",
      addressType: data.addressType,
    });

    if (data.isDefault) {
      address.isDefault = true;
    }

    await address.save();

    return res.redirect(
      "/address-management?success=Address%20updated%20successfully"
    );
  } catch (error) {
    next(error);
  }
};

// POST: Delete Address
const deleteAddress = async (req, res, next) => {
  try {
    const { id } = req.params;
    const userId = req.session.userId;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.redirect(
        "/address-management?error=Invalid%20address%20ID"
      );
    }

    const address = await Address.findOne({
      _id: id,
      userId,
    });

    if (!address) {
      return res.redirect(
        "/address-management?error=Address%20not%20found"
      );
    }

    const wasDefault = address.isDefault;

    await Address.deleteOne({
      _id: address._id,
      userId,
    });

    if (wasDefault) {
      const nextAddress = await Address.findOne({ userId }).sort({
        createdAt: -1,
      });

      if (nextAddress) {
        nextAddress.isDefault = true;
        await nextAddress.save();
      }
    }

    return res.redirect(
      "/address-management?success=Address%20deleted%20successfully"
    );
  } catch (error) {
    next(error);
  }
};

// POST: Set Default Address
const setDefaultAddress = async (req, res, next) => {
  try {
    const { id } = req.params;
    const userId = req.session.userId;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.redirect(
        "/address-management?error=Invalid%20address%20ID"
      );
    }

    const address = await Address.findOne({
      _id: id,
      userId,
    });

    if (!address) {
      return res.redirect(
        "/address-management?error=Address%20not%20found"
      );
    }

    await Address.updateMany(
      { userId },
      { $set: { isDefault: false } }
    );

    address.isDefault = true;
    await address.save();

    return res.redirect(
      "/address-management?success=Default%20address%20updated"
    );
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getAddressManagementPage,
  getAddAddressPage,
  postAddAddress,
  getEditAddressPage,
  postEditAddress,
  deleteAddress,
  setDefaultAddress,
};
