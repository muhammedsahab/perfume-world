/**
 * Address Validation Utility
 * Validates and sanitizes delivery address fields.
 */

function validateAddressData(data) {
  const errors = {};
  const sanitized = {};

  // 1. Full Name
  const fullName = typeof data.fullName === "string" ? data.fullName.trim() : "";
  if (!fullName) {
    errors.fullName = "Full name is required.";
  } else if (fullName.length < 2) {
    errors.fullName = "Full name must contain at least 2 characters.";
  } else if (fullName.length > 60) {
    errors.fullName = "Full name cannot exceed 60 characters.";
  } else if (!/^[a-zA-Z\s'-]+$/.test(fullName)) {
    errors.fullName = "Full name can only contain letters, spaces, hyphens, and apostrophes.";
  } else {
    sanitized.fullName = fullName;
  }

  // 2. Phone Number (Indian mobile format: 10 digits starting with 6,7,8,9)
  let phone = typeof data.phone === "string" ? data.phone.trim().replace(/^(\+91|0)/, "") : "";
  if (!phone) {
    errors.phone = "Phone number is required.";
  } else if (!/^[6-9]\d{9}$/.test(phone)) {
    errors.phone = "Please enter a valid 10-digit Indian mobile number starting with 6-9.";
  } else {
    sanitized.phone = phone;
  }

  // 3. Alternate Phone Number (Optional)
  let alternatePhone = typeof data.alternatePhone === "string" ? data.alternatePhone.trim().replace(/^(\+91|0)/, "") : "";
  if (alternatePhone) {
    if (!/^[6-9]\d{9}$/.test(alternatePhone)) {
      errors.alternatePhone = "Please enter a valid 10-digit alternate mobile number.";
    } else if (alternatePhone === phone) {
      errors.alternatePhone = "Alternate phone number cannot be the same as primary phone number.";
    } else {
      sanitized.alternatePhone = alternatePhone;
    }
  } else {
    sanitized.alternatePhone = "";
  }

  // 4. Email (Optional)
  const email = typeof data.email === "string" ? data.email.trim().toLowerCase() : "";
  if (email) {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      errors.email = "Please enter a valid email address.";
    } else {
      sanitized.email = email;
    }
  } else {
    sanitized.email = "";
  }

  // 5. House / Flat / Building
  const house = typeof data.house === "string" ? data.house.trim() : "";
  if (!house) {
    errors.house = "House / Flat / Building number is required.";
  } else if (house.length > 100) {
    errors.house = "House details cannot exceed 100 characters.";
  } else {
    sanitized.house = house;
  }

  // 6. Street Address
  const street = typeof data.street === "string" ? data.street.trim() : "";
  if (!street) {
    errors.street = "Street address is required.";
  } else if (street.length < 3) {
    errors.street = "Street address must contain at least 3 characters.";
  } else if (street.length > 120) {
    errors.street = "Street address cannot exceed 120 characters.";
  } else {
    sanitized.street = street;
  }

  // 7. Area / Locality
  const area = typeof data.area === "string" ? data.area.trim() : "";
  if (!area) {
    errors.area = "Area / Locality is required.";
  } else if (area.length < 2) {
    errors.area = "Area / Locality must contain at least 2 characters.";
  } else if (area.length > 100) {
    errors.area = "Area / Locality cannot exceed 100 characters.";
  } else {
    sanitized.area = area;
  }

  // 8. Landmark (Optional)
  const landmark = typeof data.landmark === "string" ? data.landmark.trim() : "";
  if (landmark.length > 100) {
    errors.landmark = "Landmark cannot exceed 100 characters.";
  } else {
    sanitized.landmark = landmark;
  }

  // 9. City
  const city = typeof data.city === "string" ? data.city.trim() : "";
  if (!city) {
    errors.city = "City is required.";
  } else if (city.length < 2 || city.length > 50) {
    errors.city = "City must be between 2 and 50 characters.";
  } else if (!/^[a-zA-Z\s.-]+$/.test(city)) {
    errors.city = "City name can only contain letters and spaces.";
  } else {
    sanitized.city = city;
  }

  // 10. State
  const state = typeof data.state === "string" ? data.state.trim() : "";
  if (!state) {
    errors.state = "Please select a state.";
  } else {
    sanitized.state = state;
  }

  // 11. Pincode (Indian PIN code: 6 digits, first digit 1-9)
  const pincode = typeof data.pincode === "string" ? data.pincode.trim() : "";
  if (!pincode) {
    errors.pincode = "Pincode is required.";
  } else if (!/^[1-9][0-9]{5}$/.test(pincode)) {
    errors.pincode = "Please enter a valid 6-digit Indian pincode (cannot start with 0).";
  } else {
    sanitized.pincode = pincode;
  }

  // 12. Country
  sanitized.country = "India";

  // 13. Address Type
  const allowedTypes = ["HOME", "OFFICE", "OTHER"];
  const addressType = typeof data.addressType === "string" ? data.addressType.trim().toUpperCase() : "HOME";
  sanitized.addressType = allowedTypes.includes(addressType) ? addressType : "HOME";

  // 14. isDefault
  sanitized.isDefault = data.isDefault === true || data.isDefault === "true";

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    sanitized,
  };
}

module.exports = {
  validateAddressData,
};

