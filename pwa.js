(()=>{
 const button=document.getElementById('installWave'),help=document.getElementById('installHelp');
 const standalone=matchMedia('(display-mode: standalone)');
 let promptEvent;
 function display(){button.hidden=standalone.matches||!!navigator.standalone}
 display();
 standalone.addEventListener?.('change',display);
 window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();promptEvent=e;display()});
 window.addEventListener('appinstalled',()=>{button.hidden=true;promptEvent=null;help.close()});
 button.onclick=async()=>{
   if(promptEvent){
     const request=promptEvent;promptEvent=null;
     try{await request.prompt();return}catch{}
   }
   help.showModal();
 };
 if('serviceWorker' in navigator && window.isSecureContext)
   navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).catch(console.warn);
})();
(()=>{
 const root=document.documentElement, buttons=document.querySelectorAll('.lightSwitch');
 function paint(){
   const dark=root.classList.contains('night');
   buttons.forEach(b=>b.setAttribute('aria-pressed',String(dark)));
   document.querySelector('meta[name="theme-color"]').content=dark?'#101a18':'#f8f4ea';
 }
 buttons.forEach(b=>b.onclick=()=>{
   root.classList.toggle('night');paint();
   try{localStorage.setItem('waveNight',root.classList.contains('night')?'1':'0')}catch{}
 });
 paint();
 const notice=document.querySelector('#upgrade');
 const lobby=()=>document.body.classList.contains('lobby');
 let busy=false,deferUntil=0;
 async function check(){
   if(busy||document.hidden||!lobby()||Date.now()<deferUntil||!navigator.onLine)return;
   busy=true;
   try{
     const res=await fetch('./index.html',{cache:'no-store'});
     if(!res.ok)return;
     const html=await res.text();
     const version=Number(html.match(/<meta name="sw-build" content="(\d+)"/)?.[1]);
     notice.hidden=!(version>Number(document.querySelector('meta[name="sw-build"]').content));
   }catch{}finally{busy=false}
 }
 document.querySelector('#later').onclick=()=>{notice.hidden=true;deferUntil=Date.now()+3600000};
 document.querySelector('#refreshApp').onclick=()=>{if(lobby())location.reload()};
 new MutationObserver(check).observe(document.body,{attributes:true,attributeFilter:['class']});
 document.addEventListener('visibilitychange',check);
 window.addEventListener('online',check);
 setInterval(check,300000);
})();
