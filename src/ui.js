const http = require("http");
const { URL } = require("url");
const { getArg } = require("./config");
const { log, now } = require("./protocol");

const UI_HOST = "127.0.0.1";

function getUiPort(defaultPort) {
  const rawPort = getArg("ui-port", process.env.SASE_UI_PORT ?? String(defaultPort));
  const port = Number(rawPort);

  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Porta de interface invalida: ${rawPort}`);
  }

  return port;
}

function wantsUi(defaultValue = true) {
  const rawValue = String(getArg("ui", defaultValue ? "true" : "false")).toLowerCase();
  return !["0", "false", "nao", "no"].includes(rawValue);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(payload));
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let body = "";

    request.on("data", (chunk) => {
      body += chunk;

      if (body.length > 1024 * 1024) {
        reject(new Error("Corpo da requisicao muito grande."));
        request.destroy();
      }
    });

    request.on("end", () => {
      if (!body.trim()) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(error);
      }
    });
  });
}

function createEventHub() {
  const clients = new Set();
  const logs = [];

  function broadcast(event, payload) {
    const message = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;

    for (const response of clients) {
      response.write(message);
    }
  }

  function pushLog(moduleName, message) {
    const item = {
      moduleName,
      message,
      time: now()
    };

    logs.unshift(item);

    if (logs.length > 80) {
      logs.pop();
    }

    broadcast("log", item);
    return item;
  }

  return {
    addClient(request, response, initialState) {
      response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no"
      });

      response.write("retry: 1000\n\n");
      response.write(`event: state\ndata: ${JSON.stringify(initialState)}\n\n`);
      clients.add(response);

      request.on("close", () => clients.delete(response));
    },
    broadcast,
    getLogs() {
      return logs.slice();
    },
    pushLog
  };
}

function renderDocument({ moduleName, title, subtitle, body, clientScript }) {
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #f5f7fa;
      --panel: #ffffff;
      --panel-soft: #f0f4f8;
      --text: #17212f;
      --muted: #667085;
      --line: #d8dee8;
      --primary: #1f6feb;
      --primary-strong: #1959bd;
      --priority: #c2410c;
      --normal: #047857;
      --dark: #111827;
      --danger: #b42318;
      --shadow: 0 16px 40px rgba(17, 24, 39, 0.08);
      font-family: Inter, Segoe UI, Arial, sans-serif;
    }

    * {
      box-sizing: border-box;
    }

    body {
      min-height: 100vh;
      margin: 0;
      background:
        linear-gradient(180deg, #eef4ff 0%, rgba(238, 244, 255, 0) 240px),
        var(--bg);
      color: var(--text);
    }

    button,
    input {
      font: inherit;
    }

    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 18px;
      min-height: 78px;
      padding: 18px clamp(18px, 4vw, 48px);
      border-bottom: 1px solid var(--line);
      background: rgba(255, 255, 255, 0.84);
      backdrop-filter: blur(14px);
      position: sticky;
      top: 0;
      z-index: 10;
    }

    .brand {
      display: flex;
      align-items: center;
      gap: 14px;
      min-width: 0;
    }

    .brand-mark {
      display: grid;
      place-items: center;
      width: 46px;
      height: 46px;
      border-radius: 8px;
      background: var(--dark);
      color: #ffffff;
      font-size: 0.92rem;
      font-weight: 800;
      letter-spacing: 0;
      flex: 0 0 auto;
    }

    .brand h1 {
      margin: 0;
      font-size: clamp(1.25rem, 2vw, 1.85rem);
      line-height: 1.12;
      letter-spacing: 0;
    }

    .brand p {
      margin: 4px 0 0;
      color: var(--muted);
      font-size: 0.95rem;
    }

    .status-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-height: 34px;
      padding: 7px 12px;
      border: 1px solid var(--line);
      border-radius: 999px;
      background: #ffffff;
      color: var(--muted);
      white-space: nowrap;
    }

    .status-dot {
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: var(--danger);
      box-shadow: 0 0 0 4px rgba(180, 35, 24, 0.12);
    }

    .status-pill.online .status-dot {
      background: var(--normal);
      box-shadow: 0 0 0 4px rgba(4, 120, 87, 0.12);
    }

    .page {
      width: min(1180px, calc(100% - 32px));
      margin: 28px auto 48px;
    }

    .grid {
      display: grid;
      grid-template-columns: repeat(12, minmax(0, 1fr));
      gap: 18px;
      align-items: start;
    }

    .panel {
      grid-column: span 4;
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 8px;
      box-shadow: var(--shadow);
      overflow: hidden;
    }

    .panel.wide {
      grid-column: span 8;
    }

    .panel.full {
      grid-column: 1 / -1;
    }

    .panel-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 16px 18px;
      border-bottom: 1px solid var(--line);
      background: #ffffff;
    }

    .panel-header h2 {
      margin: 0;
      font-size: 1.02rem;
      letter-spacing: 0;
    }

    .panel-body {
      padding: 18px;
    }

    .hero-ticket {
      display: grid;
      place-items: center;
      min-height: 190px;
      border-radius: 8px;
      border: 1px solid #c8d7ea;
      background: #f8fbff;
      text-align: center;
    }

    .ticket-code {
      margin: 0;
      font-size: clamp(3.1rem, 8vw, 6.5rem);
      font-weight: 800;
      letter-spacing: 0;
      line-height: 0.95;
      color: var(--primary);
    }

    .ticket-code.priority {
      color: var(--priority);
    }

    .ticket-meta {
      margin: 12px 0 0;
      color: var(--muted);
      font-size: 1rem;
    }

    .actions {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
      margin-top: 16px;
    }

    .button {
      min-height: 48px;
      border: 0;
      border-radius: 8px;
      background: var(--primary);
      color: #ffffff;
      cursor: pointer;
      transition: transform 120ms ease, background-color 120ms ease;
    }

    .button:hover {
      background: var(--primary-strong);
      transform: translateY(-1px);
    }

    .button.secondary {
      background: var(--normal);
    }

    .button.priority {
      background: var(--priority);
    }

    .button.dark {
      background: var(--dark);
    }

    .button:disabled {
      cursor: not-allowed;
      opacity: 0.55;
      transform: none;
    }

    .stats {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }

    .stat {
      padding: 14px;
      border: 1px solid var(--line);
      border-radius: 8px;
      background: var(--panel-soft);
    }

    .stat span {
      display: block;
      color: var(--muted);
      font-size: 0.86rem;
    }

    .stat strong {
      display: block;
      margin-top: 4px;
      font-size: 1.75rem;
      line-height: 1.05;
      letter-spacing: 0;
    }

    .list {
      display: grid;
      gap: 10px;
      max-height: 350px;
      overflow: auto;
      padding-right: 4px;
    }

    .row {
      display: grid;
      grid-template-columns: 86px minmax(0, 1fr) auto;
      gap: 12px;
      align-items: center;
      padding: 12px;
      border: 1px solid var(--line);
      border-radius: 8px;
      background: #ffffff;
    }

    .row strong {
      font-size: 1.1rem;
      letter-spacing: 0;
    }

    .row small {
      display: block;
      color: var(--muted);
      margin-top: 2px;
    }

    .tag {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 28px;
      padding: 5px 9px;
      border-radius: 999px;
      background: #eaf8f3;
      color: var(--normal);
      font-size: 0.8rem;
      font-weight: 700;
      white-space: nowrap;
    }

    .tag.priority {
      background: #fff1e8;
      color: var(--priority);
    }

    .tag.dark {
      background: #eef2f7;
      color: var(--dark);
    }

    .muted {
      color: var(--muted);
    }

    .empty {
      min-height: 110px;
      display: grid;
      place-items: center;
      border: 1px dashed var(--line);
      border-radius: 8px;
      color: var(--muted);
      text-align: center;
      padding: 18px;
    }

    .log-list {
      display: grid;
      gap: 8px;
      max-height: 260px;
      overflow: auto;
    }

    .log-item {
      display: grid;
      gap: 3px;
      padding: 10px 12px;
      border-radius: 8px;
      background: #f8fafc;
      border: 1px solid #e4e9f2;
    }

    .log-item small {
      color: var(--muted);
    }

    .display-board {
      min-height: 380px;
      display: grid;
      place-items: center;
      border-radius: 8px;
      background: #111827;
      color: #ffffff;
      text-align: center;
      padding: clamp(24px, 5vw, 52px);
    }

    .display-board .ticket-code {
      color: #ffffff;
      font-size: clamp(4.5rem, 14vw, 11rem);
    }

    .display-board .ticket-meta {
      color: #d1d5db;
      font-size: clamp(1.1rem, 3vw, 2rem);
    }

    .message {
      margin-top: 14px;
      min-height: 24px;
      color: var(--muted);
      font-size: 0.95rem;
    }

    @media (max-width: 920px) {
      .panel,
      .panel.wide {
        grid-column: 1 / -1;
      }

      .topbar {
        align-items: flex-start;
        flex-direction: column;
      }
    }

    @media (max-width: 560px) {
      .page {
        width: min(100% - 20px, 1180px);
        margin-top: 18px;
      }

      .actions,
      .stats {
        grid-template-columns: 1fr;
      }

      .row {
        grid-template-columns: 72px minmax(0, 1fr);
      }

      .row .tag {
        grid-column: 1 / -1;
        justify-self: start;
      }
    }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="brand">
      <div class="brand-mark">${escapeHtml(moduleName)}</div>
      <div>
        <h1>${escapeHtml(title)}</h1>
        <p>${escapeHtml(subtitle)}</p>
      </div>
    </div>
    <div id="connection" class="status-pill"><span class="status-dot"></span><span>Inicializando</span></div>
  </header>
  <main class="page">
    ${body}
  </main>
  <script>
    ${clientScript}

    function setText(id, value) {
      const element = document.getElementById(id);
      if (element) {
        element.textContent = value == null || value === "" ? "--" : value;
      }
    }

    function setConnection(online, label) {
      const element = document.getElementById("connection");
      if (!element) {
        return;
      }

      element.classList.toggle("online", Boolean(online));
      element.querySelector("span:last-child").textContent = label || (online ? "Conectado" : "Desconectado");
    }

    function formatType(type) {
      return type === "P" ? "Prioritario" : "Normal";
    }

    function renderEmpty(text) {
      return '<div class="empty">' + text + '</div>';
    }

    function renderRows(items, mapper) {
      if (!items || items.length === 0) {
        return renderEmpty("Nenhum registro ainda.");
      }

      return items.map(mapper).join("");
    }

    function renderLogs(logs) {
      const target = document.getElementById("logs");
      if (!target) {
        return;
      }

      target.innerHTML = renderRows(logs, function(item) {
        return '<div class="log-item"><strong>' + item.message + '</strong><small>' + item.time + ' - ' + item.moduleName + '</small></div>';
      });
    }

    function prependLog(item) {
      const target = document.getElementById("logs");
      if (!target) {
        return;
      }

      const current = target.querySelectorAll(".log-item");
      if (current.length === 0) {
        target.innerHTML = "";
      }

      const element = document.createElement("div");
      element.className = "log-item";
      element.innerHTML = '<strong></strong><small></small>';
      element.querySelector("strong").textContent = item.message;
      element.querySelector("small").textContent = item.time + " - " + item.moduleName;
      target.prepend(element);

      while (target.children.length > 30) {
        target.lastElementChild.remove();
      }
    }

    async function sendAction(action, payload) {
      const buttons = document.querySelectorAll("[data-action]");
      buttons.forEach(function(button) { button.disabled = true; });
      try {
        const response = await fetch("/api/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: action, payload: payload || {} })
        });
        const data = await response.json();
        if (!response.ok || data.ok === false) {
          setText("message", data.error || "Nao foi possivel executar a acao.");
          return;
        }
        setText("message", data.message || "Acao executada.");
      } catch (error) {
        setText("message", "Falha de comunicacao com a interface local.");
      } finally {
        buttons.forEach(function(button) { button.disabled = false; });
      }
    }

    document.querySelectorAll("[data-action]").forEach(function(button) {
      button.addEventListener("click", function() {
        sendAction(button.dataset.action, { type: button.dataset.ticketType });
      });
    });

    fetch("/api/state")
      .then(function(response) { return response.json(); })
      .then(function(state) {
        if (window.renderState) {
          window.renderState(state);
        }
      });

    const source = new EventSource("/events");
    source.addEventListener("state", function(event) {
      if (window.renderState) {
        window.renderState(JSON.parse(event.data));
      }
    });
    source.addEventListener("log", function(event) {
      prependLog(JSON.parse(event.data));
    });
    source.onerror = function() {
      setConnection(false, "Interface sem eventos");
    };
  </script>
</body>
</html>`;
}

