import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { verifyTrackingToken } from '@mailforge/email-engine';
import { handleTrackingEvent } from './handlers/tracking.handler';
import { handleUnsubscribe } from './handlers/unsubscribe.handler';
import { EDGE_ENV } from './runtime';

async function routeRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = req.url ?? '/';

  if (url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', service: 'mailforge-tracking-edge' }));
    return;
  }

  const match = url.match(/^\/t\/(o|c|hp|u)\/([^?]+)/);
  if (!match) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  const [, kind, token] = match;
  const payload = verifyTrackingToken(token, EDGE_ENV.signingSecret);
  if (!payload) {
    res.writeHead(400);
    res.end('Invalid tracking token');
    return;
  }

  if (kind === 'u') {
    await handleUnsubscribe(payload, req, res);
    return;
  }

  await handleTrackingEvent(kind as 'o' | 'c' | 'hp', payload, req, res);
}

const server = createServer((req, res) => {
  routeRequest(req, res).catch((err) => {
    console.error('Tracking edge error:', err);
    if (!res.headersSent) {
      res.writeHead(500);
      res.end('Internal error');
    }
  });
});

server.listen(EDGE_ENV.port, () => {
  console.log(`MailForge Tracking Edge listening on http://localhost:${EDGE_ENV.port}`);
});
