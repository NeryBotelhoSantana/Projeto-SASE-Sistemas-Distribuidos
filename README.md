# SASE - Sistema de Atendimento por Senha Eletronica

Projeto pratico da disciplina de Sistemas Distribuidos. A solucao implementa quatro modulos distribuidos comunicando por sockets TCP:

- `SRV`: servidor central, registra senhas e controla a fila.
- `TS`: terminal de senhas, gera senhas normais (`N`) e prioritarias (`P`).
- `TA`: terminal de atendimento, solicita a proxima senha ao servidor.
- `TV`: terminal de visualizacao, recebe em tempo real a senha chamada pelo TA.

## Tecnologias

- Node.js
- Sockets TCP com o modulo nativo `net`
- Interface web em HTML, CSS e JavaScript servida por cada modulo
- Server-Sent Events (SSE) para atualizar as telas em tempo real
- Mensagens JSON delimitadas por quebra de linha
- Persistencia simples em arquivos JSON na pasta `data/`

## Como executar

Instale o Node.js 18 ou superior. Este projeto nao usa dependencias externas.

Para subir todos os modulos com interface web:

```bash
npm run start:ui
```

Depois abra as telas:

- SRV: http://127.0.0.1:4100
- TS: http://127.0.0.1:4101
- TA: http://127.0.0.1:4102
- TV: http://127.0.0.1:4103

Para iniciar com os dados limpos:

```bash
npm run start:ui:reset
```

Para executar manualmente, abra quatro terminais na pasta do projeto. Cada comando tambem sobe a interface web do respectivo modulo.

Terminal 1:

```bash
npm run start:srv
```

Terminal 2:

```bash
npm run start:tv
```

Terminal 3:

```bash
npm run start:ts
```

Na tela do `TS`, use os botoes para gerar uma senha normal ou prioritaria.

Terminal 4:

```bash
npm run start:ta
```

Na tela do `TA`, use o botao para chamar a proxima senha. A tela do `TV` exibira a mesma senha recebida pelo `TA`.

Tambem existe modo de terminal para testes:

```bash
node src/ts.js --ui false
node src/ta.js --ui false
node src/tv.js --ui false
```

## Execucao em maquinas diferentes

No computador do servidor:

```bash
npm run start:srv
```

Nos computadores dos terminais, informe o IP do servidor:

```bash
node src/ts.js --host 192.168.0.10
node src/ta.js --host 192.168.0.10
node src/tv.js --host 192.168.0.10
```

Tambem e possivel alterar a porta:

```bash
node src/srv.js --porta 5000
node src/ts.js --host 192.168.0.10 --porta 5000
```

A interface de cada modulo fica no proprio computador onde o modulo foi iniciado.

## Regra de prioridade

O servidor da precedencia as senhas prioritarias quando a prioridade esta liberada. Depois que uma senha prioritaria e chamada, o sistema tenta chamar duas senhas normais antes de chamar outra prioritaria. Se nao houver senha normal aguardando, a fila continua andando com as senhas disponiveis.

Exemplo com as senhas `N1, P1, N2, N3, P2`:

```text
P1 -> N1 -> N2 -> P2 -> N3
```

Exemplo com as senhas `P1, P2, N1, N2, N3`:

```text
P1 -> N1 -> N2 -> P2 -> N3
```

## Persistencia e limpeza

O estado fica em `data/server-state.json` e os contadores do TS ficam em `data/ts-state.json`.

Para limpar os dados:

```bash
npm run reset
```
