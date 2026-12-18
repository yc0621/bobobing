// Compile a self-contained HTML for playing without hosting or internet.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { Script } from 'node:vm';
const dir = new URL('./dist/',import.meta.url);
const read = path => readFileSync(new URL(path,dir),'utf8');
const data = (path,mime) => 'data:'+mime+';base64,'+readFileSync(new URL(path,dir)).toString('base64');
const soundTable = Object.fromEntries(readdirSync(new URL('sounds/',dir))
  .filter(f=>f.endsWith('.wav')).map(f=>[f,data('sounds/'+f,'audio/wav')]));
const moduleBody = name => read(name+'.js')
  .replace(/^import .*?;\s*/gm,'').replace(/^export /gm,'');
const source = [
  '"use strict";',
  'globalThis.__BOBO_SOUNDS__ = '+JSON.stringify(soundTable)+';',
  'const {ACTIONS,createMatch,getLegalActions,resolveRound}=(()=>{',moduleBody('engine'),
  'return {ACTIONS,createMatch,getLegalActions,resolveRound};})();',
  'const chooseAIAction=(()=>{',moduleBody('ai'),'return chooseAIAction;})();',
  'const chooseAdvancedAction=(()=>{',moduleBody('weights'),moduleBody('predictor'),
  moduleBody('features'),moduleBody('advanced'),
  'return chooseAdvancedAction;})();',
  'const sound=(()=>{',moduleBody('audio'),'return sound;})();',
  moduleBody('app')
].join('\n').replaceAll('bing.svg',data('bing.svg','image/svg+xml'));
new Script(source);
const css = ['style.css','game.css','dialog.css'].map(read).join('\n')
  .replaceAll('classroom.jpg',data('classroom.jpg','image/jpeg'))
  .replaceAll('play.ttf',data('play.ttf','font/ttf'));
const html = read('index.html')
  .replace(/<link rel="(?:preload|stylesheet)"[^>]*>/g,'')
  .replaceAll('bing.svg',data('bing.svg','image/svg+xml'))
  .replace('</head>',()=>'<style>'+css+'</style>\n<!--\n'+read('OFL.txt')+'\n-->\n</head>')
  .replace('<script type="module" src="app.js"></script>',()=>'<script>'+source+'</script>');
writeFileSync(new URL('../波波饼-离线版.html',import.meta.url),html);