function startUiServer({ moduleName, title, subtitle, defaultPort, getState, actions = {}, body, clientScript }) {
  const hub = createEventHub();
  const port = getUiPort(defaultPort);

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, `http://${request.headers.host}`);

    try {
      if (request.method === "GET" && url.pathname === "/") {
        response.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store"
        });
        response.end(renderDocument({ moduleName, title, subtitle, body, clientScript }));
        return;
      }

      if (request.method === "GET" && url.pathname === "/events") {
        hub.addClient(request, response, getState());
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/state") {
        sendJson(response, 200, getState());
        return;
      }

      if (request.method === "POST" && url.pathname === "/api/action") {
        const bodyPayload = await readJsonBody(request);
        const actionName = bodyPayload.action;
        const action = actions[actionName];

        if (!action) {
          sendJson(response, 404, { ok: false, error: `Acao desconhecida: ${actionName}` });
          return;
        }

        const result = await action(bodyPayload.payload ?? {});
        sendJson(response, 200, {
          ok: true,
          ...(result ?? {})
        });
        return;
      }

      sendJson(response, 404, { ok: false, error: "Rota nao encontrada." });
    } catch (error) {
      sendJson(response, 500, { ok: false, error: error.message });
    }
  });

  server.listen(port, UI_HOST, () => {
    log(moduleName, `Interface disponivel em http://${UI_HOST}:${port}`);
  });

  return {
    hub,
    notifyState() {
      hub.broadcast("state", getState());
    },
    writeLog(message) {
      log(moduleName, message);
      hub.pushLog(moduleName, message);
    },
    url: `http://${UI_HOST}:${port}`
  };
}

module.exports = {
  getUiPort,
  startUiServer,
  wantsUi
};
