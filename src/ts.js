const net = require("net");
const readline = require("readline");
const { getArg, getClientHost, getPort, getTerminalId } = require("./config");
const { createJsonLineParser, isValidTicketType, log, now, sendMessage, ticketLabel } = require("./protocol");
const { readJson, terminalStatePath, writeJson } = require("./storage");
const { startUiServer, wantsUi } = require("./ui");

const MODULE = "TS";
const terminalId = getTerminalId("TS-1");
const state = readJson(terminalStatePath, {
  normalCounter: 0,
  priorityCounter: 0
});
const useUi = wantsUi();

let pendingScriptedTickets = 0;
let socketRef = null;
let connected = false;
let stats = {
  queuedNormal: 0,
  queuedPriority: 0,
  called: 0,
  totalGenerated: 0
};
let lastTicket = null;
let ui = null;
const recentTickets = [];

function writeLog(message) {
  if (ui) {
    ui.writeLog(message);
    return;
  }

  log(MODULE, message);
}

function notifyUi() {
  if (ui) {
    ui.notifyState();
  }
}

function buildUiState() {
  return {
    connected,
    terminalId,
    counters: {
      normal: state.normalCounter,
      priority: state.priorityCounter
    },
    stats,
    lastTicket,
    recentTickets,
    logs: ui ? ui.hub.getLogs() : []
  };
}

function saveState() {
  writeJson(terminalStatePath, state);
}

function createTicket(type) {
  if (type === "N") {
    state.normalCounter += 1;
    saveState();
    return {
      code: `N${state.normalCounter}`,
      type,
      createdAt: now()
    };
  }

  state.priorityCounter += 1;
  saveState();
  return {
    code: `P${state.priorityCounter}`,
    type,
    createdAt: now()
  };
}

function printHelp() {
  console.log("");
  console.log("Comandos do TS:");
  console.log("  n        gera senha Normal");
  console.log("  p        gera senha Prioritaria");
  console.log("  status   mostra os contadores locais");
  console.log("  q        encerra");
  console.log("");
}

function connect() {
  const socket = net.createConnection({ host: getClientHost(), port: getPort() });
  socketRef = socket;
  socket.setEncoding("utf8");

  socket.on("connect", () => {
    connected = true;
    writeLog(`Conectado ao SRV como ${terminalId}.`);
    sendMessage(socket, { type: "hello", role: "TS", id: terminalId });
    notifyUi();

    const scriptedTypes = String(getArg("gerar", "") || "")
      .split(",")
      .map((value) => value.trim().toUpperCase())
      .filter(Boolean);

    if (scriptedTypes.length > 0) {
      runScriptedGeneration(socket, scriptedTypes);
      return;
    }

    if (!useUi) {
      startInteractiveMode(socket);
    }
  });

  socket.on(
    "data",
    createJsonLineParser((message) => {
      if (message.type === "ticket.created") {
        stats = message.stats ?? stats;
        updateRecentTicket(message.ticket, "registrada");
        writeLog(`SRV registrou ${ticketLabel(message.ticket)}.`);
        pendingScriptedTickets -= pendingScriptedTickets > 0 ? 1 : 0;
        notifyUi();

        if (pendingScriptedTickets === 0 && getArg("gerar", "") && !useUi) {
          socket.end();
        }
        return;
      }

      if (message.type === "ticket.rejected") {
        updateRecentTicket(message.ticket, "rejeitada");
        writeLog(`SRV rejeitou ${ticketLabel(message.ticket)}: ${message.reason}`);
        pendingScriptedTickets -= pendingScriptedTickets > 0 ? 1 : 0;
        notifyUi();

        if (pendingScriptedTickets === 0 && getArg("gerar", "") && !useUi) {
          socket.end();
        }
        return;
      }

      if (message.type === "hello.ack") {
        stats = message.stats ?? stats;
        writeLog(`SRV confirmou conexao. Fila: N=${message.stats.queuedNormal}, P=${message.stats.queuedPriority}.`);
        notifyUi();
        return;
      }

      if (message.type === "server.stats") {
        stats = message.stats ?? stats;
        notifyUi();
        return;
      }

      if (message.type === "error") {
        writeLog(`Erro recebido do SRV: ${message.message}`);
        notifyUi();
      }
    })
  );

  socket.on("close", () => {
    connected = false;
    writeLog("Conexao encerrada.");
    notifyUi();
  });
  socket.on("error", (error) => {
    connected = false;
    writeLog(`Erro de conexao: ${error.message}`);
    notifyUi();
  });
}

function sendTicket(socket, type) {
  if (!isValidTicketType(type)) {
    writeLog(`Tipo invalido: ${type}. Use N ou P.`);
    return false;
  }

  if (!socket || socket.destroyed || !connected) {
    writeLog("Nao foi possivel enviar a senha: TS sem conexao com o SRV.");
    return false;
  }

  const ticket = createTicket(type);
  lastTicket = ticket;
  addRecentTicket(ticket, "enviada");
  writeLog(`Gerou ${ticketLabel(ticket)} e enviou ao SRV.`);
  sendMessage(socket, {
    type: "ticket.create",
    ticket
  });
  notifyUi();
  return true;
}

