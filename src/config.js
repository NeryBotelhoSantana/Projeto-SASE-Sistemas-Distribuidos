const DEFAULT_PORT = 4000;
const DEFAULT_CLIENT_HOST = "127.0.0.1";
const DEFAULT_BIND_HOST = "0.0.0.0";

function getArg(name, fallback = undefined) {
  const prefix = `--${name}=`;
  const exact = `--${name}`;
  const args = process.argv.slice(2);

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg.startsWith(prefix)) {
      return arg.slice(prefix.length);
    }
    if (arg === exact) {
      return args[index + 1] ?? "true";
    }
  }

  return fallback;
}

function getPort() {
  const rawPort = getArg("porta", process.env.SASE_PORT ?? String(DEFAULT_PORT));
  const port = Number(rawPort);

  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Porta invalida: ${rawPort}`);
  }

  return port;
}

function getClientHost() {
  return getArg("host", process.env.SASE_HOST ?? DEFAULT_CLIENT_HOST);
}

function getBindHost() {
  return getArg("host", process.env.SASE_BIND_HOST ?? DEFAULT_BIND_HOST);
}

function getTerminalId(defaultId) {
  return getArg("id", process.env.SASE_ID ?? defaultId);
}

module.exports = {
  DEFAULT_BIND_HOST,
  DEFAULT_CLIENT_HOST,
  DEFAULT_PORT,
  getArg,
  getBindHost,
  getClientHost,
  getPort,
  getTerminalId
};
