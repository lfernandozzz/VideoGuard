# VideoGuard

Painel web para centrais de monitoramento: cadastro de NVRs que geram canais automaticamente, prévias HLS vindas do agente local, histórico de eventos e central em mosaico para as TVs.

## Como rodar

```bash
pnpm install
pnpm dev        # servidor Express + Vite em http://127.0.0.1:3000
```

O servidor de desenvolvimento é gerenciado pela plataforma Webdev (comando `pnpm dev`, porta 3000). Para produção:

```bash
pnpm build
pnpm start
```

## Estrutura

- `client/src/pages/Home.tsx`: painel completo (visão geral, canais, NVRs, locais, eventos, configurações) e central de TVs.
- `client/src/index.css`: tema escuro da sala de controle.
- `client/src/components/AgentStatus.tsx`: teste de conexão com o agente local em `http://127.0.0.1:8787`.
- `server/routers.ts`: API tRPC de câmeras, NVRs, locais e eventos.
- `server/db.ts` e `drizzle/schema.ts`: acesso ao MySQL gerenciado.
- `server/bootstrap.ts`: cria as tabelas na primeira inicialização.
- `agent/`: agente local em Node.js que converte RTSP em HLS para o navegador.

## Banco de dados

`DATABASE_URL` é injetada pela plataforma. O esquema é verificado a cada inicialização, então o painel funciona mesmo em um banco vazio. Para aplicar mudanças de esquema manualmente:

```bash
pnpm db:push
```

## Contexto da recuperação

Esta cópia foi reconstruída a partir dos arquivos recuperáveis da tarefa original "Cameras Gulherme" (projeto Webdev `wdp_e187afe7d2d5929a601eb4de`, inacessível nesta sessão). A página principal, o CSS, o componente de status do agente e a camada de dados vieram daquela tarefa; o scaffold do servidor Express/tRPC foi refeito neste projeto (`wdp_36267dd0847fb674f8a216f4`).
