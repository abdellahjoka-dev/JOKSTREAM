import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play, Search, House, Radio, Clapperboard, Tv, Bookmark, ChevronRight,
  Star, X, Plus, Check, Flame, Crown, Menu, LoaderCircle, ArrowLeft,
  Maximize2, RefreshCw, CalendarDays, Info, ListVideo
} from 'lucide-react';
import LivePlayer from './components/LivePlayer.jsx';
import VodPlayer from './components/VodPlayer.jsx';
import ChatRoom from './components/ChatRoom.jsx';

const API = '/api/live';
const VOD = '/api/vod';
const vodUrl = value => { const path=String(value||''); if(!path)return ''; if(/^https?:\/\//i.test(path))return path; return VOD+path.replace(/^\/api(?=\/)/,''); };

const IMAGE = 'https://image.tmdb.org/t/p/';


const LIVE_DB_NAME = 'vistora-live-cache-v1';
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
const posterOf = (p, size='w500') => !p ? '' : (String(p).startsWith('/') || /^https?:\/\//i.test(p) ? p : IMAGE + size + p);
const typeOf = x => x?.media_type === 'tv' || x?.first_air_date ? 'tv' : 'movie';
const slugify = value => String(value||'title').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,70)||'title';
const titlePath = item => '/title/'+(item.media_type==='tv'?'series':'movie')+'/'+encodeURIComponent(item.id)+'/'+slugify(titleOf(item))+'/';
async function json(url, options={}) {
  const r = await fetch(url, { headers:{Accept:'application/json'}, ...options });
  if (!r.ok) throw new Error('Request failed (' + r.status + ')');
  return r.json();
}
async function providerPage(type,page=1){
 const kind=type==='tv'?'series':'movie';
 const d=await json(VOD+'/catalog?type='+kind+'&page='+page+'&limit=15',{signal:AbortSignal.timeout(20000)});
 if(!d.ready)throw new Error('Provider catalogue is not ready');
 if(!Array.isArray(d.items))throw new Error('Invalid provider catalogue response');
 return {result:d.items,total:Number(d.total||0)};
}
async function resolveTitle(entry,type){
 const id=String(entry.id||entry.source_id||'').trim();if(!id)return null;
 const d=await json(VOD+'/item/'+encodeURIComponent(id),{signal:AbortSignal.timeout(20000)});
 const parseMeta=value=>{if(value&&typeof value==='object')return value;if(typeof value==='string'){try{return JSON.parse(value)}catch{}}return {};};
 const m={...parseMeta(entry.metadata_json),...parseMeta(d.metadata_json),...parseMeta(d.metadata)};
 const tv=type==='tv'||d.kind==='series'||String(d.id||id).startsWith('series_'),name=d.title||entry.title||'Untitled';
 const sourceId=String(d.source_id||entry.source_id||String(d.id||id).replace(/^(movie|series)_/,''));
 const normalizeEpisode=ep=>{const meta=parseMeta(ep.metadata_json||ep.info);const episodeId=ep.source_id||ep.stream_id||ep.id;const ext=ep.container_extension||ep.extension||meta.container_extension||'mp4';const raw=ep.playback||ep.url||ep.stream_url||ep.direct_source||(episodeId?'/media/episode_'+String(episodeId)+'_'+String(ext):'');return {...ep,episode_num:Number(ep.episode_num??ep.episode_number??ep.episode??1),title:ep.title||ep.name||('Episode '+(ep.episode_num??ep.episode_number??'')),poster_path:ep.logo_url||ep.cover||ep.info?.movie_image||'',playback:vodUrl(raw),subtitles:Array.isArray(ep.subtitles)?ep.subtitles:Array.isArray(ep.info?.subtitles)?ep.info.subtitles:[]};};
 const info=parseMeta(d.info||m.info);
 const episodeSource=d.episodes||m.episodes||{};
 let rawSeasons=Array.isArray(d.seasons)?d.seasons:(Array.isArray(m.seasons)?m.seasons:[]);
 if(!rawSeasons.length&&episodeSource&&typeof episodeSource==='object'){
   const groups=Array.isArray(episodeSource)?episodeSource.reduce((acc,ep)=>{const n=Number(ep.season||ep.season_number||1);(acc[n]||(acc[n]=[])).push(ep);return acc;},{}):episodeSource;
   rawSeasons=Object.entries(groups).filter(([,eps])=>Array.isArray(eps)).map(([number,episodes])=>({season_number:Number(number)||1,episodes}));
 }
 const seasons=rawSeasons.map((season,index)=>({...season,season_number:Number(season.season_number??season.number??index+1),episodes:Array.isArray(season.episodes)?season.episodes.map(ep=>({...normalizeEpisode(ep),plot:ep.plot||ep.info?.plot||'',duration:ep.duration||ep.info?.duration||'',image:ep.image||ep.info?.movie_image||ep.info?.cover_big||ep.logo_url||''})):[]})).filter(season=>season.episodes.length);

 const item={...entry,...d,id:d.id||id,source_id:sourceId,media_type:tv?'tv':'movie',title:name,name:tv?name:undefined,poster_path:d.logo_url||m.cover||m.movie_image||info.cover||info.movie_image||entry.logo_url||'',backdrop_path:m.backdrop_path||info.backdrop_path||'',overview:m.plot||m.overview||info.plot||info.overview||'',vote_average:Number(m.rating||info.rating||0),release_date:m.releaseDate||m.release_date||m.year||info.releaseDate||info.year||'',first_air_date:m.releaseDate||m.release_date||info.releaseDate||'',genres:d.group_name?[{name:d.group_name.replace(/^(Movie|Series)-/,'')}]:[],production_companies:[],provider_metadata:m,container_extension:String(d.container_extension||m.container_extension||info.container_extension||'').toLowerCase(),playbackUrl:vodUrl(d.playback||(d.kind==='movie'?'/media/'+encodeURIComponent(d.id||id):'')),episodesEndpoint:d.episodesEndpoint||'',episodesError:'',subtitles:Array.isArray(d.subtitles)?d.subtitles:[],seasons};
 if(tv&&item.episodesEndpoint&&!item.seasons.some(s=>s.episodes.length)){try{const x=await json(vodUrl(item.episodesEndpoint),{signal:AbortSignal.timeout(20000)});const fromEndpoint=Array.isArray(x.seasons)?x.seasons:[];item.seasons=fromEndpoint.map((season,index)=>({...season,season_number:Number(season.season_number??season.number??index+1),episodes:(season.episodes||[]).map(normalizeEpisode)}));item.overview=x.series?.plot||item.overview;const backdrop=x.series?.backdrop_path;item.backdrop_path=(Array.isArray(backdrop)?backdrop[0]:backdrop)||item.backdrop_path;item.provider_metadata={...m,...(x.series||{})};}catch(error){item.episodesError=error?.message||'Could not load provider episode data';}}
 return item;
}
function App() {
  const [section,setSection]=useState(()=>{
    try{const saved=sessionStorage.getItem('vistora_section');return ['Home','Movies','Series','Live TV','My List'].includes(saved)?saved:'Home';}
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
  const [catalogCategories,setCatalogCategories]=useState([]);
  const [companyFilter,setCompanyFilter]=useState('All');
  const [loading,setLoading]=useState(false);
  const [notice,setNotice]=useState('');
  const [selected,setSelected]=useState(null);
  const [seasonDetails,setSeasonDetails]=useState([]);
  const [seasonLoading,setSeasonLoading]=useState(false);
  const [detailSeason,setDetailSeason]=useState(1);
  const [saved,setSaved]=useState(()=>readStore('vistora_mylist',[]));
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
    setSaved(next); try{localStorage.setItem('vistora_mylist',JSON.stringify(next));}catch{}
  };
  const loadHome=useCallback(async()=>{
    setLoading(true);setNotice('');
    try{
      const [m,t]=await Promise.all([providerPage('movie',1),providerPage('tv',1)]);
      const [mr,tr]=await Promise.all([Promise.all(m.result.slice(0,15).map(x=>resolveTitle(x,'movie'))),Promise.all(t.result.slice(0,15).map(x=>resolveTitle(x,'tv')))]);
      const movies=mr.filter(Boolean),shows=tr.filter(Boolean);
      setHome({movies,shows,topMovies:[...movies].sort((a,b)=>b.vote_average-a.vote_average),topShows:[...shows].sort((a,b)=>b.vote_average-a.vote_average)});
    }catch(e){setNotice('Provider catalogue unavailable. '+e.message);}finally{setLoading(false);}
  },[]);
  const loadBrowse=useCallback(async(type,next=1,append=false)=>{
    setLoading(true);setNotice('');
    try{
      const d=await providerPage(type,next);
      const categoryData=await json(VOD+'/categories',{signal:AbortSignal.timeout(15000)}).catch(()=>({categories:[]}));
      const categoryRows=Array.isArray(categoryData.categories)?categoryData.categories:Array.isArray(categoryData.items)?categoryData.items:Array.isArray(categoryData)?categoryData:[];
      const categoryKind=type==='tv'?'series':'movie';
      const validCategories=categoryRows.filter(x=>(x.kind||x.type)===categoryKind&&Number(x.item_count??x.count??1)>0);
      setCatalogCategories(validCategories.length?validCategories:[...new Set(d.result.map(x=>String(x.group_name||'').replace(/^(Movie|Series)-/,'' )).filter(Boolean))].map(name=>({name,kind:categoryKind,item_count:1})));
      const rows=await Promise.all(d.result.map(x=>resolveTitle(x,type)));
      setItems(rows.filter(Boolean));setPage(next);setHasNext(next*15<d.total);setGenreFilter('All');setCompanyFilter('All');
      if(!rows.filter(Boolean).length&&!append)setNotice('No provider titles returned for this page.');
    }catch(e){setNotice('Could not load titles. '+e.message);}finally{setLoading(false);}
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
          const data=await json(API+'/channels?page='+page+'&limit=100',{signal:AbortSignal.timeout(20000)});
          if(!Array.isArray(data.items))throw new Error(data.error||'Invalid channel page '+page);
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
        try{const c=await json(API+'/categories',{signal:AbortSignal.timeout(15000)});categories=c.items||[];meta={...meta,categories};await writeLiveRecord({id:'meta',...meta});}catch{}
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
  useEffect(()=>{try{sessionStorage.setItem('vistora_section',section);}catch{}},[section]);
  useEffect(()=>{loadHome();},[loadHome]);
  useEffect(()=>{document.getElementById('seo-static-content')?.remove();},[]);
  useEffect(()=>{
    let cancelled=false;
    const loadRoute=(event)=>{
      setPlayer(null);
      if(event?.state?.vistoraSection&&!event.state.vistoraTitle){setSection(event.state.vistoraSection);setSelected(null);return;}
      const path=window.location.pathname;
      const titleMatch=path.match(/^\/title\/(movie|series)\/([^/]+)/);
      const episodeMatch=path.match(/^\/episode\/([^/]+)\/s(\d+)\/e(\d+)/);
      if(!titleMatch&&!episodeMatch){setSelected(null);return;}
      const type=episodeMatch?'tv':titleMatch[1]==='series'?'tv':'movie';
      const id=decodeURIComponent(episodeMatch?episodeMatch[1]:titleMatch[2]);
      resolveTitle({id},type).then(item=>{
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
    const title=selected?(titleOf(selected)+(episodeRoute?' — Season '+episodeRoute[1]+' Episode '+episodeRoute[2]:'')+' — VISTORA'):'VISTORA — Latest Movies, Series & Live TV';
    const description=selected?(selected.overview||'Discover '+titleOf(selected)+' on VISTORA.'):'Discover the latest movies and series, explore live TV channels and find what is worth watching on VISTORA.';
    document.title=title;
    let meta=document.querySelector('meta[name="description"]');if(meta)meta.setAttribute('content',description.slice(0,280));
    let canonical=document.querySelector('link[rel="canonical"]');if(canonical)canonical.setAttribute('href',window.location.origin+(selected?(episodeRoute?window.location.pathname:titlePath(selected)):'/'));
    let schema=document.getElementById('vistora-dynamic-schema');if(!schema){schema=document.createElement('script');schema.id='vistora-dynamic-schema';schema.type='application/ld+json';document.head.appendChild(schema);}
    schema.textContent=JSON.stringify(selected?{'@context':'https://schema.org','@type':episodeRoute?'TVEpisode':selected.media_type==='tv'?'TVSeries':'Movie','name':title,'description':description,'image':posterOf(selected.backdrop_path||selected.poster_path,'w780'),'url':window.location.href,...(episodeRoute?{episodeNumber:Number(episodeRoute[2]),partOfSeason:{'@type':'TVSeason',seasonNumber:Number(episodeRoute[1])},partOfSeries:{'@type':'TVSeries',name:titleOf(selected)}}:{})}:{'@context':'https://schema.org','@type':'WebSite','name':'VISTORA','url':window.location.origin+'/'});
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
    const found=[];
    for(const show of home.shows.slice(0,8)){
      const latest=[...(show.seasons||[])].sort((a,b)=>Number(b.season_number)-Number(a.season_number))[0];
      const ep=latest?.episodes?.[0];if(!ep)continue;
      found.push({kind:'NEW EPISODE',title:titleOf(show)+' · '+(ep.title||'Episode '+ep.episode_num),description:[ep.plot||show.overview,'Season '+latest.season_number+' · Episode '+ep.episode_num].filter(Boolean).join(' · '),image:ep.image||show.backdrop_path||show.poster_path,show,season:Number(latest.season_number),episode:Number(ep.episode_num),playback:ep.playback});
    }
    if(!cancelled)setHeroEpisodes(found.slice(0,6));
    return()=>{cancelled=true;};
  },[home.shows]);
  useEffect(()=>{
    if(!selected||selected.media_type!=='tv'){setSeasonDetails([]);return;}
    const routeSeason=window.location.pathname.match(/^\/episode\/[^/]+\/s(\d+)\/e\d+/);
    const first=Number(routeSeason?.[1]||(selected.seasons||[])[0]?.season_number||1);
    const row=(selected.seasons||[]).find(x=>Number(x.season_number)===first)||(selected.seasons||[])[0];
    setDetailSeason(first);setSeasonDetails(row?.episodes||[]);setSeasonLoading(false);
  },[selected]);
  useEffect(()=>{if(section==='Movies')loadBrowse('movie',1);if(section==='Series')loadBrowse('tv',1);if(section==='Live TV'&&!channels.length)loadChannels();},[section]);
  const openAd=()=>{};
  const openDetails=item=>{setSelected(item);const path=titlePath(item);if(window.location.pathname!==path)window.history.pushState({vistoraTitle:true,vistoraSection:section},'',path);};
  const closeDetails=()=>{setSelected(null);if(window.location.pathname!=='/')window.history.replaceState({vistoraSection:section},'','/');};
  const openPlayer=(item,s=1,e=1,episodeItem=null)=>{window.history.pushState({vistoraPlayer:true,vistoraSection:section},'',window.location.href);const row=(item.seasons||[]).find(x=>Number(x.season_number)===Number(s));const ep=episodeItem||row?.episodes?.find(x=>Number(x.episode_num)===Number(e))||row?.episodes?.[0];const playbackUrl=item.media_type==='tv'?(ep?.playback||''):(item.playbackUrl||VOD+'/media/'+encodeURIComponent(item.id));closeDetails();setSeason(s);setEpisode(e);setPlayer({...item,season:s,episode:e,playbackUrl,subtitles:ep?.subtitles||item.subtitles||[],playbackFormat:ep?.container_extension||item.container_extension||''});};
  const playChannel=ch=>{setLivePlaybackMessage('Connecting to '+ch.name+'…');setActiveChannel(ch);setPlayer(null);};
  const filteredChannels=useMemo(()=>channels.filter(c=>(group==='All'||c.categoryName===group)&&c.name.toLowerCase().includes(channelQuery.toLowerCase())),[channels,group,channelQuery]);
  const visibleChannels=useMemo(()=>filteredChannels.slice(0,visibleChannelLimit),[filteredChannels,visibleChannelLimit]);
  useEffect(()=>{setVisibleChannelLimit(120);},[group,channelQuery]);
  const filteredSaved=saved.filter(x=>titleOf(x).toLowerCase().includes(search.toLowerCase()));
  const availableGenres=[...new Set(catalogCategories.map(x=>x.name).filter(Boolean))].sort();
  const availableCompanies=[];
  const filteredItems=items.filter(x=>(genreFilter==='All'||(x.genres||[]).some(g=>g.name===genreFilter))&&(companyFilter==='All'||(x.production_companies||[]).some(c=>c.name===companyFilter))&&(!search||titleOf(x).toLowerCase().includes(search.toLowerCase())));
  const go=label=>{window.history.pushState({vistoraSection:label},'',window.location.href);if(label!=='Live TV')setActiveChannel(null);setSection(label);setMobileMenu(false);setSearch('');setItems([]);setPage(1);setHasNext(false);setGenreFilter('All');setCompanyFilter('All');setNotice('');setLiveError('');};
  const startFullscreen=()=>{const el=playerWrap.current; if(el?.requestFullscreen)el.requestFullscreen().catch(()=>{});else if(el?.webkitRequestFullscreen)el.webkitRequestFullscreen();};
  const nav=[['Home',House],['Movies',Clapperboard],['Series',Tv],['Live TV',Radio],['My List',Bookmark]];
  const rows=[['Latest Movies',home.movies,'Movies'],['Most Watched',home.topMovies,'Movies'],['Trending Series',home.topShows,'Series']];
  const searchResults=[...home.movies,...home.shows].filter(x=>titleOf(x).toLowerCase().includes(search.toLowerCase()));
  const heroSlides=useMemo(()=>{
    const fresh=[...home.movies,...home.shows].filter(x=>x.backdrop_path||x.poster_path).sort((a,b)=>Date.parse(b.release_date||b.first_air_date||'')-Date.parse(a.release_date||a.first_air_date||'')).slice(0,8);
    const verifiedEvents=heroEvents.map(event=>({kind:event.state==='in'?'LIVE EVENT':'UPCOMING EVENT',title:event.name,description:[event.league,event.status,event.channel?.name].filter(Boolean).join(' · '),image:event.artwork||event.home?.logo||event.away?.logo||'',event,channel:{id:String(event.channel.id),name:event.channel.name,categoryName:event.channel.categoryName||'Live TV'}}));
    const episodes=heroEpisodes.map(ep=>({...ep,episodeSlide:true}));
    const movies=fresh.filter(x=>x.media_type!=='tv').map(item=>({kind:'NEW MOVIE',title:titleOf(item),description:item.overview||'Discover the latest movie available to watch on VISTORA.',image:posterOf(item.backdrop_path||item.poster_path,'w1280'),item}));
    const shows=fresh.filter(x=>x.media_type==='tv').map(item=>({kind:'NEW SERIES',title:titleOf(item),description:item.overview||'Discover the latest series available to watch on VISTORA.',image:posterOf(item.backdrop_path||item.poster_path,'w1280'),item}));
    const slides=[];for(let i=0;i<Math.max(verifiedEvents.length,episodes.length,movies.length,shows.length);i++){if(verifiedEvents[i])slides.push(verifiedEvents[i]);if(episodes[i])slides.push(episodes[i]);if(movies[i])slides.push(movies[i]);if(shows[i])slides.push(shows[i]);}
    return [...slides,{kind:'LIVE BROADCAST',title:'Live moments, all in one place.',description:'Explore live channels and stay connected to the broadcasts that matter.',image:'',live:true}];
  },[home,heroEvents,heroEpisodes]);
  const activeHero=heroSlides.length?heroSlides[heroIndex%heroSlides.length]:null;
  useEffect(()=>{if(heroSlides.length<2)return;const id=setInterval(()=>setHeroIndex(i=>(i+1)%heroSlides.length),6500);return()=>clearInterval(id);},[heroSlides.length]);
  return <div className="app-shell">
    <header className="topbar">
      <button className="brand" onClick={()=>go('Home')}><span className="brand-mark">V</span><span>VISTORA</span></button>
      <nav className="desktop-nav">{nav.map(([n,I])=><button key={n} className={section===n?'active':''} onClick={()=>go(n)}><I size={17}/>{n}</button>)}</nav>
      <div className="top-actions"><label className="searchbox"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search titles"/></label><button className="mobile-menu" onClick={()=>setMobileMenu(!mobileMenu)}><Menu/></button></div>
    </header>
    {mobileMenu&&<nav className="mobile-nav">{nav.map(([n,I])=><button key={n} onClick={()=>go(n)}><I size={18}/>{n}</button>)}</nav>}
    {player&&<main className="watch-page"><button className="back-link" onClick={()=>setPlayer(null)}><ArrowLeft size={18}/> Back to browsing</button><div className="watch-heading"><div><span className="eyebrow">NOW PLAYING</span><h1>{titleOf(player)}</h1><p>{player.media_type==='tv'?'Season '+player.season+' · Episode '+player.episode:yearOf(player)}</p></div><button className="icon-button" onClick={startFullscreen} aria-label="Fullscreen"><Maximize2/></button></div><div className="vod-stage" ref={playerWrap}>{player.playbackUrl?<VodPlayer key={player.playbackUrl} src={player.playbackUrl} format={player.playbackFormat} subtitles={player.subtitles||player.subtitle_tracks||[]}/>:<div className="live-placeholder"><Info size={30}/><h3>Playback URL unavailable</h3><p>This title has no active provider stream.</p></div>}</div><ChatRoom roomKey={player.media_type==='tv'?'episode:'+String(player.source_id||player.id)+':s'+player.season+':e'+player.episode:'movie:'+String(player.source_id||player.id)} title={titleOf(player)} roomKind={player.media_type==='tv'?'episode':'movie'}/>{player.media_type==='tv'&&<div className="episode-tools"><label>Season <select value={season} onChange={e=>{const n=Number(e.target.value),row=(player.seasons||[]).find(x=>Number(x.season_number)===n),ep=row?.episodes?.[0];setSeason(n);setEpisode(Number(ep?.episode_num||1));setPlayer({...player,season:n,episode:Number(ep?.episode_num||1),playbackUrl:ep?.playback||''});}}>{(player.seasons||[]).map(x=><option key={x.season_number} value={x.season_number}>{x.name||'Season '+x.season_number}</option>)}</select></label><label>Episode <select value={episode} onChange={e=>{const n=Number(e.target.value),row=(player.seasons||[]).find(x=>Number(x.season_number)===season),ep=row?.episodes?.find(x=>Number(x.episode_num)===n);setEpisode(n);setPlayer({...player,episode:n,playbackUrl:ep?.playback||''});}}>{((player.seasons||[]).find(x=>Number(x.season_number)===season)?.episodes||[]).map(ep=><option key={ep.id} value={ep.episode_num}>{ep.title||'Episode '+ep.episode_num}</option>)}</select></label><p>Playback is served through the VISTORA provider gateway.</p></div>}</main>}
    {!player&&<main className="page-content">
      {section==='Home'&&<><section className="hero hero-carousel" style={activeHero?.image?{backgroundImage:'linear-gradient(90deg,#08090bf5 0%,#08090bdc 43%,#08090b45 100%),url('+JSON.stringify(activeHero.image)+')'}:{}}><div className="hero-copy"><span className="eyebrow"><Flame size={14}/> {activeHero?.kind||'VISTORA FEATURED'}</span><h1>{activeHero?.item||activeHero?.event||activeHero?.episodeSlide?activeHero.title:activeHero?.live?'Live moments,':'Stories worth'}<br/><em>{activeHero?.item?'Now on VISTORA.':activeHero?.episodeSlide?'New episode.':activeHero?.event?'Watch live on VISTORA.':activeHero?.live?'all in one place.':'staying in for.'}</em></h1><p>{activeHero?.description||'Discover movies, series and live broadcasts in one place.'}</p><div className="hero-actions"><button className="gold-button" onClick={()=>activeHero?.event?playChannel(activeHero.channel):activeHero?.episodeSlide?openPlayer(activeHero.show,activeHero.season,activeHero.episode):activeHero?.live?go('Live TV'):activeHero?.item?openDetails(activeHero.item):go('Movies')}><Play size={17} fill="currentColor"/> {activeHero?.event?'Open Channel':activeHero?.episodeSlide?'Watch Episode':activeHero?.live?'Explore Live TV':activeHero?.item?'View Details':'Explore Movies'}</button><button className="ghost-button" onClick={()=>go('Live TV')}><Radio size={17}/> Live TV</button></div><div className="hero-dots">{heroSlides.map((slide,i)=><button key={i} aria-label={'Show banner '+(i+1)} className={i===heroIndex?'active':''} onClick={()=>setHeroIndex(i)}/>)}</div></div><div className="hero-carousel-meta"><span>VISTORA ORIGINAL DISCOVERY</span><strong>{String((heroIndex%Math.max(1,heroSlides.length))+1).padStart(2,'0')} / {String(Math.max(1,heroSlides.length)).padStart(2,'0')}</strong></div></section>
        {rows.map(([name,data,target])=><section className="content-section" key={name}><div className="section-head"><div><span className="eyebrow">DISCOVER</span><h2>{name}</h2></div><button onClick={()=>go(target)}>See All</button></div><div className="poster-row">{data.slice(0,15).map(item=><MovieCard key={item.media_type+'-'+item.id} item={item} onClick={()=>openDetails(item)}/>)}</div></section>)}
        <section className="spotlight-strip"><div><span className="eyebrow">VISTORA SPOTLIGHT</span><h2>Live moments. One destination.</h2><p>Jump into the live channel lineup.</p></div><button className="gold-button" onClick={()=>go('Live TV')}><Radio size={17}/> Open Live TV</button></section>
      </>}
      {(section==='Movies'||section==='Series')&&<><div className="page-title"><span className="eyebrow">BROWSE COLLECTION</span><h1>{section}</h1><p>Only titles confirmed in the connected video catalogue are shown.</p></div><div className="catalog-filters"><label>Genre <select value={genreFilter} onChange={e=>setGenreFilter(e.target.value)}><option>All</option>{availableGenres.map(g=><option key={g}>{g}</option>)}</select></label>{availableCompanies.length>0&&<label>Production company <select value={companyFilter} onChange={e=>setCompanyFilter(e.target.value)}><option>All</option>{availableCompanies.map(c=><option key={c}>{c}</option>)}</select></label>}<span>Newest first</span></div><div className="poster-grid">{filteredItems.map(item=><MovieCard key={item.media_type+'-'+item.id} item={item} onClick={()=>openDetails(item)}/>)}</div>{loading&&<div className="loading"><LoaderCircle className="spin"/> Loading catalogue…</div>}<div className="catalog-pagination"><button className="outline-button" disabled={loading||page<=1} onClick={()=>loadBrowse(section==='Movies'?'movie':'tv',page-1,false)}>Back</button><span>Page {page}</span><button className="outline-button" disabled={loading||!hasNext} onClick={()=>loadBrowse(section==='Movies'?'movie':'tv',page+1,false)}>Next</button></div></>}
      {section==='Live TV'&&<>
        <div className="live-player live-player-wide">
          <div className="live-screen">{activeChannel?<LivePlayer key={activeChannel.id+':'+(activeChannel._retry||0)} channel={activeChannel} onStatus={setLivePlaybackMessage}/>:<div className="live-placeholder"><Radio size={42}/><h3>Select a channel</h3><p>Your live stream will appear here.</p></div>}</div>
          <div className="live-now">
            <div><span className="live-dot"/> {activeChannel?'LIVE NOW':'READY'}</div>
            <h2>{activeChannel?.name||'VISTORA Live'}</h2>
            {livePlaybackMessage&&<p className="live-playback-status">{livePlaybackMessage}</p>}
            
          </div>
          {activeChannel&&<ChatRoom roomKey={'channel:'+String(activeChannel.id)} title={activeChannel.name} roomKind="channel"/>}
        </div>
        <div className="page-title live-page-title"><span className="eyebrow">LIVE BROADCAST</span><h1>Live TV</h1><p>Choose a channel below to start watching.</p></div>
        <div className="live-browser"><aside className="playlist-panel"><div className="channel-panel-head"><h3>PLAYLIST <span>{groups.length}</span></h3><button className="icon-button" onClick={loadChannels} disabled={liveLoading}><RefreshCw size={17}/></button></div><div className="playlist-list">{groups.map(g=><button key={g} className={group===g?'selected-group':''} onClick={()=>setGroup(g)}><span>{g==='All'?'All Channels':g}</span><small>{g==='All'?channels.length:channels.filter(c=>c.categoryName===g).length}</small></button>)}</div></aside><aside className="channel-panel channel-panel-browser"><div className="channel-panel-head"><h3>ALL CHANNEL <span>{filteredChannels.length}</span></h3></div><div className="channel-search-wrap"><label className="channel-search"><Search size={16}/><input value={channelQuery} onChange={e=>setChannelQuery(e.target.value)} placeholder="Search channels in this list"/></label><span className="channel-search-hint">FILTER CHANNELS</span></div><div className="channel-list">{visibleChannels.map(ch=><button key={ch.id} className={activeChannel?.id===ch.id?'selected-channel':''} onClick={()=>playChannel(ch)}><span className="channel-logo">{ch.logo?<img src={ch.logo} loading="lazy"/>:<Radio size={18}/>}</span><span>{ch.name}<small>{ch.categoryName}</small></span><Play size={15}/></button>)}{filteredChannels.length>visibleChannelLimit&&<button className="outline-button channel-more" onClick={()=>setVisibleChannelLimit(n=>n+120)}>Show more channels ({filteredChannels.length-visibleChannelLimit} remaining)</button>}</div></aside></div>
        {liveLoading&&<div className="loading"><LoaderCircle className="spin"/> Loading channels…</div>}
        {liveError&&<div className="notice live-notice"><Info size={17}/><span>{liveError}</span><button className="outline-button" onClick={loadChannels}>Retry</button></div>}
      </>}
      {section==='My List'&&<><div className="page-title"><span className="eyebrow">YOUR COLLECTION</span><h1>My List</h1><p>Titles you have saved for later.</p></div>{filteredSaved.length?<div className="poster-grid">{filteredSaved.map(item=><MovieCard key={item.media_type+'-'+item.id} item={item} onClick={()=>openDetails(item)}/>)}</div>:<div className="empty-state"><Bookmark size={35}/><h3>Your list is waiting</h3><p>Save a movie or series to find it here.</p></div>}</>}
      {search&&section==='Home'&&<section className="search-results"><div className="section-head"><h2>Search results</h2></div>{searchResults.length?<div className="poster-row">{searchResults.map(item=><MovieCard key={item.media_type+'-'+item.id} item={item} onClick={()=>openDetails(item)}/>)}</div>:<p className="muted">Search within the latest loaded catalogue.</p>}</section>}
      {notice&&<div className="notice"><Info size={17}/>{notice}</div>}
    </main>}
    {selected&&<div className="modal-backdrop" onClick={closeDetails}><section className="detail-modal" onClick={e=>e.stopPropagation()}><button className="modal-close" onClick={closeDetails}><X/></button><div className="detail-art" style={selected.backdrop_path||selected.poster_path?{backgroundImage:'linear-gradient(0deg,#080909 0%,transparent 100%),url('+JSON.stringify(posterOf(selected.backdrop_path||selected.poster_path,'w780'))+')'}:{}}/><div className="detail-body"><span className="eyebrow">{selected.media_type==='tv'?'SERIES':'FEATURED TITLE'}</span><h2>{titleOf(selected)}</h2><div className="detail-meta"><span><Star size={15} fill="currentColor"/> {Number(selected.vote_average||0).toFixed(1)}</span><span><CalendarDays size={15}/> {yearOf(selected)||'—'}</span><span>{'HD'}</span></div><p>{selected.overview||'Available to watch through VISTORA.'}</p><div className="detail-actions"><button className="gold-button" onClick={()=>openPlayer(selected)}><Play size={17} fill="currentColor"/> Watch {selected.media_type==='tv'?'Episode':'Movie'}</button><button className="outline-button" onClick={()=>toggleSaved(selected)}>{saved.some(x=>String(x.id)===String(selected.id))?<Check/>:<Plus/>}{saved.some(x=>String(x.id)===String(selected.id))?'In My List':'My List'}</button></div>
        {selected.media_type==='tv'&&<div className="season-browser"><div className="season-heading"><h3>Seasons & Episodes</h3><select value={detailSeason} onChange={e=>{const n=Number(e.target.value);setDetailSeason(n);setSeasonDetails((selected.seasons||[]).find(x=>Number(x.season_number)===n)?.episodes||[]);}}>{(selected.seasons||[]).map(x=><option key={x.season_number} value={x.season_number}>{x.name||'Season '+x.season_number}</option>)}</select></div>{seasonLoading?<div className="loading">Loading episodes…</div>:seasonDetails.length?<div className="episode-list">{seasonDetails.map(ep=><button key={ep.id||ep.episode_num} onClick={()=>openPlayer(selected,detailSeason,Number(ep.episode_num),ep)}><span className="episode-number">{ep.episode_num}</span><span><strong>{ep.title||'Episode '+ep.episode_num}</strong><small>{ep.duration||ep.plot||''}</small></span><Play size={15}/></button>)}</div>:<p className="muted">{selected.episodesError||'The provider did not return episodes for this series.'}</p>}</div>}</div></section></div>}
    <nav className="bottom-nav" aria-label="Main navigation">{[['Home',House],['Movies',Clapperboard],['Series',Tv],['Live TV',Radio]].map(([n,I])=><button key={n} className={section===n?'active':''} onClick={()=>go(n)} aria-current={section===n?'page':undefined}><I size={19}/><span>{n==='Live TV'?'Live':n}</span></button>)}</nav>
    <footer><span className="brand-mark">V</span><span>VISTORA</span><small>Watch More. Feel More.</small></footer>
  </div>;
}
function MovieCard({item,onClick}){
  const image=posterOf(item.poster_path,'w342');
  return <button className="movie-card" onClick={onClick}><div className="poster-art" style={image?{backgroundImage:'linear-gradient(0deg,#08090999,transparent 55%),url('+JSON.stringify(image)+')'}:{}}><span className="quality-tag">HD</span><span className="poster-play"><Play size={19} fill="currentColor"/></span></div><strong>{titleOf(item)}</strong><span className="rating"><Star size={13} fill="currentColor"/> {Number(item.vote_average||0).toFixed(1)} <i>{yearOf(item)}</i></span></button>;
}
export default App;