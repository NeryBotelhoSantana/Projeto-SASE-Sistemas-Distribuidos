const net = require("net");
const { getClientHost, getPort, getTerminalId } = require("./config");
const { createJsonLineParser, log, ticketLabel } = require("./protocol");
const { sendMessage } = require("./protocol");
const { startUiServer, wantsUi } = require("./ui");

const MODULE = "TV";
const terminalId = getTerminalId("TV-1");
const useUi = wantsUi();
let connected = false;
let stats = {
  queuedNormal: 0,
  queuedPriority: 0,
  called: 0,
  totalGenerated: 0
};
let lastDisplay = null;
let ui = null;
const displayHistory = [];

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
    lastDisplay,
    displayHistory,
    logs: ui ? ui.hub.getLogs() : []
  };
}

function connect() {
  const socket = net.createConnection({ host: getClientHost(), port: getPort() });
  socket.setEncoding("utf8");

  socket.on("connect", () => {
    connected = true;
    writeLog(`Conectado ao SRV como ${terminalId}.`);
    sendMessage(socket, { type: "hello", role: "TV", id: terminalId });
    notifyUi();
  });

  socket.on(
    "data",
    createJsonLineParser((message) => {
      if (message.type === "display.update") {
        stats = message.stats ?? stats;
        lastDisplay = {
          ticket: message.ticket,
          taId: message.taId,
          calledAt: message.calledAt
        };
        displayHistory.unshift(lastDisplay);

        if (displayHistory.length > 12) {
          displayHistory.pop();
        }

        writeLog(`Chamada exibida: ${ticketLabel(message.ticket)} -> ${message.taId}.`);
        notifyUi();
        return;
      }

      if (message.type === "display.history") {
        stats = message.stats ?? stats;
        displayHistory.splice(0, displayHistory.length);

        for (const call of message.calls) {
          displayHistory.unshift({
            ticket: {
              code: call.ticketCode,
              type: call.ticketType
            },
            taId: call.taId,
            calledAt: call.calledAt
          });
        }

        lastDisplay = displayHistory[0] ?? null;
        writeLog(`Historico recebido com ${message.calls.length} chamada(s).`);
        notifyUi();
        return;
      }

      if (message.type === "server.stats") {
        stats = message.stats ?? stats;
        writeLog(`Fila atual: N=${message.stats.queuedNormal}, P=${message.stats.queuedPriority}, atendidas=${message.stats.called}.`);
        notifyUi();
        return;
      }

      if (message.type === "hello.ack") {
        stats = message.stats ?? stats;
        writeLog("SRV confirmou conexao. Aguardando chamadas.");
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

if (useUi) {
  ui = startUiServer({
    moduleName: MODULE,
    title: "Terminal de Visualizacao",
    subtitle: "Exibicao em tempo real das senhas chamadas",
    defaultPort: 4103,
    getState: buildUiState,
    body: `
      <div class="grid">
        <section class="panel full">
          <div class="panel-header">
            <h2>Senha Chamada</h2>
            <span class="tag dark" id="terminalId">TV-1</span>
          </div>
          <div class="panel-body">
            <div class="display-board">
              <div>
                <p id="lastTicket" class="ticket-code">--</p>
                <p id="lastTicketMeta" class="ticket-meta">Aguardando atendimento</p>
              </div>
            </div>
          </div>
        </section>
        <section class="panel wide">
          <div class="panel-header"><h2>Ultimas Chamadas</h2></div>
          <div class="panel-body"><div id="displays" class="list"></div></div>
        </section>
        <section class="panel">
          <div class="panel-header"><h2>Fila</h2></div>
          <div class="panel-body">
            <div class="stats">
              <div class="stat"><span>Normais</span><strong id="queuedNormal">0</strong></div>
              <div class="stat"><span>Prioritarias</span><strong id="queuedPriority">0</strong></div>
              <div class="stat"><span>Atendidas</span><strong id="called">0</strong></div>
              <div class="stat"><span>Geradas</span><strong id="totalGenerated">0</strong></div>
            </div>
          </div>
        </section>
        <section class="panel full">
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
        if (state.lastDisplay && state.lastDisplay.ticket) {
          lastCode.textContent = state.lastDisplay.ticket.code;
          setText("lastTicketMeta", state.lastDisplay.taId + " - " + formatType(state.lastDisplay.ticket.type));
        } else {
          lastCode.textContent = "--";
          setText("lastTicketMeta", "Aguardando atendimento");
        }

        document.getElementById("displays").innerHTML = renderRows(state.displayHistory, function(item) {
          const priority = item.ticket.type === "P";
          const tagClass = priority ? "tag priority" : "tag";
          return '<div class="row"><strong>' + item.ticket.code + '</strong><div><strong>' + item.taId + '</strong><small>' + item.calledAt + '</small></div><span class="' + tagClass + '">' + formatType(item.ticket.type) + '</span></div>';
        });
      };
    `
  });
}

connect();
