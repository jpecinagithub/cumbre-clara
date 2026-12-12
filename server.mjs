import { crearServidor } from './lib/server.js';

const puerto = Number(process.env.PORT || 3920);
const host = process.env.HOST || '127.0.0.1';
crearServidor().listen(puerto, host, () => {
  console.log(`Cumbre Clara escuchando en http://${host}:${puerto}`);
});
