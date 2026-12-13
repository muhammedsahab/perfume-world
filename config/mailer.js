
const nodemailer = require("nodemailer");

const createTransporter = () => {
  const { EMAIL_USER, EMAIL_PASS } = process.env;

  if (!EMAIL_USER || !EMAIL_PASS) {
    throw new Error("Email configuration is missing in environment variables");
  }

  return nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: {
      user: EMAIL_USER,
      pass: EMAIL_PASS,
    },
  });
};

const sendOtpEmail = async (email, otp) => {
  try {
    const transporter = createTransporter();

    const info = await transporter.sendMail({
      from: `"Aura Perfumes" <${process.env.EMAIL_USER}>`,
      to: email,
      subject: "Your OTP Verification Code",
      html: `
        <div style="font-family: Arial, sans-serif; padding: 20px;">
          <h2>Aura Perfumes</h2>
          <p>Your verification code is:</p>
          <h1 style="letter-spacing: 5px;">${otp}</h1>
          <p>This OTP is valid for 5 minutes.</p>
          <p>Please do not share this code with anyone.</p>
        </div>
      `,
    });

    return info;
  } catch (error) {
    console.error("OTP Email Sending Failed:", error.message);
    throw error;
  }
};

module.exports = {
  sendOtpEmail,
};
