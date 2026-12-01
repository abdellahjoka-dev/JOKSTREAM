import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play, Search, House, Radio, Clapperboard, Tv, Bookmark, ChevronRight,
  Star, X, Plus, Check, Flame, Crown, Menu, LoaderCircle, ArrowLeft,
  Maximize2, RefreshCw, CalendarDays, Info, ListVideo
} from 'lucide-react';
import LivePlayer from './components/LivePlayer.jsx';
import ChatRoom from './components/ChatRoom.jsx';

const API = 'https://jokstream-api.abdonarjah.workers.dev';
const FLIX = 'https://jokflix.abdonarjah.workers.dev';
const VIDSRC = 'https://vidsrc.sh';
const IMAGE = 'https://image.tmdb.org/t/p/';
const AD_URL = 'https://asiafilm.org/4/a1fe867df81b1ed0dba6d915dd30c1d2';

const LIVE_DB_NAME = 'jokstream-live-cache-v3';
function openLiveDb(){
  return new Promise((resolve,reject)=>{
    if(!('indexedDB' in window)){reject(new Error('IndexedDB unavailable'));return;}
    const request=indexedDB.open(LIVE_DB_NAME,1);
    request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains('records'))db.createObjectStore('records',{keyPath:'id'});};
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}
async function readLiveCache(){
  try{
    const db=await openLiveDb();
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('records','readonly'),request=tx.objectStore('records').getAll();
      request.onsuccess=()=>{
        const records=request.result||[];
        resolve({pages:records.filter(x=>x.id.startsWith('page:')),meta:records.find(x=>x.id==='meta')||{}});
      };
      request.onerror=()=>reject(request.error);
      tx.oncomplete=()=>db.close();
    });
  }catch{return {pages:[],meta:{}};}
}
async function writeLiveRecord(record){
  const db=await openLiveDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('records','readwrite');
    tx.objectStore('records').put(record);
    tx.oncomplete=()=>{db.close();resolve(true);};
    tx.onerror=()=>{db.close();reject(tx.error);};
  });
}

