const net = require("net");
const { getBindHost, getPort } = require("./config");
const { createJsonLineParser, isValidTicketType, log, now, sendMessage, ticketLabel } = require("./protocol");
const { readJson, serverStatePath, writeJson } = require("./storage");
const { startUiServer, wantsUi } = require("./ui");

const MODULE = "SRV";
const PRIORITY_NORMAL_INTERVAL = 2;

const state = readJson(serverStatePath, {
  tickets: [],
  calls: [],
  meta: {
    normalSentSincePriority: PRIORITY_NORMAL_INTERVAL
  }
});

if (!state.meta) {
  state.meta = { normalSentSincePriority: PRIORITY_NORMAL_INTERVAL };
}

if (typeof state.meta.normalSentSincePriority !== "number") {
  state.meta.normalSentSincePriority = PRIORITY_NORMAL_INTERVAL;
}

const clients = new Map();
const tvClients = new Set();
let ui = null;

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

function saveState() {
  writeJson(serverStatePath, state);
}

function countQueued(type) {
  return state.tickets.filter((ticket) => ticket.status === "queued" && ticket.type === type).length;
}

function buildStats() {
  return {
    queuedNormal: countQueued("N"),
    queuedPriority: countQueued("P"),
    called: state.calls.length,
    totalGenerated: state.tickets.length
  };
}

function buildUiState() {
  return {
    connected: true,
    stats: buildStats(),
    clients: Array.from(clients.values()),
    recentTickets: state.tickets.slice(-12).reverse(),
    recentCalls: state.calls.slice(-10).reverse(),
    logs: ui ? ui.hub.getLogs() : []
  };
}

function findQueued(type) {
  return state.tickets.find((ticket) => ticket.status === "queued" && ticket.type === type);
}

function updatePriorityInterval(ticket) {
  if (ticket.type === "P") {
    state.meta.normalSentSincePriority = 0;
    return;
  }

  state.meta.normalSentSincePriority = Math.min(
    PRIORITY_NORMAL_INTERVAL,
    state.meta.normalSentSincePriority + 1
  );
}

function chooseNextTicket() {
  const normalTicket = findQueued("N");
  const priorityTicket = findQueued("P");
  let selectedTicket = null;

  if (!normalTicket && !priorityTicket) {
    return null;
  }

  if (!normalTicket) {
    selectedTicket = priorityTicket;
  } else if (!priorityTicket) {
    selectedTicket = normalTicket;
  } else if (state.meta.normalSentSincePriority < PRIORITY_NORMAL_INTERVAL) {
    selectedTicket = normalTicket;
  } else {
    selectedTicket = priorityTicket;
  }

  updatePriorityInterval(selectedTicket);
  return selectedTicket;
}

function broadcastToTvs(message) {
  for (const tvSocket of tvClients) {
    sendMessage(tvSocket, message);
  }
}

function broadcastToClients(message) {
  for (const socket of clients.keys()) {
    sendMessage(socket, message);
  }
}

function sendStats() {
  broadcastToClients({
    type: "server.stats",
    stats: buildStats(),
    generatedAt: now()
  });
  notifyUi();
}

function registerTicket(socket, message) {
  const client = clients.get(socket);
  const ticket = message.ticket;

  if (!client || client.role !== "TS") {
    sendMessage(socket, { type: "error", message: "Somente o TS pode registrar senhas." });
    return;
  }

  if (!ticket || !isValidTicketType(ticket.type) || typeof ticket.code !== "string") {
    sendMessage(socket, { type: "error", message: "Senha invalida." });
    return;
  }

  const exists = state.tickets.some((storedTicket) => storedTicket.code === ticket.code);
  if (exists) {
    sendMessage(socket, { type: "ticket.rejected", ticket, reason: "Senha duplicada." });
    writeLog(`SEA duplicada rejeitada: ${ticket.code}.`);
    return;
  }

  const receivedAt = now();
  const storedTicket = {
    code: ticket.code,
    type: ticket.type,
    source: client.id,
    createdAt: ticket.createdAt ?? receivedAt,
    receivedAt,
    status: "queued"
  };

  state.tickets.push(storedTicket);
  saveState();

  writeLog(`Recebeu ${ticketLabel(storedTicket)} do ${client.id} em ${receivedAt}.`);
  sendMessage(socket, { type: "ticket.created", ticket: storedTicket, stats: buildStats() });
  sendStats();
}

function requestNextTicket(socket) {
  const client = clients.get(socket);

  if (!client || client.role !== "TA") {
    sendMessage(socket, { type: "error", message: "Somente o TA pode solicitar atendimento." });
    return;
  }

  const ticket = chooseNextTicket();
  if (!ticket) {
    writeLog(`${client.id} solicitou uma SEA, mas a fila esta vazia.`);
    sendMessage(socket, { type: "attendance.empty", stats: buildStats(), generatedAt: now() });
    notifyUi();
    return;
  }

  const calledAt = now();
  ticket.status = "called";
  ticket.taId = client.id;
  ticket.calledAt = calledAt;

  const call = {
    ticketCode: ticket.code,
    ticketType: ticket.type,
    taId: client.id,
    calledAt
  };

  state.calls.push(call);
  saveState();

  const payload = {
    type: "attendance.called",
    ticket,
    taId: client.id,
    calledAt,
    stats: buildStats()
  };

  sendMessage(socket, payload);
  broadcastToTvs({
    type: "display.update",
    ticket,
    taId: client.id,
    calledAt,
    stats: buildStats()
  });
  sendStats();

  writeLog(`Enviou ${ticketLabel(ticket)} para ${client.id} e ${tvClients.size} TV(s) em ${calledAt}.`);
  notifyUi();
}

