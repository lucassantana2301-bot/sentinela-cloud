#!/usr/bin/env node
import { nodeHost } from './host.js';
import { EXIT, run } from './run.js';

const stop = new AbortController();
const outputClosed = new AbortController();

// Quem lia a saída fechou, como em "| head". Sem isto o Node sairia com 1, que aqui quer dizer "há achado".
// Sair na hora perderia um aviso a caminho do celular: marca a falha e deixa o comando terminar.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', () => {
    process.exitCode = EXIT.failure;
    outputClosed.abort();
  });
}

const code = await run(
  process.argv.slice(2),
  {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
  },
  { ...nodeHost(stop), outputClosed: outputClosed.signal },
);
if (!outputClosed.signal.aborted) process.exitCode = code;

// Uma consulta à nuvem em andamento seguraria o processo depois do Ctrl+C ou do prazo vencido.
if (stop.signal.aborted || outputClosed.signal.aborted || code === EXIT.failure) {
  process.stderr.write('', () => process.stdout.write('', () => process.exit()));
}
