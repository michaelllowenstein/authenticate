import type { FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import { config } from '../lib/config.js';

const PACKAGE_VERSION = process.env['PACKAGE_VERSION'] ?? '1.0.0';

function renderLanding(): string {
  return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Authenticate API</title>
        <style>
            :root { color-scheme: dark; }
            * { box-sizing: border-box; }
            body {
                margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
                background: #0b0f14; color: #e6edf3;
                font: 16px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
            }
            .card { max-width: 640px; padding: 48px; }
            h1 { font-size: 28px; margin: 0 0 8px; }
            p.lead { color: #9fb0bd; margin: 0 0 28px; }
            .pill { display:inline-block; font-size:12px; padding:3px 10px; border-radius:999px; background:#13303a; color:#5fd4ff; margin-left:10px; vertical-align:middle; }
            .links { display:grid; grid-template-columns: 1fr 1fr; gap:12px; margin-top: 8px; }
            a.btn {
                display:block; padding:14px 16px; border-radius:10px; text-decoration:none;
                background:#121820; border:1px solid #223042; color:#e6edf3; transition:border-color .15s,background .15s;
            }
            a.btn:hover { border-color:#5fd4ff; background:#16202b; }
            a.btn b { display:block; font-size:14px; }
            a.btn span { display:block; font-size:12px; color:#9fb0bd; margin-top:2px; }
            footer { margin-top:32px; font-size:12px; color:#5a6b78; }
            code { background:#121820; padding:2px 6px; border-radius:4px; }
        </style>
    </head>
    <body>
        <main class="card">
           <h1>Authenticate API <span class="pill">v${PACKAGE_VERSION}</span></h1>
              <p class="lead">A secure, flexible, and extensible authentication and authorization service with password + passkey (WebAuthn) + TOTP + Email-OTP method support.</p>
              <div class="links">
                <a class="btn" href="/docs">
                    <b>API Reference</b><span>Interactive Swagger UI</span>
                </a>
                <a class="btn" href="/docs/json"><b>OpenAPI Spec</b><span>Raw JSON schema</span></a>
                <a class="btn" href="/health"><b>Health</b><span>Liveness probe</span></a>
                <a class="btn" href="/ready"><b>Readiness</b><span>DB connectivity check</span></a>
              </div>
              <footer>Running in <code>${config.env}</code> &middot; responses use a standard <code>{ ok, data, meta }</code> envelope &middot; see <code>/docs</code> for full schemas.</footer>
        </main>
    </body>
    </html>
    `;
}

const landingRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/', { config: { rateLimit: false } }, async (_req, reply_) => {
    reply_.type('text/html; charset=utf-8').send(renderLanding());
  });
};

export default landingRoutes;
