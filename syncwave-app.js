
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import { initializeAuth, inMemoryPersistence, signInAnonymously, updateCurrentUser } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import { runTransaction, child, getDatabase, get, onDisconnect, onValue, ref, remove, set, update, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-database.js";

const firebaseConfig={apiKey:"AIzaSyAMaXHhw1wML3f74mXxd2eKxU2hHxJuIgI",authDomain:"syncwave-dff07.firebaseapp.com",databaseURL:"https://syncwave-dff07-default-rtdb.firebaseio.com",projectId:"syncwave-dff07",storageBucket:"syncwave-dff07.firebasestorage.app",messagingSenderId:"749184151421",appId:"1:749184151421:web:e47dc327cb88fe7d612614"};
const app=initializeApp(firebaseConfig);
const db=getDatabase(app);

// Keep speculative local writes off the connection that drives the player.
// The host opens this second Firebase app only while controlling playback.
let commandDb, pendingCommand=null;
function commandRoom(){
  commandDb ??= getDatabase(initializeApp(firebaseConfig,"syncwave-commands"));
  return ref(commandDb,"roomsV15/"+state.roomId);
}
function playbackSnapshot(raw){
  if(raw?.hostId)raw={...raw,viewers:Object.keys(raw.members||{}).length};
  if(!raw || raw.status!=="playing" || raw.clockProtocol!==2)return raw;
  // playAt on the wire is the Firebase commit time, never a host clock.
  // Derive the same absolute deadline exactly once on each receiver.
  if(!Number.isFinite(raw.playAt)||raw.playAt<=0||
     !Number.isInteger(raw.leadMs)||raw.leadMs<0||raw.leadMs>10000)
    return {...raw,status:"paused",playAt:0};
  return {...raw,playAt:raw.playAt+raw.leadMs};
}

const ui={
  hostMode:document.getElementById("hostMode"),guestMode:document.getElementById("guestMode"),
  hostActions:document.getElementById("hostActions"),guestActions:document.getElementById("guestActions"),
  requirePermissionToggle:document.getElementById("requirePermissionToggle"),
  joinRequestsPanel:document.getElementById("joinRequestsPanel"),
  joinRequestList:document.getElementById("joinRequestList"),
  reqBadge:document.getElementById("reqBadge"),
  pendingNotice:document.getElementById("pendingNotice"),
  ytSearchPanel:document.getElementById("ytSearchPanel"),
  ytSearchBtn:document.getElementById("ytSearchBtn"),
  ytResults:document.getElementById("ytResults"),
  mainPanels:document.querySelector(".main-panels"), // null in new layout — handled in updateYtSearchVisibility
  hostNameInput:document.getElementById("hostNameInput"),guestNameInput:document.getElementById("guestNameInput"),
  syncPresetSelect:document.getElementById("syncPresetSelect"),syncPresetLabel:document.getElementById("syncPresetLabel"),syncPresetNote:document.getElementById("syncPresetNote"),
  createRoomButton:document.getElementById("createRoomButton"),joinRoomButton:document.getElementById("joinRoomButton"),
  joinRoomInput:document.getElementById("joinRoomInput"),
  roomIdLabel:document.getElementById("roomIdLabel"),roleLabel:document.getElementById("roleLabel"),
  viewerCount:document.getElementById("viewerCount"),userNameLabel:document.getElementById("userNameLabel"),copyRoomButton:document.getElementById("copyRoomButton"),
  leaveRoomButton:document.getElementById("leaveRoomButton"),hostToolbar:document.getElementById("hostToolbar"),videoUrlInput:document.getElementById("videoUrlInput"),
  loadVideoButton:document.getElementById("loadVideoButton"),queueVideoButton:document.getElementById("queueVideoButton"),
  overlay:document.getElementById("overlay"),overlayTitle:document.getElementById("overlayTitle"),overlayText:document.getElementById("overlayText"),overlayAction:document.getElementById("overlayAction"),videoTitle:document.getElementById("videoTitle"),
  syncStatus:document.getElementById("syncStatus"),playPauseButton:document.getElementById("playPauseButton"),unlockSyncButton:document.getElementById("unlockSyncButton"),controlHelp:document.getElementById("controlHelp"),
  nowbarTitle:document.getElementById("nowbarTitle"),nowbarRole:document.getElementById("nowbarRole"),nowbarPlayBtn:document.getElementById("nowbarPlayBtn"),nowbarSync:document.getElementById("nowbarSync"),playIcon:document.getElementById("playIcon"),
  queueCount:document.getElementById("queueCount"),queueUrlInput:document.getElementById("queueUrlInput"),addQueueButton:document.getElementById("addQueueButton"),queueList:document.getElementById("queueList"),queueEmpty:document.getElementById("queueEmpty"),
  chatFeed:document.getElementById("chatFeed"),chatEmpty:document.getElementById("chatEmpty"),chatInput:document.getElementById("chatInput"),sendChatButton:document.getElementById("sendChatButton"),activeUserChip:document.getElementById("activeUserChip"),
  prevButton:document.getElementById("prevButton"),nextButton:document.getElementById("nextButton")
};

const storageKeys={userId:"syncwave-user-id",hostName:"syncwave-host-name",guestName:"syncwave-guest-name",syncPreset:"syncwave-sync-preset"};
const syncProfiles = {
  smooth:   { label:"Smooth",      note:"Best for weaker mobile networks. Fewer resync jumps.", driftThreshold:0.55, driftInterval:5500, playDelay:2200 },
  balanced: { label:"Balanced",    note:"Balanced mode keeps sync stable while reducing mobile buffering.", driftThreshold:0.13, driftInterval:1200, playDelay:1800 },
  tight:    { label:"Tight",       note:"Better sync on fast Wi-Fi, slightly higher buffering risk.", driftThreshold:0.10, driftInterval:900, playDelay:1500 },
  ultra:    { label:"Ultra Tight", note:"Most aggressive sync. Use only on very stable networks.", driftThreshold:0.09, driftInterval:800, playDelay:1200 },
};
const state={mode:"host",isHost:false,roomId:"",roomRef:null,roomUnsub:null,player:null,playerReady:false,lastVideoId:"",lastVideoTitle:"",syncing:false,pendingPlayTimer:null,guestUnlocked:false,playerBootstrapped:false,serverOffsetMs:0,driftTimer:null,lastRoom:null,ytApiRequested:false,lastVideoUrl:"",userId:ensureUserId(),userName:"Host",queueItems:[],chatItems:[],lastGuestVolume:undefined,guestPending:false,joinRequests:[]};

onValue(ref(db,".info/serverTimeOffset"),snap=>{state.serverOffsetMs=snap.val()||0});

// ── Dev logging (always-on, lightweight) ─────────────────────
const LOG_PREFIX="[SyncWave]";
function log(...args){if(window.SYNCWAVE_DEBUG)console.log(LOG_PREFIX,...args)}
function logState(){
  log(`state: playerReady=${state.playerReady} | playerBootstrapped=${state.playerBootstrapped}`
      +` | guestUnlocked=${state.guestUnlocked} | roomId=${state.roomId||"none"}`
      +` | roomUnsub=${!!state.roomUnsub} | isHost=${state.isHost} | syncing=${state.syncing}`);
}


const serverNow=()=>Date.now()+state.serverOffsetMs;
const expectedPlaybackTime=room=>{if(!room||room.playAt===0)return room?.seekTo||0;return(room.seekTo||0)+Math.max(0,serverNow()-room.playAt)/1000};
const byTimestamp=(a,b)=>(a.addedAtMs||0)-(b.addedAtMs||0);

function ensureUserId(){const saved=localStorage.getItem(storageKeys.userId);if(saved)return saved;const next=`user-${Math.random().toString(36).slice(2,10)}`;localStorage.setItem(storageKeys.userId,next);return next}
function makeKey(prefix){return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2,8)}`}
function sanitizeName(value,fallback){const clean=(value||"").trim().replace(/\s+/g," ");return clean.slice(0,24)||fallback}
function currentNameKey(){return state.mode==="host"?storageKeys.hostName:storageKeys.guestName}
function syncNameInputs(){ui.hostNameInput.value=localStorage.getItem(storageKeys.hostName)||"";ui.guestNameInput.value=localStorage.getItem(storageKeys.guestName)||""}
function refreshUserName(){const fallback=state.mode==="host"?"Host":"Guest";const raw=state.mode==="host"?ui.hostNameInput.value:ui.guestNameInput.value;state.userName=sanitizeName(raw||localStorage.getItem(currentNameKey()),fallback);localStorage.setItem(currentNameKey(),state.userName)}
function formatTime(ts){if(!ts)return"";return new Date(ts).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"})}
// Only decode individual character references. Titles always render as text.
const entityReader=document.createElement('textarea');
function mediaText(value){
  return String(value??'').replace(/&(?:#[0-9]{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});/gi,entity=>{
    entityReader.innerHTML=entity;
    return entityReader.value;
  });
}
function displayTitle(value){
  const title=mediaText(value);
  ui.videoTitle.textContent=title;
  ui.videoTitle.title=title;
  if(ui.nowbarTitle)ui.nowbarTitle.textContent=title;
}
function escapeHtml(v){return String(v).replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[m]))}
function currentSyncPreset(){return syncProfiles[localStorage.getItem(storageKeys.syncPreset)]?localStorage.getItem(storageKeys.syncPreset):"balanced"}
function syncProfile(){return syncProfiles[currentSyncPreset()]}
function applySyncPresetUi(){const preset=currentSyncPreset();const profile=syncProfiles[preset];if(ui.syncPresetSelect) ui.syncPresetSelect.value=preset;if(ui.syncPresetLabel) ui.syncPresetLabel.textContent=profile.label;if(ui.syncPresetNote) ui.syncPresetNote.textContent=profile.note}

// Measure media time separately from command delivery. Never infer the
// physical speaker latency from the YouTube playhead.
const timingReadout=document.querySelector('#timingReadout');
const trimLabel=document.querySelector('#trimLabel');
const trimKey='syncwave-local-trim-ms';
let trim=Math.max(-1500,Math.min(1500,Number(localStorage.getItem(trimKey))||0));
let refreshReading, confirmTimer, nextCorrection=0, probeTimers=[], trimTimer;
function localTarget(room){
  return Math.max(0,expectedPlaybackTime(room)+trim/1000);
}
function updateTrimLabel(){
  trimLabel.textContent=(trim>0?'+':'')+trim+' ms';
}
updateTrimLabel();
function clearProbes(){
  probeTimers.forEach(clearTimeout);
  probeTimers=[];
  clearTimeout(confirmTimer);confirmTimer=null;
}
function stopDriftLoop(){
  clearInterval(state.driftTimer);state.driftTimer=null;
  clearProbes();clearTimeout(trimTimer);clearTimeout(refreshReading);
}
function measure(){
  if(document.hidden)return;
  const room=state.lastRoom, player=state.player;
  if(!room?.playAt || room.status!=="playing" || state.pendingPlayTimer ||
     state.syncing || pendingCommand || !state.roomRef || !state.playerReady || !player ||
     (!state.isHost && !state.guestUnlocked) || player.getPlayerState()!==1)return;
  const expected=localTarget(room), duration=player.getDuration();
  if(duration>0 && expected>=duration-.2)return;
  const delta=expected-player.getCurrentTime();
  if(!Number.isFinite(delta))return;
  timingReadout.textContent=Math.abs(delta)<.025?'Within 25 ms':
    Math.round(Math.abs(delta)*1000)+' ms '+(delta>0?'behind':'ahead');
  return delta;
}
// A seek can stall the media clock while the Firebase timeline advances.
// Measure the residual twice and allow one bounded follow-up per correction.
let verifySeek, seekCost=0, costVideo;
function verifyPosition(applied, attempts=0, previous){
  const delta=measure();
  if(!Number.isFinite(delta)){
    if(attempts<15)verifySeek=setTimeout(()=>verifyPosition(applied,attempts+1),160);
    return;
  }
  if(previous===undefined){
    verifySeek=setTimeout(()=>verifyPosition(applied,attempts,delta),160);
    return;
  }
  if(Math.abs(previous-delta)>.055)return;
  const residual=(previous+delta)/2;
  const cost=residual+applied;
  if(cost<-.055||cost>.45)return;
  costVideo=state.lastRoom.videoId;
  seekCost=Math.max(0,cost);
  if(Math.abs(residual)>.075 && !document.hidden)adjustLocal(true);
}
function adjustLocal(retry=false){
  if(measure()===undefined)return;
  nextCorrection=performance.now()+4000;
  clearTimeout(confirmTimer);confirmTimer=null;
  state.syncing=true;
  timingReadout.textContent="Adjusting…";
  clearTimeout(verifySeek);
  const applied=costVideo===state.lastRoom.videoId?seekCost:0;
  const target=localTarget(state.lastRoom)+applied;
  const duration=state.player.getDuration();
  if(duration>0 && target>=duration-.2){state.syncing=false;measure();return}
  state.player.seekTo(target,true);
  if(!retry)verifySeek=setTimeout(()=>verifyPosition(applied),460);
  settlePlayer();
  clearTimeout(refreshReading);
  refreshReading=setTimeout(measure,480);
}
function correctDrift(){
  const now=performance.now();
  if(document.hidden || confirmTimer!=null || now<manualUntil)return;
  const first=measure();
  if(first===undefined || now<nextCorrection-2500)return;
  // Allow recovery from a long stall even during the normal seek cooldown.
  const limit=syncProfile().driftThreshold;
  const threshold=now < nextCorrection ? 0.8 : (now < startupUntil ? Math.min(.085,limit) : limit);
  if(Math.abs(first)<threshold)return;
  // Sample again after the iframe has had time to report a new playhead.
  // A frozen reading grows by the elapsed interval and is unsafe to chase.
  confirmTimer=setTimeout(()=>{
    confirmTimer=null;
    if(document.hidden || performance.now()<manualUntil)return;
    const second=measure();
    if(second===undefined || Math.abs(second)<threshold ||
       Math.sign(first)!==Math.sign(second) || Math.abs(first-second)>.075)return;
    adjustLocal();
  },180);
}
let startupUntil=0;
function probeStart(){
  startupUntil=performance.now()+1450;
  clearProbes();
  if(document.hidden || state.lastRoom?.status!=="playing" || state.pendingPlayTimer)return;
  probeTimers=[340,570,1100].map(ms=>setTimeout(correctDrift,ms));
}
function startDriftLoop(){
  stopDriftLoop();
  if((state.isHost||state.guestUnlocked)&&!document.hidden&&state.roomRef&&state.lastRoom?.status==="playing"){
    state.driftTimer=setInterval(correctDrift,syncProfile().driftInterval);
    probeStart();
  }
}
document.querySelectorAll('[data-trim]').forEach(button=>button.onclick=()=>{
  clearTimeout(verifySeek);
  const step=Number(button.dataset.trim);
  trim=step?Math.max(-1500,Math.min(1500,trim+step)):0;
  localStorage.setItem(trimKey,String(trim));
  updateTrimLabel();
  clearTimeout(trimTimer);
  trimTimer=setTimeout(adjustLocal,320);
});
document.addEventListener("visibilitychange",()=>{
  if(document.hidden) stopDriftLoop();
  else { correctDrift(); startDriftLoop(); }
});
function toast(message,type="info",ms=3200){const el=document.createElement("div");el.className=`toast ${type}`;el.textContent=message;document.getElementById("toast-container").appendChild(el);setTimeout(()=>{el.style.opacity="0";setTimeout(()=>el.remove(),220)},ms)}
function setPlayIcon(playing){const path=playing?"M6 19h4V5H6v14zm8-14v14h4V5h-4z":"M8 5v14l11-7z";ui.playIcon.innerHTML=`<path d="${path}"/>`;if(ui.nowbarPlayBtn){ui.nowbarPlayBtn.innerHTML=`<svg viewBox="0 0 24 24" style="width:18px;height:18px;fill:currentColor"><path d="${path}"/></svg>`;}}
function setMode(mode){state.mode=mode;refreshUserName();ui.hostMode.classList.toggle("active",mode==="host");ui.guestMode.classList.toggle("active",mode==="guest");ui.hostActions.classList.toggle("hidden",mode!=="host");ui.guestActions.classList.toggle("hidden",mode!=="guest");updateRoomUi()}
function normalizeRoomId(v){return v.trim().toUpperCase().replace(/\s+/g,"")}
function makeRoomId(){const a=["WAVE","SYNC","BEAT","LOOP","FLOW","ECHO","PULSE","VIBE"];return `${a[Math.floor(Math.random()*a.length)]}-${Math.floor(1000+Math.random()*9000)}`}
function roomRef(id){return ref(db,`roomsV15/${id}`)}
function extractVideoId(input){const value=input.trim();if(/^[a-zA-Z0-9_-]{11}$/.test(value))return value;try{const url=new URL(value);if(url.hostname.includes("youtu.be"))return url.pathname.slice(1,12);if(url.searchParams.get("v"))return url.searchParams.get("v");if(url.pathname.startsWith("/shorts/"))return url.pathname.split("/")[2];if(url.pathname.startsWith("/embed/"))return url.pathname.split("/")[2]}catch{return null}return null}
function getPlayerOrigin(){return /^https?:$/i.test(window.location.protocol)?window.location.origin:undefined}
function getAppBaseUrl(){if(/^https?:$/i.test(window.location.protocol)) return window.location.href;return `http://localhost:8000/syncwave-spotify.html${window.location.search||""}`}
function getHostedLocalUrl(){return `http://localhost:8000/syncwave-spotify.html${window.location.search||""}${window.location.hash||""}`}
function openHostedApp(){window.location.replace(getHostedLocalUrl())}
function getInviteLink(roomId){const url=new URL(getAppBaseUrl());url.search="";url.hash="";url.searchParams.set("room",roomId);url.searchParams.set("mode","guest");return url.toString()}
function getStartupRoom(){const url=new URL(window.location.href);return{roomId:url.searchParams.get("room")||"",mode:url.searchParams.get("mode")||""}}
function getVideoWatchUrl(videoId){return videoId?`https://www.youtube.com/watch?v=${videoId}`:"#"}
function setOverlayAction(label="",href="",show=false){ui.overlayAction.textContent=label||"Open on YouTube";ui.overlayAction.href=href||"#";ui.overlayAction.classList.toggle("hidden",!show)}
function setOverlay(title,text,show=true){ui.overlayTitle.textContent=title;ui.overlayText.textContent=text;ui.overlay.classList.toggle("hidden",!show);if(!show)setOverlayAction("","",false)}
const loadingWave='<span class="waveLoader" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>';
function setStatus(kind,text){
  const busy=kind==="waiting" && text.endsWith("…");
  for(const el of [ui.syncStatus,ui.nowbarSync]){
    el.className='sync-pill '+kind;
    el.innerHTML=busy?loadingWave:'<span class="sdot"></span>';
    const label=document.createElement("span");
    label.textContent=text;
    el.append(label);
  }
}
function enablePlayback(enabled){ui.playPauseButton.disabled=!enabled;if(ui.nowbarPlayBtn) ui.nowbarPlayBtn.disabled=!enabled;if(ui.nextButton) ui.nextButton.disabled=!(state.isHost&&state.queueItems.length)}
const permissionRow=document.querySelector('.perm-row');
function updateRoomUi(){
  elById('drawerVolBtn').hidden=!state.isHost;
  if(!state.isHost)elById('drawerVolControl').classList.add('hidden');
  const lobby=!state.roomId;
  document.getElementById('showQR').classList.toggle('hidden',lobby || !state.isHost);
  if(lobby!==document.body.classList.contains('lobby')){
    document.body.classList.toggle('lobby',lobby);
    if(lobby){
      ui.createRoomButton.before(permissionRow);
      window.dispatchEvent(new Event('roomexit'));
    }else{
      document.getElementById('approvalSlot').append(permissionRow);
      document.getElementById('scrollBody').scrollTop=0;
    }
  }
  document.getElementById('approvalSlot').classList.toggle('hidden',!state.isHost);
  document.getElementById('roomBarCopy').textContent=state.isHost?'Invite':'Copy ID';
  refreshUserName();ui.roomIdLabel.textContent=state.roomId||"Not connected";ui.roleLabel.textContent=state.roomId?(state.isHost?"Host":"Guest"):"Waiting";ui.userNameLabel.textContent=state.userName;ui.activeUserChip.textContent=state.roomId?`${state.userName} in ${state.isHost?"host":"guest"} mode`:`${state.userName} ready`;if(ui.nowbarRole) ui.nowbarRole.textContent=state.roomId?(state.isHost?"You are the host":"Listening as guest"):"Ready";ui.copyRoomButton.classList.toggle("hidden",!state.roomId);ui.leaveRoomButton.classList.toggle("hidden",!state.roomId);ui.hostToolbar.classList.toggle("hidden",!(state.roomId&&state.isHost));ui.playPauseButton.disabled=!state.isHost;if(ui.nowbarPlayBtn) ui.nowbarPlayBtn.disabled=!state.isHost;if(ui.nextButton) ui.nextButton.disabled=!(state.isHost&&state.queueItems.length);if(ui.prevButton) ui.prevButton.disabled=true;// RC-3: show button when guest is connected but not yet unlocked;
// disable it (don't hide) when playerReady is still false so the user
// can see it's coming and won't click repeatedly on a broken state.
const showUnlock=!state.guestPending&&!state.isHost&&!!state.roomId&&!state.guestUnlocked;
ui.unlockSyncButton.classList.toggle("hidden",!showUnlock);
if(showUnlock){
  ui.unlockSyncButton.disabled=!state.playerReady;
  ui.unlockSyncButton.textContent=state.playerReady?"Enable Guest Sync":"Initialising player…";
}ui.addQueueButton.disabled=!state.roomId;ui.sendChatButton.disabled=!state.roomId;ui.queueVideoButton.disabled=!(state.roomId&&state.isHost);ui.controlHelp.textContent=state.isHost?"You control playback for everyone.":(state.guestUnlocked?"Guest playback follows the host's controls.":"Tap Enable Guest Sync once on this device, then the host can control playback here.");updateYtSearchVisibility();document.dispatchEvent(new Event("roomui"));}
function clearPendingPlay(){if(state.pendingPlayTimer){clearTimeout(state.pendingPlayTimer);state.pendingPlayTimer=null}}
function waitForPlayerReady(timeout=10000){if(state.playerReady&&state.player)return Promise.resolve(true);if(!state.playerBootstrapped&&window.YT&&window.YT.Player)initYouTubePlayer();return new Promise(resolve=>{const start=Date.now();const timer=setInterval(()=>{if(!state.playerBootstrapped&&window.YT&&window.YT.Player)initYouTubePlayer();if(state.playerReady&&state.player){clearInterval(timer);resolve(true);return}if(Date.now()-start>=timeout){clearInterval(timer);resolve(false)}},250)})}
// The room owns the timeline. Source and presentation are local to this tab.
let youtubePlayer=null, youtubeReady=false;
function suppressCaptions(player){
  if(!player)return;
  try{
    if(player.getOptions?.()?.includes('captions')){
      player.setOption?.('captions','track',{});
      player.unloadModule?.('captions');
    }
  }catch{/* Some versions of the embed do not expose caption controls. */}
}
function directLink(value){
  if(typeof value!=='string'||!value.startsWith('https://'))return null;
  try{
    const u=new URL(value);
    if(!u.username&&!u.password&&/\.(mp4|webm|m4v|mp3|m4a|oga|ogg|wav|aac|flac|opus)$/i.test(u.pathname))return u;
  }catch{}
  return null;
}
const deviceMedia=(()=>{
  const byId=id=>document.getElementById(id);
  const screen=document.querySelector('.screen'), media=byId('roomMedia');
  const dialog=byId('audioChoice'), file=byId('audioFile'), resume=byId('mediaResume');
  let source='', localFile='', direct=null, audio=false, onlyAudio=false, token=0, probe=null;
  const native={
    getCurrentTime:()=>media.currentTime,
    getDuration:()=>Number.isFinite(media.duration)?media.duration:0,
    getVideoData:()=>({video_id:source}),
    getPlayerState:()=>media.error?-1:media.ended?0:media.seeking||media.readyState<2?3:media.paused?2:media.readyState<3?3:1,
    pauseVideo:()=>media.pause(),stopVideo:()=>media.pause(),
    seekTo:time=>{media.currentTime=Math.max(0,time)},
    setVolume:n=>{media.volume=Math.min(1,Math.max(0,n/100))},
    mute:()=>{media.muted=true},unMute:()=>{media.muted=false},
    cueVideoById:({startSeconds})=>{
      media.pause();
      media.src=localFile||direct.href;
      media.load();
      if(startSeconds)media.currentTime=startSeconds;
    },
    playVideo:()=>{
      const version=token;
      media.play().catch(error=>{
        if(version!==token||error.name==='AbortError'||state.player!==native)return;
        if(error.name==='NotAllowedError')blocked();
      });
    }
  };
  function blocked(){
    if(state.lastRoom?.status!=='playing')return;
    resume.hidden=false;
    concert.blocked();
  }
  resume.onclick=()=>{
    if(state.lastRoom?.status==='playing')schedulePlayback(state.lastRoom);
  };
  function refresh(){
    const isNative=state.player===native;
    screen.classList.toggle('audioView',audio);
    byId('audioArt').hidden=!audio;
    byId('player').hidden=isNative;
    media.hidden=!isNative;
    for(const btn of document.querySelectorAll('[data-view]')){
      btn.setAttribute('aria-pressed',String((btn.dataset.view==='audio')===audio));
      btn.disabled=onlyAudio&&btn.dataset.view==='video';
    }
    byId('lightView').textContent=audio?'Video':'Audio only';
    byId('lightView').hidden=onlyAudio;
    document.dispatchEvent(new Event('localview'));
  }
  function clearLocal(){
    if(localFile)URL.revokeObjectURL(localFile);
    localFile='';
  }
  function release(){
    token++;
    resume.hidden=true;
    if(state.player===native){
      state.player=youtubePlayer;state.playerReady=youtubeReady;
      if(youtubeReady)youtubePlayer.setVolume(Math.round(media.volume*100));
      media.pause();media.removeAttribute('src');media.load();
    }
    clearLocal();direct=null;audio=false;onlyAudio=false;
    if(dialog.open)dialog.close();
    source='';
    refresh();
  }
  function prepare(id){
    if(id===source)return;
    release();
    source=id||'';
    if(!source)return;
    direct=source.startsWith('media:')?directLink(source.slice(6)):null;
    if(direct){
      onlyAudio=audio=/\.(mp3|m4a|oga|ogg|wav|aac|flac|opus)$/i.test(direct.pathname);
      activateNative();
    }
    refresh();
  }
  function activateNative(){
    if(state.player!==native){
      youtubePlayer=state.player||youtubePlayer;
      youtubeReady=state.playerReady;
      const volume=Number(byId(state.isHost?'hostVolSlider':'guestVolSlider').value);
      state.player=native;state.playerReady=true;
      youtubePlayer?.pauseVideo?.();
      media.muted=false;
      native.setVolume(Number.isFinite(volume)?volume:100);
      applyVolume(state.lastRoom);
      if(!state.isHost&&!state.guestUnlocked)updateRoomUi();
    }
  }
  function disableText(){
    for(const track of media.textTracks)track.mode='disabled';
  }
  media.textTracks.addEventListener('addtrack',disableText);
  media.onloadedmetadata=()=>{
    disableText();
    if(state.player!==native)return;
    if(direct){onlyAudio=media.videoWidth===0;if(onlyAudio)audio=true;refresh()}
  };
  media.oncanplay=()=>{if(state.player===native&&cueTimer)finishCue()};
  media.onpause=()=>screen.classList.remove('spinning');
  media.onplaying=()=>{screen.classList.add('spinning');if(state.player===native){resume.hidden=true;onPlayerStateChange({data:1})}};
  media.onwaiting=()=>{screen.classList.remove("spinning");if(state.player===native&&!media.paused)onPlayerStateChange({data:3})};
  media.onended=()=>{
    if(state.player!==native)return;
    // A private copy must never advance the shared queue early.
    if(localFile){choose('video');return}
    onPlayerStateChange({data:0});
  };
  media.onerror=()=>{
    if(state.player!==native||!media.error)return;
    if(localFile){choose('video');toast('File could not play. Returned to video.','error');return}
    setStatus('waiting','Media unavailable');
    setOverlay('Could not play this file','Check that the link is public and the format is supported.',true);
  };
  function choose(view){
    if(!source||source!==state.lastRoom?.videoId)return;
    if(view==='video'&&onlyAudio)return;
    if(view==='audio'&&!direct&&!localFile){
      byId('audioError').textContent='';
      byId('audioTrack').textContent=ui.videoTitle.textContent;
      file.value='';
      if(!dialog.open)dialog.showModal();
      return;
    }
    if(view==='video'&&localFile){
      const id=source;
      release();source=id;
      // The original YouTube player is already cued. Rejoin the shared
      // clock without publishing a seek, pause or new video to the room.
      if(state.playerReady){
        state.player.unMute?.();
        schedulePlayback(state.lastRoom);
      }
    }
    audio=view==='audio';
    refresh();
  }
  for(const btn of document.querySelectorAll('[data-view]'))btn.onclick=()=>choose(btn.dataset.view);
  byId('lightView').onclick=()=>choose(audio?'video':'audio');
  byId('cancelAudio').onclick=()=>dialog.close();
  byId('chooseAudio').onclick=()=>file.click();
  function discardProbe(){
    if(!probe)return;
    URL.revokeObjectURL(probe.src);
    probe.removeAttribute('src');probe.load();probe=null;
  }
  dialog.addEventListener('close',discardProbe);
  file.onchange=()=>{
    discardProbe();
    if(!file.files.length)return;
    const clip=probe=document.createElement('video');
    const version=token, error=byId('audioError');
    error.textContent='Checking file…';
    clip.preload='metadata';
    clip.onloadedmetadata=()=>{
      if(clip!==probe||version!==token||!dialog.open)return;
      const duration=state.player?.getDuration?.();
      if(!Number.isFinite(clip.duration)||clip.duration<=0||
         (duration>0&&Math.abs(clip.duration-duration)>2)){
        error.textContent='Choose the same recording, with the same duration as the video.';
        discardProbe();return;
      }
      localFile=clip.src;probe=null;clip.removeAttribute('src');clip.load();
      dialog.close();
      cancelPlayback();discardCue();
      activateNative();audio=true;refresh();
      native.cueVideoById({startSeconds:state.lastRoom.seekTo||0});
      schedulePlayback(state.lastRoom);
    };
    clip.onerror=()=>{
      if(clip!==probe)return;
      error.textContent='This file cannot play in this browser. Try another format.';
      discardProbe();
    };
    clip.src=URL.createObjectURL(file.files[0]);
  };
  return {prepare,release,blocked,choose,
    get active(){return state.player===native},
    get audio(){return audio},get onlyAudio(){return onlyAudio}};
})();

