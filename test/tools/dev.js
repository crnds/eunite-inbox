// Local demo: a throwaway mail server with sample mail. Nothing leaves this machine.
import { startApp, PASSWORD } from './greenmail.js';
import { startSampleMail } from './sample.js';

const { mail, ANN } = await startSampleMail();
const { url, app } = await startApp(mail, { port: Number(process.env.PORT ?? 8090), allowed: '*@team.test' });
console.log(`\neUnite Inbox demo: ${url}\nSign in as ${ANN} or bob@team.test, password ${PASSWORD}\n`);
process.once('SIGINT', async () => { await app.close(); mail.stop(); process.exit(0); });
process.once('SIGTERM', async () => { await app.close(); mail.stop(); process.exit(0); });
