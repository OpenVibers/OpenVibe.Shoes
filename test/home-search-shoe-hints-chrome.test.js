'use strict';
// The real Shoes home markup and installed Shared search enhancement. All data is synthetic; no site server or requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseHTML } = require('linkedom');
const { home } = require('../server/views');
const { BUILTIN_THEMES } = require('openvibe-shared/builtin-themes');
const h = require('openvibe-shared/browser-harness');
const shared = path.dirname(require.resolve('openvibe-shared/package.json'));
const read = f => fs.readFileSync(path.join(shared, f), 'utf8');
const HINTS = ['Nike Pegasus, size 10', 'Air Max 90', 'Samba', 'New Balance 990'];
const markup = String(home({ facets: {}, now: Date.UTC(2026,11,31) }));
const { document } = parseHTML(markup);
const input = document.querySelector('#sc-room-q');
assert.equal(input.getAttribute('placeholder'), HINTS[0], 'first paint uses the first shoe hint');
assert.deepEqual(input.getAttribute('data-ov-typed').split('|'), HINTS);
assert.equal(document.querySelector('label[for="sc-room-q"]').textContent, 'Search shoes');
assert.equal(input.closest('form').getAttribute('action'), '/shoes');
const css = ['kit.css','room.css','showcase.css'].map(read).join('\n') + '\n' + fs.readFileSync(path.join(__dirname,'../public/css/shoes.css'),'utf8');
const key = (p, key, code, vk) => p.send('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:vk,...(key==='Enter'?{text:'\r'}:{})}).then(()=>p.send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:vk}));
const ghost = `window.OVTrending?.current(document.getElementById('sc-room-q'))?.query || ''`;
const chips = `Array.from(document.querySelectorAll('.ovt-chips .ovt-chip'), el => el.textContent)`;
const point = sel => `(() => {const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`;
(async()=>{
    if (!h.findChrome()) { if (process.env.OV_REQUIRE_BROWSER==='1') throw Error('Chrome required'); console.log('home-search-shoe-hints: markup passed; Chrome skipped'); return; }
    const browser=await h.launch({args:['--no-proxy-server','--disable-background-networking','--disable-component-update','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']});
    try{
        for(const width of [390,1280]) for(const theme of ['paper','vibe']){
            const t=BUILTIN_THEMES.find(x=>x.id===theme), vars=Object.entries(t.variables).map(([k,v])=>`${k}:${v}`).join(';');
            const ctx=await browser.newContext(), p=await h.openPage(browser,ctx,{width,height:900,block:['http://*/*','https://*/*']});
            try{
                const page=`<!doctype html><html data-theme="${theme}" data-theme-mode="${t.mode}" data-ov-motion="off" style="${vars};color-scheme:${t.mode}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; form-action 'none'"><style>body{margin:0;background:var(--bg-primary);color:var(--text-primary);font:16px system-ui}${css}</style><style id="ov-trending-css">${read('ov-trending.css')}</style></head><body>${markup}<script>window.submits=[];document.addEventListener('submit',e=>{e.preventDefault();if(e.target.contains(document.getElementById('sc-room-q')))window.submits.push([e.target.getAttribute('action'),new FormData(e.target).get('q')]);});</script><script>${read('ov-trending.js')}</script></body></html>`;
                await p.goto('data:text/html;base64,'+Buffer.from(page).toString('base64'),{maxMs:8000});
                await key(p,'Tab','Tab',9);
                await h.eventually(async()=>assert.equal(await p.evaluate('document.activeElement.id'),'sc-room-q'));
                await h.eventually(async()=>assert.equal(await p.evaluate(ghost),HINTS[0]));
                await h.eventually(async()=>assert.deepEqual(await p.evaluate(chips),HINTS));
                const geo=await p.evaluate(`(()=>{const q=document.querySelector('#sc-room-q'), r=q.getBoundingClientRect(), s=q.form.querySelector('button').getBoundingClientRect(), c=document.querySelector('.ovt-chips').getBoundingClientRect();return {input:[r.width,r.height],button:[s.width,s.height],chips:[c.left,c.right],wide:document.documentElement.scrollWidth>innerWidth};})()`);
                assert.ok(geo.input.every(v=>v>=44)&&geo.button.every(v=>v>=44)&&geo.chips[0]>=0&&geo.chips[1]<=width&&!geo.wide,JSON.stringify(geo));
                assert.equal(await p.evaluate("getComputedStyle(document.querySelector('.ovt-line')).transitionDuration"),'0s');
                await key(p,'Escape','Escape',27);
                await p.evaluate("document.getElementById('sc-room-q').blur();document.documentElement.setAttribute('data-ov-motion','full')");
                await h.eventually(async()=>assert.equal(await p.evaluate(ghost),HINTS[1]),{timeout:8000});
                await p.evaluate("document.documentElement.setAttribute('data-ov-motion','off')");
                if(width===390){
                    await p.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
                    await p.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[await p.evaluate(point('#sc-room-q'))]});
                    await p.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
                }else await p.evaluate("document.getElementById('sc-room-q').focus()");
                await h.eventually(async()=>assert.deepEqual(await p.evaluate(chips),HINTS));
                if(width===390){
                    await p.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[await p.evaluate(point('.ovt-chip'))]});
                    await p.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
                }else{await key(p,'ArrowDown','ArrowDown',40);assert.equal(await p.evaluate('document.activeElement.textContent'),HINTS[0]);await key(p,'Enter','Enter',13);}
                await h.eventually(async()=>assert.deepEqual(await p.evaluate('window.submits'),[['/shoes',HINTS[0]]]));
                console.log(`${width} ${theme}: first/second hints, Off, ${width===390?'touch':'keyboard'}, native submit intercepted`,JSON.stringify(geo));
            }finally{await p.close();await ctx.dispose();}
        }
    }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