function showLoadedVideo(title){state.lastVideoTitle=title||state.lastVideoId||"Video loaded";displayTitle(state.lastVideoTitle);setOverlay(state.isHost?"Ready to play":(state.guestUnlocked?"Synced video loaded":"Enable guest sync"),state.isHost?"Press play now. It will start at the same time for guests as well.":(state.guestUnlocked?"Waiting for the host to press play.":"Tap Enable Guest Sync once on this device so the host can start playback here."),false);setStatus("ready",state.isHost?"Ready":"Synced");enablePlayback(Boolean(state.isHost&&state.lastVideoId&&state.playerReady));
/* Show controller for host when video is loaded */
const ctrl=document.getElementById("customController");
if(ctrl&&state.isHost) ctrl.classList.remove("hidden");
}
function mountVideoFallback(videoId){const playerEl=document.getElementById("player");if(!playerEl||!videoId)return;playerEl.innerHTML=`<iframe src="https://www.youtube.com/embed/${videoId}?rel=0&modestbranding=1&playsinline=1" title="YouTube video player" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`}
function serializeQueue(queueObj){return Object.entries(queueObj||{}).map(([id,item])=>({id,...item,addedAtMs:item?.addedAtMs||0})).sort(byTimestamp)}
function serializeChat(chatObj){return Object.entries(chatObj||{}).map(([id,item])=>({id,...item,addedAtMs:item?.addedAtMs||0})).sort(byTimestamp).slice(-80)}
function renderQueue(){ui.queueCount.textContent=String(state.queueItems.length);ui.queueEmpty.classList.toggle("hidden",state.queueItems.length>0);ui.queueList.innerHTML=state.queueItems.map((item,index)=>`<div class="queue-entry"><div class="queue-index">${index+1}</div><div class="queue-meta"><div class="queue-title">${escapeHtml(mediaText(item.title||item.videoId))}</div><div class="queue-subline">Added by ${escapeHtml(item.addedByName||"Guest")}${item.addedAtMs?` • ${escapeHtml(formatTime(item.addedAtMs))}`:""}</div></div><div class="room-inline">${state.isHost?`<button class="icon-btn" type="button" data-queue-play="${escapeHtml(item.id)}" title="Play now" aria-label="Play queued video"><svg width="15" height="15" viewBox="0 0 16 16"><path fill="currentColor" d="M4 2v12l10-6z"/></svg></button><button class="icon-btn" type="button" data-queue-remove="${escapeHtml(item.id)}" title="Remove">×</button>`:`<button class="icon-btn" type="button" data-queue-remove="${escapeHtml(item.id)}" title="Remove own item" ${item.addedBy!==state.userId?"disabled":""}>×</button>`}</div></div>`).join("");if(ui.nextButton) ui.nextButton.disabled=!(state.isHost&&state.queueItems.length)}
function renderChat(){ui.chatEmpty.classList.toggle("hidden",state.chatItems.length>0);ui.chatFeed.innerHTML=state.chatItems.map(item=>`<div class="chat-message ${item.userId===state.userId?"self":""}"><div class="chat-meta">${escapeHtml(item.userName||"Guest")}${item.addedAtMs?` • ${escapeHtml(formatTime(item.addedAtMs))}`:""}</div><div class="chat-body">${escapeHtml(item.text||"")}</div></div>`).join("");ui.chatFeed.scrollTop=ui.chatFeed.scrollHeight}
async function inspectVideo(input){
  const link=directLink(input.trim());
  if(link){
    let title=link.pathname.split('/').pop();
    try{title=decodeURIComponent(title)}catch{}
    return {videoId:'media:'+link.href,title,embeddableHint:true,url:link.href};
  }
  const videoId=extractVideoId(input);if(!videoId) throw new Error("Enter a YouTube link, video ID or direct HTTPS media link.");let title=videoId;let embeddableHint=true;try{const res=await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`);if(res.ok){const data=await res.json();title=data.title||videoId}else if([401,403,404].includes(res.status)){embeddableHint=false;throw new Error("This video looks private, restricted, or unavailable for embeds.")}}catch(error){if(error.message.includes("restricted")||error.message.includes("unavailable")) throw error}return {videoId,title,embeddableHint,url:input.trim()}}
async function writeRoomPatch(patch){if(!state.roomRef)return;const next={updatedAt:serverTimestamp()};Object.entries(patch).forEach(([key,value])=>{next[key]=value});await update(state.isHost && patch.status ? commandRoom() : state.roomRef,next)}
async function addQueueItem(fromToolbar=false){if(!state.roomRef){toast("Create or join a room first.","info");return}refreshUserName();const sourceInput=fromToolbar?ui.videoUrlInput:ui.queueUrlInput;const value=sourceInput.value.trim();if(!value){toast("Paste a public media link first.","error");return}ui.addQueueButton.disabled=true;if(fromToolbar) ui.queueVideoButton.disabled=true;try{const video=await inspectVideo(value);const itemId=makeKey("queue");await writeRoomPatch({[`queue/${itemId}`]:{videoId:video.videoId,title:video.title,url:video.url,addedBy:state.userId,addedByName:state.userName,addedAtMs:Date.now()}});sourceInput.value="";sourceInput.dispatchEvent(new Event("input"));toast(`${video.title} added to queue.`,"success")}catch(error){toast(error.message||"Could not queue this video.","error",4500)}finally{ui.addQueueButton.disabled=!state.roomId;if(fromToolbar) ui.queueVideoButton.disabled=!(state.roomId&&state.isHost)}}
async function consumeQueueItem(itemId){if(!state.isHost||!state.roomRef)return null;const item=state.queueItems.find(entry=>entry.id===itemId);if(!item)return null;await writeRoomPatch({[`queue/${itemId}`]:null});return item}
async function unlockGuestSync(){if(state.isHost||state.guestPending||!state.roomRef)return;const session=state.roomRef;if(!state.playerReady||!state.player){log("unlockGuestSync: player not ready yet, waiting…");const ready=await waitForPlayerReady(12000);if(!ready){log("unlockGuestSync: waitForPlayerReady timed out");toast("Player failed to initialise. Refresh the page.","error");return}}if(session!==state.roomRef)return;ui.unlockSyncButton.disabled=true;log("unlockGuestSync: guestUnlocked=true, attempting autoplay unlock…");try{state.player.mute();state.player.playVideo();await new Promise(r=>setTimeout(r,380));if(session!==state.roomRef)return;state.player.pauseVideo();state.player.unMute();log("unlockGuestSync: mute/play/pause sequence completed");}catch(e){log("unlockGuestSync: mute/play/pause failed (autoplay policy?), continuing anyway:",e);}if(session!==state.roomRef)return;state.guestUnlocked=true;memberReady();updateRoomUi();toast("Guest sync is enabled on this device.","success");setOverlay("Guest sync enabled","This device is ready. When the host presses play, playback should start here too.",false);if(state.lastRoom&&state.lastRoom.videoId){log("unlockGuestSync: room already has video, calling schedulePlayback");schedulePlayback(state.lastRoom);}}
async function sendSystemMessage(text){if(!state.roomRef)return;const id=makeKey("msg");await writeRoomPatch({[`messages/${id}`]:{userId:"system",userName:"SyncWave",text,addedAtMs:Date.now()}})}
// Use a different anonymous identity for each running tab. Both SDK
// connections need the same identity so host commands have the same rights.
let sessionAuth, writerAuth, connecting=false, presence, handingOver=false;
const elById=id=>document.getElementById(id);
const roster=elById('peopleDialog'), confirmHost=elById('confirmHost');
let targetId='';
async function identify(){
  if(!sessionAuth){
    sessionAuth=initializeAuth(app,{persistence:inMemoryPersistence});
    const writer=initializeApp(firebaseConfig,'syncwave-commands');
    writerAuth=initializeAuth(writer,{persistence:inMemoryPersistence});
    commandDb=getDatabase(writer);
  }
  const user=sessionAuth.currentUser || (await signInAnonymously(sessionAuth)).user;
  await updateCurrentUser(writerAuth,user);
  state.userId=deviceId=user.uid;
}
async function startSession(create){
  if(connecting||state.roomRef)return;
  connecting=true;
  const btn=create?ui.createRoomButton:ui.joinRoomButton, label=btn.textContent;
  ui.createRoomButton.disabled=ui.joinRoomButton.disabled=true;
  btn.textContent='Connecting…';
  try{
    await identify();
    await (create?createRoom():joinRoom());
  }catch(error){
    const message=error.code?.startsWith('auth/')?
      'Could not sign in. Check the connection and enable Anonymous sign-in in Firebase.':
      /permission/i.test(error.message)?'Room access denied. Check the v15 Firebase rules.':
      'Could not connect to the room. Check your connection and try again.';
    toast(message,'error',6500);
    if(state.roomRef)await resetSession(false);
  }finally{
    connecting=false;
    btn.textContent=label;
    ui.createRoomButton.disabled=ui.joinRoomButton.disabled=false;
  }
}
async function registerMember(){
  const session=state.roomRef;
  if(!session||state.guestPending||!sessionAuth)return;
  const path='members/'+deviceId;
  const handle=presence=onDisconnect(child(session,path));
  await handle.remove();
  if(session!==state.roomRef||handle!==presence)return;
  await update(session,{[path]:{name:state.userName,ready:state.isHost||state.guestUnlocked}});
}
function memberReady(){
  if(!sessionAuth||!state.roomRef||state.guestPending)return;
  update(state.roomRef,{['members/'+deviceId+'/ready']:true}).catch(()=>toast('Could not update device readiness.','info'));
}
async function createRoom(){
  refreshUserName();
  const id=makeRoomId(), room=roomRef(id);
  const result=await runTransaction(room,current=>current?undefined:{
    roomId:id,hostId:deviceId,hostName:state.userName,videoId:'',title:'',status:'idle',
    seekTo:0,playAt:0,requirePermission:ui.requirePermissionToggle.checked,
    members:{[deviceId]:{name:state.userName,ready:true}},updatedAt:serverTimestamp()
  },{applyLocally:false});
  if(!result.committed)return toast('This ID is in use. Tap Create room again.','info');
  Object.assign(state,{guestUnlocked:false,guestPending:false,isHost:true,roomId:id,roomRef:room,
    lastVideoId:'',queueItems:[],chatItems:[],joinRequests:[]});
  await registerMember();
  updateRoomUi();subscribeRoom();
  setOverlay('Your room is ready','Share the invite link or choose a video.',true);
  sendSystemMessage(state.userName+' created the room.').catch(()=>{});
  toast('Room '+id+' is ready.','success');
}
async function joinRoom(){
  refreshUserName();
  const id=normalizeRoomId(ui.joinRoomInput.value);
  if(!/^[A-Z]{3,8}-[0-9]{4}$/.test(id))return toast('Enter the full room ID, for example WAVE-1234.','error');
  const session=roomRef(id);
  const permission=(await get(child(session,'requirePermission'))).val();
  if(typeof permission!=='boolean')return toast('Room not found. Check the ID and that everyone uses v15.','error');
  const pending=permission && !(await get(child(session,'joinRequests/'+deviceId+'/approved'))).val();
  if(pending)await update(session,{['joinRequests/'+deviceId]:{userId:deviceId,userName:state.userName,requestedAt:serverTimestamp()}});
  Object.assign(state,{isHost:false,roomId:id,roomRef:session,lastVideoId:'',guestPending:pending,guestUnlocked:false});
  if(!pending)await registerMember();
  updateRoomUi();
  ui.pendingNotice?.classList.toggle('hidden',!pending);
  if(pending){
    toast('Waiting for the host to approve your request.','info');
    // Watch only this request until the host grants room access.
    state.roomUnsub=onValue(child(session,'joinRequests/'+deviceId),async snap=>{
      if(session!==state.roomRef||!state.guestPending)return;
      if(!snap.exists()){
        toast('The host declined your request or closed the room.','info');
        resetSession(false);return;
      }
      if(!snap.val().approved)return;
      cleanupSubscription();
      state.guestPending=false;
      try{
        await registerMember();
        if(session!==state.roomRef)return;
        ui.pendingNotice?.classList.add('hidden');
        updateRoomUi();subscribeRoom();
        sendSystemMessage(state.userName+' joined the room.').catch(()=>{});
        toast('You’re in.','success');
      }catch{
        if(state.roomRef===session){toast('Could not join. Try again.','error');resetSession(false)}
      }
    });
    return;
  }
  subscribeRoom();
  sendSystemMessage(state.userName+' joined the room.').catch(()=>{});
  toast('Joined room '+id+'.','success');
}
async function approveJoinRequest(userId){
  if(!state.isHost||!state.roomRef||!state.joinRequests.some(r=>r.userId===userId))return;
  await update(state.roomRef,{['joinRequests/'+userId+'/approved']:true});
  toast('Guest approved.','success');
}
function closePeople(){
  targetId='';
  confirmHost.close();roster.close();
}
function renderPeople(){
  if(!roster.open)return;
  const room=state.lastRoom, list=elById('roomPeople');
  const peers=Object.entries(room?.members||{}).sort(([a],[b])=>Number(b===room.hostId)-Number(a===room.hostId));
  list.replaceChildren();
  for(const [id,person] of peers){
    const self=id===deviceId, host=id===room.hostId;
    const row=document.createElement('li'), avatar=document.createElement('i');
    const info=document.createElement('div'), name=document.createElement('strong'), label=document.createElement('small');
    const text=String(person.name||'Guest');
    avatar.textContent=[...text][0].toUpperCase();
    name.textContent=text+(self?' (you)':'');
    label.textContent=host?'Host':person.ready?'Guest':'Guest · Sync off';
    info.append(name,label);row.append(avatar,info);
    if(state.isHost&&!self&&!host){
      const action=document.createElement('button');
      action.textContent='Make host';action.disabled=!person.ready||handingOver;
      action.onclick=()=>{
        targetId=id;
        elById('handoffName').textContent=text;
        elById('handoffProblem').textContent='';
        confirmHost.showModal();
      };
      row.append(action);
    }
    list.append(row);
  }
  elById('peopleNote').textContent=!state.isHost?'The host controls playback and the light show.':
    peers.length<2?'Invite someone to share this room.':
    peers.some(([id,p])=>id!==deviceId&&!p.ready)?'Guests can take over once they enable Guest Sync.':
    'Choose Make host to pass control of the room.';
  if(confirmHost.open&&(!state.isHost||!room.members?.[targetId]?.ready)){
    confirmHost.close();
    elById('peopleNote').textContent='That guest is no longer available.';
  }
}
function showPeople(){
  if(!state.roomRef||state.guestPending)return;
  roster.showModal();renderPeople();
}
elById('viewerChip').onclick=showPeople;
elById('peopleClose').onclick=closePeople;
elById('cancelTransfer').onclick=()=>confirmHost.close();
window.addEventListener('roomexit',closePeople);
elById('doTransfer').onclick=async()=>{
  const session=state.roomRef, room=state.lastRoom, id=targetId, problem=elById('handoffProblem');
  if(!session||!state.isHost||handingOver||room?.hostId!==deviceId||id===deviceId||!room.members?.[id]?.ready)return;
  if(recovering||pendingCommand||state.pendingPlayTimer||room.status==='preparing'||ui.loadVideoButton.disabled&&ui.loadVideoButton.textContent.includes('Loading')){
    problem.textContent='Wait for playback and the room connection to settle, then try again.';return;
  }
  handingOver=true;
  elById('doTransfer').disabled=true;
  // No speculative role change. Only the room listener switches roles.
  // The database rules check the current host and target in this atomic write.
  try{
    await update(commandRoom(),{hostId:id,hostName:room.members[id].name,updatedAt:serverTimestamp()});
    if(state.roomRef===session)closePeople();
  }catch{
    if(state.roomRef===session)problem.textContent='Could not transfer control. Check that the guest is still connected.';
  }finally{
    handingOver=false;elById('doTransfer').disabled=false;
  }
};
function followOwner(room){
  if(!room.hostId||state.guestPending)return;
  const host=room.hostId===deviceId;
  ui.requirePermissionToggle.checked=!!room.requirePermission;
  if(host===state.isHost)return;
  const volume=elById(host?'guestVolSlider':'hostVolSlider').value;
  state.isHost=host;
  state.guestUnlocked=true;
  state.lastGuestVolume=room.guestVolume;
  pendingCommand=null;loadVersion++;
  ui.loadVideoButton.disabled=false;ui.loadVideoButton.textContent='Load';
  elById(host?'hostVolSlider':'guestVolSlider').value=volume;
  elById(host?'hostVolVal':'guestVolVal').textContent=volume;
  elById('guestVolCtrl').value=room.guestVolume??100;
  elById('guestVolCtrlVal').textContent=room.guestVolume??100;
  elById('customController').classList.toggle('hidden',!host||!room.videoId);
  ui.joinRequestsPanel?.classList.add('hidden');
  elById('lightPanel').close();qrDialog.close();closePeople();
  updateRoomUi();renderQueue();
  if(!room.videoId)setOverlay(host?'Choose a track':'Waiting for host',
    host?'Search YouTube or paste a media link.':'The host’s video will appear here.',true);
  enablePlayback(Boolean(host&&room.videoId&&state.playerReady));
  setPlayIcon(room.status==='playing');
  toast(host?'You’re now the host.':room.hostName+' is now the host.','success',3600);
}
async function denyJoinRequest(userId){if(!state.isHost||!state.roomRef) return;const req=state.joinRequests.find(r=>r.userId===userId);if(!req) return;await update(state.roomRef,{[`joinRequests/${userId}`]:null,updatedAt:serverTimestamp()});toast(`${req.userName} denied.`,"info")}
function renderJoinRequests(){if(!state.isHost) return;const pending=state.joinRequests.filter(r=>!r.approved);if(ui.joinRequestsPanel){ui.joinRequestsPanel.classList.toggle("hidden",pending.length===0)}if(ui.reqBadge) ui.reqBadge.textContent=String(pending.length);if(ui.joinRequestList){ui.joinRequestList.innerHTML=pending.map(r=>`<div class="req-entry"><span class="req-name">${escapeHtml(r.userName||"Guest")}</span><div class="req-btns"><button class="req-btn req-btn-allow" data-approve="${escapeHtml(r.userId)}">Allow</button><button class="req-btn req-btn-deny" data-deny="${escapeHtml(r.userId)}">Deny</button></div></div>`).join("")}}
function cleanupSubscription(){if(state.roomUnsub){state.roomUnsub();state.roomUnsub=null}}
async function loadVideoFromData(video){
  if(!state.isHost||!state.roomRef)return;
  pendingCommand=null;const session=state.roomRef, version=++loadVersion;
  cancelPlayback();
  ui.loadVideoButton.disabled=true;
  ui.loadVideoButton.innerHTML=loadingWave+" Loading…";
  state.lastVideoUrl=video.url||"";
  try{
    const ready=video.videoId.startsWith("media:")||await waitForPlayerReady();
    if(session!==state.roomRef||version!==loadVersion||!state.isHost)return;
    if(!ready){toast("Player unavailable. Reload and try again.","error");return}
    await writeRoomPatch({videoId:video.videoId,title:video.title||video.videoId,status:"paused",seekTo:0,playAt:0});
  }catch(error){toast("Could not load the video.","error")}
  finally{if(version===loadVersion){ui.loadVideoButton.disabled=false;ui.loadVideoButton.textContent="Load"}}
}
async function loadVideo(){if(!state.isHost||!state.roomRef){toast("Only the host can load a video.","info");return}const raw=ui.videoUrlInput.value.trim();if(!raw){toast("Paste a YouTube or direct media link.","error");return}try{const video=await inspectVideo(raw);if(!video.embeddableHint) toast("This video may not allow embeds. If it fails, try another public video.","info",5000);await loadVideoFromData(video)}catch(error){toast(error.message||"Could not load this video.","error",5000)}}
let loadVersion=0, releaseTimer, cueTimer, fineTimer, manualUntil=0;
function finishCue(){
  if(!cueTimer)return;
  clearTimeout(cueTimer);cueTimer=null;
  if(state.guestUnlocked && state.lastRoom?.status==="playing")schedulePlayback(state.lastRoom);
}
function discardCue(){
  clearTimeout(cueTimer);cueTimer=null;
}
function cancelPlayback(){
  clearPreparation();
  timingReadout.textContent="Waiting for playback";
  clearTimeout(verifySeek);
  nextCorrection=0;
  clearPendingPlay();
  clearTimeout(releaseTimer);clearTimeout(fineTimer);manualUntil=0;
  stopDriftLoop();
  state.syncing=false;
}
function settlePlayer(){
  clearTimeout(releaseTimer);
  releaseTimer=setTimeout(()=>{state.syncing=false},300);
}
// Each tab has its own ID. Only acknowledgements for this particular
// preparation count, even if two plays use the same video and position.
let deviceId=makeKey("tab");
const readyLine=document.getElementById("readyLine");
let prep=null;
function clearPreparation(){
  if(prep){clearInterval(prep.poll);clearTimeout(prep.limit)}
  prep=null;
  readyLine.hidden=true;
}
function watchReady(){
  const room=state.lastRoom, task=prep;
  if(!task || task.sent || room?.commandId!==task.id || room.status!=="preparing")return;
  // Earlier builds could register screens that did not participate in playback.
  const lights=new Set(Object.entries(room.lightPhones||{})
    .filter(([,phone])=>phone?.music!==true).map(([id])=>id));
  const count=Object.entries(room.readyDevices||{}).filter(([key,id])=>(!room.hostId||room.members?.[key])&&!lights.has(key)&&id===task.id).length;
  const total=Math.max(1,(Number(room.viewers)||1)-lights.size);
  readyLine.hidden=false;
  readyLine.textContent=count+" of "+total+" players ready"+(!state.isHost&&!state.guestUnlocked?" · Tap Enable Guest Sync":"");
  if(state.isHost && count>=total && room.readyDevices?.[deviceId]===task.id)commitStart(task);
}
function commitStart(task){
  const room=state.lastRoom;
  if(task!==prep||task.sent||!state.isHost||pendingCommand||room?.commandId!==task.id||room.status!=="preparing")return;
  task.sent=true;
  clearInterval(task.poll);clearTimeout(task.limit);
  if(!task.localReady){
    toast("Host player still loading. Press Play when ready.","info");
    publishPlayback(room.seekTo,false);
    return;
  }
  readyLine.textContent="Scheduling playback…";
  publishPlayback(room.seekTo,true,room.leadMs,true);
}
function prepareRoom(room){
  if(prep?.id===room.commandId)return;
  clearPreparation();
  const task=prep={id:room.commandId,sent:false,localReady:false,started:false};
  setStatus("waiting","Preparing…");setPlayIcon(true);
  if(state.isHost)task.limit=setTimeout(()=>commitStart(task),4000);
  else task.limit=setTimeout(()=>{
    if(task!==prep)return;
    clearInterval(task.poll);
    readyLine.textContent="Waiting for the host to reconnect";
  },10000);
  watchReady();
  function inspect(){
    if(task!==prep || task.sent || task.localReady || state.lastRoom?.commandId!==task.id)return;
    const p=state.player;
    if(!state.playerReady || !p || state.guestPending || (!state.isHost&&!state.guestUnlocked) || cueTimer)return;
    const video=p.getVideoData?.()?.video_id;
    if(video && video!==room.videoId)return;
    const target=Math.max(0,(room.seekTo||0)+trim/1000);
    if(!task.started){
      task.started=true;
      state.syncing=true;
      if(p.getPlayerState()===1)p.pauseVideo();
      if(Math.abs(p.getCurrentTime()-target)>.055){
        p.seekTo(target,true);
        p.pauseVideo();
      }
      return;
    }
    const mode=p.getPlayerState();
    if((mode!==2 && mode!==5) || !Number.isFinite(p.getCurrentTime()) ||
       Math.abs(p.getCurrentTime()-target)>.20)return;
    task.localReady=true;
    clearInterval(task.poll);
    update(state.roomRef,{["readyDevices/"+deviceId]:task.id}).catch(()=>{
      if(prep===task)toast("Ready signal failed. Waiting for timeout.","info");
    });
  }
  task.poll=setInterval(inspect,100);
  inspect();
}

function schedulePlayback(room){
  if(room.status==="preparing"){prepareRoom(room);return}
  if(cueTimer && room?.status==="playing")return;
  if(!state.playerReady||!room?.videoId||state.guestPending||
     (!state.isHost&&!state.guestUnlocked))return;
  cancelPlayback();
  const player=state.player;
  state.syncing=true;
  if(room.status!=="playing"||!room.playAt){
    player.pauseVideo();
    if(Math.abs(player.getCurrentTime()-(room.seekTo||0))>.08)player.seekTo(room.seekTo||0,true);
    setStatus("ready","Paused");setPlayIcon(false);settlePlayer();return;
  }
  // A negative trim at the start of a video cannot seek before zero.
  // Wait out only the part of the offset that the playhead cannot represent.
  const deadline=()=>room.playAt+Math.max(0,-trim-(room.seekTo||0)*1000);
  const delay=Math.max(0,deadline()-serverNow());
  if(delay>0){
    // Prepare both players at the requested position during the lead time.
    const start=localTarget(room);
    if(Math.abs(player.getCurrentTime()-start)>.055){
      player.seekTo(start,true);
      player.pauseVideo();
    }else if(player.getPlayerState()===1)player.pauseVideo();
    setStatus("waiting","Starting…");setPlayIcon(true);
  }
  function begin(){
    state.pendingPlayTimer=null;
    const remaining=deadline()-serverNow();
    if(remaining>0){state.pendingPlayTimer=setTimeout(begin,Math.min(200,remaining));return}
    const target=localTarget(room);
    if(Math.abs(player.getCurrentTime()-target)>.05)player.seekTo(target,true);
    player.playVideo();
    setStatus("waiting","Starting…");setPlayIcon(true);
    settlePlayer();startDriftLoop();
  }
  if(delay)state.pendingPlayTimer=setTimeout(begin,Math.min(200,delay));
  else begin();
}
function applyPlayback(room){
  if(!room||state.guestPending||!state.roomRef)return;
  cancelPlayback();
  deviceMedia.prepare(room.videoId);
  if(!room.videoId){
    discardCue();
    if(state.lastVideoId && state.playerReady)state.player.stopVideo();
    state.lastVideoId="";
    setStatus("waiting","Waiting");enablePlayback(false);
    setOverlay(state.isHost?"Load a YouTube video":"Waiting for host",
      state.isHost?"Search YouTube or paste a media link.":"The host’s video will appear here.",true);
    return;
  }
  if(!state.playerReady){if(room.status==="preparing")prepareRoom(room);return} // onReady applies only the latest snapshot
  if(room.videoId!==state.lastVideoId){
    discardCue();
    state.lastVideoId=room.videoId;
    if(!state.isHost)cueTimer=setTimeout(finishCue,700);
    state.player.cueVideoById({videoId:room.videoId,startSeconds:room.seekTo||0});
    showLoadedVideo(room.title||room.videoId);
    if(room.status==="paused"){setPlayIcon(false);setStatus("ready","Paused");return}
  }
  schedulePlayback(room);
}
function applyVolume(room){
  if(state.isHost||!state.playerReady||room?.guestVolume===undefined||
     room.guestVolume===state.lastGuestVolume)return;
  state.lastGuestVolume=room.guestVolume;
  state.player.setVolume(room.guestVolume);
  document.getElementById("guestVolSlider").value=room.guestVolume;
  document.getElementById("guestVolVal").textContent=room.guestVolume;
}



function subscribeRoom(){cleanupSubscription();ensureYouTubeApi();let previous=null;const session=state.roomRef;
log("subscribeRoom: attaching listener to",state.roomRef?.key);
state.roomUnsub=onValue(state.roomRef,snap=>{
if(session!==state.roomRef)return;
const room=playbackSnapshot(snap.val());
if(state.isHost && pendingCommand && room?.commandId===pendingCommand.id)pendingCommand=null;
log("subscribeRoom: snapshot received — videoId="+room?.videoId+" status="+room?.status+" playerReady="+state.playerReady+" guestUnlocked="+state.guestUnlocked);
if(!room){toast("The room was removed.","info");resetSession(false);return}// ── Join requests (host side) ──────────────────────────────────
followOwner(room);
if(state.isHost){
  state.joinRequests=Object.values(room.joinRequests||{});
  renderJoinRequests();
}
const changed=key=>!previous||JSON.stringify(previous[key])!==JSON.stringify(room[key]);
state.lastRoom=room;
if(changed("members")||changed("hostId"))renderPeople();
if(room.status!=="playing")document.getElementById("mediaResume").hidden=true;
concert.receive(room);
if(changed("viewers"))ui.viewerCount.textContent=String(room.viewers||0);
if(changed("queue")){
  state.queueItems=serializeQueue(room.queue);renderQueue();
  ui.nextButton.disabled=!(state.isHost&&state.queueItems.length);
  document.dispatchEvent(new Event("roomui"));
}
if(changed("messages")){state.chatItems=serializeChat(room.messages);renderChat()}
if(changed("title")){
  displayTitle(room.title||"No video loaded yet");
}
applyVolume(room);
const playbackChanged=["videoId","status","playAt","seekTo","commandId"].some(changed);
const syncRequested=previous && changed("syncRequest") && room.syncRequest &&
  room.syncRequest.command===(room.commandId||"legacy");
previous=room;
if(!playbackChanged && room.status==="preparing")watchReady();
if(syncRequested&&!playbackChanged)checkLocalSync();
if(playbackChanged){
  if(state.isHost && pendingCommand && pendingCommand.id!==room.commandId)return;
  applyPlayback(room);
}
},()=>{
  if(session!==state.roomRef)return;
  toast('Room access ended. Please rejoin.','info');resetSession(false);
})}
// The write promise never starts a player. Only subscribeRoom can schedule it.
async function publishPlayback(position,resume,leadMs=syncProfile().playDelay,commit=false){
  if(recovering){toast("Reconnect before changing playback.","info");return false}
  const session=state.roomRef;
  if(!session||!state.isHost||!state.lastVideoId||!Number.isFinite(position))return false;
  const command={id:makeKey("cmd"),resume,position:Math.max(0,position)};
  pendingCommand=command;
  if(!resume || !commit)cancelPlayback();
  setStatus("waiting",resume?"Waiting for server…":"Pausing…");
  setPlayIcon(resume);
  try{
    await update(commandRoom(),{
      clockProtocol:2,commandId:command.id,status:resume?(commit?"playing":"preparing"):"paused",
      seekTo:command.position,playAt:resume&&commit?serverTimestamp():0,
      readyDevices:null,
      leadMs:resume?leadMs:0,updatedAt:serverTimestamp()
    });
    return true;
  }catch(error){
    if(session===state.roomRef && pendingCommand===command){
      pendingCommand=null;
      if(state.lastRoom?.status==="preparing"){
        cancelPlayback();
        setPlayIcon(false);
        setStatus("waiting","Press Pause to cancel");
      }else applyPlayback(state.lastRoom);
      toast("Server could not confirm the command. Try again.","error");
    }
    return false;
  }
}
function togglePlayback(){
  if(!state.playerReady||!state.isHost||!state.roomRef||!state.lastRoom)return;
  const playing=pendingCommand?.resume ?? (["playing","preparing"].includes(state.lastRoom.status));
  const position=pendingCommand?.position ?? ((state.pendingPlayTimer||state.lastRoom.status==="preparing")
    ? state.lastRoom.seekTo : Math.max(0,state.player.getCurrentTime()-(playing?trim/1000:0)));
  return publishPlayback(position,!playing);
}

async function playNextFromQueue(){if(!state.isHost){toast("Only the host can play the next queued video.","info");return}const next=state.queueItems[0];if(!next){toast("Queue is empty.","info");return}await consumeQueueItem(next.id);await loadVideoFromData(next)}
async function removeQueueItem(itemId){const item=state.queueItems.find(entry=>entry.id===itemId);if(!item||!state.roomRef) return;if(!state.isHost&&item.addedBy!==state.userId){toast("You can remove only your own queued item.","info");return}await writeRoomPatch({[`queue/${itemId}`]:null})}
async function sendChatMessage(){if(!state.roomRef){toast("Join a room first.","info");return}refreshUserName();const text=ui.chatInput.value.trim();if(!text) return;const id=makeKey("msg");await writeRoomPatch({[`messages/${id}`]:{userId:state.userId,userName:state.userName,text:text.slice(0,180),addedAtMs:Date.now()}});ui.chatInput.value=""}
async function resetSession(updateViewer=true){
const session=state.roomRef, wasHost=state.isHost, leavingId=deviceId, handle=presence;
presence=null;
concert.reset();cleanupSubscription();pendingCommand=null;discardCue();cancelPlayback();if(state.playerReady){state.player.stopVideo();state.player.unMute()}deviceMedia.release();state.lastRoom=null;state.lastGuestVolume=undefined;
loadVersion++;ui.loadVideoButton.disabled=false;ui.loadVideoButton.textContent="Load";
document.getElementById("customController").classList.add("hidden");if(updateViewer&&session&&!recovering){
  try{
    if(wasHost){
      // A racing transfer wins over a stale delete. Rules also check ownership.
      // An uncached first read can be null. Let the server compare it
      // and retry with the current room before deciding to abort.
      const result=await runTransaction(session,data=>!data||data.hostId===leavingId?null:undefined,{applyLocally:false});
      if(!result.committed&&result.snapshot.exists())await remove(child(session,'members/'+leavingId));
    }else{
      await update(session,{['members/'+leavingId]:null,['joinRequests/'+leavingId]:null});
    }
    await handle?.cancel();
  }catch{toast('Could not confirm leaving the room.','info')}
}
state.isHost=false;state.roomId="";state.roomRef=null;state.lastVideoId="";state.lastVideoTitle="";state.guestUnlocked=false;state.guestPending=false;state.joinRequests=[];updateRoomUi();renderQueue();renderChat();if(ui.pendingNotice) ui.pendingNotice.classList.add("hidden");if(ui.joinRequestsPanel) ui.joinRequestsPanel.classList.add("hidden");ui.viewerCount.textContent="0";ui.videoTitle.textContent="No video loaded yet";if(ui.nowbarTitle) ui.nowbarTitle.textContent="Nothing playing";setStatus("waiting","Not connected");enablePlayback(false);setPlayIcon(false);setOverlay("Ready when you are","Create or join a room. Once the host loads a video, synced playback will appear here.",true);}
async function copyRoomId(){if(!state.roomId)return;try{const invite=state.isHost?getInviteLink(state.roomId):state.roomId;await navigator.clipboard.writeText(invite);toast(state.isHost?"Guest invite link copied.":"Room ID copied.","success")}catch{toast("Clipboard access failed.","error")}}
function handlePlayerError(event){if(deviceMedia.active)return;setStatus("waiting","Video unavailable");const messages={2:"The video ID or URL is invalid.",5:"This browser cannot play the video.",100:"This video is unavailable.",101:"This video cannot be embedded. Try another video.",150:"This video cannot be embedded. Try another video.",153:"This video is not allowed in an embedded player. Try another public video."};const message=messages[event.data]||`YouTube error ${event.data}`;toast(message,"error",5000);setOverlay("Video Cannot Be Loaded",message,true);if([101,150,153].includes(event.data)&&state.lastVideoId){setOverlayAction("Open on YouTube",getVideoWatchUrl(state.lastVideoId),true)}ui.loadVideoButton.disabled=false;ui.loadVideoButton.textContent="Load";setStatus("waiting","Waiting")}
function onPlayerStateChange(event){
  if(event.target&&event.target!==state.player)return;
  if(event.data===1){
    document.getElementById('mediaResume').hidden=true;
    if(!deviceMedia.active)suppressCaptions(state.player);
  }
  if(event.data===2&&state.lastRoom?.status==='playing'&&concert.localPause())return;
  if(state.lastRoom?.status==="preparing")return;
  if(state.lastRoom?.status==="playing"&&!state.pendingPlayTimer){
    if(event.data===3){setStatus("waiting","Buffering…");timingReadout.textContent="Buffering…"}
    if(event.data===1){setStatus("ready","Playing");timingReadout.textContent="Checking…";probeStart()}
  }
  if(event.data===5)finishCue();if(state.isHost){if(state.syncing||pendingCommand||!state.roomRef||!state.lastRoom)return;if(event.data===2&&state.lastRoom.status==="playing"){stopDriftLoop();update(commandRoom(),{status:"paused",seekTo:state.player.getCurrentTime(),playAt:0,updatedAt:serverTimestamp()});setPlayIcon(false);setStatus("ready","Paused")}if(event.data===1){setPlayIcon(true);setStatus("ready","Playing")}if(event.data===0){stopDriftLoop();if(state.queueItems.length>0){playNextFromQueue();}else{update(commandRoom(),{status:"paused",seekTo:0,playAt:0,updatedAt:serverTimestamp()});setPlayIcon(false);setStatus("ready","Ended");}}return;}if(!state.isHost){if(event.data===0){stopDriftLoop();clearPendingPlay();setPlayIcon(false);setStatus("waiting","Waiting for host");return;}if(event.data===1&&!state.syncing){setPlayIcon(true);setStatus("ready","Playing");}if(event.data===2&&!state.syncing){setPlayIcon(false);}}}
function ensureYouTubeApi(){if(state.ytApiRequested||window.YT?.Player)return;state.ytApiRequested=true;const script=document.createElement("script");script.src="https://www.youtube.com/iframe_api";script.async=true;script.onerror=()=>{if(deviceMedia.active)return;ui.controlHelp.textContent="YouTube player script failed to load. Check your internet connection and refresh.";toast("YouTube player script failed to load.","error",5000)};document.head.appendChild(script)}
function initYouTubePlayer(){
  if(state.playerBootstrapped||!window.YT?.Player)return;
  state.playerBootstrapped=true;
  const playerVars={autoplay:0,controls:0,rel:0,playsinline:1,enablejsapi:1,disablekb:1,fs:0,cc_load_policy:0};
  const origin=getPlayerOrigin();
  if(origin)playerVars.origin=origin;
  youtubePlayer=new window.YT.Player("player",{
    width:"100%",height:"100%",playerVars,host:"https://www.youtube.com",
    events:{
      onReady:({target})=>{
        youtubePlayer=target;youtubeReady=true;
        suppressCaptions(target);
        if(deviceMedia.active){target.getIframe().hidden=true;return}
        state.player=target;state.playerReady=true;
        updateRoomUi();applyVolume(state.lastRoom);applyPlayback(state.lastRoom);
      },
      onApiChange:({target})=>suppressCaptions(target),
      onStateChange:onPlayerStateChange,
      onAutoplayBlocked:()=>{if(!deviceMedia.active)deviceMedia.blocked()},
      onError:handlePlayerError
    }
  });
  if(!deviceMedia.active)state.player=youtubePlayer;
}
window.onYouTubeIframeAPIReady=()=>initYouTubePlayer();

ui.hostMode.addEventListener("click",()=>setMode("host"));
ui.guestMode.addEventListener("click",()=>setMode("guest"));
ui.hostNameInput.addEventListener("input",()=>{localStorage.setItem(storageKeys.hostName,sanitizeName(ui.hostNameInput.value,"Host"));updateRoomUi()});
ui.guestNameInput.addEventListener("input",()=>{localStorage.setItem(storageKeys.guestName,sanitizeName(ui.guestNameInput.value,"Guest"));updateRoomUi()});
ui.syncPresetSelect.addEventListener("change",()=>{localStorage.setItem(storageKeys.syncPreset,ui.syncPresetSelect.value);applySyncPresetUi();if(state.lastRoom?.status==="playing")startDriftLoop();toast(`${syncProfile().label} sync mode enabled.`,"success",2200)});
ui.createRoomButton.addEventListener("click",()=>startSession(true));
ui.joinRoomButton.addEventListener("click",()=>startSession(false));
ui.loadVideoButton.addEventListener("click",loadVideo);
ui.queueVideoButton.addEventListener("click",()=>addQueueItem(true));
ui.addQueueButton.addEventListener("click",()=>addQueueItem(false));
ui.unlockSyncButton.addEventListener("click",unlockGuestSync);
ui.playPauseButton.addEventListener("click",togglePlayback);
if(ui.nowbarPlayBtn) ui.nowbarPlayBtn.addEventListener("click",togglePlayback);
if(ui.nextButton) ui.nextButton.addEventListener("click",playNextFromQueue);
ui.copyRoomButton.addEventListener("click",copyRoomId);
ui.leaveRoomButton.addEventListener("click",()=>resetSession(true));
ui.joinRoomInput.addEventListener("keydown",e=>{if(e.key==="Enter")startSession(false)});

ui.queueUrlInput.addEventListener("keydown",e=>{if(e.key==="Enter")addQueueItem(false)});
ui.chatInput.addEventListener("keydown",e=>{if(e.key==="Enter")sendChatMessage()});
ui.sendChatButton.addEventListener("click",sendChatMessage);
ui.queueList.addEventListener("click",async e=>{const playId=e.target.closest("[data-queue-play]")?.dataset.queuePlay;const removeId=e.target.closest("[data-queue-remove]")?.dataset.queueRemove;if(playId){const item=await consumeQueueItem(playId);if(item) await loadVideoFromData(item)}if(removeId) await removeQueueItem(removeId)});
// Join request approve/deny delegation
if(ui.joinRequestList){ui.joinRequestList.addEventListener("click",async e=>{const approveId=e.target.closest("[data-approve]")?.dataset.approve;const denyId=e.target.closest("[data-deny]")?.dataset.deny;if(approveId) await approveJoinRequest(approveId);if(denyId) await denyJoinRequest(denyId)})}
// Allow host to toggle permission setting live while in a room
if(ui.requirePermissionToggle){ui.requirePermissionToggle.addEventListener("change",async()=>{if(state.isHost&&state.roomRef){await update(state.roomRef,{requirePermission:ui.requirePermissionToggle.checked,updatedAt:serverTimestamp()});toast(ui.requirePermissionToggle.checked?"Guests now require approval to join.":"Guests can join freely.","success",2500)}})}
window.addEventListener("beforeunload",()=>{if(state.roomRef)resetSession(true)});

// Load YouTube on room entry via subscribeRoom.


const startup=getStartupRoom();
syncNameInputs();
applySyncPresetUi();
if(window.location.protocol==="file:"){setOverlay("Opening local server app","Redirecting to http://localhost:8000 so YouTube playback works correctly.",true);setOverlayAction("Open localhost app",getHostedLocalUrl(),true);ui.controlHelp.textContent="Redirecting to the local server app...";setTimeout(openHostedApp,350)}
if(startup.roomId) ui.joinRoomInput.value=normalizeRoomId(startup.roomId);
document.getElementById("connection").textContent="";
if(startup.mode==="guest"||startup.roomId)setMode("guest");else setMode("host");
updateRoomUi();
setStatus("waiting","Not connected");
renderQueue();
renderChat();


// ════════════════════════════════════════════════════════════════
// CUSTOM CONTROLLER
// 1. Seekbar + Play/Pause + Rewind/Forward (host only)
// 2. Host volume + Guest volume control
// 3. Fullscreen button
// ════════════════════════════════════════════════════════════════
(function() {

  // DOM refs
  var wrap    = document.getElementById('customController');
  var track   = document.getElementById('ccBarTrack');
  var fill    = document.getElementById('ccBarFill');
  var thumb   = document.getElementById('ccBarThumb');
  var playBtn = document.getElementById('ccPlay');
  var rewind  = document.getElementById('ccRewind');
  var fwd     = document.getElementById('ccForward');
  var curEl   = document.getElementById('ccCurrentTime');
  var durEl   = document.getElementById('ccDuration');
  var hostVol = document.getElementById('hostVolSlider');
  var hostVolVal = document.getElementById('hostVolVal');
  var guestVolCtrl = document.getElementById('guestVolCtrl');
  var guestVolCtrlVal = document.getElementById('guestVolCtrlVal');
  var fsBtn   = document.getElementById('ccFullscreen');
  var guestFsBtn = document.getElementById('guestFullscreen');
  var qualitySelect = document.getElementById('qualitySelect');
  var guestVolSlider = document.getElementById('guestVolSlider');
  var guestVolVal    = document.getElementById('guestVolVal');
  var videoCont = document.querySelector('.video-container');

  var dragging = false;
  var wasPlaying = false;
  var ticker = null;

  // ── Format seconds to m:ss ──────────────────────────────────
  function fmt(s) {
    if (!s || isNaN(s)) return '0:00';
    var m = Math.floor(s / 60);
    var sec = Math.floor(s % 60);
    return m + ':' + (sec < 10 ? '0' : '') + sec;
  }

  // ── Update progress bar ─────────────────────────────────────
  function updateBar(cur, dur) {
    if (!dur) return;
    var pct = Math.min((cur / dur) * 100, 100);
    if (fill)  fill.style.width = pct + '%';
    if (thumb) thumb.style.left = pct + '%';
    if (curEl) curEl.textContent = fmt(cur);
    if (durEl) durEl.textContent = fmt(dur);
  }

  // ── Sync play button icon ───────────────────────────────────
  function syncIcon() {
    if (!playBtn || !state.playerReady || !state.player) return;
    try {
      var s = state.player.getPlayerState();
      playBtn.textContent = (s === 1) ? '⏸' : '▶'; // 1 = PLAYING
    } catch(e) {}
  }

  // ── Ticker: update bar every 500ms ─────────────────────────
  function startTick() {
    if (ticker) return;
    ticker = setInterval(function() {
      if (!state.playerReady || !state.player || dragging) return;
      try {
        updateBar(state.player.getCurrentTime(), state.player.getDuration());
        syncIcon();
      } catch(e) {}
    }, 500);
  }

  function stopTick() {
    if (ticker) { clearInterval(ticker); ticker = null; }
  }

  function refreshTicker(){
    if(state.roomRef && state.isHost && !document.hidden)startTick();
    else stopTick();
  }
  document.addEventListener("roomui",refreshTicker);
  document.addEventListener("visibilitychange",refreshTicker);


  // ── Get seek position from mouse/touch X ───────────────────
  function getPosFromX(clientX) {
    if (!track || !state.player) return 0;
    var rect = track.getBoundingClientRect();
    var x = Math.max(0, Math.min(clientX - rect.left, rect.width));
    return (x / rect.width) * (state.player.getDuration() || 0);
  }

  // ── Push seek + resume to Firebase ─────────────────────────
  function pushSeekAndResume(seekTo,resume){
    return publishPlayback(seekTo,resume);
  }























  // ── Play / Pause button ─────────────────────────────────────
  if (playBtn) {
    playBtn.addEventListener('click', function() {
      if (!state.isHost || !state.playerReady) return;
      togglePlayback();
      setTimeout(syncIcon, 400);
    });
  }

  // ── Rewind 10s ──────────────────────────────────────────────
  if (rewind) {
    rewind.addEventListener('click', async function() {
      if (!state.isHost || !state.playerReady || !state.roomRef) return;
      var playing = state.player.getPlayerState() === 1;
      var seekTo = Math.max(0, state.player.getCurrentTime() - 10);
      state.syncing = true;
      await pushSeekAndResume(seekTo, playing);
    });
  }

  // ── Forward 10s ─────────────────────────────────────────────
  if (fwd) {
    fwd.addEventListener('click', async function() {
      if (!state.isHost || !state.playerReady || !state.roomRef) return;
      var playing = state.player.getPlayerState() === 1;
      var dur = state.player.getDuration();
      var seekTo = Math.min(state.player.getCurrentTime() + 10, dur - 1);
      state.syncing = true;
      await pushSeekAndResume(seekTo, playing);
    });
  }

  // ── Seekbar — mouse ─────────────────────────────────────────
  if (track) {
    track.addEventListener('mousedown', function(e) {
      if (!state.isHost || !state.playerReady) return;
      dragging = true;
      wasPlaying = (state.player.getPlayerState() === 1);
      state.syncing = true;
      if (wasPlaying) state.player.pauseVideo();
      updateBar(getPosFromX(e.clientX), state.player.getDuration());
    });

    document.addEventListener('mousemove', function(e) {
      if (!dragging) return;
      updateBar(getPosFromX(e.clientX), state.player ? state.player.getDuration() : 0);
    });

    document.addEventListener('mouseup', async function(e) {
      if (!dragging) return;
      dragging = false;
      if (!state.isHost || !state.playerReady || !state.roomRef) { state.syncing = false; return; }
      await pushSeekAndResume(getPosFromX(e.clientX), wasPlaying);
    });

    // ── Seekbar — touch ───────────────────────────────────────
    track.addEventListener('touchstart', function(e) {
      if (!state.isHost || !state.playerReady) return;
      dragging = true;
      wasPlaying = (state.player.getPlayerState() === 1);
      state.syncing = true;
      if (wasPlaying) state.player.pauseVideo();
    }, { passive: true });

    track.addEventListener('touchmove', function(e) {
      if (!dragging) return;
      updateBar(getPosFromX(e.touches[0].clientX), state.player ? state.player.getDuration() : 0);
    }, { passive: true });

    track.addEventListener('touchend', async function(e) {
      if (!dragging) return;
      dragging = false;
      if (!state.isHost || !state.playerReady || !state.roomRef) { state.syncing = false; return; }
      await pushSeekAndResume(getPosFromX(e.changedTouches[0].clientX), wasPlaying);
    });
  }

  // ── Host Volume ─────────────────────────────────────────────
  if (hostVol) {
    hostVol.addEventListener('input', function() {
      var v = parseInt(hostVol.value);
      if (hostVolVal) hostVolVal.textContent = v;
      if (state.playerReady && state.player) state.player.setVolume(v);
    });
  }

  // ── Guest Volume (host sets via Firebase) ───────────────────
  if (guestVolCtrl) {let volumeTimer;
    guestVolCtrl.addEventListener('input', async function() {
      var v = parseInt(guestVolCtrl.value);
      if (guestVolCtrlVal) guestVolCtrlVal.textContent = v;
      clearTimeout(volumeTimer);
      const session=state.roomRef;
      volumeTimer=setTimeout(()=>{
        if(session && session===state.roomRef && state.isHost)
          update(session,{guestVolume:v}).catch(()=>toast("Volume update failed.","error"));
      },100);
    });
  }

  // ── Guest's own volume ───────────────────────────────────────
  if (guestVolSlider) {
    guestVolSlider.addEventListener('input', function() {
      var v = parseInt(guestVolSlider.value);
      if (guestVolVal) guestVolVal.textContent = v;
      if (state.playerReady && state.player) state.player.setVolume(v);
    });
  }

  // ── Fullscreen (host) ────────────────────────────────────────
  if (fsBtn && videoCont) {
    fsBtn.addEventListener('click', function() {
      if (!document.fullscreenElement) {
        videoCont.requestFullscreen().catch(function() {});
      } else {
        document.exitFullscreen();
      }
    });
    document.addEventListener('fullscreenchange', function() {
      if (fsBtn) fsBtn.textContent = document.fullscreenElement ? '✕' : '⛶';
      if (guestFsBtn) guestFsBtn.textContent = document.fullscreenElement ? '✕' : '⛶';
    });
  }

  // ── Fullscreen (guest) ───────────────────────────────────────
  if (guestFsBtn && videoCont) {
    guestFsBtn.addEventListener('click', function() {
      if (!document.fullscreenElement) {
        videoCont.requestFullscreen().catch(function() {});
      } else {
        document.exitFullscreen();
      }
    });
  }

  // ── Video Quality (host only) ────────────────────────────────
  if (qualitySelect) {
    qualitySelect.addEventListener('change', function() {
      var q = qualitySelect.value;
      if (!state.playerReady || !state.player) return;
      try {
        if (q === 'auto') {
          state.player.setPlaybackQuality('default');
        } else {
          state.player.setPlaybackQuality(q);
        }
      } catch(e) {}
    });









  }

})();

// ══════════════════════════════════════════════════════════════
//  YOUTUBE SEARCH FEATURE
// ══════════════════════════════════════════════════════════════
const YT_API_KEY = 'AIzaSyBOxzz4zxp0pTPNF1IrHvaCLLrq42MSIuo';

// Switch to Search once when a host enters. Room updates preserve the chosen tab.
function updateYtSearchVisibility(){
  const tab=document.getElementById('searchTab');
  const available=Boolean(state.isHost&&state.roomId);
  ui.ytSearchPanel.classList.toggle('hidden',!available);
  if(tab.hidden===available){
    tab.hidden=!available;
    if(available)tab.click();
    else document.querySelector('[data-section="queue"]').click();
  }
}

// ISO 8601 duration → "m:ss"
function parseDuration(iso) {
  if (!iso) return '';
  const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return '';
  const h = parseInt(m[1] || 0);
  const min = parseInt(m[2] || 0);
  const sec = parseInt(m[3] || 0);
  if (h > 0) return `${h}:${String(min).padStart(2,'0')}:${String(sec).padStart(2,'0')}`;
  return `${min}:${String(sec).padStart(2,'0')}`;
}

let searchVersion=0;
async function ytSearch(query) {
  const version=++searchVersion;
  const resultsEl = document.getElementById('ytResults');
  if (!resultsEl || !query.trim()) return;

  // Loading state
  resultsEl.innerHTML = '<div class="yt-loading"><div class="yt-spinner"></div><span>Searching…</span></div>';

  try {
    // Step 1: Search for video IDs
    const searchRes = await fetch(
      `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=8&q=${encodeURIComponent(query)}&key=${YT_API_KEY}&videoEmbeddable=true`
    );
    if (!searchRes.ok) throw new Error(`API error ${searchRes.status}`);
    const searchData = await searchRes.json();
    if(version!==searchVersion)return;

    if (!searchData.items || searchData.items.length === 0) {
      resultsEl.innerHTML = '<div class="yt-empty">No results found. Try a different search.</div>';
      return;
    }

    const videoIds = searchData.items.map(i => i.id.videoId).join(',');

    // Step 2: Fetch video details (duration, etc.)
    const detailRes = await fetch(
      `https://www.googleapis.com/youtube/v3/videos?part=contentDetails,snippet&id=${videoIds}&key=${YT_API_KEY}`
    );
    const detailData = await detailRes.json();
    if(version!==searchVersion)return;
    const detailMap = {};
    (detailData.items || []).forEach(v => { detailMap[v.id] = v; });

    // Render results
    resultsEl.innerHTML = '';
    searchData.items.forEach(item => {
      const vid = item.id.videoId;
      const detail = detailMap[vid];
      const title = mediaText(item.snippet.title);
      const channel = mediaText(item.snippet.channelTitle);
      const thumb = item.snippet.thumbnails?.medium?.url || item.snippet.thumbnails?.default?.url || '';
      const duration = detail ? parseDuration(detail.contentDetails?.duration) : '';
      const isHost = state.isHost;

      const row = document.createElement('div');
      row.className = 'yt-result-item';
      row.innerHTML = `
        <div class="yt-art">
          ${thumb?'<img class="yt-thumb" alt="" loading="lazy">':''}
          ${duration?'<span class="yt-duration">'+escapeHtml(duration)+'</span>':''}
        </div>
        <div class="yt-meta">
          <div class="yt-title">${escapeHtml(title)}</div>
          <div class="yt-channel">${escapeHtml(channel)}</div>
        </div>
        <div class="yt-action-btns">
          <button class="yt-btn yt-btn-play" title="Load video" aria-label="Load video"><svg class="roomIcon" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M7 4v16l13-8Z"/></svg></button>
          <button class="yt-btn yt-btn-queue" title="Add to queue" aria-label="Add to queue"></button>
        </div>`;
      if(thumb)row.querySelector('img').src=thumb;
      row.querySelector('.yt-title').title=title;
      const play=row.querySelector('.yt-btn-play'),add=row.querySelector('.yt-btn-queue');
      play.disabled=!isHost;
      play.dataset.vid=vid;
      play.dataset.title=title;
      add.dataset.queueVid=vid;
      add.dataset.queueTitle=title;
      play.setAttribute('aria-label','Load '+title);
      add.setAttribute('aria-label','Queue '+title);
      resultsEl.appendChild(row);
    });

  } catch (err) {
    if(version!==searchVersion)return;
    console.error('YT Search error:', err);
    resultsEl.innerHTML = `<div class="yt-error">Search failed: ${escapeHtml(err.message)}.<br>Check your API key or try again.</div>`;
  }
}

