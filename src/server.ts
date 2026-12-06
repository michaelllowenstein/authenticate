// src/server.ts — Process entry point.
import { buildApp } from './app.js';
import { config } from './lib/config.js';
import { runMigrations } from './db/migrations.js';

async function start(): Promise<void> {
  if (config.env !== 'test') {
    try {
      await runMigrations();
    } catch (err) {
      console.warn(
        `[startup] DB migration skipped: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  const app = await buildApp();
  try {
    const address = await app.listen({ port: config.port, host: config.host });
    app.log.info(`listening at ${address}`);
    app.log.info(`env: ${config.env}`);
  } catch (err) {
    app.log.error(err, 'failed to start');
    process.exit(1);
  }
}
process.on('SIGTERM', async () => {
  const app = await buildApp();
  await app.close();
  process.exit(0);
});
start();
