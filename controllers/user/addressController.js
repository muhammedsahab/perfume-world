const mongoose = require("mongoose");
const Address = require("../../models/addressModel");
const { validateAddressData } = require("../../utils/addressValidator");
const { safeLocalPath } = require("../../utils/returnTo");

/**
 * Address Controller
 * Handles delivery address listing, adding, editing, deleting and default toggling.
 * Enforces strict user ownership on every operation.
 * Pages render the "user/..." views; messages travel as one-time flash notices.
 */

const MAX_ADDRESSES = 10;

const isId = (value) => mongoose.Types.ObjectId.isValid(value);

// GET: Address Management (listing)
const getAddressManagementPage = async (req, res, next) => {
  try {
    const addresses = await Address.find({ userId: req.session.userId })
      .sort({ isDefault: -1, createdAt: -1 })
      .lean();

    const flash = res.locals.flash;

    return res.render("user/address-management", {
      title: "My Delivery Addresses | Perfume World",
      activePage: "",
      addresses,
      success: flash && flash.type === "success" ? flash.message : null,
      error: flash && flash.type !== "success" ? flash.message : null,
    });
  } catch (error) {
    next(error);
  }
};

// GET: Add Address Page (?next=/checkout brings the customer back afterwards)
const getAddAddressPage = (req, res) => {
  const next = safeLocalPath(typeof req.query.next === "string" ? req.query.next : "");
  if (next) req.session.addressReturn = next;

  return res.render("user/add-address", {
    title: "Add New Address | Perfume World",
    error: null,
    fieldErrors: {},
    formData: {},
  });
};

// POST: Add Address
const postAddAddress = async (req, res, next) => {
  try {
    const userId = req.session.userId;

    const validation = validateAddressData(req.body);
    if (!validation.isValid) {
      return res.status(400).render("user/add-address", {
        title: "Add New Address | Perfume World",
        error: Object.values(validation.errors)[0],
        fieldErrors: validation.errors,
        formData: req.body,
      });
    }

    const count = await Address.countDocuments({ userId });
    if (count >= MAX_ADDRESSES) {
      return res.status(400).render("user/add-address", {
        title: "Add New Address | Perfume World",
        error: `You can save up to ${MAX_ADDRESSES} addresses. Please delete one before adding another.`,
        fieldErrors: {},
        formData: req.body,
      });
    }

    const { sanitized } = validation;
    const makeDefault = Boolean(sanitized.isDefault) || count === 0;

    if (makeDefault) {
      await Address.updateMany({ userId }, { $set: { isDefault: false } });
    }

    await Address.create({
      userId,
      fullName: sanitized.fullName,
      email: sanitized.email,
      phone: sanitized.phone,
      alternatePhone: sanitized.alternatePhone,
      house: sanitized.house,
      street: sanitized.street,
      area: sanitized.area,
      landmark: sanitized.landmark,
      city: sanitized.city,
      state: sanitized.state,
      pincode: sanitized.pincode,
      country: sanitized.country,
      addressType: sanitized.addressType,
      isDefault: makeDefault,
    });

    req.flash("success", "Address added successfully.");

    const back = safeLocalPath(req.session.addressReturn);
    delete req.session.addressReturn;

    return res.redirect(back || "/address-management");
  } catch (error) {
    next(error);
  }
};

const findOwnAddress = (req) =>
  isId(req.params.id) ? Address.findOne({ _id: req.params.id, userId: req.session.userId }) : null;

// GET: Edit Address Page
const getEditAddressPage = async (req, res, next) => {
  try {
    const address = await findOwnAddress(req);

    if (!address) {
      req.flash("error", "We could not find that address.");
      return res.redirect("/address-management");
    }

    return res.render("user/edit-address", {
      title: "Edit Address | Perfume World",
      user: req.user || res.locals.currentUser,
      address: address.toObject(),
      fieldErrors: {},
      error: null,
    });
  } catch (error) {
    next(error);
  }
};

// POST: Edit / Update Address
const postEditAddress = async (req, res, next) => {
  try {
    const address = await findOwnAddress(req);

    if (!address) {
      req.flash("error", "We could not find that address.");
      return res.redirect("/address-management");
    }

    const validation = validateAddressData(req.body);
    if (!validation.isValid) {
      return res.status(400).render("user/edit-address", {
        title: "Edit Address | Perfume World",
        user: req.user || res.locals.currentUser,
        error: Object.values(validation.errors)[0],
        fieldErrors: validation.errors,
        address: { ...req.body, _id: address._id },
      });
    }

    const { sanitized } = validation;

    if (sanitized.isDefault) {
      await Address.updateMany({ userId: req.session.userId }, { $set: { isDefault: false } });
    }

    address.fullName = sanitized.fullName;
    address.email = sanitized.email;
    address.phone = sanitized.phone;
    address.alternatePhone = sanitized.alternatePhone;
    address.house = sanitized.house;
    address.street = sanitized.street;
    address.area = sanitized.area;
    address.landmark = sanitized.landmark;
    address.city = sanitized.city;
    address.state = sanitized.state;
    address.pincode = sanitized.pincode;
    address.country = sanitized.country;
    address.addressType = sanitized.addressType;
    if (sanitized.isDefault) address.isDefault = true;

    await address.save();

    req.flash("success", "Address updated successfully.");
    return res.redirect("/address-management");
  } catch (error) {
    next(error);
  }
};

// POST: Delete Address
const deleteAddress = async (req, res, next) => {
  try {
    const address = await findOwnAddress(req);

    if (!address) {
      req.flash("error", "That address was not found or is already deleted.");
      return res.redirect("/address-management");
    }

    const wasDefault = address.isDefault;
    await Address.deleteOne({ _id: address._id, userId: req.session.userId });

    // If the default address was removed, promote the newest remaining one
    if (wasDefault) {
      const nextAddress = await Address.findOne({ userId: req.session.userId }).sort({ createdAt: -1 });
      if (nextAddress) {
        nextAddress.isDefault = true;
        await nextAddress.save();
      }
    }

    req.flash("success", "Address deleted successfully.");
    return res.redirect("/address-management");
  } catch (error) {
    next(error);
  }
};

// POST: Set Default Address
const setDefaultAddress = async (req, res, next) => {
  try {
    const address = await findOwnAddress(req);

    if (!address) {
      req.flash("error", "We could not find that address.");
      return res.redirect("/address-management");
    }

    await Address.updateMany({ userId: req.session.userId }, { $set: { isDefault: false } });
    address.isDefault = true;
    await address.save();

    req.flash("success", "Default address updated.");
    return res.redirect("/address-management");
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