// Wire up search panel events
(function initYtSearch() {
  const searchInput=ui.videoUrlInput, searchBtn=ui.ytSearchBtn;
  const resultsEl=document.getElementById('ytResults');
  function updateInput(){
    const text=searchInput.value.trim();
    const direct=directLink(text);
    document.getElementById('shareMediaNote').hidden=!direct;
    const video=Boolean(direct||extractVideoId(text));
    // Eleven-character queries can be either a search or a video ID.
    const link=video&&text.includes('/');
    ui.loadVideoButton.hidden=ui.queueVideoButton.hidden=!video;
    searchBtn.hidden=link;
    ui.hostToolbar.classList.toggle('hasLink',link);
    return link;
  }
  function submit(){
    if(updateInput()){ui.loadVideoButton.click();return}
    const query=searchInput.value.trim();
    if(query)ytSearch(query);
    else searchInput.focus();
  }
  searchInput.addEventListener('input',()=>{
    updateInput();
    if(!searchInput.value.trim()){searchVersion++;resultsEl.replaceChildren()}
  });
  window.addEventListener('roomexit',()=>{
    searchVersion++;searchInput.value='';resultsEl.replaceChildren();updateInput();
  });
  searchBtn.onclick=submit;
  searchInput.addEventListener('keydown',event=>{
    if(event.key==='Enter'&&!event.isComposing){event.preventDefault();submit()}
  });
  updateInput();

  // Delegate Play / Queue button clicks
  resultsEl.addEventListener('click', async function(e) {
    // Load (host only)
    const playBtn = e.target.closest('[data-vid]');
    if (playBtn && state.isHost) {
      const vid   = playBtn.dataset.vid;
      const title = playBtn.dataset.title;
      if (vid) await loadVideoFromData({ videoId: vid, title, addedBy: state.userName });
      return;
    }

    // Queue
    const queueBtn = e.target.closest('[data-queue-vid]');
    if (queueBtn) {
      const vid   = queueBtn.dataset.queueVid;
      const title = queueBtn.dataset.queueTitle;
      if (!state.roomId) { toast('Join or create a room first.', 'error'); return; }
      if (vid) {
        queueBtn.disabled=true;
        try{
          await addToQueueById(vid,title);
          queueBtn.classList.add('added');
          queueBtn.title='Added';
          setTimeout(()=>{
            queueBtn.classList.remove('added');
            queueBtn.title='Add to queue';
            queueBtn.disabled=false;
          },1800);
        }catch{
          queueBtn.disabled=false;
          toast('Could not add to queue. Try again.','error');
        }
      }
    }
  });
})();

