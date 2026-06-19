function sendMessage(socket, message) {
  socket.write(`${JSON.stringify(message)}\n`);
}

function createJsonLineParser(onMessage, onError = undefined) {
  let buffer = "";

  return function parseChunk(chunk) {
    buffer += chunk.toString("utf8");

    while (buffer.includes("\n")) {
      const lineBreakIndex = buffer.indexOf("\n");
      const line = buffer.slice(0, lineBreakIndex).trim();
      buffer = buffer.slice(lineBreakIndex + 1);

      if (!line) {
        continue;
      }

      try {
        onMessage(JSON.parse(line));
      } catch (error) {
        if (onError) {
          onError(error, line);
        }
      }
    }
  };
}

function now() {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, "0");

  return [
    date.getFullYear(),
    "-",
    pad(date.getMonth() + 1),
    "-",
    pad(date.getDate()),
    " ",
    pad(date.getHours()),
    ":",
    pad(date.getMinutes()),
    ":",
    pad(date.getSeconds())
  ].join("");
}

function log(moduleName, message) {
  console.log(`[${moduleName} ${now()}] ${message}`);
}

function isValidTicketType(type) {
  return type === "N" || type === "P";
}

function ticketLabel(ticket) {
  if (!ticket) {
    return "nenhuma senha";
  }

  return `${ticket.code} (${ticket.type === "P" ? "Prioritario" : "Normal"})`;
}

module.exports = {
  createJsonLineParser,
  isValidTicketType,
  log,
  now,
  sendMessage,
  ticketLabel
};
