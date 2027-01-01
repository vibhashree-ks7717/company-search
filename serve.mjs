import { createAppServer } from './server/http.js';

const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
createAppServer().listen(port, host, () => {
  console.log('Company search available at http://' + host + ':' + port);
  console.log('Backend health: http://' + host + ':' + port + '/api/health');
});