// Add a video directly by ID + title (bypasses URL parsing)
async function addToQueueById(videoId, title) {
  if (!state.roomRef || !state.roomId) return;
  const key = makeKey('q');
  const item = { videoId, title: title || videoId, addedBy: state.userId, addedByName: state.userName, addedAtMs: Date.now() };
  await update(state.roomRef, { [`queue/${key}`]: item, updatedAt: serverTimestamp() });
  toast(`"${title || videoId}" added to queue.`, 'success');
}

// Patch updateRoomUi to also toggle YT search panel visibility
// (called after module load so function exists)

// ═══════════════════════════════════════════════════════════════
// NEW MOBILE UI PATCHES
// Hooks into existing functions to keep new header/bar elements synced
// ═══════════════════════════════════════════════════════════════
(function patchMobileUI() {

  // ── Helper: update all new header elements ──────────────────
  function refreshNewUI() {
    const isConnected = !!state.roomId;

    // Role badge in header
    const roleBadge = document.getElementById('roleBadge');
    if (roleBadge) {
      roleBadge.classList.toggle('hidden', !isConnected);
      roleBadge.textContent = state.isHost ? 'Host' : 'Guest';
    }

    // Room bar
    const roomBar   = document.getElementById('roomBar');
    const roomBarId = document.getElementById('roomBarId');
    if (roomBar) roomBar.classList.toggle('hidden', !isConnected);
    if (roomBarId) roomBarId.textContent = state.roomId || '—';

    // Viewer count in header chip
    const hvc = document.getElementById('headerViewerCount');
    if (hvc) hvc.textContent = document.getElementById('viewerCount')?.textContent || '0';

    // Drawer avatar initial
    const da = document.getElementById('drawerAvatar');
    if (da) da.textContent = (state.userName || 'G').charAt(0).toUpperCase();

    // Drawer user name & role
    const dun = document.getElementById('drawerUserName');
    const dur = document.getElementById('drawerUserRole');
    if (dun) dun.textContent = state.userName || 'Guest';
    if (dur) {
      if (!isConnected) dur.textContent = 'Not connected';
      else dur.textContent = state.isHost ? `Host · ${state.roomId}` : `Guest · ${state.roomId}`;
    }

    // Active user chip
    const auc = document.getElementById('activeUserChip');
    if (auc) {
      auc.textContent = isConnected
        ? (state.isHost ? 'Host' : (state.guestUnlocked ? 'Synced' : 'Guest'))
        : 'Ready';
    }

    // Unlock sync row (guest only, connected, not yet unlocked)
    const unlockRow = document.getElementById('unlockSyncRow');
    if (unlockRow) {
      const show = !state.isHost && isConnected && !state.guestUnlocked;
      unlockRow.classList.toggle('hidden', !show);
    }

    // Guest vol bar visible when connected guest
    const gvb = document.getElementById('guestVolBar');
    if (gvb) gvb.classList.toggle('visible', !state.isHost && isConnected);

    // Bottom bar buttons
    const bbPrev = document.getElementById('bbPrev');
    const bbNext = document.getElementById('bbNext');
    if (bbPrev) bbPrev.disabled = true;
    if (bbNext) bbNext.disabled = !(state.isHost && state.queueItems && state.queueItems.length > 0);
  }

  // ── Patch setStatus to also update bottom bar sync badge ────
  const _origSetStatus = window.setStatus || (typeof setStatus !== 'undefined' ? setStatus : null);
  // We monkey-patch via the DOM since setStatus is module-scoped;
  // instead, observe the nowbarSync element for changes
  const nowbarSync = document.getElementById('nowbarSync');
  const syncStatus = document.getElementById('syncStatus');
  if (nowbarSync && syncStatus) {
    const obs = new MutationObserver(function() {
      // Mirror class and content from syncStatus to nowbarSync (bottom bar uses different structure)
      const kind = syncStatus.className.replace('sync-pill', '').trim();
      const txt  = syncStatus.querySelector('span:last-child')?.textContent || '';
      nowbarSync.className = 'bb-sync ' + kind;
      const dot = nowbarSync.querySelector('.sdot');
      const sp  = nowbarSync.querySelector('#nowbarSyncTxt') || nowbarSync.querySelector('span:last-child');
      if (!dot) {
        nowbarSync.innerHTML = `<span class="sdot"></span><span id="nowbarSyncTxt">${txt}</span>`;
      } else if (sp) {
        sp.textContent = txt;
      }
    });
    obs.observe(syncStatus, { attributes: true, childList: true, subtree: true });
  }

  // ── Patch viewerCount to mirror to headerViewerCount ────────
  const viewerCountEl = document.getElementById('viewerCount');
  if (viewerCountEl) {
    const vcObs = new MutationObserver(function() {
      const hvc = document.getElementById('headerViewerCount');
      if (hvc) hvc.textContent = viewerCountEl.textContent;
    });
    vcObs.observe(viewerCountEl, { childList: true });
  }

  // ── Patch chat count badge ───────────────────────────────────
  function updateChatCount() {
    const feed = document.getElementById('chatFeed');
    const badge = document.getElementById('chatCount');
    if (feed && badge) badge.textContent = String(feed.children.length);
  }
  const chatFeedEl = document.getElementById('chatFeed');
  if (chatFeedEl) {
    new MutationObserver(updateChatCount).observe(chatFeedEl, { childList: true });
  }

  // ── Mirror nowbarPlayBtn → bb-play (bottom bar) ──────────────
  // The existing JS already wires nowbarPlayBtn; bb-play needs to trigger the same
  const bbPlay = document.getElementById('nowbarPlayBtn'); // already wired in app.js
  // Note: app.js already finds 'nowbarPlayBtn' which IS our bb-play; no extra wiring needed
  // BUT the bottom bar uses id="nowbarPlayBtn" so it's already wired. Good.

  // ── Auto-expand queue when items arrive ────────────────────
  const queueListEl = document.getElementById('queueList');
  if (queueListEl) {
    new MutationObserver(function() {
      const qb = document.getElementById('queueBody');
      const qa = document.getElementById('queueArrow');
      const count = queueListEl.querySelectorAll('.queue-entry').length;
      document.getElementById('queueCount').textContent = String(count);
      if (count > 0 && qb && !qb.classList.contains('open')) {
        qb.classList.add('open');
        if (qa) qa.classList.add('open');
      }
    }).observe(queueListEl, { childList: true });
  }

  document.addEventListener("roomui",refreshNewUI);
  refreshNewUI();




  // ── Wire bb-prev and bb-next to existing buttons ────────────
  const bbPrevBtn = document.getElementById('bbPrev');
  const bbNextBtn = document.getElementById('bbNext');
  const prevBtn   = document.getElementById('prevButton');
  const nextBtn   = document.getElementById('nextButton');
  if (bbPrevBtn && prevBtn) bbPrevBtn.addEventListener('click', function() { prevBtn.click(); });
  if (bbNextBtn && nextBtn) bbNextBtn.addEventListener('click', function() { nextBtn.click(); });

})();
const syncButton=document.getElementById("syncNowButton");
// A sync request is separate from a transport command. Never replace
// playAt or restart the room to correct one player.
function checkLocalSync(){
  const room=state.lastRoom;
  if(!state.roomRef || !state.playerReady || !room?.videoId || state.guestPending ||
     (!state.isHost&&!state.guestUnlocked) || pendingCommand || state.pendingPlayTimer ||
     cueTimer || room.status!=="playing" || performance.now()<manualUntil)return;
  clearTimeout(verifySeek);
  const session=state.roomRef;
  manualUntil=performance.now()+1200;
  const samples=[];
  function sample(){
    if(session!==state.roomRef || room.commandId!==state.lastRoom?.commandId ||
       state.lastRoom?.status!=="playing" || pendingCommand)return;
    const delta=measure();
    if(Number.isFinite(delta))samples.push(delta);
    if(samples.length===3){
      // Ignore a single stale YouTube reading and jitter around zero.
      const median=[...samples].sort((a,b)=>a-b)[1];
      if(Math.abs(median)>=.080 && Math.sign(delta)===Math.sign(median) && Math.abs(delta)>=.06 && samples.slice(0,2).some(value=>Math.abs(value-delta)<=.075)){
        adjustLocal();
        fineTimer=setTimeout(measure,650);
      }
      return;
    }
    if(performance.now()+150<manualUntil)fineTimer=setTimeout(sample,150);
  }
  sample();
}
syncButton.addEventListener("click",async()=>{
  const room=state.lastRoom,session=state.roomRef;
  if(!session||!room?.videoId||!state.playerReady||state.guestPending)
    return toast("Wait for a video to load.","info");
  if(!state.isHost&&!state.guestUnlocked)return toast("Enable guest sync first.","info");
  if(prep||pendingCommand||state.pendingPlayTimer||cueTimer)
    return toast("Playback is preparing. Try again shortly.","info");
  if(room.status!=="playing")return toast("Press Play to start the room.","info");
  if(performance.now()<manualUntil||syncButton.disabled)return;
  if(!state.isHost){
    if(state.player.getPlayerState()===2){
      // Only recover a stopped guest when the user explicitly taps Sync.
      schedulePlayback(room);
      return;
    }
    checkLocalSync();
    toast("Checking this device…","info",1300);
    return;
  }
  syncButton.disabled=true;
  try{
    await update(commandRoom(),{syncRequest:{id:makeKey("check"),command:room.commandId||"legacy"}});
    if(session===state.roomRef)toast("Requested a timing check on all devices.","info",1600);
  }catch{
    if(session===state.roomRef)toast("Could not send the timing check.","error");
  }finally{syncButton.disabled=false}
});