function handleHello(socket, message) {
  const role = String(message.role ?? "").toUpperCase();
  const id = String(message.id ?? `${role}-${socket.remotePort}`);

  if (!["TS", "TA", "TV"].includes(role)) {
    sendMessage(socket, { type: "error", message: "Modulo desconhecido." });
    socket.end();
    return;
  }

  clients.set(socket, { role, id });

  if (role === "TV") {
    tvClients.add(socket);
    sendMessage(socket, {
      type: "display.history",
      calls: state.calls.slice(-10),
      stats: buildStats(),
      generatedAt: now()
    });
  }

  writeLog(`${id} conectado como ${role}.`);
  sendMessage(socket, {
    type: "hello.ack",
    id,
    role,
    stats: buildStats(),
    generatedAt: now()
  });
  notifyUi();
}

function handleMessage(socket, message) {
  switch (message.type) {
    case "hello":
      handleHello(socket, message);
      break;
    case "ticket.create":
      registerTicket(socket, message);
      break;
    case "attendance.next":
      requestNextTicket(socket);
      break;
    default:
      sendMessage(socket, { type: "error", message: `Mensagem desconhecida: ${message.type}` });
  }
}

const server = net.createServer((socket) => {
  socket.setEncoding("utf8");

  socket.on(
    "data",
    createJsonLineParser(
      (message) => handleMessage(socket, message),
      (error) => sendMessage(socket, { type: "error", message: `JSON invalido: ${error.message}` })
    )
  );

  socket.on("close", () => {
    const client = clients.get(socket);

    if (client) {
      writeLog(`${client.id} desconectado.`);
    }

    tvClients.delete(socket);
    clients.delete(socket);
    notifyUi();
  });

  socket.on("error", (error) => {
    writeLog(`Erro no socket: ${error.message}`);
  });
});

const port = getPort();
const host = getBindHost();

if (wantsUi()) {
  ui = startUiServer({
    moduleName: MODULE,
    title: "Painel do Servidor",
    subtitle: "Controle central das filas e conexoes do SASE",
    defaultPort: 4100,
    getState: buildUiState,
    body: `
      <div class="grid">
        <section class="panel wide">
          <div class="panel-header">
            <h2>Resumo da Fila</h2>
            <span class="tag dark">TCP :4000</span>
          </div>
          <div class="panel-body">
            <div class="stats">
              <div class="stat"><span>Normais aguardando</span><strong id="queuedNormal">0</strong></div>
              <div class="stat"><span>Prioritarias aguardando</span><strong id="queuedPriority">0</strong></div>
              <div class="stat"><span>Senhas geradas</span><strong id="totalGenerated">0</strong></div>
              <div class="stat"><span>Atendimentos</span><strong id="called">0</strong></div>
            </div>
          </div>
        </section>
        <section class="panel">
          <div class="panel-header"><h2>Modulos Conectados</h2></div>
          <div class="panel-body"><div id="clients" class="list"></div></div>
        </section>
        <section class="panel wide">
          <div class="panel-header"><h2>Senhas Registradas</h2></div>
          <div class="panel-body"><div id="tickets" class="list"></div></div>
        </section>
        <section class="panel">
          <div class="panel-header"><h2>Chamadas</h2></div>
          <div class="panel-body"><div id="calls" class="list"></div></div>
        </section>
        <section class="panel full">
          <div class="panel-header"><h2>Eventos do Servidor</h2></div>
          <div class="panel-body"><div id="logs" class="log-list"></div></div>
        </section>
      </div>
    `,
    clientScript: `
      window.renderState = function(state) {
        setConnection(Boolean(state.connected), "Servidor ativo");
        setText("queuedNormal", state.stats.queuedNormal);
        setText("queuedPriority", state.stats.queuedPriority);
        setText("totalGenerated", state.stats.totalGenerated);
        setText("called", state.stats.called);
        renderLogs(state.logs || []);

        document.getElementById("clients").innerHTML = renderRows(state.clients, function(client) {
          return '<div class="row"><strong>' + client.role + '</strong><div><strong>' + client.id + '</strong><small>Modulo conectado por socket TCP</small></div><span class="tag dark">online</span></div>';
        });

        document.getElementById("tickets").innerHTML = renderRows(state.recentTickets, function(ticket) {
          const priority = ticket.type === "P";
          const tagClass = priority ? "tag priority" : "tag";
          return '<div class="row"><strong>' + ticket.code + '</strong><div><strong>' + formatType(ticket.type) + '</strong><small>Recebida em ' + ticket.receivedAt + '</small></div><span class="' + tagClass + '">' + ticket.status + '</span></div>';
        });

        document.getElementById("calls").innerHTML = renderRows(state.recentCalls, function(call) {
          const priority = call.ticketType === "P";
          const tagClass = priority ? "tag priority" : "tag";
          return '<div class="row"><strong>' + call.ticketCode + '</strong><div><strong>' + call.taId + '</strong><small>' + call.calledAt + '</small></div><span class="' + tagClass + '">' + formatType(call.ticketType) + '</span></div>';
        });
      };
    `
  });
}

server.listen(port, host, () => {
  writeLog(`Servidor escutando em ${host}:${port}.`);
  writeLog(`Estado carregado: ${state.tickets.length} senha(s), ${state.calls.length} atendimento(s).`);
});
