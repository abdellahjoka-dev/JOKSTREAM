import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play, Search, House, Radio, Clapperboard, Tv, Bookmark, ChevronRight,
  Star, X, Plus, Check, Flame, Crown, Menu, LoaderCircle, ArrowLeft,
  Maximize2, RefreshCw, CalendarDays, Info, ListVideo
} from 'lucide-react';

import LiveLabPlayer from './LiveLabPlayer.jsx';

const API = 'https://jokstream-api.abdonarjah.workers.dev';
const FLIX = 'https://jokflix.abdonarjah.workers.dev';
const VIDSRC = 'https://vidsrc.sh';
const IMAGE = 'https://image.tmdb.org/t/p/';
const readStore = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; } };
const titleOf = x => x?.title || x?.name || 'Untitled';
const yearOf = x => String(x?.release_date || x?.first_air_date || x?.year || '').slice(0,4);
const posterOf = (p, size='w500') => !p ? '' : (/^https?:\/\//i.test(p) ? p : IMAGE + size + p);
const typeOf = x => x?.media_type === 'tv' || x?.first_air_date ? 'tv' : 'movie';
async function json(url, options={}) {
  const r = await fetch(url, { headers:{Accept:'application/json'}, ...options });
  if (!r.ok) throw new Error('Request failed (' + r.status + ')');
  return r.json();
}
async function providerPage(type, page=1) {
  const route = type === 'tv' ? 'tvshows' : 'movies';
  let last;
  for (const host of [VIDSRC, 'https://vidsrc2.ru', 'https://vidsrc.ir']) {
    try {
      const d = await json(host + '/' + route + '/latest/page-' + page + '.json', {signal:AbortSignal.timeout(10000), cache:'no-store'});
      if (Array.isArray(d.result)) return d;
    } catch (e) { last=e; }
  }
  throw last || new Error('Video catalogue is unavailable');
}
async function resolveTitle(entry, type) {
  const lookup = String(entry.imdb_id || entry.tmdb_id || '').trim();
  if (!lookup) return null;
  for (const host of [VIDSRC, 'https://vidsrc.ir', 'https://vidsrc2.ru']) {
    try {
      const d = await json(host + '/info/' + type + '/' + encodeURIComponent(lookup) + '.json', {signal:AbortSignal.timeout(9000)});
      if (d.status_code !== 200 || d.type !== type || !d.embed_url) continue;
      const id = String(d.tmdb_id || entry.tmdb_id || '');
      let meta = {};
      if (id) {
        try { meta = await json(FLIX + '/api/' + type + '/' + encodeURIComponent(id), {signal:AbortSignal.timeout(7000)}); } catch {}
      }
      return {
        ...meta, id:meta.id || id || d.imdb_id || lookup, tmdb_id:id,
        imdb_id:d.imdb_id || entry.imdb_id || lookup, media_type:type,
        title:meta.title || meta.name || d.title || entry.title || 'Untitled',
        name:type==='tv' ? (meta.name || d.title || entry.title) : undefined,
        poster_path:d.poster || meta.poster_path || null,
        backdrop_path:meta.backdrop_path || null,
        vote_average:Number(d.imdb_rating || meta.vote_average || 0),
        release_date:type==='movie' ? (meta.release_date || (d.year ? d.year+'-01-01' : '')) : undefined,
        first_air_date:type==='tv' ? (meta.first_air_date || (d.year ? d.year+'-01-01' : '')) : undefined,
        overview:meta.overview || 'Available from the connected video provider.',
        vidsrc_available:true, vidsrc_quality:d.quality || entry.quality || '',
        vidsrc_seasons:Array.isArray(d.seasons) ? d.seasons : []
      };
    } catch {}
  }
  return null;
}
function App() {
  const [section,setSection]=useState('Home');
  const [mobileMenu,setMobileMenu]=useState(false);
  const [search,setSearch]=useState('');
  const [home,setHome]=useState({movies:[],shows:[]});
  const [items,setItems]=useState([]);
  const [page,setPage]=useState(1);
  const [loading,setLoading]=useState(false);
  const [notice,setNotice]=useState('');
  const [selected,setSelected]=useState(null);
  const [saved,setSaved]=useState(()=>readStore('jokstream_mylist',[]));
  const [player,setPlayer]=useState(null);
  const [season,setSeason]=useState(1);
  const [episode,setEpisode]=useState(1);
  const [channels,setChannels]=useState([]);
  const [groups,setGroups]=useState([]);
  const [channelTotal,setChannelTotal]=useState(0);
  const [visibleChannelCount,setVisibleChannelCount]=useState(120);
  const channelLoadRef=useRef(false);
  const channelRequestRef=useRef(0);
  const [channelPage,setChannelPage]=useState(1);
  const [channelHasMore,setChannelHasMore]=useState(false);
  const [channelMode,setChannelMode]=useState('all');
  const [group,setGroup]=useState('All');
  const [channelQuery,setChannelQuery]=useState('');
  const [activeChannel,setActiveChannel]=useState(null);
  const [livePlayerMode,setLivePlayerMode]=useState('original');
  const [liveLoading,setLiveLoading]=useState(false);
  const videoRef=useRef(null);
  const engineRef=useRef(null);
  const playerWrap=useRef(null);

  const toggleSaved = item => {
    const key=String(item.id);
    const next=saved.some(x=>String(x.id)===key) ? saved.filter(x=>String(x.id)!==key) : [item,...saved];
    setSaved(next); try{localStorage.setItem('jokstream_mylist',JSON.stringify(next));}catch{}
  };
  const loadHome=useCallback(async()=>{
    setLoading(true); setNotice('');
    try {
      const [m,t]=await Promise.all([providerPage('movie',1),providerPage('tv',1)]);
      const [mr,tr]=await Promise.all([
        Promise.all((m.result||[]).slice(0,12).map(x=>resolveTitle(x,'movie'))),
        Promise.all((t.result||[]).slice(0,12).map(x=>resolveTitle(x,'tv')))
      ]);
      setHome({movies:mr.filter(Boolean),shows:tr.filter(Boolean)});
    } catch(e){setNotice('The catalogue is temporarily unavailable. '+e.message);}
    finally{setLoading(false);}
  },[]);
  const loadBrowse=useCallback(async(type,next=1,append=false)=>{
    setLoading(true);setNotice('');
    try{
      const data=await providerPage(type,next);
      const resolved=await Promise.all((data.result||[]).slice(0,20).map(x=>resolveTitle(x,type)));
      const good=resolved.filter(Boolean);
      setItems(old=>append?[...old,...good]:good);setPage(next);
      if(!good.length&&!append)setNotice('No available titles were returned by the video catalogue.');
    }catch(e){setNotice('Could not load titles. '+e.message);}
    finally{setLoading(false);}
  },[]);
  const loadChannels=useCallback(async(options={})=>{
    const page=Number(options.page||1);
    const append=!!options.append;
    const categoryId=options.categoryId??group;
    const query=String(options.query??channelQuery).trim();
    const requestId=++channelRequestRef.current;
    channelLoadRef.current=true;
    setLiveLoading(true);
    if(!append)setNotice('');
    const params=new URLSearchParams({kind:'live',page:String(page),limit:'100'});
    if(query)params.set('q',query);
    else if(categoryId&&categoryId!=='All')params.set('category_id',String(categoryId));
    try{
      const data=await json(API+'/api/catalog?'+params.toString(),{signal:AbortSignal.timeout(45000),cache:'no-store'});
      if(requestId!==channelRequestRef.current)return;
      if(!data||data.ok!==true||!Array.isArray(data.items))throw new Error(data?.error||'Invalid catalog response');
      const rows=data.items.map(x=>({id:String(x.stream_id??x.id??x.streamId??''),name:x.name||x.title||'Channel',categoryName:x.category_name||x.categoryName||'Other',logo:''})).filter(x=>x.id);
      setChannels(old=>{
        if(!append)return rows;
        const seen=new Set(old.map(x=>x.id));
        return [...old,...rows.filter(x=>!seen.has(x.id)&&seen.add(x.id))];
      });
      if(Array.isArray(data.categories)){
        setGroups(data.categories.map(x=>({id:String(x.category_id??x.categoryId??''),name:String(x.category_name||x.name||'Other')})).filter(x=>x.id));
      }
      setChannelTotal(Number(data.total||0));
      setChannelPage(page);
      setChannelHasMore(Boolean(data.has_more));
      if(!append&&data.total===0)setNotice(query?'No matching channel found.':'No channels found in this category.');
      else if(query)setNotice(data.total+' matching channels found.');
      else if(categoryId!=='All')setNotice(data.total+' channels in this folder.');
      else setNotice('Live catalog ready · '+Number(data.total||0).toLocaleString()+' channels available.');
    }catch(error){
      if(requestId===channelRequestRef.current)setNotice('Could not load channels. '+(error?.message||'Please retry.'));
    }finally{
      if(requestId===channelRequestRef.current){
        setLiveLoading(false);
        channelLoadRef.current=false;
      }
    }
  },[group,channelQuery]);
  useEffect(()=>{loadHome();},[loadHome]);
  useEffect(()=>{if(section==='Movies')loadBrowse('movie',1);if(section==='Series')loadBrowse('tv',1);},[section]);
  useEffect(()=>{if(section!=='Live TV')return;const timer=setTimeout(()=>loadChannels({page:1,append:false,categoryId:group,query:channelQuery}),300);return()=>clearTimeout(timer);},[group,channelQuery,section]);
  useEffect(()=>()=>{try{engineRef.current?.destroy();}catch{}},[]);
  const openPlayer=(item,s=1,e=1)=>{setSelected(null);setPlayer({...item,season:s,episode:e});};
  const playChannel=ch=>{setActiveChannel(ch);setPlayer(null);};
  useEffect(()=>{
    if(livePlayerMode!=='original'||!activeChannel||!videoRef.current)return;
    const video=videoRef.current;
    const hlsUrl=API+'/stream/live/'+encodeURIComponent(activeChannel.id)+'.m3u8';
    const tsUrl=API+'/stream/live/'+encodeURIComponent(activeChannel.id)+'.ts';
    let engine=null;
    let disposed=false;
    const onVideoError=()=>{if(!disposed){const e=video.error;setNotice('Video element error '+(e?.code||'unknown')+(e?.message?': '+e.message:''));}};
    video.addEventListener('error',onVideoError);
    setNotice('Connecting to '+activeChannel.name+' · channel '+activeChannel.id+'…');
    try{engineRef.current?.destroy();}catch{}
    engineRef.current=null;

    // Keep native HLS for Apple devices only. Some Android browsers report HLS support
    // but Tuliprox's HLS conversion path can fail; Android should use the known-good MPEG-TS engine.
    const isAppleDevice=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
    const nativeHls=isAppleDevice&&Boolean(video.canPlayType('application/vnd.apple.mpegurl')||video.canPlayType('application/x-mpegURL'));
    if(nativeHls){
      video.src=hlsUrl;
      video.load();
      video.play().catch(()=>{if(!disposed)setNotice('Tap the video to start playback.');});
    }else if(window.mpegts&&window.mpegts.isSupported()){
      engine=window.mpegts.createPlayer({type:'mpegts',isLive:true,url:tsUrl},{enableWorker:true,enableStashBuffer:true,stashInitialSize:128});
      engineRef.current=engine;
      engine.attachMediaElement(video);
      if(window.mpegts.Events?.ERROR)engine.on(window.mpegts.Events.ERROR,(type,detail,info)=>{
        if(disposed)return;
        const status=info?.code||info?.response?.code||'';
        setNotice('MPEG-TS error: '+String(detail||type||'unknown')+(status?' · HTTP '+status:'')+' · channel '+activeChannel.id);
      });
      if(window.mpegts.Events?.LOADING_COMPLETE)engine.on(window.mpegts.Events.LOADING_COMPLETE,()=>{
        if(!disposed)setNotice('Stream ended · channel '+activeChannel.id);
      });
      engine.load();
      engine.play().then(()=>{if(!disposed)setNotice('Stream request started · '+activeChannel.name);}).catch(e=>{if(!disposed)setNotice('Playback start failed: '+(e?.message||'tap the video')+' · channel '+activeChannel.id);});
    }else{
      video.src=hlsUrl;
      video.load();
      video.play().catch(()=>{if(!disposed)setNotice('Tap the video to start playback.');});
    }
    return()=>{
      disposed=true;
      video.removeEventListener('error',onVideoError);
      try{engine?.destroy();}catch{}
      if(engineRef.current===engine)engineRef.current=null;
      try{video.pause();video.removeAttribute('src');video.load();}catch{}
    };
  },[activeChannel,livePlayerMode]);
  const filteredChannels=channels;
  const filteredSaved=saved.filter(x=>titleOf(x).toLowerCase().includes(search.toLowerCase()));
  const go=label=>{setSection(label);setMobileMenu(false);setSearch('');setItems([]);setPage(1);setNotice('');};
  const startFullscreen=()=>{const el=playerWrap.current; if(el?.requestFullscreen)el.requestFullscreen().catch(()=>{});else if(el?.webkitRequestFullscreen)el.webkitRequestFullscreen();};
  const nav=[['Home',House],['Movies',Clapperboard],['Series',Tv],['Live TV',Radio],['My List',Bookmark]];
  const rows=[['Latest Movies',home.movies],['Latest TV Shows',home.shows]];
  const searchResults=[...home.movies,...home.shows].filter(x=>titleOf(x).toLowerCase().includes(search.toLowerCase()));
  return <div className="app-shell">
    <header className="topbar">
      <button className="brand" onClick={()=>go('Home')}><span className="brand-mark">J</span><span>JOK<span>STREAM</span></span></button>
      <nav className="desktop-nav">{nav.map(([n,I])=><button key={n} className={section===n?'active':''} onClick={()=>go(n)}><I size={17}/>{n}</button>)}</nav>
      <div className="top-actions"><label className="searchbox"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search titles"/></label><button className="mobile-menu" onClick={()=>setMobileMenu(!mobileMenu)}><Menu/></button></div>
    </header>
    {mobileMenu&&<nav className="mobile-nav">{nav.map(([n,I])=><button key={n} onClick={()=>go(n)}><I size={18}/>{n}</button>)}</nav>}
    {player&&<main className="watch-page"><button className="back-link" onClick={()=>setPlayer(null)}><ArrowLeft size={18}/> Back to browsing</button><div className="watch-heading"><div><span className="eyebrow">NOW PLAYING</span><h1>{titleOf(player)}</h1><p>{player.media_type==='tv'?'Season '+player.season+' · Episode '+player.episode:yearOf(player)}</p></div><button className="icon-button" onClick={startFullscreen} aria-label="Fullscreen"><Maximize2/></button></div><div className="vod-stage" ref={playerWrap}><iframe title="JOKSTREAM video player" src={VIDSRC+'/embed/'+(player.media_type==='tv'?'tv/'+(player.imdb_id||player.id)+'/'+player.season+'/'+player.episode:'movie/'+(player.imdb_id||player.id))+'?autoplay=1&colour=e7bd58&ds_lang=ar,es,fr'+(player.media_type==='tv'?'&autonext=1':'')} allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowFullScreen referrerPolicy="strict-origin-when-cross-origin"/></div>{player.media_type==='tv'&&<div className="episode-tools"><label>Season <select value={season} onChange={e=>{setSeason(Number(e.target.value));setPlayer({...player,season:Number(e.target.value),episode:1});}}>{Array.from({length:Math.max(1,Number(player.number_of_seasons||player.vidsrc_seasons?.length||5))},(_,i)=><option value={i+1}>Season {i+1}</option>)}</select></label><label>Episode <select value={episode} onChange={e=>{setEpisode(Number(e.target.value));setPlayer({...player,season,episode:Number(e.target.value)});}}>{Array.from({length:30},(_,i)=><option value={i+1}>Episode {i+1}</option>)}</select></label><p>Use the Vidsrc player controls for subtitles and playback options.</p></div>}</main>}
    {!player&&<main className="page-content">
      {section==='Home'&&<><section className="hero"><div className="hero-copy"><span className="eyebrow"><Flame size={14}/> YOUR ENTERTAINMENT HUB</span><h1>Stories worth<br/><em>staying in for.</em></h1><p>Discover movies and series available to watch, all in one place.</p><div className="hero-actions"><button className="gold-button" onClick={()=>go('Movies')}><Play size={17} fill="currentColor"/> Explore Movies</button><button className="ghost-button" onClick={()=>go('Live TV')}><Radio size={17}/> Live TV</button></div></div><div className="hero-orbit"><div className="orbit-ring"/><div className="orbit-core"><span>J</span><small>JOKSTREAM</small></div><div className="orbit-tag">CINEMA · SERIES · LIVE</div></div></section>
        {rows.map(([name,data])=><section className="content-section" key={name}><div className="section-head"><div><span className="eyebrow">DISCOVER</span><h2>{name}</h2></div><button onClick={()=>go(name.includes('Movies')?'Movies':'Series')}>View All <ChevronRight size={17}/></button></div><div className="poster-row">{data.slice(0,12).map(item=><MovieCard key={item.media_type+'-'+item.id} item={item} onClick={()=>setSelected(item)}/>)}</div></section>)}
        <section className="spotlight-strip"><div><span className="eyebrow">JOKSTREAM SPOTLIGHT</span><h2>Live moments. One destination.</h2><p>Jump into the live channel lineup.</p></div><button className="gold-button" onClick={()=>go('Live TV')}><Radio size={17}/> Open Live TV</button></section>
      </>}
      {(section==='Movies'||section==='Series')&&<><div className="page-title"><span className="eyebrow">BROWSE COLLECTION</span><h1>{section}</h1><p>Only titles confirmed in the connected video catalogue are shown.</p></div><div className="poster-grid">{items.map(item=><MovieCard key={item.media_type+'-'+item.id} item={item} onClick={()=>setSelected(item)}/>)}</div>{loading&&<div className="loading"><LoaderCircle className="spin"/> Loading catalogue…</div>}<div className="load-more"><button className="outline-button" disabled={loading} onClick={()=>loadBrowse(section==='Movies'?'movie':'tv',page+1,true)}>Load More <ChevronRight size={17}/></button></div></>}
      {section==='Live TV'&&<><div className="page-title"><span className="eyebrow">LIVE BROADCAST</span><h1>Live TV</h1><p>Browse your channel lineup and switch channels without leaving the player.</p></div><div className="live-layout"><section className="live-player"><div className="live-player-switch"><span>PLAYER</span><button className={livePlayerMode==='original'?'active':''} onClick={()=>setLivePlayerMode('original')}>Original player</button><button className={livePlayerMode==='lab'?'active':''} onClick={()=>setLivePlayerMode('lab')}>Lab player</button></div>{activeChannel&&livePlayerMode==='lab'?<LiveLabPlayer channel={activeChannel}/>:<><div className="live-screen">{activeChannel?<video ref={videoRef} controls playsInline autoPlay/>:<div className="live-placeholder"><Radio size={42}/><h3>Select a channel</h3><p>Your live stream will appear here.</p></div>}</div><div className="live-now"><div><span className="live-dot"/> {activeChannel?'LIVE NOW':'READY'}</div><h2>{activeChannel?.name||'JOKSTREAM Live'}</h2></div></>}</section><aside className="channel-panel"><div className="channel-panel-head"><h3>Channels <span>{channels.length.toLocaleString()}{channelTotal?'/'+channelTotal.toLocaleString():''}</span></h3><button className="icon-button" onClick={loadChannels} disabled={liveLoading}><RefreshCw size={17}/></button></div><label className="channel-search"><Search size={16}/><input value={channelQuery} onChange={e=>setChannelQuery(e.target.value)} placeholder="Find a channel or category"/></label><div className="channel-progress">{liveLoading?'Finding channels…':(channelTotal.toLocaleString()+' results · '+channels.length+' shown')}</div><div className="group-tabs"><button className={channelMode==='all'?'chosen':''} onClick={()=>{setChannelMode('all');setGroup('All');}}>All</button><button className={channelMode==='countries'?'chosen':''} onClick={()=>{setChannelMode('countries');setGroup('All');}}>Countries</button><button className={channelMode==='sports'?'chosen':''} onClick={()=>{setChannelMode('sports');setGroup('All');}}>Sports</button><button className={channelMode==='categories'?'chosen':''} onClick={()=>{setChannelMode('categories');setGroup('All');}}>Categories</button></div><div className="group-tabs">{groups.filter(g=>channelMode==='all'||(channelMode==='sports'?/sport|bein|espn|dazn|sky|football|soccer|league|arena|eurosport/i.test(g.name):channelMode==='countries'?/usa|united states|uk|united kingdom|britain|france|spain|españa|italy|italia|germany|deutschland|morocco|maroc|الجزائر|المغرب|مصر|السعودية|العراق|تونس|قطر|الكويت|لبنان|الأردن|تركيا|turkey|portugal|brazil|canada|australia|netherlands|belgium|switzerland|sweden|norway|denmark|poland|russia|india|pakistan|japan|korea/i.test(g.name):true)).map(g=><button key={g.id} className={group===g.id?'chosen':''} onClick={()=>setGroup(g.id)}>{g.name}</button>)}</div><div className="channel-list">{filteredChannels.map(ch=><button key={ch.id} className={activeChannel?.id===ch.id?'selected-channel':''} onClick={()=>playChannel(ch)}><span className="channel-logo">{ch.logo?<img src={ch.logo} loading="lazy"/>:<Radio size={18}/>}</span><span>{ch.name}<small>{ch.categoryName}</small></span><Play size={15}/></button>)}{!filteredChannels.length&&!liveLoading&&<p className="channel-empty">No matching channel found.</p>}</div>{channelHasMore&&<button className="channel-more" disabled={liveLoading} onClick={()=>loadChannels({page:channelPage+1,append:true})}>Load more channels</button>}</aside></div>{liveLoading&&<div className="loading"><LoaderCircle className="spin"/> Loading channels…</div>}</>}
      {section==='My List'&&<><div className="page-title"><span className="eyebrow">YOUR COLLECTION</span><h1>My List</h1><p>Titles you have saved for later.</p></div>{filteredSaved.length?<div className="poster-grid">{filteredSaved.map(item=><MovieCard key={item.media_type+'-'+item.id} item={item} onClick={()=>setSelected(item)}/>)}</div>:<div className="empty-state"><Bookmark size={35}/><h3>Your list is waiting</h3><p>Save a movie or series to find it here.</p></div>}</>}
      {search&&section==='Home'&&<section className="search-results"><div className="section-head"><h2>Search results</h2></div>{searchResults.length?<div className="poster-row">{searchResults.map(item=><MovieCard key={item.media_type+'-'+item.id} item={item} onClick={()=>setSelected(item)}/>)}</div>:<p className="muted">Search within the latest loaded catalogue.</p>}</section>}
      {notice&&<div className="notice"><Info size={17}/>{notice}</div>}
    </main>}
    {selected&&<div className="modal-backdrop" onClick={()=>setSelected(null)}><section className="detail-modal" onClick={e=>e.stopPropagation()}><button className="modal-close" onClick={()=>setSelected(null)}><X/></button><div className="detail-art" style={selected.backdrop_path||selected.poster_path?{backgroundImage:'linear-gradient(0deg,#080909 0%,transparent 100%),url('+JSON.stringify(posterOf(selected.backdrop_path||selected.poster_path,'w780'))+')'}:{}}/><div className="detail-body"><span className="eyebrow">{selected.media_type==='tv'?'SERIES':'FEATURED TITLE'}</span><h2>{titleOf(selected)}</h2><div className="detail-meta"><span><Star size={15} fill="currentColor"/> {Number(selected.vote_average||0).toFixed(1)}</span><span><CalendarDays size={15}/> {yearOf(selected)||'—'}</span><span>{selected.vidsrc_quality||'HD'}</span></div><p>{selected.overview||'Available to watch through JOKSTREAM.'}</p><div className="detail-actions"><button className="gold-button" onClick={()=>openPlayer(selected)}><Play size={17} fill="currentColor"/> Watch {selected.media_type==='tv'?'Episode':'Movie'}</button><button className="outline-button" onClick={()=>toggleSaved(selected)}>{saved.some(x=>String(x.id)===String(selected.id))?<Check/>:<Plus/>}{saved.some(x=>String(x.id)===String(selected.id))?'In My List':'My List'}</button></div></div></section></div>}
    <footer><span className="brand-mark">J</span><span>JOKSTREAM</span><small>Watch More. Feel More.</small></footer>
  </div>;
}
function MovieCard({item,onClick}){
  const image=posterOf(item.poster_path,'w342');
  return <button className="movie-card" onClick={onClick}><div className="poster-art" style={image?{backgroundImage:'linear-gradient(0deg,#08090999,transparent 55%),url('+JSON.stringify(image)+')'}:{}}><span className="quality-tag">HD</span><span className="poster-play"><Play size={19} fill="currentColor"/></span></div><strong>{titleOf(item)}</strong><span className="rating"><Star size={13} fill="currentColor"/> {Number(item.vote_average||0).toFixed(1)} <i>{yearOf(item)}</i></span></button>;
}
export default App;