// Render invite links locally. Keep the room URL off third-party QR services.
const qrDialog=document.getElementById('shareQR');
const qrCanvas=document.getElementById('qrCanvas');
const qrSave=document.getElementById('qrSave');
const qrGuide=document.getElementById('qrGuide');
const qrCopy=document.getElementById('qrCopy');
window.addEventListener('roomexit',()=>qrDialog.close());
qrDialog.addEventListener('click',e=>{
  if(e.target!==qrDialog)return;
  const r=qrDialog.getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)qrDialog.close();
});
qrCopy.onclick=async()=>{
  if(!state.isHost||!state.roomId)return;
  const link=getInviteLink(state.roomId);
  try{await navigator.clipboard.writeText(link);qrCopy.textContent="Copied!"}
  catch{qrGuide.textContent=link}
};
document.getElementById('showQR').onclick=async()=>{
  const room=state.roomId;
  if(!state.isHost||!room)return;
  qrCanvas.hidden=qrSave.hidden=true;
  qrSave.removeAttribute('href');
  qrCopy.textContent='Copy link';
  document.getElementById('qrRoom').textContent=room;
  qrGuide.textContent='Creating code…';
  qrDialog.showModal();
  try{
    const {qrcode}=await import('./qr-code.js');
    if(!qrDialog.open||room!==state.roomId)return;
    const qr=qrcode(0,'M');
    qr.addData(getInviteLink(room));qr.make();
    const n=qr.getModuleCount(),scale=12;
    qrCanvas.width=qrCanvas.height=(n+8)*scale;
    const ctx=qrCanvas.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,qrCanvas.width,qrCanvas.height);
    ctx.fillStyle='#101d13';
    for(let y=0;y<n;y++)for(let x=0;x<n;x++)
      if(qr.isDark(y,x))ctx.fillRect((x+4)*scale,(y+4)*scale,scale,scale);
    qrSave.href=qrCanvas.toDataURL('image/png');
    qrSave.download='SyncWave-'+room+'.png';
    qrCanvas.hidden=qrSave.hidden=false;
    qrGuide.textContent='Scan with your phone camera, enter your name and tap Join Room.';
  }catch{qrGuide.textContent='QR unavailable. Copy the link or enter the room code.'}
};

