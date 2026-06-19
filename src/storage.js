const fs = require("fs");
const path = require("path");

const dataDir = path.resolve(__dirname, "..", "data");
const serverStatePath = path.join(dataDir, "server-state.json");
const terminalStatePath = path.join(dataDir, "ts-state.json");

function ensureDataDir() {
  fs.mkdirSync(dataDir, { recursive: true });
}

function readJson(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") {
      return fallback;
    }

    throw error;
  }
}

function writeJson(filePath, value) {
  ensureDataDir();
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function resetData() {
  for (const filePath of [serverStatePath, terminalStatePath]) {
    if (fs.existsSync(filePath)) {
      fs.rmSync(filePath);
    }
  }
}

module.exports = {
  dataDir,
  ensureDataDir,
  readJson,
  resetData,
  serverStatePath,
  terminalStatePath,
  writeJson
};
