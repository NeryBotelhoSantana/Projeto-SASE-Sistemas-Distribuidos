const { spawn } = require("child_process");
const { getArg } = require("./config");
const { resetData } = require("./storage");

const shouldReset = ["true", "1", "sim", "yes"].includes(String(getArg("reset", "false")).toLowerCase());

if (shouldReset) {
  resetData();
}

const children = [];

function start(name, args, delay = 0) {
  setTimeout(() => {
    const child = spawn(process.execPath, args, {
      cwd: process.cwd(),
      stdio: ["ignore", "pipe", "pipe"]
    });

    children.push(child);

    child.stdout.on("data", (chunk) => process.stdout.write(`[${name}] ${chunk}`));
    child.stderr.on("data", (chunk) => process.stderr.write(`[${name}] ${chunk}`));
    child.on("exit", (code) => {
      process.stdout.write(`[${name}] finalizado com codigo ${code}.\n`);
    });
  }, delay);
}

function stopAll() {
  for (const child of children) {
    if (!child.killed) {
      child.kill();
    }
  }
}

process.on("SIGINT", () => {
  stopAll();
  process.exit(130);
});

process.on("SIGTERM", () => {
  stopAll();
  process.exit(143);
});

console.log("SASE com interfaces web");
console.log("SRV: http://127.0.0.1:4100");
console.log("TS : http://127.0.0.1:4101");
console.log("TA : http://127.0.0.1:4102");
console.log("TV : http://127.0.0.1:4103");
console.log("Use Ctrl+C para encerrar todos os modulos.");
console.log("");

start("SRV", ["src/srv.js"]);
start("TS", ["src/ts.js", "--id", "TS-1"], 500);
start("TA", ["src/ta.js", "--id", "TA-1"], 800);
start("TV", ["src/tv.js", "--id", "TV-1"], 1100);