// Leave the room listener intact during network changes. After Firebase
// reconnects, confirm that the current command still matches the server.
let recovering=false, retryTimer, onlineEpoch=0, connectedOnce=false;
const networkNote=document.getElementById('networkNote');
function disconnected(){
  clearTimeout(retryTimer);
  onlineEpoch++;
  recovering=true;
  networkNote.hidden=false;
  networkNote.textContent="Connection lost. Reconnecting to SyncWave…";
}
function resumeIfNeeded(){
  const room=state.lastRoom,player=state.player;
  if(!state.roomRef||!room?.videoId||!state.playerReady||state.guestPending||
    (!state.isHost&&!state.guestUnlocked)||pendingCommand||state.pendingPlayTimer||
    state.syncing||cueTimer||room.status!=="playing"||document.hidden)return;
  const mode=player.getPlayerState();
  if(mode===1){startDriftLoop();checkLocalSync()}
  else if(mode===2||mode===5)schedulePlayback(room);
}
window.addEventListener("offline",disconnected);
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&!recovering)resumeIfNeeded()});
onValue(ref(db,".info/connected"),snap=>{
  if(!snap.val()){
    if(connectedOnce||!navigator.onLine)disconnected();
    return;
  }
  connectedOnce=true;
  networkNote.hidden=true;
  if(!recovering)return;
  recovering=false;
  const session=state.roomRef,epoch=++onlineEpoch;
  if(!session)return;
  retryTimer=setTimeout(async()=>{
    if(epoch!==onlineEpoch||session!==state.roomRef)return;
    try{
      const latest=(await get(session)).val();
      if(epoch!==onlineEpoch||session!==state.roomRef||!latest)return;
      await registerMember();
      if(session!==state.roomRef)return;
      concert.reconnect();
      if(latest.commandId===state.lastRoom?.commandId && latest.videoId===state.lastRoom?.videoId &&
        latest.status===state.lastRoom?.status)resumeIfNeeded();
    }catch{if(session===state.roomRef)toast("Waiting for room updates.","info")}
  },500);
});

