const net = require("net");
const readline = require("readline");
const { getArg, getClientHost, getPort, getTerminalId } = require("./config");
const { createJsonLineParser, log, sendMessage, ticketLabel } = require("./protocol");
const { startUiServer, wantsUi } = require("./ui");

const MODULE = "TA";
const terminalId = getTerminalId("TA-1");
const useUi = wantsUi();
let pendingAutomaticCalls = 0;
let socketRef = null;
let connected = false;
let stats = {
  queuedNormal: 0,
  queuedPriority: 0,
  called: 0,
  totalGenerated: 0
};
let lastCall = null;
let ui = null;
const callHistory = [];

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
    stats,
    lastCall,
    callHistory,
    logs: ui ? ui.hub.getLogs() : []
  };
}

function printHelp() {
  console.log("");
  console.log("Comandos do TA:");
  console.log("  Enter    solicita a proxima senha");
  console.log("  q        encerra");
  console.log("");
}

function requestNext(socket) {
  if (!socket || socket.destroyed || !connected) {
    writeLog("Nao foi possivel solicitar atendimento: TA sem conexao com o SRV.");
    notifyUi();
    return false;
  }

  writeLog("Solicitando proxima SEA ao SRV.");
  sendMessage(socket, {
    type: "attendance.next"
  });
  notifyUi();
  return true;
}

function runAutomaticCalls(socket) {
  const times = Number(getArg("vezes", "0"));
  const interval = Number(getArg("intervalo", "600"));

  if (!Number.isInteger(times) || times <= 0) {
    return false;
  }

  pendingAutomaticCalls = times;

  for (let index = 0; index < times; index += 1) {
    setTimeout(() => requestNext(socket), interval * index);
  }

  return true;
}

function startInteractiveMode(socket) {
  printHelp();

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: "TA> "
  });

  rl.prompt();

  rl.on("line", (line) => {
    const command = line.trim().toLowerCase();

    if (command === "q") {
      rl.close();
      socket.end();
      return;
    }

    requestNext(socket);
    rl.prompt();
  });

  rl.on("close", () => socket.end());
}

function connect() {
  const socket = net.createConnection({ host: getClientHost(), port: getPort() });
  socketRef = socket;
  socket.setEncoding("utf8");

  socket.on("connect", () => {
    connected = true;
    writeLog(`Conectado ao SRV como ${terminalId}.`);
    sendMessage(socket, { type: "hello", role: "TA", id: terminalId });
    notifyUi();

    if (!runAutomaticCalls(socket)) {
      if (!useUi) {
        startInteractiveMode(socket);
      }
    }
  });

  socket.on(
    "data",
    createJsonLineParser((message) => {
      if (message.type === "attendance.called") {
        stats = message.stats ?? stats;
        lastCall = {
          ticket: message.ticket,
          taId: message.taId,
          calledAt: message.calledAt
        };
        callHistory.unshift(lastCall);

        if (callHistory.length > 12) {
          callHistory.pop();
        }

        writeLog(`Atendimento recebido: ${ticketLabel(message.ticket)} no ${message.taId}.`);
        notifyUi();
        finishAutomaticCall(socket);
        return;
      }

      if (message.type === "attendance.empty") {
        stats = message.stats ?? stats;
        writeLog("Fila vazia no SRV.");
        notifyUi();
        finishAutomaticCall(socket);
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

function finishAutomaticCall(socket) {
  if (pendingAutomaticCalls <= 0) {
    return;
  }

  pendingAutomaticCalls -= 1;

  if (pendingAutomaticCalls === 0 && !useUi) {
    setTimeout(() => socket.end(), 250);
  }
}

if (useUi) {
  ui = startUiServer({
    moduleName: MODULE,
    title: "Terminal de Atendimento",
    subtitle: "Solicitacao da proxima senha para atendimento",
    defaultPort: 4102,
    getState: buildUiState,
    actions: {
      next() {
        const sent = requestNext(socketRef);
        return {
          message: sent ? "Solicitacao enviada ao servidor." : "Solicitacao nao enviada."
        };
      }
    },
    body: `
      <div class="grid">
        <section class="panel wide">
          <div class="panel-header">
            <h2>Senha em Atendimento</h2>
            <span class="tag dark" id="terminalId">TA-1</span>
          </div>
          <div class="panel-body">
            <div class="hero-ticket">
              <div>
                <p id="lastTicket" class="ticket-code">--</p>
                <p id="lastTicketMeta" class="ticket-meta">Aguardando chamada</p>
              </div>
            </div>
            <div class="actions">
              <button class="button dark" data-action="next">Chamar Proxima Senha</button>
            </div>
            <p id="message" class="message"></p>
          </div>
        </section>
        <section class="panel">
          <div class="panel-header"><h2>Fila no Servidor</h2></div>
          <div class="panel-body">
            <div class="stats">
              <div class="stat"><span>Normais</span><strong id="queuedNormal">0</strong></div>
              <div class="stat"><span>Prioritarias</span><strong id="queuedPriority">0</strong></div>
              <div class="stat"><span>Atendidas</span><strong id="called">0</strong></div>
              <div class="stat"><span>Geradas</span><strong id="totalGenerated">0</strong></div>
            </div>
          </div>
        </section>
        <section class="panel wide">
          <div class="panel-header"><h2>Historico do TA</h2></div>
          <div class="panel-body"><div id="calls" class="list"></div></div>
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
        setText("queuedNormal", state.stats.queuedNormal);
        setText("queuedPriority", state.stats.queuedPriority);
        setText("called", state.stats.called);
        setText("totalGenerated", state.stats.totalGenerated);
        renderLogs(state.logs || []);

        const lastCode = document.getElementById("lastTicket");
        if (state.lastCall && state.lastCall.ticket) {
          lastCode.textContent = state.lastCall.ticket.code;
          lastCode.classList.toggle("priority", state.lastCall.ticket.type === "P");
          setText("lastTicketMeta", formatType(state.lastCall.ticket.type) + " - " + state.lastCall.calledAt);
        } else {
          lastCode.textContent = "--";
          lastCode.classList.remove("priority");
          setText("lastTicketMeta", "Aguardando chamada");
        }

        document.getElementById("calls").innerHTML = renderRows(state.callHistory, function(call) {
          const priority = call.ticket.type === "P";
          const tagClass = priority ? "tag priority" : "tag";
          return '<div class="row"><strong>' + call.ticket.code + '</strong><div><strong>' + formatType(call.ticket.type) + '</strong><small>' + call.calledAt + '</small></div><span class="' + tagClass + '">' + call.taId + '</span></div>';
        });
      };
    `
  });
}

connect();
