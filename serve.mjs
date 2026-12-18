// Local preview, bound only to this computer.
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const root = fileURLToPath(new URL('./dist/', import.meta.url));
const types = {'.html':'text/html;charset=UTF-8','.css':'text/css','.js':'text/javascript','.ttf':'font/ttf','.svg':'image/svg+xml','.jpg':'image/jpeg','.wav':'audio/wav'};
const server = http.createServer(async (req,res) => {
 try {
  const p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const target = resolve(root,p==='/' ? 'index.html' : p.slice(1));
  const mime=types[extname(target)];
  if(!target.startsWith(resolve(root)+sep)||!mime) throw Error();
  const bytes=await readFile(target);
  res.writeHead(200,{'content-type':mime,'cache-control':'no-store'});
  res.end(bytes);
 } catch {res.writeHead(404);res.end();}
});
server.listen(4039,'127.0.0.1',()=>console.log('http://127.0.0.1:4039/'));

