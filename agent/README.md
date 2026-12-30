# VideoGuard Agent

Agente local para conectar o VideoGuard às câmeras na rede privada. Ele testa RTSP com `ffprobe`, descobre a URL RTSP de dispositivos ONVIF e converte o vídeo para HLS com FFmpeg para reprodução em navegador.

## Requisitos

- Node.js 18 ou superior
- FFmpeg instalado e disponível no `PATH` (`ffmpeg` e `ffprobe`)
- A máquina do agente na mesma rede das câmeras

No Ubuntu/Debian:

```bash
sudo apt update && sudo apt install -y ffmpeg
```

No Windows, instale o FFmpeg e adicione a pasta `bin` ao `PATH`.

## Instalação

```bash
cd agent
npm install
npm start
```

O agente escuta por padrão em `http://127.0.0.1:8787`. Para aceitar conexões de outros computadores da rede, use `AGENT_HOST=0.0.0.0`.

## Desempenho de vídeo

Por padrão, `AGENT_VIDEO_MODE=auto`: o agente detecta o codec e envia H.264 por HLS sem recodificar. Para HEVC/H.265 e outros codecs, ele converte para H.264; primeiro testa o codificador AMD AMF `h264_amf` e o usa se estiver disponível e inicializar corretamente. No Windows, também tenta decodificar esses streams pela GPU com D3D11VA. No perfil principal, quando AMF está ativo e não há filtros de escala, usa frames D3D11 diretamente entre decodificador e codificador; no secundário, escala/FPS ainda passam pelo filtro de vídeo do FFmpeg. Caso AMF não inicialize, recorre automaticamente a `libx264` por software. As verificações de disponibilidade são feitas uma vez por execução do agente.

O seletor do codificador é `AGENT_VIDEO_ENCODER=auto` (padrão), `amf` (tenta AMD AMF, com fallback para software) ou `software` (força `libx264`). O seletor do decodificador é `AGENT_VIDEO_DECODER=auto` (padrão; tenta `d3d11va` no Windows), `d3d11va` (solicita D3D11VA) ou `software` (força a decodificação pela CPU). Em Windows, instale uma versão do FFmpeg que inclua `h264_amf` e `d3d11va`, mantenha os drivers AMD atualizados e confirme com `ffmpeg -hide_banner -encoders | findstr h264_amf` e `ffmpeg -hide_banner -hwaccels | findstr d3d11va`. A lista de opções confirma suporte compilado no FFmpeg, não a disponibilidade real do dispositivo; valide a aceleração no próprio PC com a RX 5700. Se o stream não iniciar com D3D11VA, defina `AGENT_VIDEO_DECODER=software` e reinicie.

No perfil secundário, a conversão limita a saída a até 640×360, 10 FPS e 512 kbps; o perfil principal mantém a resolução original. Em modo `auto`, o agente começa copiando H.264, mas muda somente aquela câmera/perfil para transcodificação se detectar três avisos de DTS fora de ordem, como `Non-monotonic DTS`. O agente gera PTS de entrada para reduzir problemas de timestamp e reinicia um stream após 30 segundos sem atualização da playlist (`AGENT_STREAM_STALE_MS`, mínimo de 15.000 ms). Após falhas, continua tentando reconectar com intervalos crescentes até 30 segundos, com pequena variação aleatória para evitar que muitos streams reiniciem juntos; o contador volta ao início após um minuto estável. Para suavizar a abertura do mosaico, limita a oito as inicializações simultâneas (probe RTSP e lançamento do FFmpeg), sem limitar o número de streams ativos; ajuste com `AGENT_START_CONCURRENCY` (1 a 16, padrão 8). Para forçar o modo de vídeo, defina `AGENT_VIDEO_MODE=copy` (sem recodificação; somente para codecs compatíveis) ou `AGENT_VIDEO_MODE=transcode` (converte mesmo H.264). Para câmeras HEVC, mantenha `AGENT_VIDEO_MODE=auto`; não use `copy`, pois HLS pode não reproduzir corretamente esses streams. Reinicie o agente depois de alterar variáveis.

## Testar o agente

```bash
curl http://127.0.0.1:8787/api/health
```

Teste RTSP:

```bash
curl -X POST http://127.0.0.1:8787/api/cameras/test \
  -H 'content-type: application/json' \
  -d '{"protocol":"RTSP","url":"rtsp://admin:SENHA@192.168.1.50:554/cam/realmonitor?channel=1&subtype=1"}'
```

Teste ONVIF. O campo `url` deve apontar para o serviço ONVIF, geralmente algo como `http://192.168.1.50:80/onvif/device_service`:

```bash
curl -X POST http://127.0.0.1:8787/api/cameras/test \
  -H 'content-type: application/json' \
  -d '{"protocol":"ONVIF","url":"http://192.168.1.50:80/onvif/device_service","username":"admin","password":"SENHA"}'
```

Cadastre uma câmera no agente:

```bash
curl -X POST http://127.0.0.1:8787/api/cameras \
  -H 'content-type: application/json' \
  -d '{"id":"entrada-1","name":"Entrada principal","protocol":"RTSP","url":"rtsp://admin:SENHA@192.168.1.50:554/cam/realmonitor?channel=1&subtype=1"}'
```

Depois, abra a playlist no navegador ou em um player compatível:

```text
http://127.0.0.1:8787/api/streams/entrada-1/index.m3u8
```

O agente mantém as credenciais apenas no arquivo local `data/cameras.json`. Não publique esse arquivo nem o exponha na internet. Para uma instalação de produção, use HTTPS ou mantenha o acesso restrito à rede local/VPN.
