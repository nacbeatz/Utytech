import mongoose from "mongoose";
import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { connect } from "./db.ts";
import { logger } from "./services/logger.ts";

const config = loadConfig();
await connect(config.MONGODB_URI);
const server = createApp(config).listen(config.API_PORT, config.API_HOST, () => logger.info({ host: config.API_HOST, port: config.API_PORT }, "UtilityTech API ready"));
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => server.close(async () => { await mongoose.disconnect(); process.exit(0); }));