function addRecentTicket(ticket, status) {
  recentTickets.unshift({
    ...ticket,
    status
  });

  if (recentTickets.length > 12) {
    recentTickets.pop();
  }
}

function updateRecentTicket(ticket, status) {
  const found = recentTickets.find((item) => item.code === ticket.code);

  if (found) {
    Object.assign(found, ticket, { status });
  } else {
    addRecentTicket(ticket, status);
  }

  lastTicket = found ?? ticket;
}

function runScriptedGeneration(socket, types) {
  const interval = Number(getArg("intervalo", "250"));
  pendingScriptedTickets = types.filter(isValidTicketType).length;

  types.forEach((type, index) => {
    setTimeout(() => {
      sendTicket(socket, type);
    }, interval * index);
  });
}

function startInteractiveMode(socket) {
  printHelp();

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: "TS> "
  });

  rl.prompt();

  rl.on("line", (line) => {
    const command = line.trim().toLowerCase();

    if (command === "n") {
      sendTicket(socket, "N");
    } else if (command === "p") {
      sendTicket(socket, "P");
    } else if (command === "status") {
      log(MODULE, `Contadores locais: N=${state.normalCounter}, P=${state.priorityCounter}.`);
    } else if (command === "q") {
      rl.close();
      socket.end();
      return;
    } else {
      printHelp();
    }

    rl.prompt();
  });

  rl.on("close", () => socket.end());
}

if (useUi) {
  ui = startUiServer({
    moduleName: MODULE,
    title: "Terminal de Senhas",
    subtitle: "Geracao de senhas normais e prioritarias",
    defaultPort: 4101,
    getState: buildUiState,
    actions: {
      generate(payload) {
        const type = String(payload.type ?? "").toUpperCase();
        const sent = sendTicket(socketRef, type);
        return {
          message: sent ? `Senha ${type} enviada ao servidor.` : "Senha nao enviada."
        };
      }
    },
    body: `
      <div class="grid">
        <section class="panel wide">
          <div class="panel-header">
            <h2>Emissao de SEA</h2>
            <span class="tag dark" id="terminalId">TS-1</span>
          </div>
          <div class="panel-body">
            <div class="hero-ticket">
              <div>
                <p id="lastTicket" class="ticket-code">--</p>
                <p id="lastTicketMeta" class="ticket-meta">Nenhuma senha emitida</p>
              </div>
            </div>
            <div class="actions">
              <button class="button secondary" data-action="generate" data-ticket-type="N">Gerar Normal</button>
              <button class="button priority" data-action="generate" data-ticket-type="P">Gerar Prioritaria</button>
            </div>
            <p id="message" class="message"></p>
          </div>
        </section>
        <section class="panel">
          <div class="panel-header"><h2>Contadores</h2></div>
          <div class="panel-body">
            <div class="stats">
              <div class="stat"><span>Normais</span><strong id="normalCounter">0</strong></div>
              <div class="stat"><span>Prioritarias</span><strong id="priorityCounter">0</strong></div>
              <div class="stat"><span>Fila N</span><strong id="queuedNormal">0</strong></div>
              <div class="stat"><span>Fila P</span><strong id="queuedPriority">0</strong></div>
            </div>
          </div>
        </section>
        <section class="panel wide">
          <div class="panel-header"><h2>Senhas Emitidas</h2></div>
          <div class="panel-body"><div id="tickets" class="list"></div></div>
        </section>
        <section class="panel">
          <div class="panel-header"><h2>Eventos</h2></div>
          <div class="panel-body"><div id="logs" class="log-list"></div></div>
        </section>
      </div>
    `,
    clientScript: `
      window.renderState = function(state) {
        setConnection(state.connected, state.connected ? "Conectado ao SRV" : "Sem conexao com SRV");
        setText("terminalId", state.terminalId);
        setText("normalCounter", state.counters.normal);
        setText("priorityCounter", state.counters.priority);
        setText("queuedNormal", state.stats.queuedNormal);
        setText("queuedPriority", state.stats.queuedPriority);
        renderLogs(state.logs || []);

        const lastCode = document.getElementById("lastTicket");
        if (state.lastTicket) {
          lastCode.textContent = state.lastTicket.code;
          lastCode.classList.toggle("priority", state.lastTicket.type === "P");
          setText("lastTicketMeta", formatType(state.lastTicket.type) + " - " + (state.lastTicket.status || "enviada"));
        } else {
          lastCode.textContent = "--";
          lastCode.classList.remove("priority");
          setText("lastTicketMeta", "Nenhuma senha emitida");
        }

        document.getElementById("tickets").innerHTML = renderRows(state.recentTickets, function(ticket) {
          const priority = ticket.type === "P";
          const tagClass = priority ? "tag priority" : "tag";
          return '<div class="row"><strong>' + ticket.code + '</strong><div><strong>' + formatType(ticket.type) + '</strong><small>' + ticket.createdAt + '</small></div><span class="' + tagClass + '">' + ticket.status + '</span></div>';
        });
      };
    `
  });
}

connect();
