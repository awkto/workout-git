/* Drives phone.html in a real browser against the fake GitHub. Needs puppeteer-core and Chrome, so it is not part of npm test. */
const http=require('http'),fs=require('fs'),path=require('path'),R=path.join(__dirname,'../../'),fake=require(R+'test/fake-github.js'),bt={launch:()=>require('puppeteer-core').launch({executablePath:process.env.CHROME})};
setTimeout(()=>{console.log('WATCHDOG');process.exit(3)},80000);let gh=fake({empty:true});
const T={html:'text/html',webp:'image/webp',js:'text/javascript',css:'text/css',json:'application/json',svg:'image/svg+xml',png:'image/png',ttf:'font/ttf'};
http.createServer((q,r)=>{const u=q.url;if(u.startsWith('/gh/')){let b='';q.on('data',d=>b+=d);q.on('end',async()=>{try{const x=await gh.fetch('https://api.github.com'+u.slice(3),{method:q.method,body:b||undefined});r.writeHead(x.status,{'content-type':'application/json'});r.end(await x.text())}catch{r.destroy()}});return}
 const f=path.join(R,'docs',decodeURIComponent(u.split('?')[0]));if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){r.writeHead(404);return r.end()}r.writeHead(200,{'content-type':T[f.split('.').pop()]||'text/plain'});r.end(fs.readFileSync(f))}).listen(5990);
