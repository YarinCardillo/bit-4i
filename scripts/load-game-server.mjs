import { once } from 'node:events';
import { mock } from 'node:test';

mock.timers.enable({ apis: ['Date'], now: Number(process.argv[2]) });
const { server } = await import('../server/server.js');
if (!server.listening) await once(server, 'listening');

process.once('disconnect', () => {
  server.close();
  server.closeAllConnections();
});
process.on('message', ({ at }) => {
  if (at !== undefined) mock.timers.setTime(at);
  process.send({ cpu: process.cpuUsage(), rss: process.memoryUsage.rss(), peakRssKiB: process.resourceUsage().maxRSS });
});
process.send({ port: server.address().port });
