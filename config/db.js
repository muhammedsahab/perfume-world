
const mongoose = require("mongoose");

const connectDB = async () => {
    try {
        console.log("Connecting to MongoDB...");

        if (!process.env.MONGO_URI) {
            throw new Error("MONGO_URI is missing in environment variables");
        }

        await mongoose.connect(process.env.MONGO_URI, {
            serverSelectionTimeoutMS: 10000,
        });

        console.log("MongoDB Connected Successfully");
        console.log(`Database: ${mongoose.connection.name}`);

    } catch (error) {
        console.error("MongoDB Connection Failed:", error);
        throw error;
    }
};

module.exports = connectDB;