// Concert lighting uses the room clock, independent of playback commands.
const concert=(()=>{
 const el=id=>document.getElementById('light'+id);
 const panel=el('Panel'), screen=panel.closest('.screen'), field=el('Field'), dock=el('Dock');
 const still=el('Still'), mode=el('Mode'), color=el('Color'), power=el('Power'), speed=el('Speed');
 const valid=v=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v);
 const modes=['Solid','Rainbow','Ocean','Sunset','Party','Wave'];
 const swatches=['#ff475b','#ff932d','#ffdc59','#30d88c','#2887ff','#8052eb','#f359b4'];
 let staged=null, timer, known='', frame;
 let show=null, active=false, hide, participants={}, draft={}, lastList='',busy=false;
 still.checked=matchMedia('(prefers-reduced-motion: reduce)').matches;
 let lightSlot=0;
 function settings(){
   return {mode:mode.value,color:color.value,power:+power.value,speed:+speed.value,at:serverNow(),custom:{...draft}};
 }
 function shade(s,index,fixed=false){
   let base=valid(s.color)?s.color:'#8052eb';
   const t=fixed?0:(serverNow()-s.at)/1000/Math.max(4,Number(s.speed)||7);
   const phase=2*Math.PI*(t-(s.mode==='Wave'?index/6:0));
   const rgb=[1,3,5].map(i=>parseInt(base.slice(i,i+2),16)/255);
   const high=Math.max(...rgb),low=Math.min(...rgb),d=high-low;
   const [r,g,b]=rgb;
   let hue=!d?0:60*(high===r?(g-b)/d:high===g?2+(b-r)/d:4+(r-g)/d);
   switch(s.mode){
    case 'Rainbow':return 'hsl('+(hue+index*60+t*360)+' 92% 56%)';
    case 'Ocean':return 'hsl('+(195+21*Math.sin(phase))+' 92% 49%)';
    case 'Sunset':return 'hsl('+(8+31*Math.sin(phase))+' 98% 60%)';
    case 'Party':return 'hsl('+(hue+index*137+t*360)+' 95% '+(56+10*Math.sin(phase))+'%)';
    case 'Wave':return 'hsl('+hue+' 87% '+(49+19*Math.cos(phase))+'%)';
    default:return base;
   }
 }
 function paint(){
   if(!active||!show)return;
   wait.hidden=true;
   const override=show.custom?.[deviceId];
   field.style.background=valid(override)?override:shade(show,lightSlot,still.checked);
   field.style.opacity=Math.min(1,Math.max(.05,(Number(show.power)||80)/100));
 }
 const bars=Array.from(el('Art').children);
 const icons=['var(--solid)','conic-gradient(#f45,#fe5,#3ea,#57f,#e5e,#f45)',
  'linear-gradient(155deg,#8affef,#0089fe 58%,#142996)',
  'linear-gradient(#ffca41,#ff6754 52%,#a844b6)',
  'linear-gradient(125deg,#fb3888 30%,#8134ff 55%,#33ceff)',
  'repeating-radial-gradient(circle at 0 100%,#0b986e 0 3px,#9ff2c9 4px 6px)'];
 let previewTimer, sample;
 function drawPreview(){
   if(!sample)return;
   const s=sample;
   const fixed=still.checked||matchMedia('(prefers-reduced-motion: reduce)').matches;
   const own=!state.isHost&&s.custom?.[deviceId];
   const palette=bars.map((bar,i)=>{
     const col=valid(own)?own:shade(s,state.isHost?i:lightSlot,fixed);
     bar.style.color=col;
     return col;
   });
   el('Art').style.opacity=s.power/100;
   el('Preview').style.setProperty('--lamp',palette[0]);
   el('Preview').style.background='radial-gradient(ellipse at 85% 65%,transparent,#0a1616 77%),linear-gradient(#090e19bd,#090e19bd),linear-gradient(110deg,'+palette.join(',')+')';
 }
 function preview(){
   clearInterval(previewTimer);
   sample=state.isHost?settings():(staged||show);
   el('Name').textContent=sample?.mode||'Standby';
   el('Badge').textContent=state.isHost?'Preview':staged?'Starting':show?'Live':'Waiting';
   if(!sample){
     el('Art').style.opacity=.22;
     el('Preview').style.background='';
     bars.forEach(bar=>bar.style.color='#94bba5');
     return;
   }
   drawPreview();
   if(sample.mode!=='Solid'&&!still.checked&&!matchMedia('(prefers-reduced-motion: reduce)').matches)
     previewTimer=setInterval(drawPreview,100);
   if(!state.isHost)return;
   el('Pct').textContent=power.value+'%';
   el('Hex').textContent=color.value.toUpperCase();
   el('Effects').style.setProperty('--solid',color.value);
   el('Tempo').hidden=mode.value==='Solid';
   const solid=mode.value==='Solid', palette=el('Palette');
   const parent=el(solid?'Host':'Advanced');
   if(palette.parentElement!==parent){
     if(solid)parent.append(palette);
     else el('Tempo').after(palette);
   }
   palette.hidden=['Sunset','Ocean'].includes(mode.value);
   el('ColourLabel').textContent=solid?'Colour':'Base colour';
   for(const btn of el('Effects').children)btn.setAttribute('aria-pressed',btn.textContent===mode.value);
   for(const btn of el('Speeds').children)btn.setAttribute('aria-pressed',btn.dataset.speed===speed.value);
   for(const btn of el('Swatches').querySelectorAll('button'))btn.setAttribute('aria-pressed',btn.dataset.color===color.value);
   el('Picker').classList.toggle('selected',!swatches.includes(color.value));
 }
 panel.addEventListener('close',()=>clearInterval(previewTimer));
 modes.forEach((name,index)=>{
   const btn=document.createElement('button');
   btn.textContent=name;btn.style.setProperty('--icon',icons[index]);
   btn.onclick=()=>{mode.value=name;preview()};
   el('Effects').append(btn);
 });
 for(const btn of el('Speeds').children)btn.onclick=()=>{speed.value=btn.dataset.speed;preview()};
 swatches.forEach((v,i)=>{
   const btn=document.createElement('button');
   btn.style.setProperty('--swatch',v);btn.dataset.color=v;
   btn.setAttribute('aria-label',['Red','Orange','Yellow','Green','Blue','Purple','Pink'][i]);
   btn.onclick=()=>{color.value=v;preview()};
   el('Picker').before(btn);
 });
 color.oninput=power.oninput=preview;
 still.onchange=()=>{paint();preview()};
 function people(){
   const box=el('People');box.replaceChildren();
   const ids=Object.keys(participants).filter(id=>/^[A-Za-z0-9_-]{1,128}$/.test(id));
   box.textContent=ids.length?'Choose a fixed colour for each phone. Reset follows the group effect.':'No phones connected yet. Ask guests to tap Join lights.';
   for(const id of ids){
     const row=document.createElement('label'),pick=document.createElement('input'),clear=document.createElement('button');
     const person=participants[id];
     row.textContent=String(person?.name||person).slice(0,24)+' · '+id.slice(-4);
     pick.type='color';pick.value=valid(draft[id])?draft[id]:color.value;
     pick.oninput=()=>{draft[id]=pick.value;clear.disabled=false};
     clear.textContent='Reset';clear.disabled=!valid(draft[id]);
     clear.onclick=e=>{e.preventDefault();delete draft[id];people()};
     row.append(pick,clear);box.append(row);
   }
 }

 // Entering fullscreen keeps the current player and room timeline.
 const wait=el('Wait'), audio=el('Audio'), play=el('Play'), join=el('Join');
 const entry=document.getElementById('lightsOpen'), options=document.getElementById('concertOptions');
 const preference='syncwave-concert-v15';
 function recall(){
   let saved;
   try{saved=JSON.parse(localStorage.getItem(preference))}catch{}
   mode.value=modes.includes(saved?.mode)?saved.mode:'Rainbow';
   color.value=valid(saved?.color)?saved.color:'#8052eb';
   power.value=saved?.power>=5&&saved.power<=100?saved.power:80;
   speed.value=[4,7,12].includes(saved?.speed)?saved.speed:7;
   draft={};
 }
 recall();
 const desk=el('Desk');
 let controlsTimer, monitor, wakeLock, wakePending=false;
 let interruptedUntil=0, stoppedAt=0, retried=false, noticeTimer, blockedCommand;
 let registration=0, disconnect, busySession;
 const hasVideo=()=>Boolean(state.lastRoom?.videoId);
 const preparing=()=>Boolean(pendingCommand||state.lastRoom?.status==='preparing'||state.pendingPlayTimer);
 const playerMode=()=>state.playerReady?state.player?.getPlayerState?.():undefined;
 const playing=()=>state.lastRoom?.status==='playing';
 const needsResume=()=>playing()&&!preparing()&&!state.syncing&&
   ([2,5,-1].includes(playerMode())||(blockedCommand&&blockedCommand===state.lastRoom.commandId));
 const localError=text=>{
   el('Problem').textContent=text;
   el('Problem').hidden=!text;
 };
 function outputUi(){
   const current=Boolean(staged||show);
   el('DeskRow').hidden=current||active;
   el('Choices').hidden=desk.checked||!hasVideo()||deviceMedia.onlyAudio;
   el('Music').setAttribute('aria-pressed',!deviceMedia.audio);
   el('Listen').setAttribute('aria-pressed',deviceMedia.audio);
   el('DeskHint').textContent=desk.checked?'Stay in the room and control the lights.':
     deviceMedia.audio?'Full-screen colour with synced audio.':
     hasVideo()?'Lights around the video, with sound.':'Music starts when the host plays a track.';
   join.hidden=state.isHost&&(!current||active);
   join.textContent=active?'Back to lights':state.isHost?'Join on this device':'Join lights';
 }
 document.addEventListener('localview',()=>{if(panel.open)outputUi()});
 document.getElementById('audioChoice').addEventListener('close',()=>{outputUi();if(active)reveal()});
 function status(){
   const current=staged||show, count=Object.keys(participants).length;
   if(current)desk.checked=false;
   entry.toggleAttribute('data-live',!!current);
   entry.querySelector('span').textContent=current?'Join lights':state.isHost?'Start concert':'Join concert';
   entry.title=current?'Join the light show':state.isHost?'Start Concert Mode in 3 seconds':'Join Concert Mode';
   el('State').textContent=staged?'Starting soon':show?show.mode+' · Live':count?count+' ready':'Lights off';
   el('Count').textContent=count;
   el('Stop').hidden=!current;
   el('End').hidden=!state.isHost||!current;
   el('End').disabled=el('Stop').disabled=!current||busy;
   el('Send').disabled=busy||!!staged;
   el('Send').textContent=busy?'Sending…':staged?(show?'Updating…':'Starting…'):current?'Apply changes':'Start show in 3s';
   const notice=el('Notice');
   notice.hidden=!state.isHost||!current;
   if(!notice.hidden){
     const countText=count+' light screen'+(count===1?'':'s');
     notice.textContent=(staged?(show?'Updating':'Starting')+' · ':show.mode+' live · ')+countText+
       (count?'':' · Guests can tap Join lights');
   }
   outputUi();
   if(panel.open&&!state.isHost&&(sample!==current||(!staged&&show&&el('Badge').textContent!=='Live')))preview();
   if(active)updateControls();
 }
 function open(){
   if(!state.roomRef||state.guestPending)return;
   const current=staged||show;
   localError('');
   el('Host').hidden=el('Advanced').hidden=el('Actions').hidden=!state.isHost;
   el('More').open=false;panel.scrollTop=0;
   mode.value=current?.mode||mode.value||'Solid';color.value=current?.color||color.value;
   speed.value=String(current?.speed||speed.value);power.value=current?.power||power.value;
   draft={...current?.custom};people();status();preview();
   if(!panel.open)panel.showModal();
 }
 function updateControls(){
   el('View').hidden=deviceMedia.onlyAudio;
   const canPlay=active&&hasVideo();
   const paused=needsResume();
   const locked=!state.isHost&&!state.guestUnlocked;
   const needsTap=locked||paused;
   audio.hidden=!canPlay||panel.open||(dock.hidden&&!needsTap);
   play.hidden=!state.isHost&&!needsTap;
   play.disabled=!state.playerReady||!!pendingCommand||(locked&&ui.unlockSyncButton.disabled);
   play.textContent=locked?'Enable audio':paused?'Resume audio':playing()||preparing()?'Pause':'Play';
   el('Sync').hidden=!playing()||needsTap;
   el('Sync').disabled=preparing()||!state.playerReady;
 }
 function reveal(){
   if(!active||panel.open||document.getElementById('audioChoice').open)return;
   dock.hidden=false;
   clearTimeout(hide);
   updateControls();
   hide=setTimeout(()=>{
     if(dock.contains(document.activeElement)||audio.contains(document.activeElement))
       field.focus({preventScroll:true});
     dock.hidden=true;updateControls();
   },4000);
 }
 function syncHere(){
   if(!active||!state.playerReady||!hasVideo())return;
   const room=state.lastRoom;
   if(!state.isHost&&!state.guestUnlocked){
     // Entering from the join button is a user gesture. When a song is
     // already playing, go directly to the room time without a mute/pause.
     if(playing()&&state.lastVideoId===room.videoId){
       state.guestUnlocked=true;memberReady();
       updateRoomUi();
       state.player.unMute?.();
       schedulePlayback(room);
     }else unlockGuestSync();
     return;
   }
   if(preparing()||cueTimer||state.syncing||!playing())return;
   if(playerMode()===1){
     if(!state.driftTimer)startDriftLoop();
     else correctDrift();
   }else if([2,5,-1].includes(playerMode()))schedulePlayback(room);
 }
 function monitorAudio(){
   if(!active||document.hidden)return;
   updateControls();
   if(!hasVideo()||!playing()||preparing()||state.syncing||
      !state.playerReady||cueTimer||(!state.isHost&&!state.guestUnlocked))return;
   const mode=playerMode();
   if(mode===1){
     stoppedAt=0;retried=false;blockedCommand=null;
     if(!state.driftTimer)startDriftLoop();
   }else if(!blockedCommand&&(mode===2||mode===5)){
     // One recovery attempt after a browser interruption. Autoplay
     // restrictions can require a user tap, so never seek in a retry loop.
     stoppedAt ||= performance.now();
     if(!retried&&performance.now()-stoppedAt>=800){
       retried=true;syncHere();
     }
   }
 }
 play.onclick=()=>{
   if(needsResume()&&blockedCommand){
     blockedCommand=null;
     state.player.unMute?.();
     schedulePlayback(state.lastRoom);
   }else if(!state.isHost||needsResume())syncHere();
   else togglePlayback();
   reveal();
 };
 el('Sync').onclick=()=>{
   if(!active)return;
   syncButton.click();
   el('Sync').textContent='Checking…';
   clearTimeout(noticeTimer);
   noticeTimer=setTimeout(()=>{el('Sync').textContent='Sync now'},1200);
   reveal();
 };
 el('Music').onclick=()=>deviceMedia.choose('video');
 el('Listen').onclick=()=>deviceMedia.choose('audio');
 desk.onchange=outputUi;
 function keepPlaybackSynced(){
   screen.classList.add('soundLights');
   stoppedAt=0;retried=false;blockedCommand=null;
   if(!state.isHost&&!state.guestUnlocked)syncHere();
   else if(playing()&&!preparing()&&playerMode()===1){
     if(state.driftTimer)probeStart();
     else startDriftLoop();
   }
 }
 async function keepAwake(){
   if(!navigator.wakeLock||document.hidden||wakeLock||wakePending||!active)return;
   wakePending=true;
   try{
     const lock=await navigator.wakeLock.request('screen');
     if(!active||document.hidden){await lock.release();return}
     wakeLock=lock;
     lock.addEventListener('release',()=>{if(wakeLock===lock)wakeLock=null});
   }catch{/* A denied wake lock must never prevent a show. */}
   finally{wakePending=false}
 }
 function register(){
   if(!active||!state.roomRef)return;
   const session=state.roomRef, serial=++registration;
   const path='lightPhones/'+deviceId;
   const name=state.userName||'Listener';
   const value={name,music:true};
   if(!disconnect){
     disconnect=onDisconnect(child(session,path));
     disconnect.remove().catch(()=>{});
   }
   update(session,{[path]:value}).catch(()=>{
     if(serial!==registration||!active||session!==state.roomRef)return;
     leave();open();localError('Could not join the lights. Check the room connection and try again.');
   });
 }
 function leave(resume=true){
   if(!active)return;
   active=false;registration++;
   clearTimeout(hide);clearInterval(monitor);cancelAnimationFrame(frame);
   clearTimeout(noticeTimer);el('Sync').textContent='Sync now';blockedCommand=null;
   if(panel.open)panel.close();
   if(document.fullscreenElement===screen)document.exitFullscreen().catch(()=>{});
   document.body.classList.remove('lit');screen.classList.remove('soundLights');
   field.hidden=wait.hidden=dock.hidden=audio.hidden=true;
   interruptedUntil=performance.now()+1250;
   if(wakeLock){wakeLock.release().catch(()=>{});wakeLock=null}
   if(state.roomRef)update(state.roomRef,{['lightPhones/'+deviceId]:null}).catch(()=>{});
   if(disconnect){disconnect.cancel().catch(()=>{});disconnect=null}
   if(resume&&state.roomRef){
     if(playing()&&playerMode()!==1&&!preparing())resumeIfNeeded();
     entry.focus({preventScroll:true});
   }
 }
 let lastPaint=-Infinity;
 function render(now=performance.now()){
   if(!active)return;
   frame=requestAnimationFrame(render);
   // The lights are cosmetic. Leave CPU time for audio and player events.
   if(now-lastPaint<(show?32:100))return;
   lastPaint=now;
   if(show)paint();
   else{
     wait.hidden=false;
     field.style.background='radial-gradient(ellipse at 50% 35%,#25483e,#081614 74%)';
     field.style.opacity=1;
     wait.classList.toggle('counting',!!staged);
     wait.classList.toggle('steady',still.checked);
     const value=staged?String(Math.max(1,Math.ceil((staged.at-serverNow())/1000))):'Ready';
     if(el('Clock').textContent!==value)el('Clock').textContent=value;
     const label=staged?'Lights starting':busy?'Connecting…':'Waiting for the host';
     if(el('Message').textContent!==label)el('Message').textContent=label;
   }
 }
 function enter(){
   if(!state.roomRef||state.guestPending||active)return false;
   if(recovering){localError('Reconnect to the room before joining the lights.');return false}
   panel.close();active=true;
   field.hidden=false;el('Room').textContent=state.roomId;
   document.body.classList.add('lit');
   keepPlaybackSynced();
   // The CSS layout also covers browsers without the Fullscreen API.
   if(screen.requestFullscreen)screen.requestFullscreen().catch(()=>{});
   field.focus({preventScroll:true});
   register();keepAwake();lastPaint=-Infinity;render();reveal();
   monitor=setInterval(monitorAudio,500);
   return true;
 }
 async function send(stop){
   if(!state.isHost||!state.roomRef||busy)return;
   if(recovering){if(!panel.open)open();localError('Reconnect to the room to control the show.');return}
   localError('');
   const session=state.roomRef;
   const next=stop?null:{...settings(),id:makeKey('light'),at:serverTimestamp(),lead:show?750:3000};
   if(next&&!show&&!active&&!desk.checked&&!enter())return;
   busySession=session;busy=true;status();
   try{
     await update(commandRoom(),stop?{lightShow:null,lightPhones:null,lightStop:makeKey('off')}:{lightShow:next});
     if(next&&session===state.roomRef){
       const {mode,color,power,speed}=next;
       try{localStorage.setItem(preference,JSON.stringify({mode,color,power,speed}))}catch{}
       if(panel.open)panel.close();
     }
   }catch{
     if(session===state.roomRef){
       if(active&&!show)leave();
       if(!panel.open)open();
       localError('Could not send the lighting change. Check the connection and try again.');
     }
   }finally{if(session===busySession){busy=false;status()}}
 }
 function schedule(){
   clearTimeout(timer);
   if(!staged)return;
   const left=staged.at-serverNow();
   if(left>0){timer=setTimeout(schedule,Math.min(150,left));return}
   const starting=!show;
   show=staged;staged=null;status();paint();
   if(starting)reveal();
 }
 join.onclick=()=>{if(active)panel.close();else enter()};
 field.onclick=reveal;
 field.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();reveal()}};
 screen.querySelector('.video-section').addEventListener('click',()=>{if(active)reveal()});
 el('Exit').onclick=()=>leave();
 el('Edit').onclick=open;
 el('Close').onclick=()=>panel.close();
 panel.addEventListener('close',()=>{if(active)reveal()});
 el('Send').onclick=()=>send(false);el('Stop').onclick=el('End').onclick=()=>send(true);
 options.onclick=open;
 entry.onclick=()=>{
   if(!state.roomRef||state.guestPending||busy)return;
   if(recovering){open();localError('Reconnect to join the lights.');return}
   if(!state.isHost||staged||show){enter();return}
   recall();
   desk.checked=false;
   send(false);
 };
 document.addEventListener('fullscreenchange',()=>{if(active&&!document.fullscreenElement)leave()});
 document.addEventListener('keydown',e=>{
   if(!active||panel.open||document.getElementById('audioChoice').open)return;
   if(e.key==='Escape')leave();else reveal();
 });
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){schedule();keepAwake();monitorAudio()}});
 window.addEventListener('pagehide',()=>leave(false));
 let stopId;
 return {
   blocked(){
     if(!active||!playing())return;
     blockedCommand=state.lastRoom.commandId;
     retried=true;reveal();
   },
   // A transient iframe pause during a fullscreen transition must not
   // propagate a pause command to every other player.
   localPause(){
     if(!active&&performance.now()>=interruptedUntil)return false;
     if(!active){
       clearTimeout(controlsTimer);
       const session=state.roomRef;
       controlsTimer=setTimeout(()=>{if(session===state.roomRef&&!active)resumeIfNeeded()},400);
     }
     return true;
   },
   reconnect(){if(active){disconnect=null;register()}},
   receive(room){
     if(blockedCommand!==room.commandId||room.status!=='playing')blockedCommand=null;
     const s=room.lightShow;
     participants=room.lightPhones||{};
     entry.disabled=options.disabled=false;
     const stopped=stopId!==undefined&&stopId!==(room.lightStop||'');
     stopId=room.lightStop||'';
     if(s&&modes.includes(s.mode)&&valid(s.color)&&Number.isFinite(s.at)){
       const key=JSON.stringify([s.id,s.at]);
       if(key!==known){
         known=key;
         staged={...s,at:s.at+(s.lead===3000||s.lead===750?s.lead:0)};
         schedule();
       }
     }else if(stopped||known){
       clearTimeout(timer);known='';staged=show=null;leave();
     }
     const list=JSON.stringify(participants);
     if(list!==lastList){
       lightSlot=Math.max(0,Object.keys(participants).sort().indexOf(deviceId));
       if(panel.open)people();
     }
     lastList=list;status();
   },
   reset(){
     clearTimeout(timer);clearTimeout(controlsTimer);leave(false);panel.close();
     staged=show=null;known='';stopId=undefined;busySession=null;busy=false;
     interruptedUntil=0;desk.checked=false;participants={};lastList='';entry.disabled=options.disabled=true;
   }
 };
})();