const sortPlaylistGroups = names => {
  const countryNames = new Set([
    'uk','united kingdom','britain','england','scotland','wales','ireland',
    'canada','mexico','brazil','argentina','chile','colombia','peru',
    'france','germany','italy','spain','portugal','netherlands','belgium',
    'switzerland','austria','poland','turkey','greece','russia','ukraine',
    'morocco','algeria','tunisia','egypt','libya','saudi arabia','uae',
    'united arab emirates','qatar','kuwait','bahrain','oman','iraq','jordan',
    'lebanon','syria','palestine','israel','india','pakistan','bangladesh',
    'indonesia','malaysia','thailand','vietnam','philippines','japan',
    'south korea','korea','china','australia','new zealand','south africa',
    'nigeria','ghana','kenya'
  ]);
  const bucket = name => {
    const n=String(name||'').trim().toLowerCase();
    if (/^(usa|u\.s\.a\.?|us|united states|america)(\b|\\s|[-_])/.test(n) || /\b(usa|united states)\b/.test(n)) return 0;
    if (/\b(sports?|bein|espn|fox sports|sky sports|sport tv|dazn)\b/.test(n)) return 1;
    if (countryNames.has(n) || Array.from(countryNames).some(country=>n===country+' channels'||n.startsWith(country+' ')||n.startsWith(country+' -'))) return 2;
    return 3;
  };
  return Array.from(new Set(names.filter(Boolean))).sort((a,b)=>{
    const priority=bucket(a)-bucket(b);
    return priority || String(a).localeCompare(String(b),undefined,{sensitivity:'base'});
  });
};
const readStore = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; } };
const titleOf = x => x?.title || x?.name || 'Untitled';
const yearOf = x => String(x?.release_date || x?.first_air_date || x?.year || '').slice(0,4);
const posterOf = (p, size='w500') => !p ? '' : (/^https?:\/\//i.test(p) ? p : IMAGE + size + p);
const typeOf = x => x?.media_type === 'tv' || x?.first_air_date ? 'tv' : 'movie';
const slugify = value => String(value||'title').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,70)||'title';
const titlePath = item => '/title/'+(item.media_type==='tv'?'series':'movie')+'/'+encodeURIComponent(item.imdb_id||item.id)+'/'+slugify(titleOf(item))+'/';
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
  const [section,setSection]=useState(()=>{
    try{const saved=sessionStorage.getItem('jokstream_section');return ['Home','Movies','Series','Live TV','My List'].includes(saved)?saved:'Home';}
    catch{return 'Home';}
  });
  const [mobileMenu,setMobileMenu]=useState(false);
  const [search,setSearch]=useState('');
  const [home,setHome]=useState({movies:[],shows:[],topMovies:[],topShows:[]});
  const [items,setItems]=useState([]);
  const [page,setPage]=useState(1);
  const [hasNext,setHasNext]=useState(false);
  const [heroIndex,setHeroIndex]=useState(0);
  const [heroEvents,setHeroEvents]=useState([]);
  const [heroEpisodes,setHeroEpisodes]=useState([]);
  const [liveError,setLiveError]=useState('');
  const [genreFilter,setGenreFilter]=useState('All');
  const [companyFilter,setCompanyFilter]=useState('All');
  const [loading,setLoading]=useState(false);
  const [notice,setNotice]=useState('');
  const [selected,setSelected]=useState(null);
  const [seasonDetails,setSeasonDetails]=useState([]);
  const [seasonLoading,setSeasonLoading]=useState(false);
  const [detailSeason,setDetailSeason]=useState(1);
  const [saved,setSaved]=useState(()=>readStore('jokstream_mylist',[]));
  const [player,setPlayer]=useState(null);
  const [season,setSeason]=useState(1);
  const [episode,setEpisode]=useState(1);
  const [channels,setChannels]=useState([]);
  const [groups,setGroups]=useState([]);
  const [group,setGroup]=useState('All');
  const [channelQuery,setChannelQuery]=useState('');
  const [activeChannel,setActiveChannel]=useState(null);
  const [liveLoading,setLiveLoading]=useState(false);
  const [livePlaybackMessage,setLivePlaybackMessage]=useState('');
  const [visibleChannelLimit,setVisibleChannelLimit]=useState(120);
  const playerWrap=useRef(null);

  const toggleSaved = item => {
    const key=String(item.id);
    const next=saved.some(x=>String(x.id)===key) ? saved.filter(x=>String(x.id)!==key) : [item,...saved];
    setSaved(next); try{localStorage.setItem('jokstream_mylist',JSON.stringify(next));}catch{}
  };
  const loadHome=useCallback(async()=>{
    setLoading(true); setNotice('');
    try {
      const [m1,t1,m2,t2]=await Promise.all([providerPage('movie',1),providerPage('tv',1),providerPage('movie',2),providerPage('tv',2)]);
      const [mr,tr]=await Promise.all([
        Promise.all([...(m1.result||[]),...(m2.result||[])].slice(0,30).map(x=>resolveTitle(x,'movie'))),
        Promise.all([...(t1.result||[]),...(t2.result||[])].slice(0,30).map(x=>resolveTitle(x,'tv')))
      ]);
      const movies=mr.filter(Boolean).sort((a,b)=>Date.parse(b.release_date||b.first_air_date||'')-Date.parse(a.release_date||a.first_air_date||''));
      const shows=tr.filter(Boolean).sort((a,b)=>Date.parse(b.release_date||b.first_air_date||'')-Date.parse(a.release_date||a.first_air_date||''));
      setHome({movies,shows,topMovies:[...movies].sort((a,b)=>Number(b.vote_average||0)-Number(a.vote_average||0)),topShows:[...shows].sort((a,b)=>Number(b.vote_average||0)-Number(a.vote_average||0))});
    } catch(e){setNotice('The catalogue is temporarily unavailable. '+e.message);}
    finally{setLoading(false);}
  },[]);
  const loadBrowse=useCallback(async(type,next=1,append=false)=>{
    setLoading(true);setNotice('');
    try{
      const data=await providerPage(type,next);
      const resolved=await Promise.all((data.result||[]).slice(0,15).map(x=>resolveTitle(x,type)));
      const good=resolved.filter(Boolean).sort((a,b)=>Date.parse(b.release_date||b.first_air_date||'')-Date.parse(a.release_date||a.first_air_date||''));
      let nextExists=false;
      try{const probe=await providerPage(type,next+1);nextExists=Array.isArray(probe.result)&&probe.result.length>0;}catch{nextExists=false;}
      setItems(good);setPage(next);setHasNext(nextExists);setGenreFilter('All');setCompanyFilter('All');
      if(!good.length&&!append)setNotice('No available titles were returned by the video catalogue.');
    }catch(e){setNotice('Could not load titles. '+e.message);}
    finally{setLoading(false);}
  },[]);
  const liveLoadRef=useRef(false);
  const loadChannels=useCallback(async()=>{
    if(liveLoadRef.current)return;
    liveLoadRef.current=true;
    setLiveLoading(true);setNotice('');setLiveError('');
    const normalize=(rows,categoryMap)=>rows.map(x=>{
      const categoryId=String(x.category_id??x.categoryId??'');
      return {id:String(x.stream_id??x.id??x.streamId??''),name:x.name||x.title||'Channel',categoryId,categoryName:x.category_name||x.categoryName||categoryMap.get(categoryId)||'Other',logo:x.stream_icon||x.streamIcon||x.logo||''};
    }).filter(x=>x.id);
    const sortChannels=rows=>rows.sort((a,b)=>a.categoryName.localeCompare(b.categoryName)||a.name.localeCompare(b.name));
    const fetchPage=async page=>{
      let lastError;
      for(let attempt=0;attempt<3;attempt++){
        try{
          let data;
          try{data=await json(API+'/api/catalog?kind=live&page='+page+'&limit=100',{signal:AbortSignal.timeout(20000)});}
          catch{data=await json(API+'/api?action=get_live_streams&page='+page+'&limit=100',{signal:AbortSignal.timeout(20000)});}
          if(data.ok===false||!Array.isArray(data.items))throw new Error(data.error||'Invalid channel page '+page);
          await writeLiveRecord({id:'page:'+page,page,items:data.items,total:Number(data.total||0),savedAt:Date.now()});
          return data;
        }catch(e){lastError=e;if(attempt<2)await new Promise(resolve=>setTimeout(resolve,700*(attempt+1)));}
      }
      throw lastError||new Error('Page '+page+' failed');
    };
    try{
      const cached=await readLiveCache();
      const pageMap=new Map(cached.pages.map(record=>[Number(record.page),record]));
      let meta=cached.meta||{};
      if(!pageMap.has(1)){
        const first=await fetchPage(1);
        pageMap.set(1,{page:1,items:first.items,total:first.total});
        meta={...meta,total:Number(first.total||first.items.length),categories:first.categories||[],updatedAt:Date.now()};
        await writeLiveRecord({id:'meta',...meta});
      }
      const firstRecord=pageMap.get(1);
      const total=Number(meta.total||firstRecord.total||firstRecord.items.length);
      const totalPages=Math.max(1,Math.ceil(total/100));
      let categories=Array.isArray(meta.categories)?meta.categories:[];
      if(!categories.length){
        try{const c=await json(API+'/api?action=get_live_categories&page=1&limit=500',{signal:AbortSignal.timeout(15000)});categories=c.items||[];meta={...meta,categories};await writeLiveRecord({id:'meta',...meta});}catch{}
      }
      const categoryMap=new Map(categories.map(c=>[String(c.category_id??c.categoryId??''),c.category_name||c.name||'Other']));
      const mergeRows=records=>sortChannels(records.flatMap(record=>normalize(record.items||[],categoryMap)));
      const cachedRows=mergeRows([...pageMap.values()].filter(record=>Number(record.page)<=totalPages));
      if(cachedRows.length){
        setChannels(cachedRows);
        const names=Array.from(new Set(cachedRows.map(x=>x.categoryName).concat(Array.from(categoryMap.values())))).filter(x=>x&&x!=='Other');
        if(cachedRows.some(x=>x.categoryName==='Other'))names.push('Other');
        setGroups(['All',...sortPlaylistGroups(names)]);
      }
      const missing=[];
      for(let p=1;p<=totalPages;p++)if(!pageMap.has(p))missing.push(p);
      const failed=[];
      for(let offset=0;offset<missing.length;offset+=3){
        const batch=missing.slice(offset,offset+3);
        const results=await Promise.all(batch.map(async page=>{try{return {page,data:await fetchPage(page)};}catch{return {page,data:null};}}));
        const good=results.filter(result=>result.data);
        results.filter(result=>!result.data).forEach(result=>failed.push(result.page));
        if(good.length){
          good.forEach(result=>pageMap.set(result.page,{page:result.page,items:result.data.items,total:result.data.total}));
          const additions=mergeRows(good.map(result=>pageMap.get(result.page)));
          setChannels(prev=>{
            const byId=new Map(prev.map(channel=>[channel.id,channel]));
            additions.forEach(channel=>byId.set(channel.id,channel));
            return sortChannels(Array.from(byId.values()));
          });
          const extraNames=Array.from(new Set(additions.map(x=>x.categoryName))).filter(x=>x&&x!=='Other');
          if(extraNames.length)setGroups(prev=>['All',...sortPlaylistGroups([...prev.filter(x=>x!=='All'),...extraNames])]);
        }
      }
      if(failed.length)setLiveError('Could not load '+failed.length+' channel pages ('+failed.join(', ')+'). Your loaded channels are saved; retry will request only the missing pages.');
      else setLiveError('');
    }catch(e){
      const message='Live TV service unavailable. '+e.message;
      setLiveError(message);setNotice(message);
    }finally{setLiveLoading(false);liveLoadRef.current=false;}
  },[]);
  useEffect(()=>{try{sessionStorage.setItem('jokstream_section',section);}catch{}},[section]);
  useEffect(()=>{loadHome();},[loadHome]);
  useEffect(()=>{document.getElementById('seo-static-content')?.remove();},[]);
  useEffect(()=>{
    let cancelled=false;
    const loadRoute=()=>{
      const path=window.location.pathname;
      const titleMatch=path.match(/^\/title\/(movie|series)\/([^/]+)/);
      const episodeMatch=path.match(/^\/episode\/([^/]+)\/s(\d+)\/e(\d+)/);
      if(!titleMatch&&!episodeMatch){setSelected(null);return;}
      const type=episodeMatch?'tv':titleMatch[1]==='series'?'tv':'movie';
      const id=decodeURIComponent(episodeMatch?episodeMatch[1]:titleMatch[2]);
      resolveTitle({imdb_id:id},type).then(item=>{
        if(cancelled||!item)return;
        if(episodeMatch)setDetailSeason(Number(episodeMatch[2]));
        setSelected(item);
      }).catch(()=>{});
    };
    loadRoute();window.addEventListener('popstate',loadRoute);
    return()=>{cancelled=true;window.removeEventListener('popstate',loadRoute);};
  },[]);
  useEffect(()=>{
    const episodeRoute=window.location.pathname.match(/^\/episode\/[^/]+\/s(\d+)\/e(\d+)/);
    const title=selected?(titleOf(selected)+(episodeRoute?' — Season '+episodeRoute[1]+' Episode '+episodeRoute[2]:'')+' — JOKSTREAM'):'JOKSTREAM — Latest Movies, Series & Live TV';
    const description=selected?(selected.overview||'Discover '+titleOf(selected)+' on JOKSTREAM.'):'Discover the latest movies and series, explore live TV channels and find what is worth watching on JOKSTREAM.';
    document.title=title;
    let meta=document.querySelector('meta[name="description"]');if(meta)meta.setAttribute('content',description.slice(0,280));
    let canonical=document.querySelector('link[rel="canonical"]');if(canonical)canonical.setAttribute('href',window.location.origin+(selected?(episodeRoute?window.location.pathname:titlePath(selected)):'/'));
    let schema=document.getElementById('jokstream-dynamic-schema');if(!schema){schema=document.createElement('script');schema.id='jokstream-dynamic-schema';schema.type='application/ld+json';document.head.appendChild(schema);}
    schema.textContent=JSON.stringify(selected?{'@context':'https://schema.org','@type':episodeRoute?'TVEpisode':selected.media_type==='tv'?'TVSeries':'Movie','name':title,'description':description,'image':posterOf(selected.backdrop_path||selected.poster_path,'w780'),'url':window.location.href,...(episodeRoute?{episodeNumber:Number(episodeRoute[2]),partOfSeason:{'@type':'TVSeason',seasonNumber:Number(episodeRoute[1])},partOfSeries:{'@type':'TVSeries',name:titleOf(selected)}}:{})}:{'@context':'https://schema.org','@type':'WebSite','name':'JOKSTREAM','url':window.location.origin+'/'});
  },[selected]);
  useEffect(()=>{
    if(section!=='Home')return;
    let cancelled=false;
    const loadSmartEvents=async()=>{
      try{
        const data=await json('https://jokstream-events.abdonarjah.workers.dev/api/events',{signal:AbortSignal.timeout(15000),cache:'no-store'});
        if(!data.ok||!Array.isArray(data.events))throw new Error('Smart Events unavailable');
        const now=Date.now();
        const verified=data.events.filter(event=>{
          const channel=event.channel;
          const starts=Date.parse(event.date||'');
          return channel&&channel.id&&channel.name&&Number(event.channelMatchScore)>=94&&
            event.state!=='post'&&Number.isFinite(starts)&&starts>=now-4*60*60*1000&&
            starts<=now+7*24*60*60*1000;
        }).sort((x,y)=>(x.state==='in'?0:1)-(y.state==='in'?0:1)||
          (Number(y.priority)||0)-(Number(x.priority)||0)||String(x.date).localeCompare(String(y.date)));
        if(!cancelled)setHeroEvents(verified.slice(0,6));
      }catch{if(!cancelled)setHeroEvents([]);}
    };
    loadSmartEvents();
    const timer=setInterval(loadSmartEvents,5*60*1000);
    return()=>{cancelled=true;clearInterval(timer);};
  },[section]);
  useEffect(()=>{
    let cancelled=false;
    const shows=home.shows.slice(0,8).filter(show=>show.tmdb_id||show.id);
    if(!shows.length){setHeroEpisodes([]);return;}
    (async()=>{
      const found=await Promise.all(shows.map(async show=>{
        const seasons=(show.seasons||show.vidsrc_seasons||[]).filter(x=>Number(x.season_number??x.season??0)>0);
        const latest=seasons.sort((a,b)=>Number(b.season_number??b.season??0)-Number(a.season_number??a.season??0))[0];
        if(!latest)return null;
        const seasonNo=Number(latest.season_number??latest.season);
        try{
          const data=await json(FLIX+'/api/tv/'+encodeURIComponent(show.tmdb_id||show.id)+'/season/'+seasonNo,{signal:AbortSignal.timeout(9000)});
          const episodes=(data.episodes||[]).filter(ep=>Number(ep.episode_number)>0).sort((a,b)=>String(b.air_date||'').localeCompare(String(a.air_date||'')));
          const ep=episodes[0];if(!ep)return null;
          const air=Date.parse(ep.air_date||'');if(Number.isFinite(air)&&air>Date.now()+45*86400000)return null;
          return {kind:'NEW EPISODE',title:titleOf(show)+' · '+(ep.name||('Episode '+ep.episode_number)),description:[ep.overview||show.overview,'Season '+seasonNo+' · Episode '+ep.episode_number,ep.air_date].filter(Boolean).join(' · '),image:posterOf(ep.still_path||show.backdrop_path||show.poster_path,'w1280'),show,season:seasonNo,episode:Number(ep.episode_number),air_date:ep.air_date||''};
        }catch{return null;}
      }));
      if(!cancelled)setHeroEpisodes(found.filter(Boolean).sort((a,b)=>String(b.air_date).localeCompare(String(a.air_date))).slice(0,6));
    })();
    return()=>{cancelled=true;};
  },[home.shows]);
  useEffect(()=>{
    if(!selected||selected.media_type!=='tv'){setSeasonDetails([]);return;}
    const available=(selected.seasons||selected.vidsrc_seasons||[]).filter(x=>Number(x.season_number??x.season??0)>0);
    const routeSeason=window.location.pathname.match(/^\/episode\/[^/]+\/s(\d+)\/e\d+/);\n    const first=Number(routeSeason?.[1]||available[0]?.season_number||available[0]?.season||1);
    let cancelled=false;
    setDetailSeason(first);setSeasonLoading(true);
    json(FLIX+'/api/tv/'+encodeURIComponent(selected.tmdb_id||selected.id)+'/season/'+first,{signal:AbortSignal.timeout(12000)})
      .then(d=>{if(!cancelled)setSeasonDetails(Array.isArray(d.episodes)?d.episodes:[]);})
      .catch(()=>{if(!cancelled)setSeasonDetails([]);})
      .finally(()=>{if(!cancelled)setSeasonLoading(false);});
    return()=>{cancelled=true;};
  },[selected]);
  useEffect(()=>{if(section==='Movies')loadBrowse('movie',1);if(section==='Series')loadBrowse('tv',1);if(section==='Live TV'&&!channels.length)loadChannels();},[section]);
  const openAd=()=>{try{window.open(AD_URL,'_blank','noopener,noreferrer');}catch{}};
  const openDetails=item=>{setSelected(item);const path=titlePath(item);if(window.location.pathname!==path)window.history.pushState({jokstreamTitle:true},'',path);};
  const closeDetails=()=>{setSelected(null);if(window.location.pathname!=='/')window.history.pushState({},'','/');};
  const openPlayer=(item,s=1,e=1)=>{openAd();closeDetails();setSeason(s);setEpisode(e);setPlayer({...item,season:s,episode:e});};
  const playChannel=ch=>{openAd();setLivePlaybackMessage('Connecting to '+ch.name+'…');setActiveChannel(ch);setPlayer(null);};
  const filteredChannels=useMemo(()=>channels.filter(c=>(group==='All'||c.categoryName===group)&&c.name.toLowerCase().includes(channelQuery.toLowerCase())),[channels,group,channelQuery]);
  const visibleChannels=useMemo(()=>filteredChannels.slice(0,visibleChannelLimit),[filteredChannels,visibleChannelLimit]);
  useEffect(()=>{setVisibleChannelLimit(120);},[group,channelQuery]);
  const filteredSaved=saved.filter(x=>titleOf(x).toLowerCase().includes(search.toLowerCase()));
  const availableGenres=[...new Set(items.flatMap(x=>(x.genres||[]).map(g=>g.name).filter(Boolean)))].sort();
  const availableCompanies=[...new Set(items.flatMap(x=>(x.production_companies||[]).map(c=>c.name).filter(Boolean)))].sort();
  const filteredItems=items.filter(x=>(genreFilter==='All'||(x.genres||[]).some(g=>g.name===genreFilter))&&(companyFilter==='All'||(x.production_companies||[]).some(c=>c.name===companyFilter))&&(!search||titleOf(x).toLowerCase().includes(search.toLowerCase())));
  const go=label=>{if(label!=='Live TV')setActiveChannel(null);setSection(label);setMobileMenu(false);setSearch('');setItems([]);setPage(1);setHasNext(false);setGenreFilter('All');setCompanyFilter('All');setNotice('');setLiveError('');};
  const startFullscreen=()=>{const el=playerWrap.current; if(el?.requestFullscreen)el.requestFullscreen().catch(()=>{});else if(el?.webkitRequestFullscreen)el.webkitRequestFullscreen();};
  const nav=[['Home',House],['Movies',Clapperboard],['Series',Tv],['Live TV',Radio],['My List',Bookmark]];
  const rows=[['Latest Movies',home.movies,'Movies'],['Top Rated Movies',home.topMovies,'Movies'],['Latest Series',home.shows,'Series'],['Top Rated Series',home.topShows,'Series']];
  const searchResults=[...home.movies,...home.shows].filter(x=>titleOf(x).toLowerCase().includes(search.toLowerCase()));
  const heroSlides=useMemo(()=>{
    const fresh=[...home.movies,...home.shows].filter(x=>x.backdrop_path||x.poster_path).sort((a,b)=>Date.parse(b.release_date||b.first_air_date||'')-Date.parse(a.release_date||a.first_air_date||'')).slice(0,8);
    const verifiedEvents=heroEvents.map(event=>({kind:event.state==='in'?'LIVE EVENT':'UPCOMING EVENT',title:event.name,description:[event.league,event.status,event.channel?.name].filter(Boolean).join(' · '),image:event.artwork||event.home?.logo||event.away?.logo||'',event,channel:{id:String(event.channel.id),name:event.channel.name,categoryName:event.channel.categoryName||'Live TV'}}));
    const episodes=heroEpisodes.map(ep=>({...ep,episodeSlide:true}));
    const movies=fresh.filter(x=>x.media_type!=='tv').map(item=>({kind:'NEW MOVIE',title:titleOf(item),description:item.overview||'Discover the latest movie available to watch on JOKSTREAM.',image:posterOf(item.backdrop_path||item.poster_path,'w1280'),item}));
    const shows=fresh.filter(x=>x.media_type==='tv').map(item=>({kind:'NEW SERIES',title:titleOf(item),description:item.overview||'Discover the latest series available to watch on JOKSTREAM.',image:posterOf(item.backdrop_path||item.poster_path,'w1280'),item}));
    const slides=[];for(let i=0;i<Math.max(verifiedEvents.length,episodes.length,movies.length,shows.length);i++){if(verifiedEvents[i])slides.push(verifiedEvents[i]);if(episodes[i])slides.push(episodes[i]);if(movies[i])slides.push(movies[i]);if(shows[i])slides.push(shows[i]);}
    return [...slides,{kind:'LIVE BROADCAST',title:'Live moments, all in one place.',description:'Explore live channels and stay connected to the broadcasts that matter.',image:'',live:true}];
  },[home,heroEvents,heroEpisodes]);
  const activeHero=heroSlides.length?heroSlides[heroIndex%heroSlides.length]:null;
  useEffect(()=>{if(heroSlides.length<2)return;const id=setInterval(()=>setHeroIndex(i=>(i+1)%heroSlides.length),6500);return()=>clearInterval(id);},[heroSlides.length]);
  return <div className="app-shell">
    <header className="topbar">
      <button className="brand" onClick={()=>go('Home')}><span className="brand-mark">J</span><span>JOK<span>STREAM</span></span></button>
      <nav className="desktop-nav">{nav.map(([n,I])=><button key={n} className={section===n?'active':''} onClick={()=>go(n)}><I size={17}/>{n}</button>)}</nav>
      <div className="top-actions"><label className="searchbox"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search titles"/></label><button className="mobile-menu" onClick={()=>setMobileMenu(!mobileMenu)}><Menu/></button></div>
    </header>
    {mobileMenu&&<nav className="mobile-nav">{nav.map(([n,I])=><button key={n} onClick={()=>go(n)}><I size={18}/>{n}</button>)}</nav>}
    {player&&<main className="watch-page"><button className="back-link" onClick={()=>setPlayer(null)}><ArrowLeft size={18}/> Back to browsing</button><div className="watch-heading"><div><span className="eyebrow">NOW PLAYING</span><h1>{titleOf(player)}</h1><p>{player.media_type==='tv'?'Season '+player.season+' · Episode '+player.episode:yearOf(player)}</p></div><button className="icon-button" onClick={startFullscreen} aria-label="Fullscreen"><Maximize2/></button></div><div className="vod-stage" ref={playerWrap}><iframe title="JOKSTREAM video player" src={VIDSRC+'/embed/'+(player.media_type==='tv'?'tv/'+(player.imdb_id||player.id)+'/'+player.season+'/'+player.episode:'movie/'+(player.imdb_id||player.id))+'?autoplay=1&colour=e7bd58&ds_lang=ar,es,fr'+(player.media_type==='tv'?'&autonext=1':'')} allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowFullScreen referrerPolicy="strict-origin-when-cross-origin"/></div><ChatRoom roomKey={player.media_type==='tv'?'episode:'+String(player.tmdb_id||player.id)+':s'+player.season+':e'+player.episode:'movie:'+String(player.tmdb_id||player.id)} title={titleOf(player)+(player.media_type==='tv'?' · S'+player.season+' E'+player.episode:'')} roomKind={player.media_type==='tv'?'episode':'movie'}/>{player.media_type==='tv'&&<div className="episode-tools"><label>Season <select value={season} onChange={e=>{setSeason(Number(e.target.value));setPlayer({...player,season:Number(e.target.value),episode:1});}}>{Array.from({length:Math.max(1,Number(player.number_of_seasons||player.vidsrc_seasons?.length||5))},(_,i)=><option value={i+1}>Season {i+1}</option>)}</select></label><label>Episode <select value={episode} onChange={e=>{openAd();setEpisode(Number(e.target.value));setPlayer({...player,season,episode:Number(e.target.value)});}}>{Array.from({length:30},(_,i)=><option value={i+1}>Episode {i+1}</option>)}</select></label><p>Use the Vidsrc player controls for subtitles and playback options.</p></div>}</main>}
    {!player&&<main className="page-content">
      {section==='Home'&&<><section className="hero hero-carousel" style={activeHero?.image?{backgroundImage:'linear-gradient(90deg,#08090bf5 0%,#08090bdc 43%,#08090b45 100%),url('+JSON.stringify(activeHero.image)+')'}:{}}><div className="hero-copy"><span className="eyebrow"><Flame size={14}/> {activeHero?.kind||'JOKSTREAM FEATURED'}</span><h1>{activeHero?.item||activeHero?.event||activeHero?.episodeSlide?activeHero.title:activeHero?.live?'Live moments,':'Stories worth'}<br/><em>{activeHero?.item?'Now on JOKSTREAM.':activeHero?.episodeSlide?'New episode.':activeHero?.event?'Watch live on JOKSTREAM.':activeHero?.live?'all in one place.':'staying in for.'}</em></h1><p>{activeHero?.description||'Discover movies, series and live broadcasts in one place.'}</p><div className="hero-actions"><button className="gold-button" onClick={()=>activeHero?.event?playChannel(activeHero.channel):activeHero?.episodeSlide?openPlayer(activeHero.show,activeHero.season,activeHero.episode):activeHero?.live?go('Live TV'):activeHero?.item?openDetails(activeHero.item):go('Movies')}><Play size={17} fill="currentColor"/> {activeHero?.event?'Open Channel':activeHero?.episodeSlide?'Watch Episode':activeHero?.live?'Explore Live TV':activeHero?.item?'View Details':'Explore Movies'}</button><button className="ghost-button" onClick={()=>go('Live TV')}><Radio size={17}/> Live TV</button></div><div className="hero-dots">{heroSlides.map((slide,i)=><button key={i} aria-label={'Show banner '+(i+1)} className={i===heroIndex?'active':''} onClick={()=>setHeroIndex(i)}/>)}</div></div><div className="hero-carousel-meta"><span>JOKSTREAM ORIGINAL DISCOVERY</span><strong>{String((heroIndex%Math.max(1,heroSlides.length))+1).padStart(2,'0')} / {String(Math.max(1,heroSlides.length)).padStart(2,'0')}</strong></div></section>
        {rows.map(([name,data,target])=><section className="content-section" key={name}><div className="section-head"><div><span className="eyebrow">DISCOVER</span><h2>{name}</h2></div><button onClick={()=>go(target)}>See All</button></div><div className="poster-row">{data.slice(0,15).map(item=><MovieCard key={item.media_type+'-'+item.id} item={item} onClick={()=>openDetails(item)}/>)}</div></section>)}
        <section className="spotlight-strip"><div><span className="eyebrow">JOKSTREAM SPOTLIGHT</span><h2>Live moments. One destination.</h2><p>Jump into the live channel lineup.</p></div><button className="gold-button" onClick={()=>go('Live TV')}><Radio size={17}/> Open Live TV</button></section>
      </>}
      {(section==='Movies'||section==='Series')&&<><div className="page-title"><span className="eyebrow">BROWSE COLLECTION</span><h1>{section}</h1><p>Only titles confirmed in the connected video catalogue are shown.</p></div><div className="catalog-filters"><label>Genre <select value={genreFilter} onChange={e=>setGenreFilter(e.target.value)}><option>All</option>{availableGenres.map(g=><option key={g}>{g}</option>)}</select></label><label>Production company <select value={companyFilter} onChange={e=>setCompanyFilter(e.target.value)}><option>All</option>{availableCompanies.map(c=><option key={c}>{c}</option>)}</select></label><span>Newest first</span></div><div className="poster-grid">{filteredItems.map(item=><MovieCard key={item.media_type+'-'+item.id} item={item} onClick={()=>setSelected(item)}/>)}</div>{loading&&<div className="loading"><LoaderCircle className="spin"/> Loading catalogue…</div>}<div className="catalog-pagination"><button className="outline-button" disabled={loading||page<=1} onClick={()=>loadBrowse(section==='Movies'?'movie':'tv',page-1,false)}>Back</button><span>Page {page}</span><button className="outline-button" disabled={loading||!hasNext} onClick={()=>loadBrowse(section==='Movies'?'movie':'tv',page+1,false)}>Next</button></div></>}
      {section==='Live TV'&&<>
        <div className="live-player live-player-wide">
          <div className="live-screen">{activeChannel?<LivePlayer key={activeChannel.id+':'+(activeChannel._retry||0)} channel={activeChannel} onStatus={setLivePlaybackMessage}/>:<div className="live-placeholder"><Radio size={42}/><h3>Select a channel</h3><p>Your live stream will appear here.</p></div>}</div>
          <div className="live-now">
            <div><span className="live-dot"/> {activeChannel?'LIVE NOW':'READY'}</div>
            <h2>{activeChannel?.name||'JOKSTREAM Live'}</h2>
            {livePlaybackMessage&&<p className="live-playback-status">{livePlaybackMessage}</p>}
            
          </div>
          {activeChannel&&<ChatRoom roomKey={'channel:'+String(activeChannel.id)} title={activeChannel.name} roomKind="channel"/>}
        </div>
        <div className="page-title live-page-title"><span className="eyebrow">LIVE BROADCAST</span><h1>Live TV</h1><p>Choose a channel below to start watching.</p></div>
        <div className="live-browser"><aside className="playlist-panel"><div className="channel-panel-head"><h3>PLAYLIST <span>{groups.length}</span></h3><button className="icon-button" onClick={loadChannels} disabled={liveLoading}><RefreshCw size={17}/></button></div><div className="playlist-list">{groups.map(g=><button key={g} className={group===g?'selected-group':''} onClick={()=>setGroup(g)}><span>{g==='All'?'All Channels':g}</span><small>{g==='All'?channels.length:channels.filter(c=>c.categoryName===g).length}</small></button>)}</div></aside><aside className="channel-panel channel-panel-browser"><div className="channel-panel-head"><h3>ALL CHANNEL <span>{filteredChannels.length}</span></h3></div><div className="channel-search-wrap"><label className="channel-search"><Search size={16}/><input value={channelQuery} onChange={e=>setChannelQuery(e.target.value)} placeholder="Search channels in this list"/></label><span className="channel-search-hint">FILTER CHANNELS</span></div><div className="channel-list">{visibleChannels.map(ch=><button key={ch.id} className={activeChannel?.id===ch.id?'selected-channel':''} onClick={()=>playChannel(ch)}><span className="channel-logo">{ch.logo?<img src={ch.logo} loading="lazy"/>:<Radio size={18}/>}</span><span>{ch.name}<small>{ch.categoryName}</small></span><Play size={15}/></button>)}{filteredChannels.length>visibleChannelLimit&&<button className="outline-button channel-more" onClick={()=>setVisibleChannelLimit(n=>n+120)}>Show more channels ({filteredChannels.length-visibleChannelLimit} remaining)</button>}</div></aside></div>
        {liveLoading&&<div className="loading"><LoaderCircle className="spin"/> Loading channels…</div>}
        {liveError&&<div className="notice live-notice"><Info size={17}/><span>{liveError}</span><button className="outline-button" onClick={loadChannels}>Retry</button></div>}
      </>}
      {section==='My List'&&<><div className="page-title"><span className="eyebrow">YOUR COLLECTION</span><h1>My List</h1><p>Titles you have saved for later.</p></div>{filteredSaved.length?<div className="poster-grid">{filteredSaved.map(item=><MovieCard key={item.media_type+'-'+item.id} item={item} onClick={()=>setSelected(item)}/>)}</div>:<div className="empty-state"><Bookmark size={35}/><h3>Your list is waiting</h3><p>Save a movie or series to find it here.</p></div>}</>}
      {search&&section==='Home'&&<section className="search-results"><div className="section-head"><h2>Search results</h2></div>{searchResults.length?<div className="poster-row">{searchResults.map(item=><MovieCard key={item.media_type+'-'+item.id} item={item} onClick={()=>setSelected(item)}/>)}</div>:<p className="muted">Search within the latest loaded catalogue.</p>}</section>}
      {notice&&<div className="notice"><Info size={17}/>{notice}</div>}
    </main>}
    {selected&&<div className="modal-backdrop" onClick={closeDetails}><section className="detail-modal" onClick={e=>e.stopPropagation()}><button className="modal-close" onClick={()=>setSelected(null)}><X/></button><div className="detail-art" style={selected.backdrop_path||selected.poster_path?{backgroundImage:'linear-gradient(0deg,#080909 0%,transparent 100%),url('+JSON.stringify(posterOf(selected.backdrop_path||selected.poster_path,'w780'))+')'}:{}}/><div className="detail-body"><span className="eyebrow">{selected.media_type==='tv'?'SERIES':'FEATURED TITLE'}</span><h2>{titleOf(selected)}</h2><div className="detail-meta"><span><Star size={15} fill="currentColor"/> {Number(selected.vote_average||0).toFixed(1)}</span><span><CalendarDays size={15}/> {yearOf(selected)||'—'}</span><span>{selected.vidsrc_quality||'HD'}</span></div><p>{selected.overview||'Available to watch through JOKSTREAM.'}</p><div className="detail-actions"><button className="gold-button" onClick={()=>openPlayer(selected)}><Play size={17} fill="currentColor"/> Watch {selected.media_type==='tv'?'Episode':'Movie'}</button><button className="outline-button" onClick={()=>toggleSaved(selected)}>{saved.some(x=>String(x.id)===String(selected.id))?<Check/>:<Plus/>}{saved.some(x=>String(x.id)===String(selected.id))?'In My List':'My List'}</button></div>
        {selected.media_type==='tv'&&<div className="season-browser"><div className="season-heading"><h3>Seasons & Episodes</h3><select value={detailSeason} onChange={async e=>{const n=Number(e.target.value);setDetailSeason(n);setSeasonLoading(true);try{const d=await json(FLIX+'/api/tv/'+encodeURIComponent(selected.tmdb_id||selected.id)+'/season/'+n,{signal:AbortSignal.timeout(12000)});setSeasonDetails(Array.isArray(d.episodes)?d.episodes:[]);}catch{setSeasonDetails([]);}finally{setSeasonLoading(false);}}}>{(selected.seasons||selected.vidsrc_seasons||[]).filter(x=>Number(x.season_number??x.season??0)>0).map(x=><option key={x.id||x.season_number||x.season} value={Number(x.season_number??x.season)}>{x.name||'Season '+(x.season_number??x.season)}</option>)}</select></div>{seasonLoading?<div className="loading">Loading episodes…</div>:<div className="episode-list">{seasonDetails.map(ep=><button key={ep.id||ep.episode_number} onClick={()=>openPlayer(selected,detailSeason,Number(ep.episode_number))}><span className="episode-number">{ep.episode_number}</span><span><strong>{ep.name||'Episode '+ep.episode_number}</strong><small>{ep.air_date||''}{ep.runtime?' · '+ep.runtime+' min':''}</small></span><Play size={15}/></button>)}</div>}</div>}</div></section></div>}
    <nav className="bottom-nav" aria-label="Main navigation">{[['Home',House],['Movies',Clapperboard],['Series',Tv],['Live TV',Radio]].map(([n,I])=><button key={n} className={section===n?'active':''} onClick={()=>go(n)} aria-current={section===n?'page':undefined}><I size={19}/><span>{n==='Live TV'?'Live':n}</span></button>)}</nav>
    <footer><span className="brand-mark">J</span><span>JOKSTREAM</span><small>Watch More. Feel More.</small></footer>
  </div>;
}
function MovieCard({item,onClick}){
  const image=posterOf(item.poster_path,'w342');
  return <button className="movie-card" onClick={onClick}><div className="poster-art" style={image?{backgroundImage:'linear-gradient(0deg,#08090999,transparent 55%),url('+JSON.stringify(image)+')'}:{}}><span className="quality-tag">HD</span><span className="poster-play"><Play size={19} fill="currentColor"/></span></div><strong>{titleOf(item)}</strong><span className="rating"><Star size={13} fill="currentColor"/> {Number(item.vote_average||0).toFixed(1)} <i>{yearOf(item)}</i></span></button>;
}
export default App;