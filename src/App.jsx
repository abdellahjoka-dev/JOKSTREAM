import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Play, Search, House, Radio, Clapperboard, Tv, Bookmark, ChevronRight,
  Star, X, Plus, Check, Flame, Crown, Menu, LoaderCircle, ArrowLeft,
  Maximize2, RefreshCw, CalendarDays, Info, ListVideo
} from 'lucide-react';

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
  const [channelTotal,setChannelTotal]=useState(0);
  const [groups,setGroups]=useState([]);
  const [group,setGroup]=useState('All');
  const [channelQuery,setChannelQuery]=useState('');
  const [activeChannel,setActiveChannel]=useState(null);
  const [liveLoading,setLiveLoading]=useState(false);
  const [liveStatus,setLiveStatus]=useState('Ready');
  const [networkProfile,setNetworkProfile]=useState('Detecting connection');
  const [peerCount,setPeerCount]=useState(0);
  const [visibleChannelLimit,setVisibleChannelLimit]=useState(120);
  const [channelPage,setChannelPage]=useState(1);
  const [hasMoreChannels,setHasMoreChannels]=useState(false);
  const [loadingMoreChannels,setLoadingMoreChannels]=useState(false);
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
  const normalizeLiveItems=(items,categories=[])=>{
    const categoryMap=new Map(categories.map(c=>[String(c.category_id??c.categoryId??''),c.category_name||c.name||'Other']));
    return (items||[]).map(x=>{
      const categoryId=String(x.category_id??x.categoryId??'');
      return {
        id:String(x.stream_id??x.id??x.streamId??''),
        name:x.name||x.title||'Channel',
        categoryId,
        categoryName:x.category_name||x.categoryName||categoryMap.get(categoryId)||'Other',
        logo:x.stream_icon||x.streamIcon||x.logo||''
      };
    }).filter(x=>x.id);
  };
  const loadChannels=useCallback(async()=>{
    setLiveLoading(true);setNotice('');
    try{
      const first=await json(API+'/api/catalog?kind=live&page=1&limit=100',{signal:AbortSignal.timeout(20000)});
      if(first.ok===false)throw new Error(first.error||'Live catalogue unavailable');
      const normalized=normalizeLiveItems(first.items,first.categories||[]);
      const names=Array.from(new Set((first.categories||[]).map(c=>c.category_name||c.name).filter(Boolean))).sort();
      setChannels(normalized);
      setChannelTotal(Number(first.total||normalized.length));
      setChannelPage(1);
      setHasMoreChannels(!!first.has_more);
      setVisibleChannelLimit(120);
      setGroups(['All',...names]);
      setGroup('All');
      if(!normalized.length)setNotice('No live channels are currently available.');
    }catch(e){setNotice('Live TV service unavailable. '+e.message);}
    finally{setLiveLoading(false);}
  },[]);
  const loadMoreChannels=useCallback(async()=>{
    if(loadingMoreChannels||!hasMoreChannels)return;
    const next=channelPage+1;
    setLoadingMoreChannels(true);
    try{
      const data=await json(API+'/api/catalog?kind=live&page='+next+'&limit=100',{signal:AbortSignal.timeout(20000)});
      if(data.ok===false)throw new Error(data.error||'Could not load more channels');
      const normalized=normalizeLiveItems(data.items||[],data.categories||[]);
      setChannels(old=>{
        const seen=new Set(old.map(x=>x.id));
        return [...old,...normalized.filter(x=>!seen.has(x.id))];
      });
      setChannelTotal(Number(data.total||channelTotal));
      setChannelPage(next);
      setHasMoreChannels(!!data.has_more);
      setVisibleChannelLimit(n=>Math.max(n,channels.length+normalized.length));
    }catch(e){setNotice('Could not load more channels. '+e.message);}
    finally{setLoadingMoreChannels(false);}
  },[channelPage,hasMoreChannels,loadingMoreChannels,channels.length,channelTotal]);
  useEffect(()=>{loadHome();},[loadHome]);
  useEffect(()=>{if(section==='Movies')loadBrowse('movie',1);if(section==='Series')loadBrowse('tv',1);if(section==='Live TV'&&!channels.length)loadChannels();},[section]);
  useEffect(()=>()=>{try{engineRef.current?.destroy();}catch{}},[]);
  const openPlayer=(item,s=1,e=1)=>{setSelected(null);setPlayer({...item,season:s,episode:e});};
  const playChannel=ch=>{setActiveChannel(ch);setPlayer(null);};
  useEffect(()=>{
    if(!activeChannel||!videoRef.current)return;
    const video=videoRef.current;
    let disposed=false,retryTimer=null,retries=0,networkRetries=0,mediaRetries=0,hls=null,p2pEnabled=false;
    const peerIds=new Set();
    const connection=navigator.connection||navigator.mozConnection||navigator.webkitConnection;
    const effectiveType=String(connection?.effectiveType||'').toLowerCase();
    const downlink=Number(connection?.downlink||0);
    const rtt=Number(connection?.rtt||0);
    const saveData=!!connection?.saveData;
    const p2pTrackers=String(import.meta.env.VITE_P2P_TRACKERS||'wss://tracker.novage.com.ua,wss://tracker.webtorrent.dev,wss://tracker.openwebtorrent.com').split(',').map(x=>x.trim()).filter(x=>/^wss:\/\//i.test(x));
    const weakNetwork=saveData||/2g|slow-2g/.test(effectiveType)||(downlink>0&&downlink<2);
    const p2pEligible=!saveData&&effectiveType==='4g'&&downlink>=5&&(!rtt||rtt<250)&&!!window.RTCPeerConnection&&!!window.MediaSource&&p2pTrackers.length>0;
    const uploadEligible=p2pEligible&&downlink>=8&&(!rtt||rtt<120);
    const profile=weakNetwork?'Low bandwidth · P2P off':p2pEligible?(uploadEligible?'Fast link · P2P assist + share':'Good link · P2P receive only'):(downlink>=5?'Balanced · HTTP adaptive':'Conservative buffer');
    setNetworkProfile(profile);
    setPeerCount(0);
    setLiveStatus('Connecting');
    const tsUrl=API+'/stream/live/'+encodeURIComponent(activeChannel.id)+'.ts';
    const hlsUrl=API+'/stream/live/'+encodeURIComponent(activeChannel.id)+'.m3u8';
    const destroyHls=()=>{try{hls?.destroy();}catch{}hls=null;engineRef.current=null;};
    const startMpegTs=()=>{
      if(disposed)return;
      destroyHls();
      try{engineRef.current?.destroy();}catch{}
      engineRef.current=null;
      if(!window.mpegts||!window.mpegts.isSupported()){
        setLiveStatus('This browser cannot play the available stream format');
        return;
      }
      setLiveStatus(retries?'Recovering direct stream · attempt '+retries:'Using direct live stream');
      const stashKB=weakNetwork?1024:(downlink>=8?384:768);
      const engine=window.mpegts.createPlayer({type:'mpegts',isLive:true,url:tsUrl},{
        enableWorker:true,enableStashBuffer:true,stashInitialSize:stashKB*1024,
        liveBufferLatencyChasing:true,liveBufferLatencyMaxLatency:weakNetwork?15:9,liveBufferLatencyMinRemain:weakNetwork?5:2,
        autoCleanupSourceBuffer:true,autoCleanupMaxBackwardDuration:60,
        autoCleanupMinBackwardDuration:30,fixAudioTimestampGap:true
      });
      engineRef.current=engine;
      engine.attachMediaElement(video);
      engine.on(window.mpegts.Events.ERROR,()=>{
        if(disposed)return;
        if(retries<2){retries++;setLiveStatus('Direct stream interrupted · reconnecting');retryTimer=setTimeout(startMpegTs,1400*retries);}
        else setLiveStatus('Stream unavailable · try another channel');
      });
      engine.load();
      engine.play().catch(()=>setLiveStatus('Tap the video to start playback'));
    };
    const startHls=async()=>{
      if(disposed)return;
      if(!Hls.isSupported()){startMpegTs();return;}
      setLiveStatus(p2pEligible?'Starting HLS · preparing peer network':'Starting adaptive HLS');
      let HlsPlayer=Hls, p2pConfig=null;
      if(p2pEligible){
        try{
          const {HlsJsP2PEngine}=await import('p2p-media-loader-hlsjs');
          if(disposed)return;
          HlsPlayer=HlsJsP2PEngine.injectMixin(Hls);
          p2pEnabled=true;
          p2pConfig={
            core:{
              swarmId:'jokstream-live-'+String(activeChannel.id),
              isP2PDisabled:false,
              isP2PUploadDisabled:!uploadEligible,
              simultaneousHttpDownloads:2,
              simultaneousP2PDownloads:uploadEligible?2:1,
              p2pMaxPeers:uploadEligible?4:2,
              httpDownloadInitialTimeoutMs:0,
              highDemandTimeWindow:12,
              httpDownloadTimeWindow:3000,
              p2pDownloadTimeWindow:6000,
              p2pNotReceivingBytesTimeoutMs:1800,
              httpNotReceivingBytesTimeoutMs:3000,
              p2pErrorRetries:1,
              httpErrorRetries:3,
              announceTrackers:p2pTrackers
            },
            onHlsJsCreated(instance){
              const engine=instance.p2pEngine;
              if(!engine?.addEventListener)return;
              engine.addEventListener('onPeerConnect',(peer)=>{
                if(disposed)return;
                if(peer?.peerId)peerIds.add(peer.peerId);
                setPeerCount(peerIds.size);
                setLiveStatus('P2P assisting playback');
              });
              engine.addEventListener('onPeerClose',(peer)=>{
                if(disposed)return;
                if(peer?.peerId)peerIds.delete(peer.peerId);
                setPeerCount(peerIds.size);
                if(!peerIds.size)setLiveStatus('HLS playing · waiting for peers');
              });
              engine.addEventListener('onChunkDownloaded',(_bytes,source)=>{
                if(!disposed&&String(source).toLowerCase().includes('p2p'))setLiveStatus('Receiving segments from peers');
              });
              engine.addEventListener('onTrackerError',()=>{
                if(!disposed&&!peerIds.size)setLiveStatus('HLS playing · peer network unavailable');
              });
            }
          };
        }catch{
          p2pEnabled=false;
          HlsPlayer=Hls;
          setLiveStatus('Adaptive HLS · peer engine unavailable');
        }
      }
      if(disposed)return;
      try{
        const config={
          enableWorker:true,lowLatencyMode:false,backBufferLength:30,
          maxBufferLength:weakNetwork?35:25,
          maxMaxBufferLength:weakNetwork?60:45,
          maxBufferSize:weakNetwork?64*1000*1000:48*1000*1000,
          startLevel:-1,capLevelToPlayerSize:true,
          abrEwmaDefaultEstimate:weakNetwork?350000:1000000,
          abrBandWidthFactor:0.8,abrBandWidthUpFactor:0.6,
          maxBufferHole:0.5,nudgeMaxRetry:5,
          liveSyncDurationCount:4,liveMaxLatencyDurationCount:12,
          manifestLoadingTimeOut:20000,manifestLoadingMaxRetry:4,manifestLoadingRetryDelay:1000,
          levelLoadingTimeOut:20000,levelLoadingMaxRetry:4,levelLoadingRetryDelay:1000,
          fragLoadingTimeOut:30000,fragLoadingMaxRetry:5,fragLoadingRetryDelay:1000,fragLoadingMaxRetryTimeout:12000,
          ...(p2pConfig?{p2p:p2pConfig}:{})
        };
        hls=new HlsPlayer(config);
        engineRef.current=hls;
        hls.on(Hls.Events.ERROR,(_event,data)=>{
          if(disposed||!data?.fatal)return;
          if(data.type===Hls.ErrorTypes.NETWORK_ERROR&&networkRetries<2){
            networkRetries++;setLiveStatus('HLS network retry · '+networkRetries);hls.startLoad(-1);
          }else if(data.type===Hls.ErrorTypes.MEDIA_ERROR&&mediaRetries<1){
            mediaRetries++;setLiveStatus('Recovering video decoder');hls.recoverMediaError();
          }else{
            retries++;
            setLiveStatus('Switching to direct stream for stability');startMpegTs();
          }
        });
        hls.on(Hls.Events.MANIFEST_PARSED,()=>{
          if(disposed)return;
          setLiveStatus(p2pEnabled?'HLS ready · P2P enabled':'Adaptive HLS ready');
          video.play().catch(()=>setLiveStatus('Tap the video to start playback'));
        });
        hls.attachMedia(video);
        hls.loadSource(hlsUrl);
      }catch{startMpegTs();}
    };
    const onPlaying=()=>{if(!disposed&&!peerIds.size)setLiveStatus(p2pEnabled?'Playing · peer network ready':'Playing smoothly');};
    const onWaiting=()=>setLiveStatus('Buffering · adapting stream');
    const onStalled=()=>setLiveStatus('Network stalled · recovering');
    video.addEventListener('playing',onPlaying);
    video.addEventListener('waiting',onWaiting);
    video.addEventListener('stalled',onStalled);
    startHls();
    return()=>{
      disposed=true;
      if(retryTimer)clearTimeout(retryTimer);
      video.removeEventListener('playing',onPlaying);
      video.removeEventListener('waiting',onWaiting);
      video.removeEventListener('stalled',onStalled);
      destroyHls();
      try{engineRef.current?.destroy();}catch{}
      engineRef.current=null;
      video.pause();video.removeAttribute('src');video.load();
    };
  },[activeChannel]);
  const filteredChannels=useMemo(()=>channels.filter(c=>(group==='All'||c.categoryName===group)&&c.name.toLowerCase().includes(channelQuery.toLowerCase())),[channels,group,channelQuery]);
  const visibleChannels=useMemo(()=>filteredChannels.slice(0,visibleChannelLimit),[filteredChannels,visibleChannelLimit]);
  useEffect(()=>{setVisibleChannelLimit(120);},[group,channelQuery]);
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
      {section==='Live TV'&&<><div className="page-title"><span className="eyebrow">LIVE BROADCAST</span><h1>Live TV</h1><p>Browse your channel lineup and switch channels without leaving the player.</p></div><div className="live-layout"><section className="live-player"><div className="live-screen">{activeChannel?<video ref={videoRef} controls playsInline autoPlay/>:<div className="live-placeholder"><Radio size={42}/><h3>Select a channel</h3><p>Your live stream will appear here.</p></div>}</div><div className="live-now"><div><span className="live-dot"/> {activeChannel?'LIVE NOW':'READY'}</div><h2>{activeChannel?.name||'JOKSTREAM Live'}</h2>{activeChannel&&<small className="live-status">{liveStatus} · {networkProfile}{peerCount>0?' · '+peerCount+' peers':''}</small>}</div></section><aside className="channel-panel"><div className="channel-panel-head"><h3>Channels <span>{channels.length}{channelTotal>0?' / '+channelTotal:''}</span></h3><button className="icon-button" onClick={loadChannels} disabled={liveLoading}><RefreshCw size={17}/></button></div><label className="channel-search"><Search size={16}/><input value={channelQuery} onChange={e=>setChannelQuery(e.target.value)} placeholder="Find a channel"/></label><div className="group-tabs">{groups.map(g=><button key={g} className={group===g?'chosen':''} onClick={()=>setGroup(g)}>{g}</button>)}</div><div className="channel-list" onScroll={e=>{const el=e.currentTarget;if(el.scrollHeight-el.scrollTop-el.clientHeight<110&&hasMoreChannels&&!loadingMoreChannels)loadMoreChannels();}}>{visibleChannels.map(ch=><button key={ch.id} className={activeChannel?.id===ch.id?'selected-channel':''} onClick={()=>playChannel(ch)}><span className="channel-logo">{ch.logo?<img src={ch.logo} loading="lazy"/>:<Radio size={18}/>}</span><span>{ch.name}<small>{ch.categoryName}</small></span><Play size={15}/></button>)}</div>{(filteredChannels.length>visibleChannelLimit||hasMoreChannels)&&<button className="outline-button channel-more" onClick={()=>filteredChannels.length>visibleChannelLimit?setVisibleChannelLimit(n=>n+120):loadMoreChannels()} disabled={loadingMoreChannels}>{loadingMoreChannels?'Loading more channels…':filteredChannels.length>visibleChannelLimit?'Show more channels ('+(filteredChannels.length-visibleChannelLimit)+' remaining)':'Load next channels · '+channels.length+' / '+(channelTotal||'…')}</button>}</aside></div>{liveLoading&&<div className="loading"><LoaderCircle className="spin"/> Loading channels…</div>}</>}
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