(async()=>{const b=await bt.launch(),errs=[];const w=ms=>new Promise(r=>setTimeout(r,ms));let f=0;const ok=(n,c,x)=>{if(!c)f++;console.log(c?'ok  ':'FAIL',n,c?'':JSON.stringify(x)?.slice(0,900))};
const open=async(ctx,url,ua)=>{const p=await ctx.newPage();p.on('pageerror',e=>errs.push(e.message));p.on('console',m=>m.type()=='error'&&!/40[49]|422|ERR_/.test(m.text())&&errs.push(m.text()));if(ua)await p.setUserAgent(ua);
 await p.evaluateOnNewDocument(()=>{const F=window.fetch.bind(window);window.fetch=(u,o)=>F(String(u).replace('https://api.github.com','/gh'),o)});await p.setViewport({width:390,height:800,deviceScaleFactor:1,isMobile:true,hasTouch:true});await p.emulateMediaFeatures([{name:'prefers-color-scheme',value:'dark'}]);await p.goto('http://127.0.0.1:5990/'+url);await w(900);return p};
const mk=p=>({text:()=>p.evaluate(()=>document.querySelector('#app').innerText),c:(a,v)=>p.evaluate((a,v)=>{const e=[...document.querySelectorAll(`#app [data-a="${a}"]`)].find(e=>v===undefined||e.dataset.v===v);if(!e)throw Error('no '+a+' '+v);e.click()},a,v),g:(fn,...a)=>p.evaluate(fn,...a)});
const J=n=>JSON.parse(gh.read(`data/${n}.json`)||'[]');
const p=await open(b,'phone.html'),{text,c,g}=mk(p);let t=await text();ok('welcome screen',/Welcome/.test(t)&&/Try it first/.test(t),t);await p.screenshot({path:'1.png'});
await p.type('#serepo','sam/workout-data');await c('connect');await w(300);ok('asks for the token',/Paste the token/.test(await text()),await text());await p.type('#setok','tok');await c('connect');await w(1500);
t=await text();ok('connected: starter plan',/Full Body A/.test(t)&&/Start gym day/.test(t),t);await p.screenshot({path:'2.png'});
await c('startday');await w(200);t=await text();ok('gym day running',/Leg Press/.test(t),t);
const start=await g(()=>[...document.querySelectorAll('#app [data-a]')].map(e=>e.dataset.a+'|'+e.dataset.v).join(' '));if(/startw/.test(start))await c('startw');await w(200);await c('go','0');await w(200);await c('step','cur|kg|1');await c('log');await w(5500);
ok('live file while training',/## Now: Leg Press/.test(gh.live()?.text||'')&&/Set 1: /.test(gh.live().text),gh.live());await p.screenshot({path:'3.png'});
// the screen was locked during a rest: the page sleeps, or iOS closes it; both catch up
const work=()=>g(()=>Math.round((Date.now()-(__t.D.active.work?.from||0))/1000));
await g(()=>{__t.D.active.rest.end-=5*6e4});await w(700);t=await text();ok('woken: rest ended a while ago',/Rest ended \d:\d\d ago/.test(t)&&/Start set now/.test(t),t);const s1=await work();ok('set counts from the real end of the rest',s1>150&&s1<300,s1);await p.screenshot({path:'6.png'});
await c('late');await w(300);ok('start set now',(await work())<3&&!/Rest ended/.test(await text()),await work());
await c('log');await w(300);// closed while resting, opened again 5 minutes later
await p.goto('about:blank');await p.goto('http://127.0.0.1:5990/icon.svg');const moved=await g(()=>{let n=0;for(const k of Object.keys(localStorage)){const v=localStorage[k];try{const o=JSON.parse(v);if(o?.D?.active?.rest){o.D.active.rest.end-=3e5;localStorage[k]=JSON.stringify(o);n++}}catch{}}return n});
await p.goto('http://127.0.0.1:5990/phone.html');await w(1200);t=await text();ok('closed by the phone: caught up after opening',moved==1&&/Rest ended \d:\d\d ago/.test(t)&&(await work())>150,[moved,t]);await c('go','0');await w(200);
await g(()=>{__t.D.active.rest=null});await c('log');await w(200);
await g(()=>{__t.D.day.start-=36e5});if(await g(()=>!!document.querySelector('#app [data-a=tolist]')))await c('tolist');await w(100);await c('sheet','daymenu');await w(80);await c('sheet','endday');await w(100);await c('endday');await g(()=>__t.sync());await w(1200);
const e=J('entries');ok('finished session on GitHub',e.length==1&&e[0].exercise=='Leg Press'&&e[0].reps.length==3&&e[0].app&&J('sessions').length==1,[e,J('sessions')]);
ok('readable files',/Leg Press/.test(gh.read('data/feed.md')||'')&&!!gh.read('data/INDEX.md'));await w(4500);ok('live says it is over',/no session running/.test(gh.live().text),gh.live());ok('up to date',(await g(()=>__t.pend()))==0&&!(await g(()=>__t.SY.err)),await g(()=>__t.SY.err));
ok('stats today',/Session Stats from Today/.test(await text()),await text());
await c('tab','hist');await w(80);await c('hseg','list');await w(80);await c('hseg','diary');await w(80);await c('sheet','diary');await w(100);await p.type('#dytext','Felt good #firstday');await c('close');await w(100);await g(()=>__t.sync());await w(900);ok('diary on GitHub',J('diary')[0]?.text=='Felt good #firstday',J('diary'));
gh.edit('data/entries.json',JSON.stringify(J('entries').map(x=>({...x,note:'fixed by AI'}))));await g(()=>__t.sync());await w(900);ok('assistant edit arrives',await g(()=>__t.D.hist.length==1&&!JSON.stringify(__t.D.hist).includes('"ro":1')&&__t.D.hist[0].items[0].note=='fixed by AI'),await g(()=>__t.D.hist));
await p.reload();await w(1200);ok('still there after a restart',await g(()=>__t.D.hist.length==1&&__t.D.diary.length==1)&&!/Welcome/.test(await text()));
await c('sheet','settings');await w(80);await c('sheet','server');await w(100);await p.screenshot({path:'4.png'});const link=await g(()=>Store.setupLink());
// iPhone: Safari shows what to do; the home screen app takes the pasted link
const cx=await b.createBrowserContext(),i=await open(cx,'phone.html#'+link.split('#')[1],'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 Version/18.4 Mobile/15E148 Safari/604.1'),q=mk(i);
ok('iPhone: add to home screen first',/Add to Home Screen/.test(await q.text())&&/Welcome/.test(await q.text()));await i.screenshot({path:'5.png'});
await i.type('#serepo',link);await q.c('connect');await w(1500);t=await q.text();ok('iPhone: pasted link connects and has the history',/Full Body A/.test(t)&&(await q.g(()=>__t.D.hist.length))==1,t);
// full web page on the same address sees the same data
const d=await open(b,'index.html');ok('web page has the same data',await d.evaluate(()=>S.entries.length==1));
const cy=await b.createBrowserContext(),l=await open(cy,'phone.html'),m=mk(l);await m.c('trylocal');await w(700);ok('try without GitHub',/Full Body A/.test(await m.text()),await m.text());
ok('no page errors',!errs.length,errs);await b.close();console.log(f?f+' FAILED':'ALL PASS');process.exit(f?1:0)})().catch(e=>{console.log('CRASH',e.message);process.exit(2)});
